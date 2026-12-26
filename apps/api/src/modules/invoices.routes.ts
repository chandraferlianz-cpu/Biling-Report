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
import { buildWhatsAppMessage, sendWhatsAppNotification } from '../integrations/whatsapp';
import { syncPackagePricesFromNames } from '../utils/package-price';
import { assertCustomerAllowed, getUserCustomerScope } from '../lib/customer-scope';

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

router.post('/:id/send-wa', requireRoles('OWNER', 'ADMIN', 'CASHIER'), async (req, res, next) => {
  try {
    const invoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: String(req.params.id) },
      include: { customer: true },
    });
    await assertCustomerAllowed(req.user?.userId, invoice.customerId);
    const remaining = Math.max(0, Number(invoice.totalAmount) - Number(invoice.paidAmount));
    const type = invoice.status === 'OVERDUE' ? 'OVERDUE' : 'REMINDER';
    const message = buildWhatsAppMessage({
      type,
      customerName: invoice.customer.fullName,
      invoiceNo: invoice.invoiceNo,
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
