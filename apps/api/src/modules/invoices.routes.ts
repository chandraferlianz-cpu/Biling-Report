import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';
import { requireAuth, requireRoles } from '../lib/auth';
import {
  formatIndonesianDate,
  generateMonthlyInvoices,
  runAutoIsolirJob,
  sendDueDateReminders,
} from '../jobs/billing-engine';
import {
  buildWhatsAppMessage,
  formatRupiah,
  queueWhatsAppNotification,
  renderWhatsAppTemplate,
  sendWhatsAppNotification,
} from '../integrations/whatsapp';
import { syncPackagePricesFromNames } from '../utils/package-price';
import {
  assertCustomerAllowed,
  assertCustomersAllowed,
  getUserCustomerScope,
} from '../lib/customer-scope';

const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const router = Router();

// Endpoint publik untuk Portal Pembayaran Pelanggan (/pay/[token]) tanpa login
router.get('/public/:token', async (req, res, next) => {
  try {
    const invoice = await prisma.invoice.findUnique({
      where: { paymentToken: req.params.token },
      include: {
        customer: {
          select: {
            customerCode: true,
            fullName: true,
            phoneWa: true,
            address: true,
            status: true,
            package: { select: { name: true, bandwidthLabel: true } },
          },
        },
        payments: {
          orderBy: { paidAt: 'desc' },
          select: {
            paymentNo: true,
            amount: true,
            method: true,
            gatewayName: true,
            paidAt: true,
          },
        },
      },
    });

    if (!invoice) {
      res.status(404).json({ error: 'Tagihan tidak ditemukan atau link tidak valid' });
      return;
    }

    res.json({
      isp: {
        name: env.ISP_NAME,
        phone: env.ISP_PHONE,
        address: env.ISP_ADDRESS,
      },
      gatewayProvider: env.PAYMENT_GATEWAY_PROVIDER,
      invoice,
    });
  } catch (err) {
    next(err);
  }
});

