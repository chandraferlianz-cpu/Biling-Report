import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRoles } from '../lib/auth';
import {
  isolateCustomerOnMikrotik,
  syncCustomerToMikrotik,
  unisolateCustomerOnMikrotik,
} from '../integrations/mikrotik';

const router = Router();
router.use(requireAuth);

const expenseSchema = z.object({
  expenseDate: z.string(),
  category: z.enum(['BANDWIDTH', 'ELECTRICITY', 'SALARY', 'EQUIPMENT', 'MAINTENANCE', 'OTHER']),
  description: z.string().min(2),
  amount: z.coerce.number().positive(),
});

router.get('/expenses', async (req, res, next) => {
  try {
    const month = req.query.month ? Number(req.query.month) : undefined;
    const year = req.query.year ? Number(req.query.year) : undefined;

    const where =
      month && year
        ? {
            expenseDate: {
              gte: new Date(year, month - 1, 1),
              lt: new Date(year, month, 1),
            },
          }
        : {};

    const expenses = await prisma.expense.findMany({
      where,
      include: { createdBy: { select: { name: true } } },
      orderBy: { expenseDate: 'desc' },
    });
    res.json(expenses);
  } catch (err) {
    next(err);
  }
});

router.post('/expenses', requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    const body = expenseSchema.parse(req.body);
    const created = await prisma.expense.create({
      data: {
        expenseDate: new Date(body.expenseDate),
        category: body.category,
        description: body.description,
        amount: body.amount,
        createdById: req.user!.userId,
      },
      include: { createdBy: { select: { name: true } } },
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

router.delete('/expenses/:id', requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    await prisma.expense.delete({ where: { id: String(req.params.id) } });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

// Log sinkronisasi MikroTik + tombol Retry
router.get('/sync-logs', async (req, res, next) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const logs = await prisma.mikrotikSyncLog.findMany({
      where: status && status !== 'ALL' ? { status: status as never } : {},
      include: {
        router: { select: { name: true, areaPop: true } },
        customer: { select: { customerCode: true, fullName: true, pppoeUsername: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 150,
    });
    res.json(logs);
  } catch (err) {
    next(err);
  }
});

router.post('/sync-logs/:id/retry', requireRoles('OWNER', 'ADMIN', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const log = await prisma.mikrotikSyncLog.findUniqueOrThrow({ where: { id: String(req.params.id) } });
    if (!log.customerId) {
      res.status(400).json({ error: 'Log ini tidak terkait dengan pelanggan tertentu' });
      return;
    }

    let result;
    if (log.action === 'ISOLATE') {
      result = await isolateCustomerOnMikrotik(log.customerId);
    } else if (log.action === 'UNISOLATE') {
      result = await unisolateCustomerOnMikrotik(log.customerId);
    } else {
      result = await syncCustomerToMikrotik(log.customerId, 'UPDATE_SECRET');
    }

    await prisma.mikrotikSyncLog.update({
      where: { id: log.id },
      data: { retryCount: { increment: 1 } },
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Log Notifikasi WhatsApp
router.get('/notifications', async (_req, res, next) => {
  try {
    const logs = await prisma.notificationLog.findMany({
      include: {
        customer: { select: { customerCode: true, fullName: true } },
        invoice: { select: { invoiceNo: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 150,
    });
    res.json(logs);
  } catch (err) {
    next(err);
  }
});

export default router;
