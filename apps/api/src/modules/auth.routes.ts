import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRoles, signToken } from '../lib/auth';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(4),
});

router.post('/login', async (req, res, next) => {
  try {
    const body = loginSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { email: body.email.toLowerCase() } });
    if (!user || !user.isActive) {
      res.status(401).json({ error: 'Email atau password salah' });
      return;
    }

    const valid = await bcrypt.compare(body.password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Email atau password salah' });
      return;
    }

    const token = signToken({
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    });

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        restrictToAssignedCustomers: user.restrictToAssignedCustomers,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        restrictToAssignedCustomers: true,
        createdAt: true,
        _count: { select: { assignedCustomers: true } },
      },
    });
    if (!user || !user.isActive) {
      res.status(401).json({ error: 'Akun tidak aktif atau tidak ditemukan' });
      return;
    }
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Password lama wajib diisi'),
  newPassword: z.string().min(6, 'Password baru minimal 6 karakter'),
});

router.post('/change-password', requireAuth, async (req, res, next) => {
  try {
    const body = changePasswordSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { id: req.user!.userId } });
    if (!user || !user.isActive) {
      res.status(404).json({ error: 'Akun tidak ditemukan' });
      return;
    }

    const valid = await bcrypt.compare(body.currentPassword, user.passwordHash);
    if (!valid) {
      res.status(400).json({ error: 'Password saat ini salah' });
      return;
    }

    if (body.currentPassword === body.newPassword) {
      res.status(400).json({ error: 'Password baru tidak boleh sama dengan password saat ini' });
      return;
    }

    const passwordHash = await bcrypt.hash(body.newPassword, 10);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    res.json({ message: 'Password Anda berhasil diperbarui' });
  } catch (err) {
    next(err);
  }
});

router.get('/users', requireAuth, requireRoles('OWNER', 'ADMIN'), async (_req, res, next) => {
  try {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        restrictToAssignedCustomers: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            payments: true,
            expenses: true,
            assignedCustomers: true,
          },
        },
      },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }],
    });
    res.json(users);
  } catch (err) {
    next(err);
  }
});

const createUserSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter'),
  email: z.string().trim().email('Format email tidak valid'),
  password: z.string().min(6, 'Password minimal 6 karakter'),
  role: z.enum(['OWNER', 'ADMIN', 'CASHIER', 'TECHNICIAN']),
  restrictToAssignedCustomers: z.boolean().optional(),
});

router.post('/users', requireAuth, requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    const body = createUserSchema.parse(req.body);
    if (body.role === 'OWNER' && req.user!.role !== 'OWNER') {
      res.status(403).json({ error: 'Hanya OWNER yang dapat membuat akun dengan role OWNER' });
      return;
    }

    const email = body.email.toLowerCase();
    const dup = await prisma.user.findUnique({ where: { email } });
    if (dup) {
      res.status(409).json({ error: `Email ${email} sudah terdaftar` });
      return;
    }

    const restrictFlag =
      body.role === 'OWNER' || body.role === 'ADMIN'
        ? false
        : Boolean(body.restrictToAssignedCustomers);

    const passwordHash = await bcrypt.hash(body.password, 10);
    const user = await prisma.user.create({
      data: {
        name: body.name,
        email,
        passwordHash,
        role: body.role,
        restrictToAssignedCustomers: restrictFlag,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        restrictToAssignedCustomers: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { payments: true, expenses: true, assignedCustomers: true } },
      },
    });
    res.status(201).json(user);
  } catch (err) {
    next(err);
  }
});

const updateUserSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').optional(),
  email: z.string().trim().email('Format email tidak valid').optional(),
  role: z.enum(['OWNER', 'ADMIN', 'CASHIER', 'TECHNICIAN']).optional(),
  isActive: z.boolean().optional(),
  restrictToAssignedCustomers: z.boolean().optional(),
});