// Semua endpoint di bawah memerlukan autentikasi Admin/Kasir
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const scope = await getUserCustomerScope(req.user?.userId);
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const month = req.query.month ? Number(req.query.month) : undefined;
    const year = req.query.year ? Number(req.query.year) : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const invoices = await prisma.invoice.findMany({
      where: {
        ...(scope.restricted ? { customerId: { in: scope.customerIds ?? [] } } : {}),
        ...(status && status !== 'ALL' ? { status: status as never } : {}),
        ...(month ? { periodMonth: month } : {}),
        ...(year ? { periodYear: year } : {}),
        ...(search
          ? {
              OR: [
                { invoiceNo: { contains: search, mode: 'insensitive' } },
                { customer: { fullName: { contains: search, mode: 'insensitive' } } },
                { customer: { customerCode: { contains: search, mode: 'insensitive' } } },
                { customer: { pppoeUsername: { contains: search, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      include: {
        customer: {
          select: {
            id: true,
            customerCode: true,
            fullName: true,
            phoneWa: true,
            pppoeUsername: true,
            status: true,
            package: { select: { name: true, bandwidthLabel: true } },
            router: { select: { id: true, name: true, areaPop: true } },
          },
        },
        payments: {
          orderBy: { paidAt: 'desc' },
          include: { cashier: { select: { name: true } } },
        },
      },
      orderBy: [{ periodYear: 'desc' }, { periodMonth: 'desc' }, { createdAt: 'desc' }],
    });

    res.json(invoices);
  } catch (err) {
    next(err);
  }
});

const generateSchema = z.object({
  month: z.coerce.number().int().min(1).max(12).optional(),
  year: z.coerce.number().int().min(2024).max(2035).optional(),
  prorateNewCustomers: z.boolean().optional(),
  sendWhatsApp: z.boolean().optional(),
});

router.post('/generate', requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    const body = generateSchema.parse(req.body ?? {});
    const result = await generateMonthlyInvoices(body);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/run-auto-isolir', requireRoles('OWNER', 'ADMIN', 'TECHNICIAN'), async (_req, res, next) => {
  try {
    const result = await runAutoIsolirJob();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/send-reminders', requireRoles('OWNER', 'ADMIN', 'CASHIER'), async (req, res, next) => {
  try {
    const daysBefore = req.body?.daysBefore ? Number(req.body.daysBefore) : 3;
    const result = await sendDueDateReminders(daysBefore);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/sync-package-prices', requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    const updateUnpaidInvoices = req.body?.updateUnpaidInvoices !== false;
    const result = await syncPackagePricesFromNames({ updateUnpaidInvoices });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

const sendWaBatchSchema = z.object({
  invoiceIds: z.array(z.string().uuid()).min(1, 'Pilih minimal 1 pelanggan').max(500),
  template: z.string().trim().min(10, 'Isi pesan minimal 10 karakter').max(2500),
  type: z.enum(['REMINDER', 'OVERDUE', 'ISOLATED']).default('OVERDUE'),
});

router.post('/send-wa-batch', requireRoles('OWNER', 'ADMIN', 'CASHIER'), async (req, res, next) => {
  try {
    const body = sendWaBatchSchema.parse(req.body ?? {});
    const uniqueIds = Array.from(new Set(body.invoiceIds));

    const invoices = await prisma.invoice.findMany({
      where: { id: { in: uniqueIds } },
      include: {
        customer: {
          include: {
            package: { select: { name: true, bandwidthLabel: true } },
          },
        },
      },
      orderBy: [{ dueDate: 'asc' }],
    });

    await assertCustomersAllowed(
      req.user?.userId,
      invoices.map((i) => i.customerId),
    );

    const now = new Date();
    let queuedCount = 0;
    let skippedNoWaCount = 0;
    let skippedPaidCount = 0;

    for (const inv of invoices) {
      if (inv.status === 'PAID' || inv.status === 'VOID') {
        skippedPaidCount += 1;
        continue;
      }

      const remaining = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
      const daysLate = Math.max(0, Math.floor((now.getTime() - inv.dueDate.getTime()) / 86400000));
      const periodLabel = `${MONTH_NAMES_ID[inv.periodMonth - 1] || inv.periodMonth} ${inv.periodYear}`;
      const payUrl = `${env.WEB_URL}/pay/${inv.paymentToken}`;

      const rendered = renderWhatsAppTemplate(body.template, {
        nama: inv.customer.fullName,
        pppoe: inv.customer.pppoeUsername,
        paket: inv.customer.package.name,
        periode: periodLabel,
        no_invoice: inv.invoiceNo,
        nominal: formatRupiah(remaining),
        jatuh_tempo: formatIndonesianDate(inv.dueDate),
        hari_telat: daysLate > 0 ? `${daysLate} hari` : '0 hari',
        link_bayar: payUrl,
        nama_isp: env.ISP_NAME,
        telp_isp: env.ISP_PHONE,
      });

      const q = await queueWhatsAppNotification({
        customerId: inv.customerId,
        invoiceId: inv.id,
        type: body.type,
        phone: inv.customer.phoneWa,
        message: rendered,
      });

      if (q.queued) {
        queuedCount += 1;
      } else {
        skippedNoWaCount += 1;
      }
    }

    const estimatedMinutes = Math.max(1, Math.ceil((queuedCount * 7.5) / 60));
    res.json({
      totalSelected: uniqueIds.length,
      queuedCount,
      skippedNoWaCount,
      skippedPaidCount,
      estimatedMinutes,
      message:
        queuedCount > 0
          ? `${queuedCount} pesan penagihan WA masuk antrean kirim aman (jeda 5–10 detik/pesan, estimasi ~${estimatedMinutes} menit)${skippedNoWaCount > 0 ? `. ${skippedNoWaCount} dilewati karena nomor WA belum valid.` : '.'}`
          : `Tidak ada pesan yang dikirim (${skippedNoWaCount} nomor WA belum diisi/placeholder, ${skippedPaidCount} sudah lunas).`,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/send-wa', requireRoles('OWNER', 'ADMIN', 'CASHIER'), async (req, res, next) => {
  try {
    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: String(req.params.id) },
      include: { customer: true },
    });
    await assertCustomerAllowed(req.user?.userId, invoice.customerId);
    const remaining = Math.max(0, Number(invoice.totalAmount) - Number(invoice.paidAmount));
    const type = invoice.status === 'OVERDUE' ? 'OVERDUE' : 'INVOICE_NEW';
    const periodLabel = `${MONTH_NAMES_ID[invoice.periodMonth - 1] || invoice.periodMonth} ${invoice.periodYear}`;
    const message = buildWhatsAppMessage({
      type,
      customerName: invoice.customer.fullName,
      invoiceNo: invoice.invoiceNo,
      periodLabel,
      amount: remaining,
      dueDateLabel: formatIndonesianDate(invoice.dueDate),
      payUrl: `${env.WEB_URL}/pay/${invoice.paymentToken}`,
    });
    const log = await sendWhatsAppNotification({
      customerId: invoice.customerId,
      invoiceId: invoice.id,
      type,
      phone: invoice.customer.phoneWa,
      message,
    });
    res.json(log);
  } catch (err) {
    next(err);
  }
});

export default router;
