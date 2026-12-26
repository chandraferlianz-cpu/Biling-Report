import { Prisma, Router, SyncAction } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { decryptSecret } from '../../lib/crypto';
import { RouterOsV7RestAdapter } from './rest-v7.adapter';
import { MikrotikSimulatorAdapter } from './simulator.adapter';
import { MikrotikAdapter, RouterConnectionConfig } from './types';
import { parsePriceFromPackageName } from '../../utils/package-price';

export function buildRouterConfig(router: Router): RouterConnectionConfig {
  return {
    id: router.id,
    name: router.name,
    host: router.host,
    port: router.port,
    protocol: router.protocol,
    username: router.username,
    password: decryptSecret(router.passwordEncrypted),
    isolirProfile: router.isolirProfile,
    isolirMode: router.isolirMode,
  };
}

export function createMikrotikAdapter(router: Router): MikrotikAdapter {
  const config = buildRouterConfig(router);
  if (router.protocol === 'SIMULATOR') {
    return new MikrotikSimulatorAdapter(config);
  }
  return new RouterOsV7RestAdapter(config);
}

async function recordSyncLog(params: {
  routerId: string;
  customerId?: string;
  action: SyncAction;
  status: 'SUCCESS' | 'FAILED';
  payload?: Prisma.InputJsonValue;
  errorMessage?: string;
  retryCount?: number;
}) {
  return prisma.mikrotikSyncLog.create({
    data: {
      routerId: params.routerId,
      customerId: params.customerId,
      action: params.action,
      status: params.status,
      payload: params.payload,
      errorMessage: params.errorMessage,
      retryCount: params.retryCount ?? 0,
    },
  });
}

export async function testRouterConnection(routerId: string) {
  const router = await prisma.router.findUniqueOrThrow({ where: { id: routerId } });
  const adapter = createMikrotikAdapter(router);

  try {
    const resource = await adapter.testConnection();
    await prisma.router.update({
      where: { id: router.id },
      data: {
        lastSeenAt: new Date(),
        lastStatus: 'ONLINE',
        rosVersion: resource.version,
      },
    });
    await recordSyncLog({
      routerId: router.id,
      action: 'TEST_CONNECTION',
      status: 'SUCCESS',
      payload: resource as unknown as Prisma.InputJsonValue,
    });
    return { connected: true, resource };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal terhubung ke router';
    await prisma.router.update({
      where: { id: router.id },
      data: { lastStatus: 'OFFLINE' },
    });
    await recordSyncLog({
      routerId: router.id,
      action: 'TEST_CONNECTION',
      status: 'FAILED',
      errorMessage: message,
    });
    throw err;
  }
}

export async function syncCustomerToMikrotik(customerId: string, action: SyncAction = 'CREATE_SECRET') {
  const customer = await prisma.customer.findUniqueOrThrow({
    where: { id: customerId },
    include: { router: true, package: true },
  });
  const adapter = createMikrotikAdapter(customer.router);

  const isIsolated = customer.status === 'ISOLATED';
  const targetProfile =
    isIsolated && customer.router.isolirMode === 'CHANGE_PROFILE'
      ? customer.router.isolirProfile
      : customer.package.mikrotikProfile;
  const targetDisabled =
    customer.status === 'SUSPENDED' ||
    customer.status === 'TERMINATED' ||
    (isIsolated && customer.router.isolirMode === 'DISABLE_SECRET');

  try {
    const secret = await adapter.upsertSecret({
      secretId: customer.mikrotikSecretId,
      name: customer.pppoeUsername,
      password: customer.pppoePassword,
      profile: targetProfile,
      disabled: targetDisabled,
      comment: `${customer.customerCode} - ${customer.fullName}`,
    });

    await prisma.customer.update({
      where: { id: customer.id },
      data: { mikrotikSecretId: secret.id },
    });

    await recordSyncLog({
      routerId: customer.routerId,
      customerId: customer.id,
      action,
      status: 'SUCCESS',
      payload: {
        pppoeUsername: customer.pppoeUsername,
        profile: targetProfile,
        disabled: targetDisabled,
        mikrotikSecretId: secret.id,
      },
    });

    return { ok: true, secret };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sinkronisasi secret gagal';
    await recordSyncLog({
      routerId: customer.routerId,
      customerId: customer.id,
      action,
      status: 'FAILED',
      payload: { pppoeUsername: customer.pppoeUsername, profile: targetProfile },
      errorMessage: message,
    });
    return { ok: false, error: message };
  }
}