router.patch('/users/:id', requireAuth, requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const body = updateUserSchema.parse(req.body);

    const target = await prisma.user.findUnique({ where: { id } });
    if (!target) {
      res.status(404).json({ error: 'User tidak ditemukan' });
      return;
    }

    if (req.user!.role !== 'OWNER' && (target.role === 'OWNER' || body.role === 'OWNER')) {
      res.status(403).json({ error: 'Hanya OWNER yang dapat mengelola akun dengan role OWNER' });
      return;
    }

    if (id === req.user!.userId && body.isActive === false) {
      res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun Anda sendiri' });
      return;
    }

    const removingOwnerPrivilege =
      target.role === 'OWNER' &&
      target.isActive &&
      ((body.role !== undefined && body.role !== 'OWNER') || body.isActive === false);

    if (removingOwnerPrivilege) {
      const activeOwnerCount = await prisma.user.count({
        where: { role: 'OWNER', isActive: true },
      });
      if (activeOwnerCount <= 1) {
        res.status(400).json({ error: 'Harus tersisa minimal 1 akun OWNER yang aktif' });
        return;
      }
    }

    const nextEmail = body.email ? body.email.toLowerCase() : undefined;
    if (nextEmail && nextEmail !== target.email) {
      const dup = await prisma.user.findUnique({ where: { email: nextEmail } });
      if (dup) {
        res.status(409).json({ error: `Email ${nextEmail} sudah dipakai user lain` });
        return;
      }
    }

    const effectiveRole = body.role ?? target.role;
    const nextRestrict =
      effectiveRole === 'OWNER' || effectiveRole === 'ADMIN'
        ? false
        : body.restrictToAssignedCustomers !== undefined
          ? body.restrictToAssignedCustomers
          : target.restrictToAssignedCustomers;

    const updated = await prisma.$transaction(async (tx) => {
      if (!nextRestrict) {
        await tx.userCustomerAccess.deleteMany({ where: { userId: id } });
      }
      return tx.user.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(nextEmail !== undefined ? { email: nextEmail } : {}),
          ...(body.role !== undefined ? { role: body.role } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          restrictToAssignedCustomers: nextRestrict,
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          isActive: true,
          restrictToAssignedCustomers: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { payments: true, expenses: true, assignedCustomers: true } },
        },
      });
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// Daftar pelanggan yang diizinkan untuk user (Profil Kasir Lapangan / Kolektor)
router.get('/users/:id/customers', requireAuth, requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const target = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        restrictToAssignedCustomers: true,
      },
    });
    if (!target) {
      res.status(404).json({ error: 'User tidak ditemukan' });
      return;
    }

    const [assignedRows, allCustomers] = await Promise.all([
      prisma.userCustomerAccess.findMany({
        where: { userId: id },
        select: { customerId: true },
      }),
      prisma.customer.findMany({
        select: {
          id: true,
          customerCode: true,
          fullName: true,
          pppoeUsername: true,
          address: true,
          status: true,
          router: { select: { id: true, name: true, areaPop: true } },
          package: { select: { name: true, price: true } },
          assignedUsers: {
            select: {
              user: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: [{ fullName: 'asc' }],
      }),
    ]);

    res.json({
      user: target,
      assignedCustomerIds: assignedRows.map((r) => r.customerId),
      customers: allCustomers.map((c) => ({
        id: c.id,
        customerCode: c.customerCode,
        fullName: c.fullName,
        pppoeUsername: c.pppoeUsername,
        address: c.address,
        status: c.status,
        router: c.router,
        package: c.package,
        assignedTo: c.assignedUsers.map((au) => au.user),
      })),
    });
  } catch (err) {
    next(err);
  }
});

const assignCustomersSchema = z.object({
  customerIds: z.array(z.string().uuid()),
  restrictToAssignedCustomers: z.boolean().optional(),
});

