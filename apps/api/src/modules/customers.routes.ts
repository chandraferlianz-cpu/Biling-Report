import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRoles } from '../lib/auth';
import {
  deleteCustomerSecretOnMikrotik,
  isolateCustomerOnMikrotik,
  syncCustomerToMikrotik,
  unisolateCustomerOnMikrotik,
} from '../integrations/mikrotik';
import { enqueueMikrotikRetry } from '../jobs/queue';
import { assertCustomerAllowed, getUserCustomerScope } from '../lib/customer-scope';
import {
  cleanAddress,
  cleanIndonesianPhone,
  matchExcelContactsToMikrotik,
  parseExcelContacts,
} from '../utils/excel-contact-import';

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
  billingDay: z.coerce.number().int().min(1).max(28).default(20),
  graceDays: z.coerce.number().int().min(0).max(30).default(0),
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
    const scope = await getUserCustomerScope(req.user?.userId);
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const routerId = typeof req.query.routerId === 'string' ? req.query.routerId : '';

    const customers = await prisma.customer.findMany({
      where: {
        ...(scope.restricted ? { id: { in: scope.customerIds ?? [] } } : {}),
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

const importContactsPreviewSchema = z.object({
  fileBase64: z.string().min(20, 'File Excel tidak valid atau kosong'),
});

const importContactsApplySchema = z.object({
  updates: z
    .array(
      z.object({
        customerId: z.string().uuid(),
        phoneWa: z.string().trim().optional().nullable(),
        address: z.string().trim().optional().nullable(),
      }),
    )
    .min(1, 'Pilih minimal 1 pelanggan untuk diperbarui')
    .max(1000),
});

router.post(
  '/import-contacts/preview',
  requireRoles('OWNER', 'ADMIN'),
  async (req, res, next) => {
    try {
      const body = importContactsPreviewSchema.parse(req.body);
      const rawBase64 = body.fileBase64.includes(',')
        ? body.fileBase64.slice(body.fileBase64.indexOf(',') + 1)
        : body.fileBase64;
      const buffer = Buffer.from(rawBase64.trim(), 'base64');

      if (buffer.length < 100) {
        res.status(400).json({ error: 'File Excel tidak valid atau rusak.' });
        return;
      }
      if (buffer.length > 4 * 1024 * 1024) {
        res.status(400).json({ error: 'Ukuran file maksimal 4 MB.' });
        return;
      }

      const { sheetName, rows } = await parseExcelContacts(buffer);

      const dbCustomers = await prisma.customer.findMany({
        where: { status: { not: 'TERMINATED' } },
        select: {
          id: true,
          customerCode: true,
          fullName: true,
          pppoeUsername: true,
          phoneWa: true,
          address: true,
          status: true,
          router: { select: { name: true, areaPop: true } },
        },
      });

      const preview = matchExcelContactsToMikrotik(
        sheetName,
        rows,
        dbCustomers.map((c) => ({
          id: c.id,
          customerCode: c.customerCode,
          fullName: c.fullName,
          pppoeUsername: c.pppoeUsername,
          phoneWa: c.phoneWa,
          address: c.address,
          status: c.status,
          routerName: c.router.name,
          areaPop: c.router.areaPop,
        })),
      );

      res.json(preview);
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  '/import-contacts/apply',
  requireRoles('OWNER', 'ADMIN'),
  async (req, res, next) => {
    try {
      const body = importContactsApplySchema.parse(req.body);

      const result = await prisma.$transaction(async (tx) => {
        const requestedIds = body.updates.map((u) => u.customerId);
        const existingRows = await tx.customer.findMany({
          where: {
            id: { in: requestedIds },
            status: { not: 'TERMINATED' },
          },
          select: { id: true, phoneWa: true, address: true },
        });
        const existingMap = new Map(existingRows.map((r) => [r.id, r]));

        let updatedCount = 0;
        let skippedCount = 0;

        for (const item of body.updates) {
          const current = existingMap.get(item.customerId);
          if (!current) {
            skippedCount += 1;
            continue;
          }

          const data: { phoneWa?: string; address?: string } = {};

          if (item.phoneWa) {
            const { phone } = cleanIndonesianPhone(item.phoneWa);
            if (phone && phone !== current.phoneWa) {
              data.phoneWa = phone;
            }
          }

          if (item.address) {
            const cleanedAddr = cleanAddress(item.address);
            if (cleanedAddr && cleanedAddr !== current.address) {
              data.address = cleanedAddr;
            }
          }

          if (Object.keys(data).length === 0) {
            skippedCount += 1;
            continue;
          }

          await tx.customer.update({
            where: { id: current.id },
            data,
          });
          updatedCount += 1;
        }

        return { updatedCount, skippedCount };
      });

      res.json({
        message: `Berhasil memperbarui No. WA & Alamat untuk ${result.updatedCount} pelanggan PPPoE MikroTik.`,
        ...result,
      });
    } catch (err) {
      next(err);
    }
  },
);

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
    await assertCustomerAllowed(req.user?.userId, id);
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

router.delete('/:id', requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const deleteFromMikrotik =
      req.query.deleteFromMikrotik === 'true' || req.query.deleteFromMikrotik === '1';

    const existing = await prisma.customer.findUnique({
      where: { id },
      include: { router: true },
    });

    if (!existing) {
      res.status(404).json({ error: 'Pelanggan tidak ditemukan' });
      return;
    }

    let mikrotikDelete: { ok: boolean; deleted: boolean; kickedSessions?: number; error?: string } | null = null;
    if (deleteFromMikrotik) {
      mikrotikDelete = await deleteCustomerSecretOnMikrotik(existing);
    }

    const deletedCounts = await prisma.$transaction(async (tx) => {
      const invRows = await tx.invoice.findMany({
        where: { customerId: id },
        select: { id: true },
      });
      const invoiceIds = invRows.map((row) => row.id);

      const notifDeleted = await tx.notificationLog.deleteMany({
        where: {
          OR: [
            { customerId: id },
            ...(invoiceIds.length > 0 ? [{ invoiceId: { in: invoiceIds } }] : []),
          ],
        },
      });

      await tx.mikrotikSyncLog.updateMany({
        where: { customerId: id },
        data: { customerId: null },
      });

      const paymentDeleted =
        invoiceIds.length > 0
          ? await tx.payment.deleteMany({ where: { invoiceId: { in: invoiceIds } } })
          : { count: 0 };

      const invoiceDeleted = await tx.invoice.deleteMany({
        where: { customerId: id },
      });

      await tx.customer.delete({ where: { id } });

      return {
        invoices: invoiceDeleted.count,
        payments: paymentDeleted.count,
        notifications: notifDeleted.count,
      };
    });

    res.json({
      deleted: true,
      customer: {
        id: existing.id,
        customerCode: existing.customerCode,
        fullName: existing.fullName,
        pppoeUsername: existing.pppoeUsername,
      },
      deletedCounts,
      mikrotikDelete,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
