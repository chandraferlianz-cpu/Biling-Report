import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';
import { requireAuth, requireRoles } from '../lib/auth';
import {
  createPaymentGatewayTransaction,
  verifyWebhookRequest,
} from '../integrations/payment-gateway';
import {
  settleBulkInvoices,
  settleInvoiceAndUnisolate,
  settleMultiMonthPayment,
} from '../jobs/billing-engine';
import {
  assertCustomerAllowed,
  assertCustomersAllowed,
  getUserCustomerScope,
} from '../lib/customer-scope';

const router = Router();

// 1. Membuat transaksi Payment Gateway dari Portal Pelanggan (/pay/[token])
const gatewayCreateSchema = z.object({
  paymentToken: z.string().min(8),
  channel: z.enum(['QRIS', 'BRIVA', 'BCAVA', 'MANDIRIVA', 'OVO', 'DANA']).default('QRIS'),
});

router.post('/gateway/create', async (req, res, next) => {
  try {
    const body = gatewayCreateSchema.parse(req.body);
    const invoice = await prisma.invoice.findUnique({
      where: { paymentToken: body.paymentToken },
      include: { customer: true },
    });

    if (!invoice) {
      res.status(404).json({ error: 'Tagihan tidak ditemukan' });
      return;
    }
    if (invoice.status === 'PAID') {
      res.status(400).json({ error: 'Tagihan ini sudah lunas' });
      return;
    }

    const remaining = Math.max(0, Number(invoice.totalAmount) - Number(invoice.paidAmount));
    const tx = await createPaymentGatewayTransaction({
      invoiceId: invoice.id,
      invoiceNo: invoice.invoiceNo,
      amount: remaining,
      customerName: invoice.customer.fullName,
      customerPhone: invoice.customer.phoneWa,
      channel: body.channel,
      returnUrl: `${env.WEB_URL}/pay/${invoice.paymentToken}`,
    });

    res.json(tx);
  } catch (err) {
    next(err);
  }
});

// 2. Webhook otomatis dari Tripay / Midtrans / Xendit / Simulator
router.post('/webhook/:provider', async (req, res, next) => {
  try {
    const provider = req.params.provider;
    const rawBody = JSON.stringify(req.body ?? {});
    const verified = verifyWebhookRequest(
      provider,
      req.headers as Record<string, string | string[] | undefined>,
      rawBody,
      (req.body ?? {}) as Record<string, unknown>,
    );

    if (verified.status !== 'PAID') {
      res.json({ received: true, ignoredStatus: verified.status });
      return;
    }

    const invoice = await prisma.invoice.findUnique({
      where: { invoiceNo: verified.invoiceNo },
    });
    if (!invoice) {
      res.status(404).json({ error: `Invoice ${verified.invoiceNo} tidak ditemukan` });
      return;
    }

    const amount =
      verified.amount > 0
        ? verified.amount
        : Math.max(0, Number(invoice.totalAmount) - Number(invoice.paidAmount));

    const result = await settleInvoiceAndUnisolate({
      invoiceId: invoice.id,
      amount,
      method: verified.paymentMethod,
      gatewayName: provider.toUpperCase(),
      gatewayRef: verified.gatewayRef,
      notes: `Pembayaran otomatis via ${provider.toUpperCase()}`,
    });

    res.json({
      success: true,
      duplicate: result.duplicate,
      paymentNo: result.payment.paymentNo,
      invoiceStatus: result.invoice.status,
      unisolated: result.unisolated,
    });
  } catch (err) {
    next(err);
  }
});

// 3. Pembayaran Manual Kasir (memerlukan login)
const manualPaymentSchema = z.object({
  invoiceId: z.string().uuid(),
  amount: z.coerce.number().positive(),
  method: z.enum(['CASH', 'BANK_TRANSFER']).default('CASH'),
  notes: z.string().optional(),
});

