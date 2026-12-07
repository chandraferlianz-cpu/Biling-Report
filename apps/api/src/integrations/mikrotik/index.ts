import { Prisma, Router, SyncAction } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { decryptSecret } from '../../lib/crypto';
import { RouterOsV7RestAdapter } from './rest-v7.adapter';
import { MikrotikSimulatorAdapter } from './simulator.adapter';
import { MikrotikAdapter, RouterConnectionConfig } from './types';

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

export async function importSecretsFromMikrotik(routerId: string, defaultPackageId: string) {
  const router = await prisma.router.findUniqueOrThrow({ where: { id: routerId } });
  const fallbackPkg = await prisma.package.findUniqueOrThrow({ where: { id: defaultPackageId } });
  const allPackages = await prisma.package.findMany();
  const pkgByProfile = new Map(allPackages.map((p) => [p.mikrotikProfile.toLowerCase(), p]));

  const adapter = createMikrotikAdapter(router);
  const secrets = await adapter.listSecrets();
  const existingCount = await prisma.customer.count();

  let imported = 0;
  let skipped = 0;
  const importedUsernames: string[] = [];

  for (const secret of secrets) {
    if (!secret.name) continue;
    const exists = await prisma.customer.findUnique({
      where: {
        routerId_pppoeUsername: {
          routerId: router.id,
          pppoeUsername: secret.name,
        },
      },
    });
    if (exists) {
      if (!exists.mikrotikSecretId && secret.id) {
        await prisma.customer.update({
          where: { id: exists.id },
          data: { mikrotikSecretId: secret.id },
        });
      }
      skipped += 1;
      continue;
    }

    const matchedPkg = pkgByProfile.get(secret.profile.toLowerCase()) ?? fallbackPkg;
    const seq = existingCount + imported + 1;
    const customerCode = `CUST-${String(seq).padStart(4, '0')}`;

    await prisma.customer.create({
      data: {
        customerCode,
        fullName: secret.comment || secret.name,
        phoneWa: '081200000000',
        address: `Imported dari ${router.name} (${router.areaPop})`,
        routerId: router.id,
        packageId: matchedPkg.id,
        pppoeUsername: secret.name,
        pppoePassword: secret.password || 'pppoe123',
        mikrotikSecretId: secret.id,
        status: secret.disabled || secret.profile === router.isolirProfile ? 'ISOLATED' : 'ACTIVE',
      },
    });
    imported += 1;
    importedUsernames.push(secret.name);
  }

  await recordSyncLog({
    routerId: router.id,
    action: 'PULL_SYNC',
    status: 'SUCCESS',
    payload: { totalFound: secrets.length, imported, skipped, importedUsernames },
  });

  return { totalFound: secrets.length, imported, skipped, importedUsernames };
}
