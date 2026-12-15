'use client';

import React, { useEffect, useState } from 'react';
import {
  Plus,
  Activity,
  Download,
  RefreshCw,
  Wifi,
  PowerOff,
  RotateCcw,
} from 'lucide-react';
import { apiFetch, formatDateTime } from '@/lib/api';
import { Modal } from '@/components/Modal';
import { Pagination } from '@/components/Pagination';

interface RouterItem {
  id: string;
  name: string;
  areaPop: string;
  host: string;
  port: number;
  protocol: 'REST_HTTPS' | 'REST_HTTP' | 'API_TCP' | 'SIMULATOR';
  username: string;
  isolirProfile: string;
  isolirMode: 'CHANGE_PROFILE' | 'DISABLE_SECRET';
  lastStatus?: string;
  rosVersion?: string;
  lastSeenAt?: string;
  _count: { customers: number; syncLogs: number };
}

interface ActiveSession {
  id: string;
  name: string;
  service: string;
  address: string;
  callerId?: string;
  uptime: string;
}

interface SyncLogItem {
  id: string;
  action: string;
  status: 'PENDING' | 'SUCCESS' | 'FAILED';
  errorMessage?: string;
  retryCount: number;
  createdAt: string;
  router: { name: string; areaPop: string };
  customer?: { customerCode: string; fullName: string; pppoeUsername: string } | null;
}

interface PackageOption {
  id: string;
  name: string;
  mikrotikProfile: string;
}