router.post(
  '/manual',
  requireAuth,
  requireRoles('OWNER', 'ADMIN', 'CASHIER'),
  async (req, res, next) => {
    try {
      const body = manualPaymentSchema.parse(req.body);
      const targetInvoice = await prisma.invoice.findUnique({
        where: { id: body.invoiceId },
        select: { customerId: true },
      });
      if (!targetInvoice) {
        res.status(404).json({ error: 'Invoice tidak ditemukan' });
        return;
      }
      await assertCustomerAllowed(req.user?.userId, targetInvoice.customerId);

      const result = await settleInvoiceAndUnisolate({
        invoiceId: body.invoiceId,
        amount: body.amount,
        method: body.method,
        cashierId: req.user?.userId,
        notes: body.notes,
      });

      res.status(201).json({
        ...result,
        isp: {
          name: env.ISP_NAME,
          phone: env.ISP_PHONE,
          address: env.ISP_ADDRESS,
        },
      });
    } catch (err) {
      next(err);
    }
  },
);

// 4. Pembayaran Massal (Bulk Payment banyak invoice sekaligus)
const bulkPaymentSchema = z.object({
  invoiceIds: z.array(z.string().uuid()).min(1).max(500),
  method: z.enum(['CASH', 'BANK_TRANSFER']).default('CASH'),
  notes: z.string().optional(),
  sendWhatsApp: z.boolean().default(true),
});

router.post(
  '/bulk',
  requireAuth,
  requireRoles('OWNER', 'ADMIN', 'CASHIER'),
  async (req, res, next) => {
    try {
      const body = bulkPaymentSchema.parse(req.body);
      const targetInvoices = await prisma.invoice.findMany({
        where: { id: { in: body.invoiceIds } },
        select: { customerId: true },
      });
      await assertCustomersAllowed(
        req.user?.userId,
        targetInvoices.map((i) => i.customerId),
      );

      const result = await settleBulkInvoices({
        invoiceIds: body.invoiceIds,
        method: body.method,
        cashierId: req.user?.userId,
        notes: body.notes,
        sendWhatsApp: body.sendWhatsApp,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

// 5. Pembayaran Multi-Bulan / Masa Aktif (1 pelanggan bayar 1-24 bulan sekaligus)
const multiMonthSchema = z.object({
  customerId: z.string().uuid(),
  startMonth: z.coerce.number().int().min(1).max(12),
  startYear: z.coerce.number().int().min(2024).max(2035),
  monthsCount: z.coerce.number().int().min(1).max(24),
  method: z.enum(['CASH', 'BANK_TRANSFER']).default('CASH'),
  discountTotal: z.coerce.number().min(0).default(0),
  notes: z.string().optional(),
  sendWhatsApp: z.boolean().default(true),
});

router.post(
  '/multi-month',
  requireAuth,
  requireRoles('OWNER', 'ADMIN', 'CASHIER'),
  async (req, res, next) => {
    try {
      const body = multiMonthSchema.parse(req.body);
      await assertCustomerAllowed(req.user?.userId, body.customerId);

      const result = await settleMultiMonthPayment({
        customerId: body.customerId,
        startMonth: body.startMonth,
        startYear: body.startYear,
        monthsCount: body.monthsCount,
        method: body.method,
        discountTotal: body.discountTotal,
        cashierId: req.user?.userId,
        notes: body.notes,
        sendWhatsApp: body.sendWhatsApp,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  },
);

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const scope = await getUserCustomerScope(req.user?.userId);
    const payments = await prisma.payment.findMany({
      where: scope.restricted
        ? {
            OR: [
              { cashierId: req.user?.userId },
              { invoice: { customerId: { in: scope.customerIds ?? [] } } },
            ],
          }
        : undefined,
      include: {
        invoice: {
          select: {
            invoiceNo: true,
            periodMonth: true,
            periodYear: true,
            customer: { select: { customerCode: true, fullName: true, pppoeUsername: true } },
          },
        },
        cashier: { select: { id: true, name: true, role: true } },
      },
      orderBy: { paidAt: 'desc' },
      take: 200,
    });
    res.json(payments);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/receipt', requireAuth, async (req, res, next) => {
  try {
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: String(req.params.id) },
      include: {
        cashier: { select: { name: true } },
        invoice: {
          include: {
            customer: {
              include: { package: true, router: true },
            },
          },
        },
      },
    });
    res.json({
      isp: {
        name: env.ISP_NAME,
        phone: env.ISP_PHONE,
        address: env.ISP_ADDRESS,
      },
      payment,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