export async function isolateCustomerOnMikrotik(customerId: string) {
  const customer = await prisma.customer.findUniqueOrThrow({
    where: { id: customerId },
    include: { router: true, package: true },
  });
  const adapter = createMikrotikAdapter(customer.router);

  const changeProfile = customer.router.isolirMode === 'CHANGE_PROFILE';
  try {
    const updated = await adapter.updateSecretAccess({
      secretId: customer.mikrotikSecretId,
      name: customer.pppoeUsername,
      profile: changeProfile ? customer.router.isolirProfile : undefined,
      disabled: changeProfile ? false : true,
    });
    const kick = await adapter.kickActiveSession(customer.pppoeUsername);

    await prisma.customer.update({
      where: { id: customer.id },
      data: {
        status: 'ISOLATED',
        mikrotikSecretId: updated.id || customer.mikrotikSecretId,
      },
    });

    await recordSyncLog({
      routerId: customer.routerId,
      customerId: customer.id,
      action: 'ISOLATE',
      status: 'SUCCESS',
      payload: {
        mode: customer.router.isolirMode,
        profile: updated.profile,
        disabled: updated.disabled,
        kickedSessions: kick.kickedCount,
      },
    });
    return { ok: true, kickedSessions: kick.kickedCount };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Isolir MikroTik gagal';
    await recordSyncLog({
      routerId: customer.routerId,
      customerId: customer.id,
      action: 'ISOLATE',
      status: 'FAILED',
      payload: { pppoeUsername: customer.pppoeUsername },
      errorMessage: message,
    });
    return { ok: false, error: message };
  }
}

export async function unisolateCustomerOnMikrotik(customerId: string) {
  const customer = await prisma.customer.findUniqueOrThrow({
    where: { id: customerId },
    include: { router: true, package: true },
  });
  const adapter = createMikrotikAdapter(customer.router);

  try {
    const updated = await adapter.updateSecretAccess({
      secretId: customer.mikrotikSecretId,
      name: customer.pppoeUsername,
      profile: customer.package.mikrotikProfile,
      disabled: false,
    });
    const kick = await adapter.kickActiveSession(customer.pppoeUsername);

    await prisma.customer.update({
      where: { id: customer.id },
      data: {
        status: 'ACTIVE',
        mikrotikSecretId: updated.id || customer.mikrotikSecretId,
      },
    });

    await recordSyncLog({
      routerId: customer.routerId,
      customerId: customer.id,
      action: 'UNISOLATE',
      status: 'SUCCESS',
      payload: {
        profile: updated.profile,
        disabled: false,
        kickedSessions: kick.kickedCount,
      },
    });
    return { ok: true, kickedSessions: kick.kickedCount };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Buka isolir MikroTik gagal';
    await recordSyncLog({
      routerId: customer.routerId,
      customerId: customer.id,
      action: 'UNISOLATE',
      status: 'FAILED',
      payload: { pppoeUsername: customer.pppoeUsername },
      errorMessage: message,
    });
    return { ok: false, error: message };
  }
}

export async function deleteCustomerSecretOnMikrotik(customer: {
  id: string;
  routerId: string;
  pppoeUsername: string;
  mikrotikSecretId: string | null;
  router: Router;
}) {
  const adapter = createMikrotikAdapter(customer.router);
  try {
    const result = await adapter.deleteSecret({
      secretId: customer.mikrotikSecretId,
      name: customer.pppoeUsername,
    });
    await recordSyncLog({
      routerId: customer.routerId,
      action: 'UPDATE_SECRET',
      status: 'SUCCESS',
      payload: {
        operation: 'DELETE_SECRET',
        pppoeUsername: customer.pppoeUsername,
        deletedFromRouter: result.deleted,
        kickedSessions: result.kickedCount,
      },
    });
    return { ok: true, deleted: result.deleted, kickedSessions: result.kickedCount };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Hapus PPPoE secret di MikroTik gagal';
    await recordSyncLog({
      routerId: customer.routerId,
      action: 'UPDATE_SECRET',
      status: 'FAILED',
      payload: {
        operation: 'DELETE_SECRET',
        pppoeUsername: customer.pppoeUsername,
      },
      errorMessage: message,
    });
    return { ok: false, deleted: false, error: message };
  }
}

