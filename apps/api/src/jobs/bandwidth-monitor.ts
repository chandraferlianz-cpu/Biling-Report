import { prisma } from '../lib/prisma';
import { env } from '../config/env';
import { createMikrotikAdapter } from '../integrations/mikrotik';
import { RouterInterface } from '../integrations/mikrotik/types';

export type BandwidthRange = 'live' | '1h' | '6h' | '24h' | '7d';

export interface BandwidthTarget {
  routerId: string;
  routerName: string;
  areaPop: string;
  interfaceName: string;
  interfaceComment?: string;
  autoDetected: boolean;
}

export interface RouterInterfacesGroup {
  routerId: string;
  routerName: string;
  areaPop: string;
  reachable: boolean;
  error?: string;
  interfaces: RouterInterface[];
}

export interface BandwidthTrendPoint {
  timestamp: string;
  label: string;
  rxMbps: number;
  txMbps: number;
  totalMbps: number;
}

export interface BandwidthTrendResponse {
  target: BandwidthTarget | null;
  range: BandwidthRange;
  live: {
    rxBps: number;
    txBps: number;
    totalBps: number;
    rxMbps: number;
    txMbps: number;
    totalMbps: number;
    sampledAt: string;
  } | null;
  summary: {
    avgRxMbps: number;
    avgTxMbps: number;
    avgTotalMbps: number;
    peakRxMbps: number;
    peakTxMbps: number;
    peakTotalMbps: number;
    sampleCount: number;
  };
  points: BandwidthTrendPoint[];
  error?: string;
}

const RANGE_CONFIG: Record<BandwidthRange, { durationMs: number; maxBuckets: number }> = {
  live: { durationMs: 15 * 60 * 1000, maxBuckets: 60 },
  '1h': { durationMs: 60 * 60 * 1000, maxBuckets: 60 },
  '6h': { durationMs: 6 * 60 * 60 * 1000, maxBuckets: 60 },
  '24h': { durationMs: 24 * 60 * 60 * 1000, maxBuckets: 60 },
  '7d': { durationMs: 7 * 24 * 60 * 60 * 1000, maxBuckets: 70 },
};

let interfaceCache: {
  expiresAt: number;
  groups: RouterInterfacesGroup[];
  defaultTarget: BandwidthTarget | null;
} | null = null;

// Catat target yang baru-baru ini dibuka pengguna agar ikut di-sampling otomatis
const watchedTargets = new Map<string, { routerId: string; interfaceName: string; lastSeen: number }>();
const lastSampleWrite = new Map<string, number>();

function bpsToMbps(bps: number): number {
  return Math.round((bps / 1_000_000) * 100) / 100;
}

function scoreInterfaceForMetroVlan501(iface: RouterInterface): number {
  const configured = env.BANDWIDTH_MONITOR_INTERFACE.trim().toLowerCase();
  const name = iface.name.toLowerCase();
  const comment = (iface.comment || '').toLowerCase();
  const combined = `${name} ${comment}`;

  if (configured && name === configured) return 1000;
  if (configured && combined.includes(configured)) return 900;

  let score = 0;
  const has501 = /\b501\b|vlan[-_ ]?501|501/.test(combined);
  const hasMetro = combined.includes('metro');
  const hasSharing = combined.includes('sharing') || combined.includes('seiring') || combined.includes('data');
  const isVlan = iface.type.toLowerCase() === 'vlan' || name.includes('vlan');

  if (has501 && hasMetro) score += 600;
  else if (has501) score += 450;
  else if (hasMetro) score += 250;

  if (hasSharing) score += 80;
  if (isVlan) score += 40;
  if (iface.running && !iface.disabled) score += 30;
  if (iface.disabled) score -= 200;

  // Penalti untuk interface internal/loopback
  if (name === 'lo' || name.startsWith('l2tp') || name.startsWith('ovpn')) {
    score -= 150;
  }

  return score;
}

export async function listAllRouterInterfaces(forceFresh = false): Promise<{
  groups: RouterInterfacesGroup[];
  defaultTarget: BandwidthTarget | null;
}> {
  const now = Date.now();
  if (!forceFresh && interfaceCache && interfaceCache.expiresAt > now) {
    return {
      groups: interfaceCache.groups,
      defaultTarget: interfaceCache.defaultTarget,
    };
  }

  const routers = await prisma.router.findMany({
    where: { isActive: true },
    orderBy: { createdAt: 'asc' },
  });

  const groups: RouterInterfacesGroup[] = await Promise.all(
    routers.map(async (r) => {
      try {
        const adapter = createMikrotikAdapter(r);
        const raw = await adapter.listInterfaces();
        const sorted = [...raw].sort((a, b) => {
          const diff = scoreInterfaceForMetroVlan501(b) - scoreInterfaceForMetroVlan501(a);
          if (diff !== 0) return diff;
          return a.name.localeCompare(b.name);
        });
        return {
          routerId: r.id,
          routerName: r.name,
          areaPop: r.areaPop,
          reachable: true,
          interfaces: sorted,
        };
      } catch (err) {
        return {
          routerId: r.id,
          routerName: r.name,
          areaPop: r.areaPop,
          reachable: false,
          error: err instanceof Error ? err.message : 'Router tidak dapat dihubungi',
          interfaces: [],
        };
      }
    }),
  );

  let bestScore = -9999;
  let defaultTarget: BandwidthTarget | null = null;
  for (const g of groups) {
    for (const iface of g.interfaces) {
      const sc = scoreInterfaceForMetroVlan501(iface);
      if (sc > bestScore) {
        bestScore = sc;
        defaultTarget = {
          routerId: g.routerId,
          routerName: g.routerName,
          areaPop: g.areaPop,
          interfaceName: iface.name,
          interfaceComment: iface.comment,
          autoDetected: true,
        };
      }
    }
  }

  interfaceCache = {
    expiresAt: now + 5 * 60 * 1000,
    groups,
    defaultTarget,
  };

  return { groups, defaultTarget };
}

