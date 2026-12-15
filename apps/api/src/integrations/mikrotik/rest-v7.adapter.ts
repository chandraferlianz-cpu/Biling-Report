import http from 'http';
import https from 'https';
import { env } from '../../config/env';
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

interface RawRouterOsObject {
  '.id'?: string;
  [key: string]: unknown;
}

/**
 * Adapter asli untuk MikroTik RouterOS v7 REST API (/rest/*).
 * Mendukung HTTPS dengan self-signed certificate serta Basic Auth.
 */
export class RouterOsV7RestAdapter implements MikrotikAdapter {
  private readonly config: RouterConnectionConfig;
  private readonly authHeader: string;

  constructor(config: RouterConnectionConfig) {
    this.config = config;
    const token = Buffer.from(`${config.username}:${config.password}`).toString('base64');
    this.authHeader = `Basic ${token}`;
  }

  private request<T>(
    method: 'GET' | 'PUT' | 'PATCH' | 'POST' | 'DELETE',
    path: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const isHttps = this.config.protocol === 'REST_HTTPS';
    const transport = isHttps ? https : http;
    const payload = body ? JSON.stringify(body) : undefined;

    return new Promise<T>((resolve, reject) => {
      const req = transport.request(
        {
          hostname: this.config.host,
          port: this.config.port,
          path: `/rest${path}`,
          method,
          timeout: 10000,
          rejectUnauthorized:
            isHttps && env.MIKROTIK_ALLOW_SELF_SIGNED_TLS === 'true' ? false : true,
          headers: {
            Authorization: this.authHeader,
            Accept: 'application/json',
            ...(payload
              ? {
                  'Content-Type': 'application/json',
                  'Content-Length': Buffer.byteLength(payload),
                }
              : {}),
          },
        },
        (res) => {
          let raw = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            raw += chunk;
          });
          res.on('end', () => {
            const status = res.statusCode ?? 500;
            if (status >= 200 && status < 300) {
              if (!raw.trim()) {
                resolve({} as T);
                return;
              }
              try {
                resolve(JSON.parse(raw) as T);
              } catch {
                resolve(raw as unknown as T);
              }
              return;
            }
            let detail = raw;
            try {
              const parsed = JSON.parse(raw) as { message?: string; detail?: string };
              detail = parsed.detail || parsed.message || raw;
            } catch {
              // keep raw body
            }
            reject(
              new Error(`RouterOS REST API error (${status}) [${method} ${path}]: ${detail}`),
            );
          });
        },
      );

      req.on('timeout', () => {
        req.destroy(new Error(`Timeout terhubung ke MikroTik ${this.config.host}:${this.config.port}`));
      });
      req.on('error', (err) => reject(err));

      if (payload) {
        req.write(payload);
      }
      req.end();
    });
  }

  private normalizeSecret(raw: RawRouterOsObject): PppSecret {
    return {
      id: String(raw['.id'] ?? ''),
      name: String(raw.name ?? ''),
      password: raw.password ? String(raw.password) : undefined,
      service: String(raw.service ?? 'pppoe'),
      profile: String(raw.profile ?? 'default'),
      disabled: raw.disabled === true || raw.disabled === 'true' || raw.disabled === 'yes',
      comment: raw.comment ? String(raw.comment) : undefined,
    };
  }

  async testConnection(): Promise<RouterSystemResource> {
    const data = await this.request<RawRouterOsObject>('GET', '/system/resource');
    return {
      version: String(data.version ?? '7.x'),
      boardName: String(data['board-name'] ?? 'MikroTik'),
      cpuLoad: Number(data['cpu-load'] ?? 0),
      freeMemoryBytes: Number(data['free-memory'] ?? 0),
      totalMemoryBytes: Number(data['total-memory'] ?? 0),
      uptime: String(data.uptime ?? '0s'),
    };
  }

  async listProfiles(): Promise<PppProfile[]> {
    const items = await this.request<RawRouterOsObject[]>('GET', '/ppp/profile');
    return (items || []).map((item) => ({
      id: String(item['.id'] ?? ''),
      name: String(item.name ?? ''),
      localAddress: item['local-address'] ? String(item['local-address']) : undefined,
      remoteAddress: item['remote-address'] ? String(item['remote-address']) : undefined,
      rateLimit: item['rate-limit'] ? String(item['rate-limit']) : undefined,
    }));
  }

  async listSecrets(): Promise<PppSecret[]> {
    const items = await this.request<RawRouterOsObject[]>('GET', '/ppp/secret');
    return (items || []).map((item) => this.normalizeSecret(item));
  }

  private async findSecretByName(name: string): Promise<PppSecret | null> {
    const encoded = encodeURIComponent(name);
    const items = await this.request<RawRouterOsObject[]>('GET', `/ppp/secret?name=${encoded}`);
    if (!Array.isArray(items) || items.length === 0) return null;
    return this.normalizeSecret(items[0]);
  }

  async upsertSecret(input: {
    secretId?: string | null;
    name: string;
    password: string;
    profile: string;
    disabled?: boolean;
    comment?: string;
  }): Promise<PppSecret> {
    let targetId = input.secretId || undefined;
    if (!targetId) {
      const existing = await this.findSecretByName(input.name);
      targetId = existing?.id;
    }

    const payload: Record<string, unknown> = {
      name: input.name,
      password: input.password,
      service: 'pppoe',
      profile: input.profile,
      disabled: input.disabled ? 'true' : 'false',
      comment: input.comment ?? 'Managed by Biling-Report',
    };

    if (targetId) {
      const updated = await this.request<RawRouterOsObject>(
        'PATCH',
        `/ppp/secret/${encodeURIComponent(targetId)}`,
        payload,
      );
      return this.normalizeSecret(updated);
    }

    const created = await this.request<RawRouterOsObject>('PUT', '/ppp/secret', payload);
    return this.normalizeSecret(created);
  }

  async updateSecretAccess(input: {
    secretId?: string | null;
    name: string;
    profile?: string;
    disabled?: boolean;
  }): Promise<PppSecret> {
    let targetId = input.secretId || undefined;
    if (!targetId) {
      const existing = await this.findSecretByName(input.name);
      if (!existing) {
        throw new Error(`PPPoE secret "${input.name}" tidak ditemukan di MikroTik`);
      }
      targetId = existing.id;
    }

    const payload: Record<string, unknown> = {};
    if (input.profile !== undefined) payload.profile = input.profile;
    if (input.disabled !== undefined) payload.disabled = input.disabled ? 'true' : 'false';

    const updated = await this.request<RawRouterOsObject>(
      'PATCH',
      `/ppp/secret/${encodeURIComponent(targetId)}`,
      payload,
    );
    return this.normalizeSecret(updated);
  }

  async listActiveSessions(): Promise<PppActiveSession[]> {
    const items = await this.request<RawRouterOsObject[]>('GET', '/ppp/active');
    return (items || []).map((item) => ({
      id: String(item['.id'] ?? ''),
      name: String(item.name ?? ''),
      service: String(item.service ?? 'pppoe'),
      address: String(item.address ?? '-'),
      callerId: item['caller-id'] ? String(item['caller-id']) : undefined,
      uptime: String(item.uptime ?? '0s'),
      encoding: item.encoding ? String(item.encoding) : undefined,
    }));
  }

  async kickActiveSession(username: string): Promise<{ kickedCount: number }> {
    const encoded = encodeURIComponent(username);
    const active = await this.request<RawRouterOsObject[]>('GET', `/ppp/active?name=${encoded}`);
    if (!Array.isArray(active) || active.length === 0) {
      return { kickedCount: 0 };
    }
    let kickedCount = 0;
    for (const session of active) {
      const sid = session['.id'];
      if (sid) {
        await this.request('DELETE', `/ppp/active/${encodeURIComponent(String(sid))}`);
        kickedCount += 1;
      }
    }
    return { kickedCount };
  }

  async deleteSecret(input: {
    secretId?: string | null;
    name: string;
  }): Promise<{ deleted: boolean; kickedCount: number }> {
    const { kickedCount } = await this.kickActiveSession(input.name);
    let targetId = input.secretId || undefined;
    if (!targetId) {
      const existing = await this.findSecretByName(input.name);
      if (!existing) {
        return { deleted: false, kickedCount };
      }
      targetId = existing.id;
    }

    try {
      await this.request('DELETE', `/ppp/secret/${encodeURIComponent(targetId)}`);
      return { deleted: true, kickedCount };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('(404)')) {
        // Coba cari ulang berdasarkan username jika ID lama sudah berubah/dihapus
        const fallback = await this.findSecretByName(input.name);
        if (!fallback) {
          return { deleted: false, kickedCount };
        }
        await this.request('DELETE', `/ppp/secret/${encodeURIComponent(fallback.id)}`);
        return { deleted: true, kickedCount };
      }
      throw err;
    }
  }

  async listInterfaces(): Promise<RouterInterface[]> {
    const items = await this.request<RawRouterOsObject[]>('GET', '/interface');
    return (items || [])
      .filter((item) => {
        const isDynamic = item.dynamic === true || item.dynamic === 'true';
        const type = String(item.type ?? '').toLowerCase();
        if (isDynamic) return false;
        if (type === 'pppoe-in' || type === 'l2tp-in' || type === 'sstp-in' || type === 'ovpn-in') {
          return false;
        }
        return Boolean(item.name);
      })
      .map((item) => ({
        id: String(item['.id'] ?? ''),
        name: String(item.name ?? ''),
        type: String(item.type ?? 'ether'),
        running: item.running === true || item.running === 'true',
        disabled: item.disabled === true || item.disabled === 'true',
        comment: item.comment ? String(item.comment) : undefined,
      }));
  }

  async monitorInterfaceTraffic(interfaceName: string): Promise<InterfaceTrafficSnapshot> {
    const raw = await this.request<RawRouterOsObject[] | RawRouterOsObject>(
      'POST',
      '/interface/monitor-traffic',
      {
        interface: interfaceName,
        once: '',
      },
    );
    const item = Array.isArray(raw) ? raw[0] : raw;
    const rxBps = Math.max(0, Math.round(Number(item?.['rx-bits-per-second'] ?? 0) || 0));
    const txBps = Math.max(0, Math.round(Number(item?.['tx-bits-per-second'] ?? 0) || 0));
    const rxPacketsPerSec = Math.max(0, Math.round(Number(item?.['rx-packets-per-second'] ?? 0) || 0));
    const txPacketsPerSec = Math.max(0, Math.round(Number(item?.['tx-packets-per-second'] ?? 0) || 0));
    return {
      interfaceName,
      rxBps,
      txBps,
      totalBps: rxBps + txBps,
      rxPacketsPerSec,
      txPacketsPerSec,
      sampledAt: new Date().toISOString(),
    };
  }
}