async function getNextCustomerSequence(): Promise<number> {
  const existing = await prisma.customer.findMany({
    select: { customerCode: true },
  });
  let maxSeq = 0;
  for (const row of existing) {
    const match = row.customerCode.match(/(\d+)$/);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return maxSeq + 1;
}

export interface PullSyncOptions {
  defaultPackageId?: string;
  updateExisting?: boolean;
  markMissingTerminated?: boolean;
  deleteMissingWithoutInvoices?: boolean;
  quietWhenUnchanged?: boolean;
}

export async function pullSyncSecretsFromMikrotik(
  routerId: string,
  options: PullSyncOptions = {},
) {
  const updateExisting = options.updateExisting ?? true;
  const markMissingTerminated = options.markMissingTerminated ?? true;
  const deleteMissingWithoutInvoices = options.deleteMissingWithoutInvoices ?? true;
  const quietWhenUnchanged = options.quietWhenUnchanged ?? false;

  const router = await prisma.router.findUniqueOrThrow({ where: { id: routerId } });
  const allPackages = await prisma.package.findMany({ orderBy: { price: 'asc' } });
  if (allPackages.length === 0) {
    throw new Error('Belum ada paket internet di database. Tambahkan minimal 1 paket terlebih dahulu.');
  }

  const fallbackPkg = options.defaultPackageId
    ? allPackages.find((p) => p.id === options.defaultPackageId) ?? allPackages[0]
    : allPackages[0];
  const pkgByProfile = new Map(allPackages.map((p) => [p.mikrotikProfile.toLowerCase(), p]));

  const adapter = createMikrotikAdapter(router);
  const [secrets, routerProfiles] = await Promise.all([
    adapter.listSecrets(),
    adapter.listProfiles().catch(() => []),
  ]);
  const routerProfileByName = new Map(
    routerProfiles.map((p) => [p.name.toLowerCase(), p]),
  );

  let nextSeq = await getNextCustomerSequence();
  let imported = 0;
  let updated = 0;
  let unchanged = 0;
  let skippedVpn = 0;
  let markedTerminated = 0;
  let deletedMissing = 0;
  const importedUsernames: string[] = [];
  const updatedUsernames: string[] = [];
  const terminatedUsernames: string[] = [];
  const deletedUsernames: string[] = [];
  const seenUsernames = new Set<string>();

  for (const secret of secrets) {
    if (!secret.name) continue;

    // Lewati akun VPN infrastruktur (L2TP/SSTP/OVPN/PPTP) agar tidak ikut ter-import / terisolir
    const svc = (secret.service || 'any').toLowerCase();
    const profLower = (secret.profile || '').toLowerCase();
    if (
      (svc !== 'pppoe' && svc !== 'any') ||
      profLower.includes('l2tp') ||
      profLower.includes('sstp') ||
      profLower.includes('ovpn') ||
      profLower.includes('pptp')
    ) {
      skippedVpn += 1;
      continue;
    }

    seenUsernames.add(secret.name.trim().toLowerCase());

    const isIsolated =
      secret.disabled || profLower === router.isolirProfile.toLowerCase();
    const targetStatus = isIsolated ? 'ISOLATED' : 'ACTIVE';

    // Jika sedang isolir & comment memuat [orig:PROFILE], gunakan paket aslinya
    let effectiveProfile = profLower;
    let effectiveProfileDisplay = secret.profile.trim();
    if (isIsolated && secret.comment) {
      const origMatch = /\[orig:([^\]]+)\]/i.exec(secret.comment);
      if (origMatch && origMatch[1]) {
        effectiveProfileDisplay = origMatch[1].trim();
        effectiveProfile = effectiveProfileDisplay.toLowerCase();
      }
    }

    const isStillIsolirProfile =
      effectiveProfile === router.isolirProfile.toLowerCase();
    let matchedPkg = !isStillIsolirProfile
      ? pkgByProfile.get(effectiveProfile)
      : undefined;

    // Jika profile MikroTik mengandung nominal harga (100K, 125K, 150K, 200K, 220K, 250K, 500K) atau GRATIS/ADMIN dan belum ada di tabel packages, buat otomatis
    if (!matchedPkg && !isStillIsolirProfile && effectiveProfile) {
      const parsedPrice = parsePriceFromPackageName(effectiveProfileDisplay);
      if (parsedPrice !== null) {
        const rawCode =
          effectiveProfileDisplay
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 24) || `PKG-${parsedPrice}`;
        const existingByCode = await prisma.package.findUnique({ where: { code: rawCode } });
        const mtProf = routerProfileByName.get(effectiveProfile);
        const bwLabel = mtProf?.rateLimit
          ? mtProf.rateLimit.split(' ')[0]
          : effectiveProfileDisplay;
        const normalizedName = effectiveProfileDisplay.toUpperCase();

        const createdPkg =
          existingByCode ??
          (await prisma.package.create({
            data: {
              code: rawCode,
              name: normalizedName,
              bandwidthLabel: bwLabel,
              mikrotikProfile: mtProf?.name || effectiveProfileDisplay,
              price: parsedPrice,
              taxPercent: 0,
              description: `Auto-created dari profile MikroTik (${router.name})`,
            },
          }));
        pkgByProfile.set(effectiveProfile, createdPkg);
        matchedPkg = createdPkg;
      }
    }

    const rawComment = (secret.comment || '').trim();
    const cleanArea =
      rawComment && !/^\*+$/.test(rawComment) && !/^\[orig:/i.test(rawComment)
        ? `${rawComment} (${router.areaPop})`
        : `POP ${router.areaPop}`;

    const exists = await prisma.customer.findUnique({
      where: {
        routerId_pppoeUsername: {
          routerId: router.id,
          pppoeUsername: secret.name,
        },
      },
    });

    if (exists) {
      if (!updateExisting) {
        if (!exists.mikrotikSecretId && secret.id) {
          await prisma.customer.update({
            where: { id: exists.id },
            data: { mikrotikSecretId: secret.id },
          });
        }
        unchanged += 1;
        continue;
      }

      const patch: Record<string, unknown> = {};
      if (secret.id && exists.mikrotikSecretId !== secret.id) {
        patch.mikrotikSecretId = secret.id;
      }
      if (secret.password && exists.pppoePassword !== secret.password) {
        patch.pppoePassword = secret.password;
      }
      if (matchedPkg && exists.packageId !== matchedPkg.id) {
        patch.packageId = matchedPkg.id;
      }
      if (exists.status !== targetStatus) {
        patch.status = targetStatus;
      }

      if (Object.keys(patch).length > 0) {
        await prisma.customer.update({
          where: { id: exists.id },
          data: patch,
        });
        updated += 1;
        updatedUsernames.push(secret.name);
      } else {
        unchanged += 1;
      }
      continue;
    }

    const customerCode = `CUST-${String(nextSeq).padStart(4, '0')}`;
    nextSeq += 1;

    await prisma.customer.create({
      data: {
        customerCode,
        fullName: secret.name,
        phoneWa: '081200000000',
        address: cleanArea,
        routerId: router.id,
        packageId: (matchedPkg ?? fallbackPkg).id,
        pppoeUsername: secret.name,
        pppoePassword: secret.password || 'pppoe123',
        mikrotikSecretId: secret.id,
        status: targetStatus,
      },
    });
    imported += 1;
    importedUsernames.push(secret.name);
  }

  // Bersihkan atau tandai TERMINATED pelanggan di DB yang secret-nya sudah tidak ada di MikroTik
  if (markMissingTerminated) {
    const dbCustomers = await prisma.customer.findMany({
      where: { routerId: router.id },
      select: {
        id: true,
        pppoeUsername: true,
        status: true,
        _count: { select: { invoices: true } },
      },
    });

    for (const c of dbCustomers) {
      if (!seenUsernames.has(c.pppoeUsername.trim().toLowerCase())) {
        if (deleteMissingWithoutInvoices && c._count.invoices === 0) {
          // Belum pernah ada riwayat tagihan -> hapus bersih agar 100% sinkron dengan MikroTik
          await prisma.$transaction(async (tx) => {
            await tx.notificationLog.deleteMany({ where: { customerId: c.id } });
            await tx.mikrotikSyncLog.updateMany({
              where: { customerId: c.id },
              data: { customerId: null },
            });
            await tx.customer.delete({ where: { id: c.id } });
          });
          deletedMissing += 1;
          deletedUsernames.push(c.pppoeUsername);
        } else if (c.status !== 'TERMINATED') {
          // Punya riwayat tagihan/keuangan -> tandai TERMINATED agar laporan keuangan tetap utuh
          await prisma.customer.update({
            where: { id: c.id },
            data: { status: 'TERMINATED' },
          });
          markedTerminated += 1;
          terminatedUsernames.push(c.pppoeUsername);
        }
      }
    }
  }

  await prisma.router.update({
    where: { id: router.id },
    data: { lastSeenAt: new Date(), lastStatus: 'ONLINE' },
  });

  const summary = {
    routerId: router.id,
    routerName: router.name,
    totalFound: secrets.length,
    imported,
    updated,
    unchanged,
    skipped: unchanged,
    skippedVpn,
    markedTerminated,
    deletedMissing,
    importedUsernames,
    updatedUsernames,
    terminatedUsernames,
    deletedUsernames,
  };

  const hasChanges = imported > 0 || updated > 0 || markedTerminated > 0 || deletedMissing > 0;
  if (!quietWhenUnchanged || hasChanges) {
    await recordSyncLog({
      routerId: router.id,
      action: 'PULL_SYNC',
      status: 'SUCCESS',
      payload: {
        totalFound: secrets.length,
        imported,
        updated,
        unchanged,
        skippedVpn,
        markedTerminated,
        deletedMissing,
      },
    });
  }

  return summary;
}

