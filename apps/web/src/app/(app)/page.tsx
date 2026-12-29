'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Users,
  Wifi,
  WifiOff,
  Copy,
  Check,
  TrendingUp,
  AlertTriangle,
  RefreshCw,
  ArrowRight,
  Router as RouterIcon,
} from 'lucide-react';
import { apiFetch, formatDateTime, formatRupiah, METHOD_LABELS, MONTH_NAMES } from '@/lib/api';
import { TrendChart, TrendPoint } from '@/components/TrendChart';
import { BandwidthTrendCard } from '@/components/BandwidthTrendCard';
import { Modal } from '@/components/Modal';

interface OfflineCustomerItem {
  id: string;
  customerCode: string;
  fullName: string;
  pppoeUsername: string;
  status: string;
  phoneWa: string;
  address: string;
}

interface DashboardRouterSummary {
  id: string;
  name: string;
  areaPop: string;
  protocol: string;
  status: string;
  rosVersion: string;
  totalCustomers: number;
  onlineCount: number;
  offlineCount?: number;
  offlineCustomers?: OfflineCustomerItem[];
}

interface DashboardData {
  period: { month: number; year: number };
  scope?: { restricted: boolean; assignedCustomerCount: number | null };
  kpi: {
    totalCustomers: number;
    activeCustomers: number;
    isolatedCustomers: number;
    onlinePppoe: number;
    monthlyRevenue: number;
    monthlyExpense: number;
    netProfit: number;
    totalBilledMonth: number;
    collectionRate: number;
    totalArrears: number;
    unpaidInvoiceCount: number;
    failedSyncCount: number;
  };
  routers: DashboardRouterSummary[];
  monthlyTrend: TrendPoint[];
  recentPayments: Array<{
    id: string;
    paymentNo: string;
    amount: string;
    method: string;
    paidAt: string;
    invoice: {
      invoiceNo: string;
      customer: { fullName: string; customerCode: string };
    };
  }>;
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedOfflineRouter, setSelectedOfflineRouter] = useState<DashboardRouterSummary | null>(null);
  const [copiedOffline, setCopiedOffline] = useState(false);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<DashboardData>('/reports/dashboard');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat dashboard');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  if (loading && !data) {
    return <div style={{ padding: 24, color: 'var(--text-secondary)' }}>Memuat ringkasan operasional...</div>;
  }

  if (error && !data) {
    return <div className="alert alert-danger">{error}</div>;
  }

  const kpi = data!.kpi;
  const isRestricted = Boolean(data!.scope?.restricted);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            {isRestricted ? 'Ringkasan Kasir & Klien Tanggung Jawab' : 'Ringkasan Billing & Jaringan'}
          </h1>
          <p className="page-subtitle">
            Periode {MONTH_NAMES[data!.period.month - 1]} {data!.period.year} —{' '}
            {isRestricted
              ? `pantauan tagihan, setoran, dan koneksi khusus ${data!.scope?.assignedCustomerCount ?? 0} pelanggan tanggung jawab Anda.`
              : 'pantauan pendapatan, tunggakan, dan koneksi PPPoE MikroTik.'}
          </p>
        </div>
        <div className="actions-row">
          <button type="button" className="btn btn-secondary" onClick={load} disabled={loading}>
            <RefreshCw size={14} />
            Muat Ulang
          </button>
          <Link href="/billing" className="btn btn-primary">
            Buka Kasir & Tagihan
            <ArrowRight size={14} />
          </Link>
        </div>
      </div>

      {isRestricted && (
        <div className="alert alert-info" style={{ marginBottom: 16 }}>
          <span>
            <strong>Profil Kasir Lapangan Aktif:</strong> Anda hanya melihat &amp; memproses pembayaran untuk{' '}
            <strong>{data!.scope?.assignedCustomerCount ?? 0} pelanggan</strong> yang ditugaskan oleh Admin.
            Cek rincian setoran bulanan Anda di menu <Link href="/reports" style={{ textDecoration: 'underline', fontWeight: 700 }}>Laporan &amp; Ekspor</Link>.
          </span>
        </div>
      )}

      <section className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span>{isRestricted ? 'Penerimaan Bulan Ini' : 'Pendapatan Bulan Ini'}</span>
            <TrendingUp size={16} color="var(--brand)" />
          </div>
          <div className="kpi-value">{formatRupiah(kpi.monthlyRevenue)}</div>
          <div className="kpi-foot">
            <span className="badge badge-success">Collection {kpi.collectionRate}%</span>
            {!isRestricted && <span>Laba: {formatRupiah(kpi.netProfit)}</span>}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-head">
            <span>Total Tunggakan Aktif</span>
            <AlertTriangle size={16} color="var(--danger)" />
          </div>
          <div className="kpi-value" style={{ color: kpi.totalArrears > 0 ? 'var(--danger)' : undefined }}>
            {formatRupiah(kpi.totalArrears)}
          </div>
          <div className="kpi-foot">
            <span className="badge badge-danger">{kpi.unpaidInvoiceCount} invoice</span>
            <span>{kpi.isolatedCustomers} pelanggan terisolir</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-head">
            <span>{isRestricted ? 'Klien Tanggung Jawab' : 'Pelanggan PPPoE'}</span>
            <Users size={16} color="var(--info)" />
          </div>
          <div className="kpi-value">{kpi.totalCustomers}</div>
          <div className="kpi-foot">
            <span className="badge badge-success">{kpi.activeCustomers} aktif</span>
            <span className="badge badge-warning">{kpi.isolatedCustomers} isolir</span>
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-head">
            <span>Sesi PPPoE Online</span>
            <Wifi size={16} color="var(--success)" />
          </div>
          <div className="kpi-value">{kpi.onlinePppoe}</div>
          <div className="kpi-foot">
            <span>{data!.routers.length} router POP aktif</span>
            {kpi.failedSyncCount > 0 && (
              <span className="badge badge-danger">{kpi.failedSyncCount} sync gagal</span>
            )}
          </div>
        </div>
      </section>

      {!isRestricted && <BandwidthTrendCard />}

      <div className="grid-main-side">
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Tren Pendapatan vs Pengeluaran (6 Bulan)</h2>
              <p className="card-desc">Perbandingan arus kas masuk tagihan internet dan biaya operasional</p>
            </div>
            <Link href="/reports" className="btn btn-secondary btn-sm">
              Laporan Lengkap
            </Link>
          </div>
          <div className="card-body">
            <TrendChart data={data!.monthlyTrend} />
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Kesehatan Router MikroTik</h2>
              <p className="card-desc">Status koneksi RouterOS v7 per area POP</p>
            </div>
            <Link href="/mikrotik" className="btn btn-secondary btn-sm">
              Kelola
            </Link>
          </div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {data!.routers.map((r) => {
              const offlineList = r.offlineCustomers ?? [];
              const offlineCount = r.offlineCount ?? Math.max(0, r.totalCustomers - r.onlineCount);
              return (
                <div
                  key={r.id}
                  style={{
                    padding: 13,
                    borderRadius: 10,
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-canvas)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <RouterIcon size={14} color="var(--brand)" />
                      <span>{r.name}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {r.areaPop} • {r.rosVersion}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <span className={`badge ${r.status === 'ONLINE' ? 'badge-success' : 'badge-danger'}`}>
                      {r.status}
                    </span>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                      {r.onlineCount} / {r.totalCustomers} online
                    </div>
                    {offlineCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setCopiedOffline(false);
                          setSelectedOfflineRouter(r);
                        }}
                        style={{
                          marginTop: 5,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          fontSize: 11.5,
                          fontWeight: 600,
                          color: '#b91c1c',
                          background: '#fee2e2',
                          border: '1px solid #fecaca',
                          borderRadius: 999,
                          padding: '2px 9px',
                          cursor: 'pointer',
                        }}
                        title={`Lihat daftar ${offlineList.length || offlineCount} PPPoE offline di ${r.name}`}
                      >
                        <WifiOff size={11} />
                        {offlineCount} offline (lihat)
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Pembayaran Terbaru</h2>
            <p className="card-desc">Transaksi kasir manual dan Payment Gateway terkini</p>
          </div>
          <Link href="/billing" className="btn btn-secondary btn-sm">
            Lihat Semua Tagihan
          </Link>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Waktu Bayar</th>
                <th>No. Pembayaran</th>
                <th>Pelanggan</th>
                <th>Invoice</th>
                <th>Metode</th>
                <th style={{ textAlign: 'right' }}>Nominal</th>
              </tr>
            </thead>
            <tbody>
              {data!.recentPayments.map((p) => (
                <tr key={p.id}>
                  <td>{formatDateTime(p.paidAt)}</td>
                  <td className="mono">{p.paymentNo}</td>
                  <td>
                    <div style={{ fontWeight: 600 }}>{p.invoice.customer.fullName}</div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      {p.invoice.customer.customerCode}
                    </div>
                  </td>
                  <td className="mono">{p.invoice.invoiceNo}</td>
                  <td>
                    <span className="badge badge-neutral">{METHOD_LABELS[p.method] || p.method}</span>
                  </td>
                  <td className="mono" style={{ textAlign: 'right', fontWeight: 700, color: 'var(--success)' }}>
                    {formatRupiah(p.amount)}
                  </td>
                </tr>
              ))}
              {data!.recentPayments.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 24 }}>
                    Belum ada transaksi pembayaran tercatat.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={Boolean(selectedOfflineRouter)}
        title={
          selectedOfflineRouter
            ? `Daftar PPPoE Offline — ${selectedOfflineRouter.name} (${selectedOfflineRouter.offlineCustomers?.length ?? 0})`
            : 'Daftar PPPoE Offline'
        }
        onClose={() => setSelectedOfflineRouter(null)}
        maxWidth={780}
        footer={
          selectedOfflineRouter && (
            <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={async () => {
                  const list = selectedOfflineRouter.offlineCustomers ?? [];
                  const text = [
                    `PPPoE Offline — ${selectedOfflineRouter.name} (${list.length} klien):`,
                    ...list.map(
                      (c, idx) =>
                        `${idx + 1}. ${c.pppoeUsername} [${c.status}]${c.phoneWa && c.phoneWa !== '081200000000' ? ` - ${c.phoneWa}` : ''}${c.address ? ` (${c.address})` : ''}`,
                    ),
                  ].join('\n');
                  await navigator.clipboard.writeText(text).catch(() => {});
                  setCopiedOffline(true);
                  setTimeout(() => setCopiedOffline(false), 2500);
                }}
              >
                {copiedOffline ? <Check size={14} /> : <Copy size={14} />}
                {copiedOffline ? 'Daftar Disalin!' : 'Salin Daftar ke WA'}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setSelectedOfflineRouter(null)}
              >
                Tutup
              </button>
            </div>
          )
        }
      >
        {selectedOfflineRouter && (
          <div style={{ maxHeight: 420, overflow: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 42 }}>No</th>
                  <th>PPPoE Username</th>
                  <th>Status</th>
                  <th>No. WA</th>
                  <th>Alamat</th>
                </tr>
              </thead>
              <tbody>
                {(selectedOfflineRouter.offlineCustomers ?? []).map((c, idx) => (
                  <tr key={c.id}>
                    <td>{idx + 1}</td>
                    <td>
                      <div className="mono" style={{ fontWeight: 700 }}>{c.pppoeUsername}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{c.customerCode}</div>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          c.status === 'ISOLATED'
                            ? 'badge-warning'
                            : c.status === 'ACTIVE'
                              ? 'badge-danger'
                              : 'badge-neutral'
                        }`}
                      >
                        {c.status === 'ISOLATED' ? 'ISOLIR' : c.status}
                      </span>
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      {c.phoneWa && c.phoneWa !== '081200000000' ? c.phoneWa : '-'}
                    </td>
                    <td style={{ fontSize: 12 }}>{c.address || '-'}</td>
                  </tr>
                ))}
                {(selectedOfflineRouter.offlineCustomers ?? []).length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 20 }}>
                      Semua pelanggan PPPoE di router ini sedang online.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </div>
  );
}
