import crypto from 'crypto';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';
import { isolateCustomerOnMikrotik, unisolateCustomerOnMikrotik } from '../integrations/mikrotik';
import { buildWhatsAppMessage, sendWhatsAppNotification } from '../integrations/whatsapp';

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
    const dueDate = new Date(year, month - 1, dueDay, 23, 59, 59);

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
      await sendWhatsAppNotification({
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

  // 1. Tandai invoice UNPAID yang lewat jatuh tempo menjadi OVERDUE
  await prisma.invoice.updateMany({
    where: {
      status: { in: ['UNPAID', 'PARTIAL'] },
      dueDate: { lt: now },
    },
    data: { status: 'OVERDUE' },
  });

  // 2. Cari pelanggan ACTIVE yang punya invoice OVERDUE melewati graceDays
  const overdueInvoices = await prisma.invoice.findMany({
    where: {
      status: 'OVERDUE',
      customer: { status: 'ACTIVE' },
    },
    include: {
      customer: true,
    },
    orderBy: { dueDate: 'asc' },
  });

  const processedCustomerIds = new Set<string>();
  const isolated: Array<{ customerCode: string; fullName: string; invoiceNo: string; syncOk: boolean }> = [];

  for (const inv of overdueInvoices) {
    if (processedCustomerIds.has(inv.customerId)) continue;
    const graceLimit = new Date(inv.dueDate.getTime() + inv.customer.graceDays * 86400 * 1000);
    if (now <= graceLimit) continue;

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
    await sendWhatsAppNotification({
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
    await sendWhatsAppNotification({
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

  const paymentNo = `PAY-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 8999)}`;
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

    await sendWhatsAppNotification({
      customerId: invoice.customerId,
      invoiceId: invoice.id,
      type: 'RECEIPT',
      phone: invoice.customer.phoneWa,
      message: receiptMsg,
    });
  }

  return { payment, invoice: updatedInvoice, unisolated, duplicate: false };
}
