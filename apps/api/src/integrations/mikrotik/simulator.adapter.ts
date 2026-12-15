import { prisma } from '../../lib/prisma';
import {
  InterfaceTrafficSnapshot,
  MikrotikAdapter,
  PppActiveSession,
  PppProfile,
  PppSecret,
  RouterConnectionConfig,
  RouterInterface,
  RouterSystemResource,
} from './types';

interface SimSecretState extends PppSecret {
  ipOctet: number;
  connectedAt: number;
}

const routerStateStore = new Map<string, Map<string, SimSecretState>>();

function getOrCreateRouterState(routerId: string): Map<string, SimSecretState> {
  let state = routerStateStore.get(routerId);
  if (!state) {
    state = new Map<string, SimSecretState>();
    routerStateStore.set(routerId, state);
  }
  return state;
}

function formatUptime(ms: number): string {
  const totalSec = Math.max(1, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d${hours}h${mins}m`;
  if (hours > 0) return `${hours}h${mins}m${secs}s`;
  return `${mins}m${secs}s`;
}

/**
 * Simulator RouterOS v7 untuk pengembangan & demo tanpa perangkat MikroTik fisik.
 * Mensimulasikan secret PPPoE, profile isolir, sesi aktif, dan kick active session.
 */
export class MikrotikSimulatorAdapter implements MikrotikAdapter {
  private readonly config: RouterConnectionConfig;

  constructor(config: RouterConnectionConfig) {
    this.config = config;
  }

  private async ensureHydrated(): Promise<Map<string, SimSecretState>> {
    const store = getOrCreateRouterState(this.config.id);
    if (store.size === 0) {
      const customers = await prisma.customer.findMany({
        where: { routerId: this.config.id },
        include: { package: true },
        orderBy: { createdAt: 'asc' },
      });

      customers.forEach((c, idx) => {
        const isIsolated = c.status === 'ISOLATED';
        const isDisabled =
          c.status === 'TERMINATED' ||
          c.status === 'SUSPENDED' ||
          (isIsolated && this.config.isolirMode === 'DISABLE_SECRET');
        const profile =
          isIsolated && this.config.isolirMode === 'CHANGE_PROFILE'
            ? this.config.isolirProfile
            : c.package.mikrotikProfile;

        store.set(c.pppoeUsername, {
          id: c.mikrotikSecretId || `*SIM${idx + 1}`,
          name: c.pppoeUsername,
          password: c.pppoePassword,
          service: 'pppoe',
          profile,
          disabled: isDisabled,
          comment: `${c.customerCode} - ${c.fullName}`,
          ipOctet: 10 + idx,
          connectedAt: Date.now() - (idx + 2) * 3600 * 1000,
        });
      });

      // Tambahkan 1 secret "belum terdaftar di billing" agar fitur Import Secret bisa diuji
      if (!store.has('pppoe-existing-winbox')) {
        store.set('pppoe-existing-winbox', {
          id: '*SIM99',
          name: 'pppoe-existing-winbox',
          password: 'winbox-user-123',
          service: 'pppoe',
          profile: 'HOME-20M',
          disabled: false,
          comment: 'Dibuat manual di Winbox (siap di-import)',
          ipOctet: 99,
          connectedAt: Date.now() - 86400 * 1000,
        });
      }
    }
    return store;
  }

  async testConnection(): Promise<RouterSystemResource> {
    await this.ensureHydrated();
    return {
      version: '7.16.2 (stable) [Simulator]',
      boardName: 'RB5009UG+S+IN (Simulated)',
      cpuLoad: 12 + Math.floor(Math.random() * 14),
      freeMemoryBytes: 742_000_000,
      totalMemoryBytes: 1_073_741_824,
      uptime: '18d06h42m',
    };
  }

  async listProfiles(): Promise<PppProfile[]> {
    return [
      { id: '*P1', name: 'HOME-10M', localAddress: '10.20.0.1', remoteAddress: 'POOL-PPPOE', rateLimit: '10M/10M' },
      { id: '*P2', name: 'HOME-20M', localAddress: '10.20.0.1', remoteAddress: 'POOL-PPPOE', rateLimit: '20M/20M' },
      { id: '*P3', name: 'FAST-50M', localAddress: '10.20.0.1', remoteAddress: 'POOL-PPPOE', rateLimit: '50M/50M' },
      { id: '*P4', name: 'BIZ-100M', localAddress: '10.20.0.1', remoteAddress: 'POOL-PPPOE', rateLimit: '100M/100M' },
      { id: '*P9', name: this.config.isolirProfile, localAddress: '10.99.0.1', remoteAddress: 'POOL-ISOLIR', rateLimit: '512k/512k' },
    ];
  }

  async listSecrets(): Promise<PppSecret[]> {
    const store = await this.ensureHydrated();
    return Array.from(store.values()).map(({ ipOctet: _ip, connectedAt: _c, ...secret }) => secret);
  }

  async upsertSecret(input: {
    secretId?: string | null;
    name: string;
    password: string;
    profile: string;
    disabled?: boolean;
    comment?: string;
  }): Promise<PppSecret> {
    const store = await this.ensureHydrated();
    const existing = store.get(input.name);
    const next: SimSecretState = {
      id: existing?.id || input.secretId || `*SIM${store.size + 10}`,
      name: input.name,
      password: input.password,
      service: 'pppoe',
      profile: input.profile,
      disabled: Boolean(input.disabled),
      comment: input.comment ?? existing?.comment,
      ipOctet: existing?.ipOctet ?? 20 + store.size,
      connectedAt: existing?.connectedAt ?? Date.now(),
    };
    store.set(input.name, next);
    const { ipOctet: _ip, connectedAt: _c, ...secret } = next;
    return secret;
  }

  async updateSecretAccess(input: {
    secretId?: string | null;
    name: string;
    profile?: string;
    disabled?: boolean;
  }): Promise<PppSecret> {
    const store = await this.ensureHydrated();
    const existing = store.get(input.name);
    if (!existing) {
      return this.upsertSecret({
        secretId: input.secretId,
        name: input.name,
        password: 'changeme',
        profile: input.profile ?? 'HOME-20M',
        disabled: input.disabled ?? false,
      });
    }
    if (input.profile !== undefined) existing.profile = input.profile;
    if (input.disabled !== undefined) existing.disabled = input.disabled;
    store.set(input.name, existing);
    const { ipOctet: _ip, connectedAt: _c, ...secret } = existing;
    return secret;
  }

  async listActiveSessions(): Promise<PppActiveSession[]> {
    const store = await this.ensureHydrated();
    const sessions: PppActiveSession[] = [];
    for (const s of store.values()) {
      if (s.disabled) continue;
      const isIsolir = s.profile === this.config.isolirProfile;
      const subnet = isIsolir ? '10.99.0' : '10.20.1';
      sessions.push({
        id: `*ACT-${s.name}`,
        name: s.name,
        service: 'pppoe',
        address: `${subnet}.${s.ipOctet}`,
        callerId: `D4:CA:6D:00:11:${s.ipOctet.toString(16).padStart(2, '0').toUpperCase()}`,
        uptime: formatUptime(Date.now() - s.connectedAt),
        encoding: 'MPPE128',
      });
    }
    return sessions;
  }

  async kickActiveSession(username: string): Promise<{ kickedCount: number }> {
    const store = await this.ensureHydrated();
    const existing = store.get(username);
    if (!existing) return { kickedCount: 0 };
    // Reset connectedAt untuk menandakan sesi baru pasca-reconnect
    existing.connectedAt = Date.now();
    store.set(username, existing);
    return { kickedCount: 1 };
  }

  async deleteSecret(input: {
    secretId?: string | null;
    name: string;
  }): Promise<{ deleted: boolean; kickedCount: number }> {
    const store = await this.ensureHydrated();
    const existed = store.delete(input.name);
    return { deleted: existed, kickedCount: existed ? 1 : 0 };
  }

  async listInterfaces(): Promise<RouterInterface[]> {
    return [
      {
        id: '*IF1',
        name: 'vlan-501-metro',
        type: 'vlan',
        running: true,
        disabled: false,
        comment: 'Vlan 501 Metro Data Sharing',
      },
      {
        id: '*IF2',
        name: 'sfp-sfpplus1-uplink',
        type: 'ether',
        running: true,
        disabled: false,
        comment: 'Uplink Metro',
      },
      {
        id: '*IF3',
        name: 'bridge-pppoe',
        type: 'bridge',
        running: true,
        disabled: false,
        comment: 'Distribusi PPPoE',
      },
    ];
  }

  async monitorInterfaceTraffic(interfaceName: string): Promise<InterfaceTrafficSnapshot> {
    const nowSec = Date.now() / 1000;
    const waveA = Math.sin(nowSec / 45) * 28;
    const waveB = Math.cos(nowSec / 17) * 14;
    const jitter = (Math.random() - 0.5) * 10;
    const rxMbps = Math.max(12, 95 + waveA + waveB + jitter);
    const txMbps = Math.max(5, 38 + Math.sin(nowSec / 35) * 15 + (Math.random() - 0.5) * 6);
    const rxBps = Math.round(rxMbps * 1_000_000);
    const txBps = Math.round(txMbps * 1_000_000);
    return {
      interfaceName,
      rxBps,
      txBps,
      totalBps: rxBps + txBps,
      rxPacketsPerSec: Math.round(rxMbps * 110),
      txPacketsPerSec: Math.round(txMbps * 95),
      sampledAt: new Date().toISOString(),
    };
  }
}
