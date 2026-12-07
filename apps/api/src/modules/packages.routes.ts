import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRoles } from '../lib/auth';

const router = Router();
router.use(requireAuth);

const packageSchema = z.object({
  code: z.string().min(2),
  name: z.string().min(2),
  bandwidthLabel: z.string().min(2),
  mikrotikProfile: z.string().min(1),
  price: z.coerce.number().positive(),
  taxPercent: z.coerce.number().min(0).max(100).default(0),
  description: z.string().optional(),
  isActive: z.boolean().optional(),
});

router.get('/', async (_req, res, next) => {
  try {
    const packages = await prisma.package.findMany({
      include: { _count: { select: { customers: true } } },
      orderBy: { price: 'asc' },
    });
    res.json(packages);
  } catch (err) {
    next(err);
  }
});

router.post('/', requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    const body = packageSchema.parse(req.body);
    const created = await prisma.package.create({ data: body });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    const body = packageSchema.partial().parse(req.body);
    const updated = await prisma.package.update({
      where: { id: String(req.params.id) },
      data: body,
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

export default router;