export default function MikrotikPage() {
  const [tab, setTab] = useState<'routers' | 'active' | 'logs'>('routers');
  const [routers, setRouters] = useState<RouterItem[]>([]);
  const [packages, setPackages] = useState<PackageOption[]>([]);
  const [selectedRouterId, setSelectedRouterId] = useState('');
  const [activeSessions, setActiveSessions] = useState<ActiveSession[]>([]);
  const [syncLogs, setSyncLogs] = useState<SyncLogItem[]>([]);
  const [activePage, setActivePage] = useState(1);
  const [activePageSize, setActivePageSize] = useState(20);
  const [logPage, setLogPage] = useState(1);
  const [logPageSize, setLogPageSize] = useState(20);
  const [busy, setBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);
  const [openAdd, setOpenAdd] = useState(false);

  const [form, setForm] = useState({
    name: '',
    areaPop: '',
    host: '',
    port: 443,
    protocol: 'REST_HTTPS' as RouterItem['protocol'],
    username: 'billing-api',
    password: '',
    isolirProfile: 'ISOLIR',
    isolirMode: 'CHANGE_PROFILE' as RouterItem['isolirMode'],
  });

  async function loadBase() {
    const [rts, pkgs, logs] = await Promise.all([
      apiFetch<RouterItem[]>('/routers'),
      apiFetch<PackageOption[]>('/packages'),
      apiFetch<SyncLogItem[]>('/sync-logs'),
    ]);
    setRouters(rts);
    setPackages(pkgs);
    setSyncLogs(logs);
    if (!selectedRouterId && rts[0]) {
      setSelectedRouterId(rts[0].id);
    }
  }

  async function loadActiveSessions(routerId: string) {
    if (!routerId) return;
    setBusy('load-active');
    try {
      const sessions = await apiFetch<ActiveSession[]>(`/routers/${routerId}/active`);
      setActiveSessions(sessions);
      setActivePage(1);
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal menarik sesi aktif' });
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    loadBase().catch((err) =>
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal memuat data MikroTik' }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedRouterId && tab === 'active') {
      loadActiveSessions(selectedRouterId);
    }
  }, [selectedRouterId, tab]);

  async function handleAddRouter(e: React.FormEvent) {
    e.preventDefault();
    setBusy('add-router');
    try {
      await apiFetch('/routers', { method: 'POST', body: JSON.stringify(form) });
      setOpenAdd(false);
      setForm({
        name: '',
        areaPop: '',
        host: '',
        port: 443,
        protocol: 'REST_HTTPS',
        username: 'billing-api',
        password: '',
        isolirProfile: 'ISOLIR',
        isolirMode: 'CHANGE_PROFILE',
      });
      setBanner({ type: 'success', text: 'Router MikroTik baru berhasil disimpan (password terenkripsi AES-256).' });
      await loadBase();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal menambah router' });
    } finally {
      setBusy(null);
    }
  }

  async function handleTestRouter(router: RouterItem) {
    setBusy(`test-${router.id}`);
    setBanner(null);
    try {
      const res = await apiFetch<{
        connected: boolean;
        resource: { version: string; boardName: string; cpuLoad: number; uptime: string };
      }>(`/routers/${router.id}/test`, { method: 'POST' });
      setBanner({
        type: 'success',
        text: `${router.name} TERHUBUNG! ${res.resource.boardName} • RouterOS ${res.resource.version} • CPU ${res.resource.cpuLoad}% • Uptime ${res.resource.uptime}`,
      });
      await loadBase();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Tes koneksi gagal' });
    } finally {
      setBusy(null);
    }
  }

  async function handleImportSecrets(router: RouterItem) {
    setBusy(`import-${router.id}`);
    setBanner(null);
    try {
      const res = await apiFetch<{
        totalFound: number;
        imported: number;
        updated: number;
        unchanged: number;
        markedTerminated: number;
      }>(`/routers/${router.id}/pull-sync`, {
        method: 'POST',
        body: JSON.stringify({
          defaultPackageId: packages[0]?.id,
          updateExisting: true,
          markMissingTerminated: true,
        }),
      });
      setBanner({
        type: 'success',
        text: `Sinkronisasi ${router.name} selesai (${res.totalFound} secret): ${res.imported} baru, ${res.updated} diperbarui, ${res.unchanged} tetap, ${res.markedTerminated} ditandai TERMINATED.`,
      });
      await loadBase();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Sinkronisasi secret gagal' });
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncAllRouters() {
    setBusy('sync-all');
    setBanner(null);
    try {
      const res = await apiFetch<{
        results: Array<{
          ok: boolean;
          routerName: string;
          totalFound?: number;
          imported?: number;
          updated?: number;
          markedTerminated?: number;
          error?: string;
        }>;
      }>('/routers/pull-sync-all', {
        method: 'POST',
        body: JSON.stringify({
          defaultPackageId: packages[0]?.id,
          updateExisting: true,
          markMissingTerminated: true,
        }),
      });
      const summaryText = res.results
        .map((r) =>
          r.ok
            ? `${r.routerName}: +${r.imported} baru, ${r.updated} update, ${r.markedTerminated} hapus`
            : `${r.routerName}: GAGAL (${r.error})`,
        )
        .join(' | ');
      setBanner({
        type: res.results.every((r) => r.ok) ? 'success' : 'danger',
        text: `Sinkronisasi semua router selesai — ${summaryText}`,
      });
      await loadBase();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Sinkronisasi semua router gagal' });
    } finally {
      setBusy(null);
    }
  }

  async function handleKick(username: string) {
    if (!selectedRouterId) return;
    setBusy(`kick-${username}`);
    try {
      await apiFetch(`/routers/${selectedRouterId}/kick`, {
        method: 'POST',
        body: JSON.stringify({ username }),
      });
      setBanner({ type: 'success', text: `Sesi aktif PPPoE ${username} telah diputus (reconnect otomatis).` });
      await loadActiveSessions(selectedRouterId);
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal memutus sesi' });
    } finally {
      setBusy(null);
    }
  }

  async function handleRetryLog(logId: string) {
    setBusy(`retry-${logId}`);
    try {
      await apiFetch(`/sync-logs/${logId}/retry`, { method: 'POST' });
      setBanner({ type: 'success', text: 'Sinkronisasi ulang berhasil dijalankan.' });
      await loadBase();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Retry sync gagal' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">MikroTik RouterOS v7 & Sinkronisasi</h1>
          <p className="page-subtitle">
            Hubungkan multi-router POP via REST API, pantau sesi PPPoE aktif real-time, perbarui secret ke database, dan audit log sync.
          </p>
        </div>
        <div className="actions-row">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy === 'sync-all'}
            onClick={handleSyncAllRouters}
            id="btn-sync-all-routers"
          >
            <RefreshCw size={15} />
            {busy === 'sync-all' ? 'Menyinkronkan...' : 'Perbarui Semua dari MikroTik'}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setOpenAdd(true)} id="btn-add-router">
            <Plus size={15} />
            Tambah Router MikroTik
          </button>
        </div>
      </div>

      {banner && (
        <div className={`alert alert-${banner.type}`}>
          <span>{banner.text}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBanner(null)}>
            Tutup
          </button>
        </div>
      )}

      <div className="tabs">
        <button type="button" className={`tab-btn ${tab === 'routers' ? 'active' : ''}`} onClick={() => setTab('routers')}>
          Daftar Router ({routers.length})
        </button>
        <button type="button" className={`tab-btn ${tab === 'active' ? 'active' : ''}`} onClick={() => setTab('active')}>
          PPPoE Active Monitor
        </button>
        <button type="button" className={`tab-btn ${tab === 'logs' ? 'active' : ''}`} onClick={() => setTab('logs')}>
          Audit Log Sinkronisasi ({syncLogs.length})
        </button>
      </div>

      {tab === 'routers' && (
        <div className="grid-2">
          {routers.map((r) => (
            <div className="card" key={r.id}>
              <div className="card-header">
                <div>
                  <h2 className="card-title">{r.name}</h2>
                  <p className="card-desc">{r.areaPop}</p>
                </div>
                <span className={`badge ${r.lastStatus === 'ONLINE' ? 'badge-success' : 'badge-warning'}`}>
                  {r.lastStatus || 'BELUM DITES'}
                </span>
              </div>
              <div className="card-body">
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, fontSize: 13, marginBottom: 16 }}>
                  <div>
                    <div style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>Endpoint</div>
                    <div className="mono">{r.host}:{r.port} ({r.protocol})</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>Mode Isolir</div>
                    <div className="mono">{r.isolirMode} ({r.isolirProfile})</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>Versi RouterOS</div>
                    <div>{r.rosVersion || '-'}</div>
                  </div>
                  <div>
                    <div style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>Total Pelanggan</div>
                    <div style={{ fontWeight: 700 }}>{r._count.customers} pelanggan</div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy === `test-${r.id}`}
                    onClick={() => handleTestRouter(r)}
                  >
                    <Activity size={13} />
                    Tes Koneksi
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy === `import-${r.id}`}
                    onClick={() => handleImportSecrets(r)}
                  >
                    <Download size={13} />
                    Sync & Perbarui Secret
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setSelectedRouterId(r.id);
                      setTab('active');
                    }}
                  >
                    <Wifi size={13} />
                    Lihat Online
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'active' && (
        <div className="card">
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <select
                className="select"
                value={selectedRouterId}
                onChange={(e) => setSelectedRouterId(e.target.value)}
              >
                {routers.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.areaPop})
                  </option>
                ))}
              </select>
              <span className="badge badge-success">{activeSessions.length} sesi online</span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy === 'load-active'}
              onClick={() => loadActiveSessions(selectedRouterId)}
            >
              <RefreshCw size={13} />
              Refresh Sesi
            </button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Username PPPoE</th>
                  <th>IP Address</th>
                  <th>Caller-ID (MAC)</th>
                  <th>Uptime</th>
                  <th>Status Pool</th>
                  <th style={{ textAlign: 'right' }}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {activeSessions
                  .slice((activePage - 1) * activePageSize, activePage * activePageSize)
                  .map((s) => {
                  const isIsolirPool = s.address.startsWith('10.99.');
                  return (
                    <tr key={s.id}>
                      <td className="mono" style={{ fontWeight: 700 }}>{s.name}</td>
                      <td className="mono">{s.address}</td>
                      <td className="mono" style={{ color: 'var(--text-secondary)' }}>{s.callerId || '-'}</td>
                      <td className="mono">{s.uptime}</td>
                      <td>
                        <span className={`badge ${isIsolirPool ? 'badge-danger' : 'badge-success'}`}>
                          {isIsolirPool ? 'POOL-ISOLIR' : 'NORMAL'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={busy === `kick-${s.name}`}
                          onClick={() => handleKick(s.name)}
                        >
                          <PowerOff size={13} />
                          Kick Sesi
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {activeSessions.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                      Tidak ada sesi PPPoE aktif saat ini.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            totalItems={activeSessions.length}
            currentPage={activePage}
            pageSize={activePageSize}
            onPageChange={setActivePage}
            onPageSizeChange={setActivePageSize}
            itemLabel="sesi online"
          />
        </div>
      )}

      {tab === 'logs' && (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Router</th>
                  <th>Pelanggan</th>
                  <th>Aksi</th>
                  <th>Status</th>
                  <th>Keterangan</th>
                  <th style={{ textAlign: 'right' }}>Retry</th>
                </tr>
              </thead>
              <tbody>
                {syncLogs
                  .slice((logPage - 1) * logPageSize, logPage * logPageSize)
                  .map((log) => (
                  <tr key={log.id}>
                    <td>{formatDateTime(log.createdAt)}</td>
                    <td>{log.router.name}</td>
                    <td>
                      {log.customer ? (
                        <>
                          <div style={{ fontWeight: 600 }}>{log.customer.fullName}</div>
                          <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            {log.customer.pppoeUsername}
                          </div>
                        </>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>Router-level</span>
                      )}
                    </td>
                    <td>
                      <span className="badge badge-info">{log.action}</span>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          log.status === 'SUCCESS' ? 'badge-success' : log.status === 'FAILED' ? 'badge-danger' : 'badge-warning'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td style={{ maxWidth: 280, fontSize: 12, color: 'var(--text-secondary)' }}>
                      {log.errorMessage || 'Sinkronisasi berhasil'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {log.customer && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busy === `retry-${log.id}`}
                          onClick={() => handleRetryLog(log.id)}
                        >
                          <RotateCcw size={12} />
                          Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            totalItems={syncLogs.length}
            currentPage={logPage}
            pageSize={logPageSize}
            onPageChange={setLogPage}
            onPageSizeChange={setLogPageSize}
            itemLabel="log sinkronisasi"
          />
        </div>
      )}

      <Modal open={openAdd} title="Tambah Router MikroTik (RouterOS v7)" onClose={() => setOpenAdd(false)}>
        <form onSubmit={handleAddRouter}>
          <div className="form-grid">
            <div className="field">
              <label>Nama Router</label>
              <input
                className="input"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="RB5009-POP-TIMUR"
              />
            </div>
            <div className="field">
              <label>Area / POP</label>
              <input
                className="input"
                required
                value={form.areaPop}
                onChange={(e) => setForm({ ...form, areaPop: e.target.value })}
                placeholder="POP Bandung Timur"
              />
            </div>
            <div className="field">
              <label>Host / IP WireGuard</label>
              <input
                className="input mono"
                required
                value={form.host}
                onChange={(e) => setForm({ ...form, host: e.target.value })}
                placeholder="10.10.30.1"
              />
            </div>
            <div className="field">
              <label>Port & Protokol</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <select
                  className="select"
                  style={{ flex: 1 }}
                  value={form.protocol}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      protocol: e.target.value as RouterItem['protocol'],
                      port: e.target.value === 'REST_HTTP' ? 80 : 443,
                    })
                  }
                >
                  <option value="REST_HTTPS">REST HTTPS (v7)</option>
                  <option value="REST_HTTP">REST HTTP (v7)</option>
                  <option value="SIMULATOR">Simulator Lokal</option>
                </select>
                <input
                  type="number"
                  className="input mono"
                  style={{ width: 84 }}
                  value={form.port}
                  onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}
                />
              </div>
            </div>
            <div className="field">
              <label>Username API</label>
              <input
                className="input mono"
                required
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Password API</label>
              <input
                type="password"
                className="input"
                required
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Mode Isolir</label>
              <select
                className="select"
                value={form.isolirMode}
                onChange={(e) => setForm({ ...form, isolirMode: e.target.value as RouterItem['isolirMode'] })}
              >
                <option value="CHANGE_PROFILE">Ganti Profile ke ISOLIR (Recommended)</option>
                <option value="DISABLE_SECRET">Disable PPPoE Secret</option>
              </select>
            </div>
            <div className="field">
              <label>Nama Profile Isolir</label>
              <input
                className="input mono"
                value={form.isolirProfile}
                onChange={(e) => setForm({ ...form, isolirProfile: e.target.value })}
              />
            </div>
          </div>

          <div style={{ marginTop: 18, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setOpenAdd(false)}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy === 'add-router'}>
              Simpan Router
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