export async function sampleAndStoreTraffic(
  routerId: string,
  interfaceName: string,
  minIntervalMs = 4000,
) {
  const router = await prisma.router.findUnique({ where: { id: routerId } });
  if (!router) throw new Error('Router tidak ditemukan');

  const adapter = createMikrotikAdapter(router);
  const snap = await adapter.monitorInterfaceTraffic(interfaceName);

  const key = `${routerId}::${interfaceName}`;
  const now = Date.now();
  const prevWrite = lastSampleWrite.get(key) ?? 0;

  if (now - prevWrite >= minIntervalMs) {
    lastSampleWrite.set(key, now);
    await prisma.bandwidthSample.create({
      data: {
        routerId,
        interfaceName,
        rxBps: BigInt(snap.rxBps),
        txBps: BigInt(snap.txBps),
        totalBps: BigInt(snap.totalBps),
        sampledAt: new Date(snap.sampledAt),
      },
    });
  }

  return snap;
}

function formatPointLabel(date: Date, range: BandwidthRange): string {
  if (range === 'live') {
    return date.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }
  if (range === '1h' || range === '6h' || range === '24h') {
    return date.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return date.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function downsampleRows(
  rows: Array<{ sampledAt: Date; rxBps: bigint; txBps: bigint; totalBps: bigint }>,
  maxBuckets: number,
  range: BandwidthRange,
): BandwidthTrendPoint[] {
  if (rows.length === 0) return [];
  if (rows.length <= maxBuckets) {
    return rows.map((row) => ({
      timestamp: row.sampledAt.toISOString(),
      label: formatPointLabel(row.sampledAt, range),
      rxMbps: bpsToMbps(Number(row.rxBps)),
      txMbps: bpsToMbps(Number(row.txBps)),
      totalMbps: bpsToMbps(Number(row.totalBps)),
    }));
  }

  const bucketSize = Math.ceil(rows.length / maxBuckets);
  const points: BandwidthTrendPoint[] = [];
  for (let i = 0; i < rows.length; i += bucketSize) {
    const slice = rows.slice(i, i + bucketSize);
    const rxAvg = slice.reduce((acc, r) => acc + Number(r.rxBps), 0) / slice.length;
    const txAvg = slice.reduce((acc, r) => acc + Number(r.txBps), 0) / slice.length;
    const totalAvg = slice.reduce((acc, r) => acc + Number(r.totalBps), 0) / slice.length;
    const mid = slice[slice.length - 1].sampledAt;
    points.push({
      timestamp: mid.toISOString(),
      label: formatPointLabel(mid, range),
      rxMbps: bpsToMbps(rxAvg),
      txMbps: bpsToMbps(txAvg),
      totalMbps: bpsToMbps(totalAvg),
    });
  }
  return points;
}

export async function getBandwidthTrend(params?: {
  routerId?: string;
  interfaceName?: string;
  range?: BandwidthRange;
}): Promise<BandwidthTrendResponse> {
  const range: BandwidthRange =
    params?.range && RANGE_CONFIG[params.range] ? params.range : 'live';

  let target: BandwidthTarget | null = null;
  if (params?.routerId && params?.interfaceName) {
    const router = await prisma.router.findUnique({ where: { id: params.routerId } });
    if (router) {
      target = {
        routerId: router.id,
        routerName: router.name,
        areaPop: router.areaPop,
        interfaceName: params.interfaceName,
        autoDetected: false,
      };
    }
  }

  if (!target) {
    const discovered = await listAllRouterInterfaces(false);
    target = discovered.defaultTarget;
  }

  if (!target) {
    return {
      target: null,
      range,
      live: null,
      summary: {
        avgRxMbps: 0,
        avgTxMbps: 0,
        avgTotalMbps: 0,
        peakRxMbps: 0,
        peakTxMbps: 0,
        peakTotalMbps: 0,
        sampleCount: 0,
      },
      points: [],
      error: 'Belum ada router MikroTik aktif atau interface yang terdeteksi.',
    };
  }

  // Catat agar background sampler ikut memantau interface ini
  watchedTargets.set(`${target.routerId}::${target.interfaceName}`, {
    routerId: target.routerId,
    interfaceName: target.interfaceName,
    lastSeen: Date.now(),
  });

  // Tarik 1 sampel terbaru secara live agar grafik langsung ter-update
  let live: BandwidthTrendResponse['live'] = null;
  let sampleError: string | undefined;
  try {
    const snap = await sampleAndStoreTraffic(target.routerId, target.interfaceName, 4000);
    live = {
      rxBps: snap.rxBps,
      txBps: snap.txBps,
      totalBps: snap.totalBps,
      rxMbps: bpsToMbps(snap.rxBps),
      txMbps: bpsToMbps(snap.txBps),
      totalMbps: bpsToMbps(snap.totalBps),
      sampledAt: snap.sampledAt,
    };
  } catch (err) {
    sampleError = err instanceof Error ? err.message : 'Gagal menarik live traffic MikroTik';
  }

  const cfg = RANGE_CONFIG[range];
  const since = new Date(Date.now() - cfg.durationMs);
  const rows = await prisma.bandwidthSample.findMany({
    where: {
      routerId: target.routerId,
      interfaceName: target.interfaceName,
      sampledAt: { gte: since },
    },
    orderBy: { sampledAt: 'asc' },
    select: {
      sampledAt: true,
      rxBps: true,
      txBps: true,
      totalBps: true,
    },
  });

  let sumRx = 0;
  let sumTx = 0;
  let sumTotal = 0;
  let peakRx = 0;
  let peakTx = 0;
  let peakTotal = 0;

  for (const r of rows) {
    const rx = Number(r.rxBps);
    const tx = Number(r.txBps);
    const tot = Number(r.totalBps);
    sumRx += rx;
    sumTx += tx;
    sumTotal += tot;
    if (rx > peakRx) peakRx = rx;
    if (tx > peakTx) peakTx = tx;
    if (tot > peakTotal) peakTotal = tot;
  }

  const count = rows.length;
  const points = downsampleRows(rows, cfg.maxBuckets, range);

  return {
    target,
    range,
    live,
    summary: {
      avgRxMbps: count > 0 ? bpsToMbps(sumRx / count) : live?.rxMbps ?? 0,
      avgTxMbps: count > 0 ? bpsToMbps(sumTx / count) : live?.txMbps ?? 0,
      avgTotalMbps: count > 0 ? bpsToMbps(sumTotal / count) : live?.totalMbps ?? 0,
      peakRxMbps: count > 0 ? bpsToMbps(peakRx) : live?.rxMbps ?? 0,
      peakTxMbps: count > 0 ? bpsToMbps(peakTx) : live?.txMbps ?? 0,
      peakTotalMbps: count > 0 ? bpsToMbps(peakTotal) : live?.totalMbps ?? 0,
      sampleCount: count,
    },
    points,
    ...(sampleError ? { error: sampleError } : {}),
  };
}

let samplerTimer: NodeJS.Timeout | null = null;
let cleanupTimer: NodeJS.Timeout | null = null;

export function startBandwidthSampler() {
  if (samplerTimer) return;

  const collectOnce = async () => {
    try {
      const targets = new Map<string, { routerId: string; interfaceName: string }>();
      const { defaultTarget } = await listAllRouterInterfaces(false);
      if (defaultTarget) {
        targets.set(`${defaultTarget.routerId}::${defaultTarget.interfaceName}`, {
          routerId: defaultTarget.routerId,
          interfaceName: defaultTarget.interfaceName,
        });
      }

      const cutoff = Date.now() - 30 * 60 * 1000;
      for (const [k, v] of watchedTargets.entries()) {
        if (v.lastSeen < cutoff) {
          watchedTargets.delete(k);
        } else {
          targets.set(k, { routerId: v.routerId, interfaceName: v.interfaceName });
        }
      }

      for (const t of targets.values()) {
        try {
          await sampleAndStoreTraffic(t.routerId, t.interfaceName, 20_000);
        } catch {
          // Router mungkin sementara unreachable; coba lagi siklus berikutnya
        }
      }
    } catch {
      // Abaikan error transient saat sampling background
    }
  };

  // Kumpulkan sampel awal 5 detik setelah API boot, lalu rutin tiap 30 detik
  setTimeout(() => {
    void collectOnce();
  }, 5_000);

  samplerTimer = setInterval(() => {
    void collectOnce();
  }, 30_000);

  // Bersihkan data bandwidth > 7 hari sekali tiap 1 jam
  cleanupTimer = setInterval(async () => {
    try {
      const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      await prisma.bandwidthSample.deleteMany({
        where: { sampledAt: { lt: cutoff } },
      });
    } catch {
      // ignore
    }
  }, 60 * 60 * 1000);

  // Jangan halangi proses Node keluar saat shutdown
  samplerTimer.unref?.();
  cleanupTimer.unref?.();
}
