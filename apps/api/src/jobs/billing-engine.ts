import crypto from 'crypto';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';
import { isolateCustomerOnMikrotik, unisolateCustomerOnMikrotik } from '../integrations/mikrotik';
import { buildWhatsAppMessage, queueWhatsAppNotification } from '../integrations/whatsapp';

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

export function formatIndonesianDate(date: Date): string {
  return `${date.getDate()} ${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
}

export async function generateMonthlyInvoices(options?: {
  month?: number;
  year?: number;
  prorateNewCustomers?: boolean;
  sendWhatsApp?: boolean;
}) {
  const now = new Date();
  const month = options?.month ?? now.getMonth() + 1;
  const year = options?.year ?? now.getFullYear();
  const sendWa = options?.sendWhatsApp ?? true;
  const prorate = options?.prorateNewCustomers ?? false;

  const customers = await prisma.customer.findMany({
    where: {
      status: { in: ['ACTIVE', 'ISOLATED'] },
    },
    include: { package: true },
  });

  let created = 0;
  let skipped = 0;
  const createdInvoiceNos: string[] = [];

  const daysInMonth = new Date(year, month, 0).getDate();

  for (const customer of customers) {
    const existing = await prisma.invoice.findUnique({
      where: {
        customerId_periodMonth_periodYear: {
          customerId: customer.id,
          periodMonth: month,
          periodYear: year,
        },
      },
    });

    if (existing) {
      skipped += 1;
      continue;
    }

    const basePrice = Number(customer.package.price);
    if (basePrice <= 0) {
      skipped += 1;
      continue;
    }
    let subtotal = basePrice;

    // Hitung prorata jika pelanggan dipasang di bulan & tahun yang sama
    if (
      prorate &&
      customer.installedAt.getMonth() + 1 === month &&
      customer.installedAt.getFullYear() === year
    ) {
      const remainingDays = Math.max(1, daysInMonth - customer.installedAt.getDate() + 1);
      subtotal = Math.round((basePrice * remainingDays) / daysInMonth);
    }

    const taxPercent = Number(customer.package.taxPercent);
    const taxAmount = Math.round((subtotal * taxPercent) / 100);
    const totalAmount = subtotal + taxAmount;

    const dueDay = Math.min(Math.max(1, customer.billingDay), daysInMonth);
    const issueDate = new Date(year, month - 1, 1);
    // Jatuh tempo tepat awal tanggal dueDay (00:00:00) agar cron jam 00:15 tanggal 20 langsung mengeksekusi isolir tgl 20
    const dueDate = new Date(year, month - 1, dueDay, 0, 0, 0);

    const periodCode = `${year}${String(month).padStart(2, '0')}`;
    const seq = `${Date.now().toString().slice(-4)}${Math.floor(10 + Math.random() * 89)}`;
    const invoiceNo = `INV-${periodCode}-${customer.customerCode.replace('CUST-', '')}-${seq.slice(-3)}`;
    const paymentToken = crypto.randomBytes(16).toString('hex');

    const invoice = await prisma.invoice.create({
      data: {
        invoiceNo,
        customerId: customer.id,
        periodMonth: month,
        periodYear: year,
        issueDate,
        dueDate,
        subtotal,
        discount: 0,
        taxAmount,
        totalAmount,
        paidAmount: 0,
        status: dueDate < now ? 'OVERDUE' : 'UNPAID',
        paymentToken,
        notes: `Tagihan layanan ${customer.package.name} (${customer.package.bandwidthLabel})`,
      },
    });

    created += 1;
    createdInvoiceNos.push(invoice.invoiceNo);

    if (sendWa) {
      const payUrl = `${env.WEB_URL}/pay/${invoice.paymentToken}`;
      const message = buildWhatsAppMessage({
        type: 'INVOICE_NEW',
        customerName: customer.fullName,
        invoiceNo: invoice.invoiceNo,
        periodLabel: `${MONTH_NAMES[month - 1]} ${year}`,
        amount: totalAmount,
        dueDateLabel: formatIndonesianDate(dueDate),
        payUrl,
      });
      await queueWhatsAppNotification({
        customerId: customer.id,
        invoiceId: invoice.id,
        type: 'INVOICE_NEW',
        phone: customer.phoneWa,
        message,
      });
    }
  }

  return { month, year, created, skipped, createdInvoiceNos };
}

export async function runAutoIsolirJob() {
  const now = new Date();
  const startDate = new Date(`${env.AUTO_ISOLIR_START_DATE}T00:00:00`);

  // Jangan jalankan auto-isolir sebelum tanggal mulai aktif (default: 1 Januari 2027)
  if (!Number.isNaN(startDate.getTime()) && now < startDate) {
    return {
      checkedCount: 0,
      isolatedCount: 0,
      isolated: [],
      skippedBeforeStartDate: true,
      startDate: env.AUTO_ISOLIR_START_DATE,
      message: `Auto-isolir belum aktif — dijadwalkan mulai berjalan ${formatIndonesianDate(startDate)} (isolir setiap tanggal 20).`,
    };
  }

  // 1. Tandai invoice UNPAID yang lewat jatuh tempo menjadi OVERDUE
  await prisma.invoice.updateMany({
    where: {
      status: { in: ['UNPAID', 'PARTIAL'] },
      dueDate: { lt: now },
    },
    data: { status: 'OVERDUE' },
  });

  // 2. Cari pelanggan ACTIVE yang punya invoice OVERDUE melewati graceDays (kecuali paket Rp 0 / GRATIS / ADMIN)
  const overdueInvoices = await prisma.invoice.findMany({
    where: {
      status: 'OVERDUE',
      customer: { status: 'ACTIVE' },
    },
    include: {
      customer: { include: { package: true } },
    },
    orderBy: { dueDate: 'asc' },
  });

  const processedCustomerIds = new Set<string>();
  const isolated: Array<{ customerCode: string; fullName: string; invoiceNo: string; syncOk: boolean }> = [];

  for (const inv of overdueInvoices) {
    if (processedCustomerIds.has(inv.customerId)) continue;
    if (Number(inv.customer.package.price) <= 0) continue;

    const graceLimit = new Date(inv.dueDate.getTime() + inv.customer.graceDays * 86400 * 1000);
    if (now < graceLimit) continue;

    processedCustomerIds.add(inv.customerId);
    const syncResult = await isolateCustomerOnMikrotik(inv.customerId);

    const payUrl = `${env.WEB_URL}/pay/${inv.paymentToken}`;
    const msg = buildWhatsAppMessage({
      type: 'ISOLATED',
      customerName: inv.customer.fullName,
      invoiceNo: inv.invoiceNo,
      amount: Number(inv.totalAmount) - Number(inv.paidAmount),
      dueDateLabel: formatIndonesianDate(inv.dueDate),
      payUrl,
    });
    await queueWhatsAppNotification({
      customerId: inv.customerId,
      invoiceId: inv.id,
      type: 'ISOLATED',
      phone: inv.customer.phoneWa,
      message: msg,
    });

    isolated.push({
      customerCode: inv.customer.customerCode,
      fullName: inv.customer.fullName,
      invoiceNo: inv.invoiceNo,
      syncOk: syncResult.ok,
    });
  }

  return { checkedCount: overdueInvoices.length, isolatedCount: isolated.length, isolated };
}

export async function sendDueDateReminders(daysBefore = 3) {
  const now = new Date();
  const targetStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const targetEnd = new Date(targetStart.getTime() + (daysBefore + 1) * 86400 * 1000);

  const invoices = await prisma.invoice.findMany({
    where: {
      status: { in: ['UNPAID', 'PARTIAL', 'OVERDUE'] },
      dueDate: { lte: targetEnd },
    },
    include: { customer: true },
  });

  let sentCount = 0;
  for (const inv of invoices) {
    const isOverdue = inv.dueDate < now;
    const type = isOverdue ? 'OVERDUE' : 'REMINDER';
    const remaining = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
    const message = buildWhatsAppMessage({
      type,
      customerName: inv.customer.fullName,
      invoiceNo: inv.invoiceNo,
      amount: remaining,
      dueDateLabel: formatIndonesianDate(inv.dueDate),
      payUrl: `${env.WEB_URL}/pay/${inv.paymentToken}`,
    });
    await queueWhatsAppNotification({
      customerId: inv.customerId,
      invoiceId: inv.id,
      type,
      phone: inv.customer.phoneWa,
      message,
    });
    sentCount += 1;
  }

  return { sentCount };
}

export async function settleInvoiceAndUnisolate(params: {
  invoiceId: string;
  amount: number;
  method: 'CASH' | 'BANK_TRANSFER' | 'PG_QRIS' | 'PG_VA' | 'PG_EWALLET';
  cashierId?: string;
  gatewayName?: string;
  gatewayRef?: string;
  notes?: string;
  sendWhatsApp?: boolean;
}) {
  // Idempotensi gatewayRef
  if (params.gatewayRef) {
    const duplicate = await prisma.payment.findUnique({
      where: { gatewayRef: params.gatewayRef },
      include: { invoice: { include: { customer: true } } },
    });
    if (duplicate) {
      return { payment: duplicate, invoice: duplicate.invoice, unisolated: false, duplicate: true };
    }
  }

  const invoice = await prisma.invoice.findUniqueOrThrow({
    where: { id: params.invoiceId },
    include: { customer: true },
  });

  if (invoice.status === 'PAID') {
    throw new Error('Invoice ini sudah berstatus LUNAS');
  }

  const randHex = crypto.randomBytes(3).toString('hex').toUpperCase();
  const paymentNo = `PAY-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randHex}`;
  const nextPaidAmount = Number(invoice.paidAmount) + params.amount;
  const totalAmount = Number(invoice.totalAmount);
  const nextStatus = nextPaidAmount >= totalAmount ? 'PAID' : 'PARTIAL';

  const [payment, updatedInvoice] = await prisma.$transaction([
    prisma.payment.create({
      data: {
        paymentNo,
        invoiceId: invoice.id,
        amount: params.amount,
        method: params.method,
        cashierId: params.cashierId,
        gatewayName: params.gatewayName,
        gatewayRef: params.gatewayRef,
        notes: params.notes,
      },
      include: { cashier: { select: { id: true, name: true, role: true } } },
    }),
    prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        paidAmount: nextPaidAmount,
        status: nextStatus,
      },
      include: { customer: { include: { package: true, router: true } } },
    }),
  ]);

  let unisolated = false;
  if (nextStatus === 'PAID') {
    // Cek apakah masih ada tagihan OVERDUE lain milik pelanggan ini
    const otherOverdue = await prisma.invoice.count({
      where: {
        customerId: invoice.customerId,
        id: { not: invoice.id },
        status: 'OVERDUE',
      },
    });

    if (invoice.customer.status === 'ISOLATED' && otherOverdue === 0) {
      const res = await unisolateCustomerOnMikrotik(invoice.customerId);
      unisolated = res.ok;
    }

    if (params.sendWhatsApp !== false) {
      const methodLabels: Record<string, string> = {
        CASH: 'Tunai Kasir',
        BANK_TRANSFER: 'Transfer Bank',
        PG_QRIS: 'QRIS Online',
        PG_VA: 'Virtual Account',
        PG_EWALLET: 'E-Wallet Online',
      };

      const receiptMsg = buildWhatsAppMessage({
        type: 'RECEIPT',
        customerName: invoice.customer.fullName,
        invoiceNo: invoice.invoiceNo,
        amount: params.amount,
        paymentMethodLabel: methodLabels[params.method] || params.method,
      });

      await queueWhatsAppNotification({
        customerId: invoice.customerId,
        invoiceId: invoice.id,
        type: 'RECEIPT',
        phone: invoice.customer.phoneWa,
        message: receiptMsg,
      });
    }
  }

  return { payment, invoice: updatedInvoice, unisolated, duplicate: false };
}

export async function settleBulkInvoices(params: {
  invoiceIds: string[];
  method: 'CASH' | 'BANK_TRANSFER';
  cashierId?: string;
  notes?: string;
  sendWhatsApp?: boolean;
}) {
  const uniqueIds = Array.from(new Set(params.invoiceIds));
  const invoices = await prisma.invoice.findMany({
    where: { id: { in: uniqueIds } },
    include: { customer: { select: { fullName: true, customerCode: true } } },
    orderBy: [{ periodYear: 'asc' }, { periodMonth: 'asc' }],
  });

  let settledCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  let unisolatedCount = 0;
  let totalAmount = 0;
  const results: Array<{
    invoiceId: string;
    invoiceNo: string;
    customerName: string;
    status: 'SETTLED' | 'SKIPPED' | 'FAILED';
    amount?: number;
    paymentNo?: string;
    unisolated?: boolean;
    error?: string;
  }> = [];

  for (const inv of invoices) {
    if (inv.status === 'PAID' || inv.status === 'VOID') {
      skippedCount += 1;
      results.push({
        invoiceId: inv.id,
        invoiceNo: inv.invoiceNo,
        customerName: inv.customer.fullName,
        status: 'SKIPPED',
        error: `Sudah berstatus ${inv.status}`,
      });
      continue;
    }

    const remaining = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
    if (remaining <= 0) {
      skippedCount += 1;
      continue;
    }

    try {
      const settled = await settleInvoiceAndUnisolate({
        invoiceId: inv.id,
        amount: remaining,
        method: params.method,
        cashierId: params.cashierId,
        notes: params.notes || 'Pembayaran massal kasir',
        sendWhatsApp: params.sendWhatsApp ?? true,
      });
      settledCount += 1;
      totalAmount += remaining;
      if (settled.unisolated) unisolatedCount += 1;
      results.push({
        invoiceId: inv.id,
        invoiceNo: inv.invoiceNo,
        customerName: inv.customer.fullName,
        status: 'SETTLED',
        amount: remaining,
        paymentNo: settled.payment.paymentNo,
        unisolated: settled.unisolated,
      });
    } catch (err) {
      failedCount += 1;
      results.push({
        invoiceId: inv.id,
        invoiceNo: inv.invoiceNo,
        customerName: inv.customer.fullName,
        status: 'FAILED',
        error: err instanceof Error ? err.message : 'Gagal memproses pembayaran',
      });
    }
  }

  return {
    totalRequested: uniqueIds.length,
    settledCount,
    skippedCount,
    failedCount,
    unisolatedCount,
    totalAmount,
    results,
  };
}

export async function settleMultiMonthPayment(params: {
  customerId: string;
  startMonth: number;
  startYear: number;
  monthsCount: number;
  method: 'CASH' | 'BANK_TRANSFER';
  discountTotal?: number;
  cashierId?: string;
  notes?: string;
  sendWhatsApp?: boolean;
}) {
  const customer = await prisma.customer.findUniqueOrThrow({
    where: { id: params.customerId },
    include: { package: true, router: true },
  });

  const now = new Date();
  const subtotalPerMonth = Number(customer.package.price);
  const taxPercent = Number(customer.package.taxPercent);
  const taxPerMonth = Math.round((subtotalPerMonth * taxPercent) / 100);
  const totalPerMonth = subtotalPerMonth + taxPerMonth;

  const targetInvoices: Array<{
    id: string;
    invoiceNo: string;
    periodMonth: number;
    periodYear: number;
    remaining: number;
  }> = [];
  const skippedAlreadyPaid: string[] = [];

  for (let i = 0; i < params.monthsCount; i++) {
    const d = new Date(params.startYear, params.startMonth - 1 + i, 1);
    const periodMonth = d.getMonth() + 1;
    const periodYear = d.getFullYear();
    const periodLabel = `${MONTH_NAMES[periodMonth - 1]} ${periodYear}`;

    let inv = await prisma.invoice.findUnique({
      where: {
        customerId_periodMonth_periodYear: {
          customerId: customer.id,
          periodMonth,
          periodYear,
        },
      },
    });

    if (inv && inv.status === 'PAID') {
      skippedAlreadyPaid.push(periodLabel);
      continue;
    }

    if (!inv) {
      const daysInMonth = new Date(periodYear, periodMonth, 0).getDate();
      const dueDay = Math.min(Math.max(1, customer.billingDay), daysInMonth);
      const issueDate = new Date(periodYear, periodMonth - 1, 1);
      const dueDate = new Date(periodYear, periodMonth - 1, dueDay, 0, 0, 0);
      const periodCode = `${periodYear}${String(periodMonth).padStart(2, '0')}`;
      const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
      const invoiceNo = `INV-${periodCode}-${customer.customerCode.replace('CUST-', '')}-${suffix}`;

      inv = await prisma.invoice.create({
        data: {
          invoiceNo,
          customerId: customer.id,
          periodMonth,
          periodYear,
          issueDate,
          dueDate,
          subtotal: subtotalPerMonth,
          discount: 0,
          taxAmount: taxPerMonth,
          totalAmount: totalPerMonth,
          paidAmount: 0,
          status: dueDate < now ? 'OVERDUE' : 'UNPAID',
          paymentToken: crypto.randomBytes(16).toString('hex'),
          notes: `Tagihan multi-bulan (${params.monthsCount} bln) - ${customer.package.name}`,
        },
      });
    }

    const remaining = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
    if (remaining > 0) {
      targetInvoices.push({
        id: inv.id,
        invoiceNo: inv.invoiceNo,
        periodMonth: inv.periodMonth,
        periodYear: inv.periodYear,
        remaining,
      });
    }
  }

  if (targetInvoices.length === 0) {
    throw new Error('Semua periode bulan yang dipilih sudah berstatus LUNAS.');
  }

  // Terapkan potongan diskon total (jika ada) secara berurutan mulai dari invoice terakhir
  let remainingDiscount = Math.max(0, Math.round(params.discountTotal ?? 0));
  if (remainingDiscount > 0) {
    for (let i = targetInvoices.length - 1; i >= 0 && remainingDiscount > 0; i--) {
      const item = targetInvoices[i];
      const invDb = await prisma.invoice.findUniqueOrThrow({ where: { id: item.id } });
      const maxApplicable = Math.max(0, item.remaining);
      const applied = Math.min(maxApplicable, remainingDiscount);
      if (applied > 0) {
        const newDiscount = Number(invDb.discount) + applied;
        const newTotal = Math.max(0, Number(invDb.totalAmount) - applied);
        await prisma.invoice.update({
          where: { id: item.id },
          data: { discount: newDiscount, totalAmount: newTotal },
        });
        item.remaining = Math.max(0, item.remaining - applied);
        remainingDiscount -= applied;
      }
    }
  }

  const firstPeriod = targetInvoices[0];
  const lastPeriod = targetInvoices[targetInvoices.length - 1];
  const periodRangeLabel =
    targetInvoices.length === 1
      ? `${MONTH_NAMES[firstPeriod.periodMonth - 1]} ${firstPeriod.periodYear}`
      : `${MONTH_NAMES[firstPeriod.periodMonth - 1]} ${firstPeriod.periodYear} s/d ${MONTH_NAMES[lastPeriod.periodMonth - 1]} ${lastPeriod.periodYear} (${targetInvoices.length} Bulan)`;

  const batchNote =
    params.notes?.trim() || `Pembayaran masa aktif ${periodRangeLabel}`;

  let totalPaid = 0;
  let unisolated = false;
  let lastPayment: Awaited<ReturnType<typeof settleInvoiceAndUnisolate>>['payment'] | null = null;
  const settledInvoices: Array<{ invoiceNo: string; period: string; amount: number; paymentNo: string }> = [];

  for (const item of targetInvoices) {
    if (item.remaining === 0) {
      // 100% tertutup diskon (mis. promo gratis 1 bulan) -> tandai langsung PAID
      await prisma.invoice.update({
        where: { id: item.id },
        data: { status: 'PAID' },
      });
      settledInvoices.push({
        invoiceNo: item.invoiceNo,
        period: `${MONTH_NAMES[item.periodMonth - 1]} ${item.periodYear}`,
        amount: 0,
        paymentNo: 'PROMO-DISKON',
      });
      continue;
    }

    const res = await settleInvoiceAndUnisolate({
      invoiceId: item.id,
      amount: item.remaining,
      method: params.method,
      cashierId: params.cashierId,
      notes: batchNote,
      sendWhatsApp: false,
    });
    totalPaid += item.remaining;
    lastPayment = res.payment;
    if (res.unisolated) unisolated = true;
    settledInvoices.push({
      invoiceNo: item.invoiceNo,
      period: `${MONTH_NAMES[item.periodMonth - 1]} ${item.periodYear}`,
      amount: item.remaining,
      paymentNo: res.payment.paymentNo,
    });
  }

  // Pastikan status isolir dibuka bila seluruh tunggakan overdue sudah bersih
  if (!unisolated && customer.status === 'ISOLATED') {
    const otherOverdue = await prisma.invoice.count({
      where: { customerId: customer.id, status: 'OVERDUE' },
    });
    if (otherOverdue === 0) {
      const u = await unisolateCustomerOnMikrotik(customer.id);
      unisolated = u.ok;
    }
  }

  // Kirim 1 struk WhatsApp terpadu untuk seluruh masa aktif
  if (params.sendWhatsApp !== false) {
    const methodLabel = params.method === 'CASH' ? 'Tunai Kasir' : 'Transfer Bank';
    const receiptMsg = [
      `*${env.ISP_NAME}*`,
      `*BUKTI PEMBAYARAN MASA AKTIF*`,
      `Terima kasih Bapak/Ibu *${customer.fullName}*, pembayaran multi-bulan telah kami terima:`,
      `• Paket: ${customer.package.name} (${customer.package.bandwidthLabel})`,
      `• Masa Aktif: *${periodRangeLabel}*`,
      `• Total Bayar: *${new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(totalPaid)}*`,
      `• Metode: ${methodLabel}`,
      `• Status Layanan: *AKTIF*`,
      '',
      `Hubungi kami di ${env.ISP_PHONE} jika membutuhkan bantuan.`,
    ].join('\n');

    await queueWhatsAppNotification({
      customerId: customer.id,
      invoiceId: targetInvoices[0].id,
      type: 'RECEIPT',
      phone: customer.phoneWa,
      message: receiptMsg,
    });
  }

  return {
    customer: {
      id: customer.id,
      customerCode: customer.customerCode,
      fullName: customer.fullName,
      packageName: `${customer.package.name} (${customer.package.bandwidthLabel})`,
    },
    periodRangeLabel,
    monthsPaid: targetInvoices.length,
    skippedAlreadyPaid,
    totalPaid,
    discountApplied: Math.max(0, Math.round(params.discountTotal ?? 0)) - remainingDiscount,
    unisolated,
    settledInvoices,
    receipt: {
      isp: {
        name: env.ISP_NAME,
        phone: env.ISP_PHONE,
        address: env.ISP_ADDRESS,
      },
      paymentNo: lastPayment?.paymentNo || `MULTI-${Date.now().toString().slice(-6)}`,
      invoiceNo:
        targetInvoices.length === 1
          ? firstPeriod.invoiceNo
          : `${firstPeriod.invoiceNo} (+${targetInvoices.length - 1} bln)`,
      customerName: customer.fullName,
      customerCode: customer.customerCode,
      packageName: `${customer.package.name} (${customer.package.bandwidthLabel})`,
      periodLabel: periodRangeLabel,
      method: params.method,
      cashierName:
        lastPayment && 'cashier' in lastPayment
          ? lastPayment.cashier?.name
          : undefined,
      amount: totalPaid,
      paidAt: (lastPayment?.paidAt ?? new Date()).toISOString(),
      unisolated,
    },
  };
}
