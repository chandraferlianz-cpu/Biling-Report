import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { encryptSecret } from '../lib/crypto';
import { requireAuth, requireRoles } from '../lib/auth';
import {
  createMikrotikAdapter,
  importSecretsFromMikrotik,
  pullSyncAllRouters,
  pullSyncSecretsFromMikrotik,
  testRouterConnection,
} from '../integrations/mikrotik';
import {
  BandwidthRange,
  getBandwidthTrend,
  listAllRouterInterfaces,
} from '../jobs/bandwidth-monitor';

const router = Router();
router.use(requireAuth);

const createRouterSchema = z.object({
  name: z.string().min(2),
  areaPop: z.string().min(2),
  host: z.string().min(1),
  port: z.coerce.number().int().min(1).max(65535).default(443),
  protocol: z.enum(['REST_HTTPS', 'REST_HTTP', 'API_TCP', 'SIMULATOR']).default('REST_HTTPS'),
  username: z.string().min(1),
  password: z.string().min(1),
  isolirProfile: z.string().default('ISOLIR'),
  isolirMode: z.enum(['CHANGE_PROFILE', 'DISABLE_SECRET']).default('CHANGE_PROFILE'),
});

const updateRouterSchema = createRouterSchema.partial().extend({
  isActive: z.boolean().optional(),
});