export async function importSecretsFromMikrotik(routerId: string, defaultPackageId?: string) {
  return pullSyncSecretsFromMikrotik(routerId, {
    defaultPackageId,
    updateExisting: true,
    markMissingTerminated: true,
  });
}

function isInfrastructureOrSystemProfile(profileName: string, isolirProfiles: Set<string>): boolean {
  const lower = profileName.trim().toLowerCase();
  if (!lower) return true;
  if (isolirProfiles.has(lower)) return true;
  if (
    lower === 'default' ||
    lower === 'default-encryption' ||
    lower.includes('l2tp') ||
    lower.includes('sstp') ||
    lower.includes('ovpn') ||
    lower.includes('pptp') ||
    lower.startsWith('pppoe-vlan')
  ) {
    return true;
  }
  return false;
}

export async function pullSyncAllRouters(options: PullSyncOptions = {}) {
  const routers = await prisma.router.findMany({
    where: { isActive: true },
    orderBy: { createdAt: 'asc' },
  });

  const isolirProfiles = new Set(routers.map((r) => r.isolirProfile.toLowerCase()));
  const liveProfileMap = new Map<string, { name: string; rateLimit?: string; routerName: string }>();
  let allRoutersReachable = routers.length > 0;

  // Fase 1: Tarik daftar /ppp/profile asli dari seluruh router aktif & pastikan semua profile harga/GRATIS/ADMIN ada di tabel packages
  for (const r of routers) {
    try {
      const profiles = await createMikrotikAdapter(r).listProfiles();
      for (const p of profiles) {
        if (!p.name || isInfrastructureOrSystemProfile(p.name, isolirProfiles)) continue;
        const key = p.name.trim().toLowerCase();
        if (!liveProfileMap.has(key)) {
          liveProfileMap.set(key, { name: p.name.trim(), rateLimit: p.rateLimit, routerName: r.name });
        }
      }
    } catch {
      allRoutersReachable = false;
    }
  }

  const existingPackages = await prisma.package.findMany();
  const pkgByProfile = new Map(existingPackages.map((p) => [p.mikrotikProfile.toLowerCase(), p]));

  for (const [key, prof] of liveProfileMap.entries()) {
    const parsedPrice = parsePriceFromPackageName(prof.name);
    if (parsedPrice === null) continue;

    const bwLabel = prof.rateLimit ? prof.rateLimit.split(' ')[0] : prof.name;
    const normalizedName = prof.name.trim().toUpperCase();
    const existing = pkgByProfile.get(key);
    if (existing) {
      const patch: Record<string, unknown> = {};
      if (!existing.isActive) patch.isActive = true;
      if (existing.name !== normalizedName) patch.name = normalizedName;
      if (existing.mikrotikProfile !== prof.name) patch.mikrotikProfile = prof.name;
      if (Number(existing.price) !== parsedPrice) patch.price = parsedPrice;
      if (
        prof.rateLimit &&
        existing.bandwidthLabel.toLowerCase() === existing.mikrotikProfile.toLowerCase()
      ) {
        patch.bandwidthLabel = bwLabel;
      }
      if (Object.keys(patch).length > 0) {
        await prisma.package.update({ where: { id: existing.id }, data: patch });
      }
    } else {
      const rawCode =
        prof.name
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 24) || `PKG-${parsedPrice}`;
      const existingByCode = await prisma.package.findUnique({ where: { code: rawCode } });
      if (!existingByCode) {
        const created = await prisma.package.create({
          data: {
            code: rawCode,
            name: normalizedName,
            bandwidthLabel: bwLabel,
            mikrotikProfile: prof.name,
            price: parsedPrice,
            taxPercent: 0,
            description: `Disinkronkan dari profile MikroTik (${prof.routerName})`,
          },
        });
        pkgByProfile.set(key, created);
      }
    }
  }

  // Fase 2: Tarik seluruh PPPoE secret & perbarui pelanggan dari tiap router
  const results = [];
  for (const r of routers) {
    try {
      const summary = await pullSyncSecretsFromMikrotik(r.id, options);
      results.push({ ok: true, ...summary });
    } catch (err) {
      allRoutersReachable = false;
      const error = err instanceof Error ? err.message : 'Gagal sinkronisasi router';
      await recordSyncLog({
        routerId: r.id,
        action: 'PULL_SYNC',
        status: 'FAILED',
        errorMessage: error,
      });
      results.push({
        ok: false,
        routerId: r.id,
        routerName: r.name,
        error,
      });
    }
  }

  // Fase 3: Bersihkan paket lama di DB yang sudah tidak ada di MikroTik mana pun (aman hanya jika semua router online)
  if (allRoutersReachable && liveProfileMap.size > 0) {
    const allPkgsNow = await prisma.package.findMany({
      include: { _count: { select: { customers: true } } },
    });
    const livePkgs = allPkgsNow.filter((p) => liveProfileMap.has(p.mikrotikProfile.toLowerCase()));
    const obsoletePkgs = allPkgsNow.filter((p) => !liveProfileMap.has(p.mikrotikProfile.toLowerCase()));

    for (const oldPkg of obsoletePkgs) {
      if (oldPkg._count.customers === 0) {
        await prisma.package.delete({ where: { id: oldPkg.id } });
        continue;
      }

      // Pindahkan sisa pelanggan (mis. yang TERMINATED atau sedang ISOLIR dari profile lama) ke paket aktif berharga sama
      const samePriceLive = livePkgs.find(
        (lp) => Number(lp.price) === Number(oldPkg.price) && lp.mikrotikProfile.toLowerCase() !== 'admin',
      ) ?? livePkgs.find((lp) => Number(lp.price) === Number(oldPkg.price));

      if (samePriceLive) {
        await prisma.customer.updateMany({
          where: { packageId: oldPkg.id },
          data: { packageId: samePriceLive.id },
        });
        await prisma.package.delete({ where: { id: oldPkg.id } });
      }
    }
  }

  return results;
}
