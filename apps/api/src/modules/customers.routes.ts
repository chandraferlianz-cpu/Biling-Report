import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRoles } from '../lib/auth';
import {
  isolateCustomerOnMikrotik,
  syncCustomerToMikrotik,
  unisolateCustomerOnMikrotik,
} from '../integrations/mikrotik';
import { enqueueMikrotikRetry } from '../jobs/queue';

const router = Router();
router.use(requireAuth);

const createCustomerSchema = z.object({
  fullName: z.string().trim().min(1),
  nik: z.string().trim().max(32).optional().nullable(),
  phoneWa: z.string().trim().min(1),
  address: z.string().trim().min(1),
  odpInfo: z.string().trim().optional().nullable(),
  routerId: z.string().uuid(),
  packageId: z.string().uuid(),
  pppoeUsername: z.string().trim().min(1),
  pppoePassword: z.string().min(1),
  billingDay: z.coerce.number().int().min(1).max(28).default(10),
  graceDays: z.coerce.number().int().min(0).max(30).default(3),
  syncToMikrotik: z.boolean().default(true),
});

const updateCustomerSchema = createCustomerSchema.partial().extend({
  status: z.enum(['ACTIVE', 'ISOLATED', 'SUSPENDED', 'TERMINATED']).optional(),
});

async function getNextCustomerCode(): Promise<string> {
  const rows = await prisma.customer.findMany({ select: { customerCode: true } });
  let maxSeq = 0;
  for (const r of rows) {
    const m = /(\d+)$/.exec(r.customerCode);
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
  }
  return `CUST-${String(maxSeq + 1).padStart(4, '0')}`;
}

router.get('/', async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const routerId = typeof req.query.routerId === 'string' ? req.query.routerId : '';

    const customers = await prisma.customer.findMany({
      where: {
        ...(status && status !== 'ALL' ? { status: status as never } : {}),
        ...(routerId && routerId !== 'ALL' ? { routerId } : {}),
        ...(search
          ? {
              OR: [
                { fullName: { contains: search, mode: 'insensitive' } },
                { nik: { contains: search, mode: 'insensitive' } },
                { customerCode: { contains: search, mode: 'insensitive' } },
                { pppoeUsername: { contains: search, mode: 'insensitive' } },
                { phoneWa: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        router: { select: { id: true, name: true, areaPop: true, protocol: true } },
        package: { select: { id: true, name: true, bandwidthLabel: true, price: true, mikrotikProfile: true } },
        _count: {
          select: {
            invoices: { where: { status: { in: ['UNPAID', 'OVERDUE', 'PARTIAL'] } } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(customers);
  } catch (err) {
    next(err);
  }
});

router.post('/', requireRoles('OWNER', 'ADMIN', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const body = createCustomerSchema.parse(req.body);
    const customerCode = await getNextCustomerCode();

    const created = await prisma.customer.create({
      data: {
        customerCode,
        fullName: body.fullName,
        nik: body.nik ? body.nik.trim() : null,
        phoneWa: body.phoneWa,
        address: body.address,
        odpInfo: body.odpInfo ? body.odpInfo.trim() : null,
        routerId: body.routerId,
        packageId: body.packageId,
        pppoeUsername: body.pppoeUsername,
        pppoePassword: body.pppoePassword,
        billingDay: body.billingDay,
        graceDays: body.graceDays,
      },
      include: { router: true, package: true },
    });

    let mikrotikSync = null;
    if (body.syncToMikrotik) {
      mikrotikSync = await syncCustomerToMikrotik(created.id, 'CREATE_SECRET');
      if (!mikrotikSync.ok) {
        await enqueueMikrotikRetry(created.id, 'SYNC');
      }
    }

    res.status(201).json({ customer: created, mikrotikSync });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', requireRoles('OWNER', 'ADMIN', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const body = updateCustomerSchema.parse(req.body);
    const { syncToMikrotik = true, ...rawUpdate } = body;
    const updateData = {
      ...rawUpdate,
      ...(rawUpdate.nik !== undefined ? { nik: rawUpdate.nik ? rawUpdate.nik.trim() : null } : {}),
      ...(rawUpdate.odpInfo !== undefined ? { odpInfo: rawUpdate.odpInfo ? rawUpdate.odpInfo.trim() : null } : {}),
    };

    const updated = await prisma.customer.update({
      where: { id },
      data: updateData,
      include: { router: true, package: true },
    });

    let mikrotikSync = null;
    if (syncToMikrotik) {
      mikrotikSync = await syncCustomerToMikrotik(updated.id, 'UPDATE_SECRET');
      if (!mikrotikSync.ok) {
        await enqueueMikrotikRetry(updated.id, 'SYNC');
      }
    }

    res.json({ customer: updated, mikrotikSync });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/isolate', requireRoles('OWNER', 'ADMIN', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const result = await isolateCustomerOnMikrotik(id);
    if (!result.ok) {
      await enqueueMikrotikRetry(id, 'ISOLATE');
      res.status(502).json(result);
      return;
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/unisolate', requireRoles('OWNER', 'ADMIN', 'CASHIER', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const result = await unisolateCustomerOnMikrotik(id);
    if (!result.ok) {
      await enqueueMikrotikRetry(id, 'UNISOLATE');
      res.status(502).json(result);
      return;
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/sync', requireRoles('OWNER', 'ADMIN', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const result = await syncCustomerToMikrotik(id, 'UPDATE_SECRET');
    res.status(result.ok ? 200 : 502).json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
