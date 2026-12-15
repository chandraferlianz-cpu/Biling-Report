'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

export interface LiveSessionInfo {
  online: true;
  routerId: string;
  routerName: string;
  address: string;
  uptime: string;
  callerId?: string;
  isIsolirPool: boolean;
}

export interface LiveSessionsPayload {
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

export function useLiveMikrotikSessions(pollIntervalMs = 30000) {
  const [data, setData] = useState<LiveSessionsPayload | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async (forceFresh = false) => {
    setLoading(true);
    try {
      const res = await apiFetch<LiveSessionsPayload>(
        `/routers/live-sessions${forceFresh ? '?fresh=1' : ''}`,
      );
      setData(res);
    } catch {
      // Abaikan error sementara agar tabel utama tetap tampil
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh(false);
    const timer = setInterval(() => {
      refresh(false);
    }, pollIntervalMs);
    return () => clearInterval(timer);
  }, [refresh, pollIntervalMs]);

  const lookupSession = useCallback(
    (pppoeUsername: string, routerId?: string): { state: 'ONLINE' | 'OFFLINE' | 'UNKNOWN' | 'ROUTER_DOWN'; session?: LiveSessionInfo } => {
      if (!data) return { state: 'UNKNOWN' };
      const userKey = pppoeUsername.toLowerCase();

      if (routerId) {
        const routerStatus = data.routers.find((r) => r.routerId === routerId);
        if (routerStatus && !routerStatus.reachable) {
          return { state: 'ROUTER_DOWN' };
        }
        const exact = data.sessionsByKey[`${routerId}:${userKey}`];
        if (exact) return { state: 'ONLINE', session: exact };
        return { state: 'OFFLINE' };
      }

      const byName = data.sessionsByUsername[userKey];
      if (byName) return { state: 'ONLINE', session: byName };

      const anyUnreachable = data.routers.some((r) => !r.reachable);
      if (anyUnreachable && data.routers.every((r) => !r.reachable)) {
        return { state: 'ROUTER_DOWN' };
      }
      return { state: 'OFFLINE' };
    },
    [data],
  );

  return { data, loading, refresh, lookupSession };
}

export function LiveStatusBadge({
  state,
  session,
  compact = false,
}: {
  state: 'ONLINE' | 'OFFLINE' | 'UNKNOWN' | 'ROUTER_DOWN';
  session?: LiveSessionInfo;
  compact?: boolean;
}) {
  if (state === 'UNKNOWN') {
    return <span className="badge badge-neutral">Cek live...</span>;
  }

  if (state === 'ROUTER_DOWN') {
    return (
      <span className="badge badge-warning" title="Router MikroTik tidak merespons REST API">
        <span className="live-dot live-dot-warn" />
        ROUTER DOWN
      </span>
    );
  }

  if (state === 'ONLINE' && session) {
    const isIsolir = session.isIsolirPool;
    return (
      <div style={{ display: 'inline-flex', flexDirection: 'column', gap: 2 }}>
        <span
          className={`badge ${isIsolir ? 'badge-warning' : 'badge-success'}`}
          title={`Terkoneksi di ${session.routerName} | IP: ${session.address} | Uptime: ${session.uptime}${session.callerId ? ` | MAC: ${session.callerId}` : ''}`}
        >
          <span className={`live-dot ${isIsolir ? 'live-dot-warn' : 'live-dot-online'}`} />
          {isIsolir ? 'LIVE (ISOLIR)' : 'ONLINE'}
        </span>
        {!compact && (
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {session.address} • {session.uptime}
          </span>
        )}
      </div>
    );
  }

  return (
    <span className="badge badge-danger" title="PPPoE tidak aktif di MikroTik saat ini">
      <span className="live-dot live-dot-offline" />
      OFFLINE
    </span>
  );
}