router.put('/users/:id/customers', requireAuth, requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const body = assignCustomersSchema.parse(req.body);
    const target = await prisma.user.findUnique({ where: { id } });
    if (!target) {
      res.status(404).json({ error: 'User tidak ditemukan' });
      return;
    }
    if (target.role === 'OWNER' || target.role === 'ADMIN') {
      res.status(400).json({
        error: 'Role OWNER/ADMIN selalu memiliki akses penuh. Ubah role ke CASHIER terlebih dahulu untuk membatasi klien.',
      });
      return;
    }

    const uniqueIds = Array.from(new Set(body.customerIds));
    const restrictFlag =
      body.restrictToAssignedCustomers !== undefined
        ? body.restrictToAssignedCustomers
        : true;

    await prisma.$transaction(async (tx) => {
      await tx.userCustomerAccess.deleteMany({ where: { userId: id } });
      if (uniqueIds.length > 0) {
        await tx.userCustomerAccess.createMany({
          data: uniqueIds.map((customerId) => ({ userId: id, customerId })),
          skipDuplicates: true,
        });
      }
      await tx.user.update({
        where: { id },
        data: { restrictToAssignedCustomers: restrictFlag },
      });
    });

    res.json({
      message: `Penugasan ${uniqueIds.length} pelanggan untuk ${target.name} berhasil disimpan`,
      assignedCount: uniqueIds.length,
      restrictToAssignedCustomers: restrictFlag,
    });
  } catch (err) {
    next(err);
  }
});

const resetPasswordSchema = z.object({
  newPassword: z.string().min(6, 'Password baru minimal 6 karakter'),
});

router.post(
  '/users/:id/reset-password',
  requireAuth,
  requireRoles('OWNER', 'ADMIN'),
  async (req, res, next) => {
    try {
      const id = String(req.params.id);
      const body = resetPasswordSchema.parse(req.body);

      const target = await prisma.user.findUnique({ where: { id } });
      if (!target) {
        res.status(404).json({ error: 'User tidak ditemukan' });
        return;
      }

      if (target.role === 'OWNER' && req.user!.role !== 'OWNER') {
        res.status(403).json({ error: 'Hanya OWNER yang dapat mereset password akun OWNER' });
        return;
      }

      const passwordHash = await bcrypt.hash(body.newPassword, 10);
      await prisma.user.update({
        where: { id },
        data: { passwordHash },
      });

      res.json({ message: `Password untuk ${target.name} (${target.email}) berhasil direset` });
    } catch (err) {
      next(err);
    }
  },
);

router.delete('/users/:id', requireAuth, requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (id === req.user!.userId) {
      res.status(400).json({ error: 'Anda tidak dapat menghapus akun Anda sendiri' });
      return;
    }

    const target = await prisma.user.findUnique({
      where: { id },
      include: { _count: { select: { payments: true, expenses: true } } },
    });

    if (!target) {
      res.status(404).json({ error: 'User tidak ditemukan' });
      return;
    }

    if (target.role === 'OWNER' && req.user!.role !== 'OWNER') {
      res.status(403).json({ error: 'Hanya OWNER yang dapat menghapus akun OWNER' });
      return;
    }

    if (target.role === 'OWNER' && target.isActive) {
      const activeOwnerCount = await prisma.user.count({
        where: { role: 'OWNER', isActive: true },
      });
      if (activeOwnerCount <= 1) {
        res.status(400).json({ error: 'Tidak dapat menghapus akun OWNER aktif terakhir' });
        return;
      }
    }

    const totalTx = target._count.payments + target._count.expenses;
    if (totalTx > 0) {
      res.status(400).json({
        error: `User ini memiliki ${totalTx} riwayat transaksi pembayaran/pengeluaran. Silakan nonaktifkan akun saja agar audit laporan keuangan tetap utuh.`,
      });
      return;
    }

    await prisma.user.delete({ where: { id } });
    res.json({
      deleted: true,
      user: { id: target.id, name: target.name, email: target.email },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