router.get('/', async (_req, res, next) => {
  try {
    const routers = await prisma.router.findMany({
      include: {
        _count: { select: { customers: true, syncLogs: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    res.json(
      routers.map(({ passwordEncrypted: _p, ...r }) => r),
    );
  } catch (err) {
    next(err);
  }
});

interface LiveSessionInfo {
  online: true;
  routerId: string;
  routerName: string;
  address: string;
  uptime: string;
  callerId?: string;
  isIsolirPool: boolean;
}

interface LiveSessionsResponse {
  fetchedAt: string;
  totalOnline: number;
  routers: Array<{
    routerId: string;
    routerName: string;
    reachable: boolean;
    activeCount: number;
    error?: string;
  }>;
  sessionsByKey: Record<string, LiveSessionInfo>;
  sessionsByUsername: Record<string, LiveSessionInfo>;
}

let liveSessionsCache: { expiresAt: number; data: LiveSessionsResponse } | null = null;

// Status live PPPoE dari semua router MikroTik aktif (cache 10 detik, ?fresh=1 untuk tarik langsung)
router.get('/live-sessions', async (req, res, next) => {
  try {
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const now = Date.now();
    if (!forceFresh && liveSessionsCache && liveSessionsCache.expiresAt > now) {
      res.json(liveSessionsCache.data);
      return;
    }

    const activeRouters = await prisma.router.findMany({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
    });

    const sessionsByKey: Record<string, LiveSessionInfo> = {};
    const sessionsByUsername: Record<string, LiveSessionInfo> = {};
    let totalOnline = 0;

    const routerResults = await Promise.all(
      activeRouters.map(async (r) => {
        try {
          const adapter = createMikrotikAdapter(r);
          const sessions = await adapter.listActiveSessions();
          for (const s of sessions) {
            if (!s.name) continue;
            const info: LiveSessionInfo = {
              online: true,
              routerId: r.id,
              routerName: r.name,
              address: s.address || '-',
              uptime: s.uptime || '-',
              callerId: s.callerId,
              isIsolirPool: Boolean(s.address && s.address.startsWith('10.99.')),
            };
            sessionsByKey[`${r.id}:${s.name.toLowerCase()}`] = info;
            sessionsByUsername[s.name.toLowerCase()] = info;
          }
          totalOnline += sessions.length;
          return {
            routerId: r.id,
            routerName: r.name,
            reachable: true,
            activeCount: sessions.length,
          };
        } catch (err) {
          return {
            routerId: r.id,
            routerName: r.name,
            reachable: false,
            activeCount: 0,
            error: err instanceof Error ? err.message : 'Router tidak dapat dihubungi',
          };
        }
      }),
    );

    const payload: LiveSessionsResponse = {
      fetchedAt: new Date().toISOString(),
      totalOnline,
      routers: routerResults,
      sessionsByKey,
      sessionsByUsername,
    };

    liveSessionsCache = {
      expiresAt: now + 10_000,
      data: payload,
    };

    res.json(payload);
  } catch (err) {
    next(err);
  }
});

// Daftar interface non-dinamis di semua router MikroTik (otomatis mendeteksi VLAN 501 Metro)
router.get('/bandwidth-interfaces', async (req, res, next) => {
  try {
    const forceFresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const data = await listAllRouterInterfaces(forceFresh);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// Tren trafik bandwidth (Total, Download RX, Upload TX) dari interface MikroTik
router.get('/bandwidth-trend', async (req, res, next) => {
  try {
    const routerId = typeof req.query.routerId === 'string' && req.query.routerId.trim()
      ? req.query.routerId.trim()
      : undefined;
    const interfaceName = typeof req.query.interfaceName === 'string' && req.query.interfaceName.trim()
      ? req.query.interfaceName.trim()
      : undefined;
    const rawRange = typeof req.query.range === 'string' ? req.query.range.trim() : 'live';
    const allowedRanges: BandwidthRange[] = ['live', '1h', '6h', '24h', '7d'];
    const range: BandwidthRange = allowedRanges.includes(rawRange as BandwidthRange)
      ? (rawRange as BandwidthRange)
      : 'live';

    const data = await getBandwidthTrend({ routerId, interfaceName, range });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

router.post('/', requireRoles('OWNER', 'ADMIN', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const body = createRouterSchema.parse(req.body);
    const created = await prisma.router.create({
      data: {
        name: body.name,
        areaPop: body.areaPop,
        host: body.host,
        port: body.port,
        protocol: body.protocol,
        username: body.username,
        passwordEncrypted: encryptSecret(body.password),
        isolirProfile: body.isolirProfile,
        isolirMode: body.isolirMode,
      },
    });
    const { passwordEncrypted: _p, ...safe } = created;
    res.status(201).json(safe);
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', requireRoles('OWNER', 'ADMIN', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const body = updateRouterSchema.parse(req.body);
    const data: Record<string, unknown> = { ...body };
    delete data.password;
    if (body.password) {
      data.passwordEncrypted = encryptSecret(body.password);
    }

    const updated = await prisma.router.update({
      where: { id: String(req.params.id) },
      data,
    });
    const { passwordEncrypted: _p, ...safe } = updated;
    res.json(safe);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/test', async (req, res, next) => {
  try {
    const result = await testRouterConnection(String(req.params.id));
    res.json(result);
  } catch (err) {
    res.status(502).json({
      connected: false,
      error: err instanceof Error ? err.message : 'Gagal terhubung ke router MikroTik',
    });
  }
});

router.get('/:id/profiles', async (req, res, next) => {
  try {
    const r = await prisma.router.findUniqueOrThrow({ where: { id: String(req.params.id) } });
    const adapter = createMikrotikAdapter(r);
    const profiles = await adapter.listProfiles();
    res.json(profiles);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/active', async (req, res, next) => {
  try {
    const r = await prisma.router.findUniqueOrThrow({ where: { id: String(req.params.id) } });
    const adapter = createMikrotikAdapter(r);
    const sessions = await adapter.listActiveSessions();
    res.json(sessions);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/kick', requireRoles('OWNER', 'ADMIN', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const { username } = z.object({ username: z.string().min(1) }).parse(req.body);
    const r = await prisma.router.findUniqueOrThrow({ where: { id: String(req.params.id) } });
    const adapter = createMikrotikAdapter(r);
    const result = await adapter.kickActiveSession(username);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/pull-sync-all', requireRoles('OWNER', 'ADMIN', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const body = z
      .object({
        defaultPackageId: z.string().uuid().optional(),
        updateExisting: z.boolean().optional(),
        markMissingTerminated: z.boolean().optional(),
      })
      .parse(req.body ?? {});
    const results = await pullSyncAllRouters(body);
    res.json({ results });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/pull-sync', requireRoles('OWNER', 'ADMIN', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const body = z
      .object({
        defaultPackageId: z.string().uuid().optional(),
        updateExisting: z.boolean().optional(),
        markMissingTerminated: z.boolean().optional(),
      })
      .parse(req.body ?? {});
    const result = await pullSyncSecretsFromMikrotik(String(req.params.id), body);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/import-secrets', requireRoles('OWNER', 'ADMIN', 'TECHNICIAN'), async (req, res, next) => {
  try {
    const { defaultPackageId } = z
      .object({ defaultPackageId: z.string().uuid().optional() })
      .parse(req.body ?? {});
    const result = await importSecretsFromMikrotik(String(req.params.id), defaultPackageId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
