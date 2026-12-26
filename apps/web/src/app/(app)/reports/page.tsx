'use client';

import React, { useEffect, useState } from 'react';
import { Eye, FileSpreadsheet, FileText, MessageSquare } from 'lucide-react';
import {
  apiFetch,
  AuthUser,
  formatDate,
  formatDateTime,
  formatRupiah,
  getStoredToken,
  getStoredUser,
  METHOD_LABELS,
  MONTH_NAMES,
} from '@/lib/api';
import { Pagination } from '@/components/Pagination';
import { Modal } from '@/components/Modal';

interface RevenueReport {
  summary: { totalRevenue: number; transactionCount: number };
  byMethod: Record<string, { count: number; total: number }>;
  byPackage: Record<string, { count: number; total: number }>;
  byRouter: Record<string, { count: number; total: number }>;
  transactions: Array<{
    id: string;
    paymentNo: string;
    amount: string;
    method: string;
    paidAt: string;
    cashier?: { name: string } | null;
    gatewayName?: string | null;
    invoice: {
      invoiceNo: string;
      customer: {
        fullName: string;
        package: { name: string };
        router: { name: string; areaPop: string };
      };
    };
  }>;
}

interface CashierRow {
  userId: string | null;
  cashierName: string;
  email: string | null;
  role: string;
  isActive: boolean;
  restrictToAssignedCustomers: boolean;
  assignedCustomerCount: number;
  assignedTargetTotal: number;
  assignedPaidCount: number;
  assignedUnpaidCount: number;
  assignedPaidTotal: number;
  assignedUnpaidTotal: number;
  collectionRate: number;
  cashTotal: number;
  transferTotal: number;
  txCount: number;
  grandTotal: number;
}

interface CashierReport {
  period?: { month: number; year: number };
  cashiers: CashierRow[];
}

interface CollectorDetail {
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    isActive: boolean;
    restrictToAssignedCustomers: boolean;
  };
  period: { month: number; year: number };
  summary: {
    assignedCustomerCount: number;
    assignedTargetTotal: number;
    assignedPaidCount: number;
    assignedUnpaidCount: number;
    assignedPaidTotal: number;
    assignedUnpaidTotal: number;
    collectionRate: number;
    cashTotal: number;
    transferTotal: number;
    txCount: number;
    grandTotal: number;
  };
  assignedClients: Array<{
    customerId: string;
    customerCode: string;
    fullName: string;
    phoneWa: string;
    pppoeUsername: string;
    customerStatus: string;
    routerName: string;
    packageName: string;
    packagePrice: number;
    invoiceId: string | null;
    invoiceNo: string | null;
    invoiceStatus: string;
    totalAmount: number;
    paidAmount: number;
    remaining: number;
    paidAt: string | null;
    approvedBy: string | null;
  }>;
  paymentsReceived: Array<{
    id: string;
    paymentNo: string;
    paidAt: string;
    method: string;
    amount: number;
    notes: string | null;
    invoiceNo: string;
    period: string;
    customerCode: string;
    customerName: string;
    packageName: string;
  }>;
}

interface ArrearsReport {
  totalArrears: number;
  totalInvoices: number;
  buckets: {
    notDueYet: { count: number; total: number };
    days1to7: { count: number; total: number };
    days8to30: { count: number; total: number };
    over30Days: { count: number; total: number };
  };
  items: Array<{
    id: string;
    invoiceNo: string;
    period: string;
    dueDate: string;
    daysOverdue: number;
    bucket: string;
    remaining: number;
    status: string;
    customer: {
      customerCode: string;
      fullName: string;
      phoneWa: string;
      status: string;
      package: { name: string };
      router: { name: string };
    };
  }>;
}

interface ProfitLossReport {
  totalRevenue: number;
  totalExpense: number;
  netProfit: number;
  profitMargin: number;
  expenseByCategory: Record<string, number>;
  expenses: Array<{
    id: string;
    expenseDate: string;
    category: string;
    description: string;
    amount: string;
  }>;
}

export default function ReportsPage() {
  const now = new Date();
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const isRestrictedCashier = Boolean(
    currentUser &&
      currentUser.role !== 'OWNER' &&
      currentUser.role !== 'ADMIN' &&
      currentUser.restrictToAssignedCustomers,
  );

  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [tab, setTab] = useState<'revenue' | 'cashier' | 'arrears' | 'pnl'>('cashier');

  const [revenue, setRevenue] = useState<RevenueReport | null>(null);
  const [cashier, setCashier] = useState<CashierReport | null>(null);
  const [arrears, setArrears] = useState<ArrearsReport | null>(null);
  const [pnl, setPnl] = useState<ProfitLossReport | null>(null);
  const [revPage, setRevPage] = useState(1);
  const [revPageSize, setRevPageSize] = useState(20);
  const [arrPage, setArrPage] = useState(1);
  const [arrPageSize, setArrPageSize] = useState(20);
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  // Modal Detail Tanggung Jawab & Setoran per Akun Kasir
  const [collectorDetail, setCollectorDetail] = useState<CollectorDetail | null>(null);
  const [collectorLoading, setCollectorLoading] = useState(false);
  const [collectorModalOpen, setCollectorModalOpen] = useState(false);
  const [collectorSubTab, setCollectorSubTab] = useState<'clients' | 'payments'>('clients');

  useEffect(() => {
    const u = getStoredUser();
    setCurrentUser(u);
    if (u && (u.role === 'OWNER' || u.role === 'ADMIN')) {
      setTab('revenue');
    } else {
      setTab('cashier');
    }
  }, []);

  async function loadReports() {
    const qs = `month=${month}&year=${year}`;
    const [rev, cash, arr, pl] = await Promise.all([
      apiFetch<RevenueReport>(`/reports/revenue?${qs}`),
      apiFetch<CashierReport>(`/reports/cashier-reconciliation?${qs}`),
      apiFetch<ArrearsReport>('/reports/arrears'),
      apiFetch<ProfitLossReport>(`/reports/profit-loss?${qs}`),
    ]);
    setRevenue(rev);
    setCashier(cash);
    setArrears(arr);
    setPnl(pl);
    setRevPage(1);
    setArrPage(1);
  }

  useEffect(() => {
    loadReports().catch((err) =>
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal memuat laporan' }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, year]);

  async function openCollectorDetail(userId: string) {
    setCollectorModalOpen(true);
    setCollectorLoading(true);
    setCollectorSubTab('clients');
    setCollectorDetail(null);
    try {
      const detail = await apiFetch<CollectorDetail>(
        `/reports/collectors/${userId}?month=${month}&year=${year}`,
      );
      setCollectorDetail(detail);
    } catch (err) {
      setCollectorModalOpen(false);
      setBanner({
        type: 'danger',
        text: err instanceof Error ? err.message : 'Gagal memuat detail tanggung jawab kasir',
      });
    } finally {
      setCollectorLoading(false);
    }
  }

  function handleExport(type: 'excel' | 'pdf') {
    const token = getStoredToken();
    const url = `/api/reports/export/${type}?month=${month}&year=${year}&token=${encodeURIComponent(token || '')}`;
    window.open(url, '_blank');
  }

  async function sendReminderFromArrears(invoiceId: string) {
    try {
      await apiFetch(`/invoices/${invoiceId}/send-wa`, { method: 'POST' });
      setBanner({ type: 'success', text: 'Pengingat tunggakan WhatsApp berhasil dikirim.' });
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal mengirim WA' });
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Laporan Keuangan & Operasional</h1>
          <p className="page-subtitle">
            Analisis pendapatan, setoran kasir, umur piutang tunggakan, dan laba/rugi dengan ekspor Excel & PDF.
          </p>
        </div>
        <div className="actions-row">
          <select className="select" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
            {MONTH_NAMES.map((m, idx) => (
              <option key={m} value={idx + 1}>
                {m}
              </option>
            ))}
          </select>
          <select className="select" value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => handleExport('excel')}
            id="btn-export-excel"
          >
            <FileSpreadsheet size={15} />
            Export Excel (.xlsx)
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => handleExport('pdf')}
            id="btn-export-pdf"
          >
            <FileText size={15} />
            Export PDF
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
        <button type="button" className={`tab-btn ${tab === 'cashier' ? 'active' : ''}`} onClick={() => setTab('cashier')}>
          Tanggung Jawab & Setoran Kasir ({cashier?.cashiers.length ?? 0})
        </button>
        <button type="button" className={`tab-btn ${tab === 'revenue' ? 'active' : ''}`} onClick={() => setTab('revenue')}>
          Laporan Pendapatan
        </button>
        <button type="button" className={`tab-btn ${tab === 'arrears' ? 'active' : ''}`} onClick={() => setTab('arrears')}>
          Aging Tunggakan ({arrears?.totalInvoices ?? 0})
        </button>
        {!isRestrictedCashier && (
          <button type="button" className={`tab-btn ${tab === 'pnl' ? 'active' : ''}`} onClick={() => setTab('pnl')}>
            Laba / Rugi (P&L)
          </button>
        )}
      </div>

      {tab === 'revenue' && revenue && (
        <>
          <div className="grid-2">
            <div className="card">
              <div className="card-header">
                <h2 className="card-title">Breakdown per Metode Bayar</h2>
                <span className="mono" style={{ fontWeight: 700, color: 'var(--brand-text)' }}>
                  Total: {formatRupiah(revenue.summary.totalRevenue)}
                </span>
              </div>
              <div className="card-body">
                {Object.entries(revenue.byMethod).map(([method, stat]) => (
                  <div
                    key={method}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '8px 0',
                      borderBottom: '1px solid var(--border-subtle)',
                    }}
                  >
                    <span>
                      {METHOD_LABELS[method] || method} ({stat.count}x)
                    </span>
                    <strong className="mono">{formatRupiah(stat.total)}</strong>
                  </div>
                ))}
                {Object.keys(revenue.byMethod).length === 0 && (
                  <div style={{ color: 'var(--text-muted)' }}>Belum ada transaksi pada periode ini.</div>
                )}
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h2 className="card-title">Breakdown per Router / Area POP</h2>
              </div>
              <div className="card-body">
                {Object.entries(revenue.byRouter).map(([routerName, stat]) => (
                  <div
                    key={routerName}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '8px 0',
                      borderBottom: '1px solid var(--border-subtle)',
                    }}
                  >
                    <span>
                      {routerName} ({stat.count}x)
                    </span>
                    <strong className="mono">{formatRupiah(stat.total)}</strong>
                  </div>
                ))}
                {Object.keys(revenue.byRouter).length === 0 && (
                  <div style={{ color: 'var(--text-muted)' }}>Belum ada transaksi pada periode ini.</div>
                )}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h2 className="card-title">Rincian Transaksi Masuk ({revenue.summary.transactionCount})</h2>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Tanggal</th>
                    <th>No. Bayar</th>
                    <th>Pelanggan</th>
                    <th>Paket / Router</th>
                    <th>Metode</th>
                    <th>Kasir / Gateway</th>
                    <th style={{ textAlign: 'right' }}>Nominal</th>
                  </tr>
                </thead>
                <tbody>
                  {revenue.transactions
                    .slice((revPage - 1) * revPageSize, revPage * revPageSize)
                    .map((t) => (
                    <tr key={t.id}>
                      <td>{formatDateTime(t.paidAt)}</td>
                      <td className="mono">{t.paymentNo}</td>
                      <td style={{ fontWeight: 600 }}>{t.invoice.customer.fullName}</td>
                      <td>
                        <div>{t.invoice.customer.package.name}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          {t.invoice.customer.router.name}
                        </div>
                      </td>
                      <td>
                        <span className="badge badge-neutral">{METHOD_LABELS[t.method] || t.method}</span>
                      </td>
                      <td>{t.cashier?.name || t.gatewayName || 'Online'}</td>
                      <td className="mono" style={{ textAlign: 'right', fontWeight: 700, color: 'var(--success)' }}>
                        {formatRupiah(t.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              totalItems={revenue.transactions.length}
              currentPage={revPage}
              pageSize={revPageSize}
              onPageChange={setRevPage}
              onPageSizeChange={setRevPageSize}
              itemLabel="transaksi"
            />
          </div>
        </>
      )}

      {tab === 'cashier' && cashier && (
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                Laporan Tanggung Jawab & Setoran Kasir ({MONTH_NAMES[month - 1]} {year})
              </h2>
              <p className="card-desc">
                Pantau berapa klien yang menjadi tanggung jawab tiap akun kasir/kolektor, target bulanan, status lunas/belum bayar, serta total setoran tunai & transfer yang di-approve akun tersebut.
              </p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Akun Kasir / Kolektor</th>
                  <th>Tanggung Jawab Klien</th>
                  <th>Capaian Bulan Ini</th>
                  <th style={{ textAlign: 'right' }}>Setoran Diterima Akun Ini</th>
                  <th style={{ textAlign: 'right' }}>Sisa Belum Bayar</th>
                  <th style={{ textAlign: 'right' }}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {cashier.cashiers.map((c) => (
                  <tr key={c.userId || c.cashierName}>
                    <td>
                      <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span>{c.cashierName}</span>
                        {c.restrictToAssignedCustomers ? (
                          <span className="badge badge-warning">Kasir Terbatas</span>
                        ) : (
                          <span className="badge badge-neutral">{c.role}</span>
                        )}
                      </div>
                      {c.email && (
                        <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          {c.email}
                        </div>
                      )}
                    </td>
                    <td>
                      {c.assignedCustomerCount > 0 ? (
                        <div>
                          <div style={{ fontWeight: 700 }}>{c.assignedCustomerCount} klien</div>
                          <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                            Target: {formatRupiah(c.assignedTargetTotal)}
                          </div>
                        </div>
                      ) : (
                        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {c.restrictToAssignedCustomers ? 'Belum ada klien ditugaskan' : 'Akses semua klien'}
                        </span>
                      )}
                    </td>
                    <td>
                      {c.assignedCustomerCount > 0 ? (
                        <div style={{ minWidth: 140 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                            <span style={{ color: 'var(--success)', fontWeight: 600 }}>
                              {c.assignedPaidCount} lunas
                            </span>
                            <span style={{ color: c.assignedUnpaidCount > 0 ? 'var(--danger)' : 'var(--text-muted)' }}>
                              {c.assignedUnpaidCount} belum
                            </span>
                          </div>
                          <div
                            style={{
                              height: 6,
                              borderRadius: 99,
                              background: 'var(--bg-subtle)',
                              overflow: 'hidden',
                            }}
                          >
                            <div
                              style={{
                                width: `${Math.min(100, c.collectionRate)}%`,
                                height: '100%',
                                background:
                                  c.collectionRate >= 80
                                    ? 'var(--success)'
                                    : c.collectionRate >= 40
                                      ? 'var(--warning)'
                                      : 'var(--danger)',
                              }}
                            />
                          </div>
                          <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                            {c.collectionRate}% tertagih ({formatRupiah(c.assignedPaidTotal)})
                          </div>
                        </div>
                      ) : (
                        <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          {c.txCount} transaksi di-approve
                        </span>
                      )}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div className="mono" style={{ fontWeight: 800, color: 'var(--brand-text)' }}>
                        {formatRupiah(c.grandTotal)}
                      </div>
                      <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                        Tunai {formatRupiah(c.cashTotal)} • TF {formatRupiah(c.transferTotal)}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {c.txCount} transaksi di-approve
                      </div>
                    </td>
                    <td className="mono" style={{ textAlign: 'right', fontWeight: 700, color: c.assignedUnpaidTotal > 0 ? 'var(--danger)' : 'var(--success)' }}>
                      {c.assignedCustomerCount > 0 ? formatRupiah(c.assignedUnpaidTotal) : '-'}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {c.userId ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openCollectorDetail(c.userId!)}
                        >
                          <Eye size={13} />
                          Detail & Klien
                        </button>
                      ) : (
                        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>-</span>
                      )}
                    </td>
                  </tr>
                ))}
                {cashier.cashiers.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                      Belum ada akun kasir / kolektor atau penerimaan pada periode ini.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'arrears' && arrears && (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-head"><span>Belum Jatuh Tempo</span></div>
              <div className="kpi-value">{formatRupiah(arrears.buckets.notDueYet.total)}</div>
              <div className="kpi-foot">{arrears.buckets.notDueYet.count} invoice</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-head"><span>Tunggakan 1 – 7 Hari</span></div>
              <div className="kpi-value" style={{ color: 'var(--warning)' }}>
                {formatRupiah(arrears.buckets.days1to7.total)}
              </div>
              <div className="kpi-foot">{arrears.buckets.days1to7.count} invoice</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-head"><span>Tunggakan 8 – 30 Hari</span></div>
              <div className="kpi-value" style={{ color: 'var(--danger)' }}>
                {formatRupiah(arrears.buckets.days8to30.total)}
              </div>
              <div className="kpi-foot">{arrears.buckets.days8to30.count} invoice</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-head"><span>Tunggakan &gt; 30 Hari</span></div>
              <div className="kpi-value" style={{ color: 'var(--danger)' }}>
                {formatRupiah(arrears.buckets.over30Days.total)}
              </div>
              <div className="kpi-foot">{arrears.buckets.over30Days.count} invoice</div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h2 className="card-title">Daftar Piutang Pelanggan ({formatRupiah(arrears.totalArrears)})</h2>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Invoice / Periode</th>
                    <th>Pelanggan</th>
                    <th>Jatuh Tempo</th>
                    <th>Umur Tunggakan</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right' }}>Sisa Tagihan</th>
                    <th style={{ textAlign: 'right' }}>Tindakan</th>
                  </tr>
                </thead>
                <tbody>
                  {arrears.items
                    .slice((arrPage - 1) * arrPageSize, arrPage * arrPageSize)
                    .map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className="mono" style={{ fontWeight: 700 }}>{item.invoiceNo}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{item.period}</div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{item.customer.fullName}</div>
                        <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          {item.customer.phoneWa} • {item.customer.router.name}
                        </div>
                      </td>
                      <td>{formatDate(item.dueDate)}</td>
                      <td>
                        <span className={`badge ${item.daysOverdue > 0 ? 'badge-danger' : 'badge-warning'}`}>
                          {item.daysOverdue > 0 ? `Telat ${item.daysOverdue} hari (${item.bucket})` : item.bucket}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${item.customer.status === 'ISOLATED' ? 'badge-danger' : 'badge-neutral'}`}>
                          {item.customer.status}
                        </span>
                      </td>
                      <td className="mono" style={{ textAlign: 'right', fontWeight: 700, color: 'var(--danger)' }}>
                        {formatRupiah(item.remaining)}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => sendReminderFromArrears(item.id)}
                        >
                          <MessageSquare size={13} />
                          Tagih WA
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              totalItems={arrears.items.length}
              currentPage={arrPage}
              pageSize={arrPageSize}
              onPageChange={setArrPage}
              onPageSizeChange={setArrPageSize}
              itemLabel="piutang"
            />
          </div>
        </>
      )}

      {tab === 'pnl' && pnl && (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-head"><span>Total Pendapatan</span></div>
              <div className="kpi-value" style={{ color: 'var(--success)' }}>{formatRupiah(pnl.totalRevenue)}</div>
              <div className="kpi-foot">{MONTH_NAMES[month - 1]} {year}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-head"><span>Total Pengeluaran</span></div>
              <div className="kpi-value" style={{ color: 'var(--danger)' }}>{formatRupiah(pnl.totalExpense)}</div>
              <div className="kpi-foot">{pnl.expenses.length} pos biaya</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-head"><span>Laba Bersih (Net Profit)</span></div>
              <div className="kpi-value" style={{ color: pnl.netProfit >= 0 ? 'var(--brand-text)' : 'var(--danger)' }}>
                {formatRupiah(pnl.netProfit)}
              </div>
              <div className="kpi-foot">Pendapatan − Pengeluaran</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-head"><span>Margin Laba</span></div>
              <div className="kpi-value">{pnl.profitMargin}%</div>
              <div className="kpi-foot">Efisiensi operasional</div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h2 className="card-title">Komposisi Pengeluaran Operasional</h2>
            </div>
            <div className="card-body">
              {Object.entries(pnl.expenseByCategory).map(([cat, amt]) => (
                <div
                  key={cat}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    padding: '9px 0',
                    borderBottom: '1px solid var(--border-subtle)',
                  }}
                >
                  <span className="badge badge-neutral">{cat}</span>
                  <strong className="mono">{formatRupiah(amt)}</strong>
                </div>
              ))}
              {Object.keys(pnl.expenseByCategory).length === 0 && (
                <div style={{ color: 'var(--text-muted)' }}>Belum ada pengeluaran tercatat di periode ini.</div>
              )}
            </div>
          </div>
        </>
      )}

      {/* === MODAL DETAIL TANGGUNG JAWAB & SETORAN KASIR === */}
      <Modal
        open={collectorModalOpen}
        title={
          collectorDetail
            ? `Laporan Bulanan — ${collectorDetail.user.name} (${MONTH_NAMES[month - 1]} ${year})`
            : 'Memuat Detail Laporan Kasir...'
        }
        onClose={() => setCollectorModalOpen(false)}
        maxWidth={860}
      >
        {collectorLoading && (
          <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>
            Memuat rincian tanggung jawab klien & setoran...
          </div>
        )}

        {collectorDetail && !collectorLoading && (
          <div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))',
                gap: 10,
                marginBottom: 14,
              }}
            >
              <div style={{ padding: 11, borderRadius: 10, background: 'var(--bg-canvas)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Klien Tanggung Jawab</div>
                <div className="mono" style={{ fontSize: 18, fontWeight: 800 }}>
                  {collectorDetail.summary.assignedCustomerCount} klien
                </div>
                <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Target {formatRupiah(collectorDetail.summary.assignedTargetTotal)}
                </div>
              </div>

              <div style={{ padding: 11, borderRadius: 10, background: 'var(--bg-canvas)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Status Pelunasan Klien</div>
                <div className="mono" style={{ fontSize: 18, fontWeight: 800, color: 'var(--success)' }}>
                  {collectorDetail.summary.collectionRate}%
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {collectorDetail.summary.assignedPaidCount} lunas • {collectorDetail.summary.assignedUnpaidCount} belum
                </div>
              </div>

              <div style={{ padding: 11, borderRadius: 10, background: 'var(--bg-canvas)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Uang Diterima Akun Ini</div>
                <div className="mono" style={{ fontSize: 18, fontWeight: 800, color: 'var(--brand-text)' }}>
                  {formatRupiah(collectorDetail.summary.grandTotal)}
                </div>
                <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Tunai {formatRupiah(collectorDetail.summary.cashTotal)} • TF {formatRupiah(collectorDetail.summary.transferTotal)}
                </div>
              </div>

              <div style={{ padding: 11, borderRadius: 10, background: 'var(--bg-canvas)', border: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Sisa Belum Tertagih</div>
                <div className="mono" style={{ fontSize: 18, fontWeight: 800, color: collectorDetail.summary.assignedUnpaidTotal > 0 ? 'var(--danger)' : 'var(--success)' }}>
                  {formatRupiah(collectorDetail.summary.assignedUnpaidTotal)}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {collectorDetail.summary.txCount} transaksi di-approve
                </div>
              </div>
            </div>

            <div className="tabs" style={{ marginBottom: 12 }}>
              <button
                type="button"
                className={`tab-btn ${collectorSubTab === 'clients' ? 'active' : ''}`}
                onClick={() => setCollectorSubTab('clients')}
              >
                Klien Tanggung Jawab ({collectorDetail.assignedClients.length})
              </button>
              <button
                type="button"
                className={`tab-btn ${collectorSubTab === 'payments' ? 'active' : ''}`}
                onClick={() => setCollectorSubTab('payments')}
              >
                Riwayat Setoran / Approval ({collectorDetail.paymentsReceived.length})
              </button>
            </div>

            {collectorSubTab === 'clients' && (
              <div className="table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Pelanggan</th>
                      <th>Paket</th>
                      <th>Status Bulan Ini</th>
                      <th style={{ textAlign: 'right' }}>Tagihan</th>
                      <th style={{ textAlign: 'right' }}>Sisa</th>
                    </tr>
                  </thead>
                  <tbody>
                    {collectorDetail.assignedClients.map((cl) => (
                      <tr key={cl.customerId}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{cl.fullName}</div>
                          <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {cl.pppoeUsername} • {cl.routerName}
                          </div>
                        </td>
                        <td>
                          <div>{cl.packageName}</div>
                          <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {formatRupiah(cl.packagePrice)}
                          </div>
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              cl.invoiceStatus === 'PAID'
                                ? 'badge-success'
                                : cl.invoiceStatus === 'OVERDUE'
                                  ? 'badge-danger'
                                  : cl.invoiceStatus === 'GRATIS'
                                    ? 'badge-neutral'
                                    : 'badge-warning'
                            }`}
                          >
                            {cl.invoiceStatus === 'BELUM_TERBIT' ? 'BELUM TERBIT' : cl.invoiceStatus}
                          </span>
                          {cl.approvedBy && (
                            <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 2 }}>
                              Oleh: {cl.approvedBy}
                            </div>
                          )}
                        </td>
                        <td className="mono" style={{ textAlign: 'right' }}>
                          {formatRupiah(cl.totalAmount)}
                        </td>
                        <td
                          className="mono"
                          style={{
                            textAlign: 'right',
                            fontWeight: 700,
                            color: cl.remaining > 0 ? 'var(--danger)' : 'var(--success)',
                          }}
                        >
                          {formatRupiah(cl.remaining)}
                        </td>
                      </tr>
                    ))}
                    {collectorDetail.assignedClients.length === 0 && (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                          Belum ada pelanggan yang ditugaskan khusus ke akun ini.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {collectorSubTab === 'payments' && (
              <div className="table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Waktu Approve</th>
                      <th>Pelanggan & Invoice</th>
                      <th>Metode</th>
                      <th style={{ textAlign: 'right' }}>Nominal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {collectorDetail.paymentsReceived.map((pm) => (
                      <tr key={pm.id}>
                        <td style={{ fontSize: 12 }}>{formatDateTime(pm.paidAt)}</td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{pm.customerName}</div>
                          <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {pm.invoiceNo} • {pm.period} ({pm.packageName})
                          </div>
                        </td>
                        <td>
                          <span className="badge badge-neutral">{METHOD_LABELS[pm.method] || pm.method}</span>
                        </td>
                        <td className="mono" style={{ textAlign: 'right', fontWeight: 700, color: 'var(--success)' }}>
                          {formatRupiah(pm.amount)}
                        </td>
                      </tr>
                    ))}
                    {collectorDetail.paymentsReceived.length === 0 && (
                      <tr>
                        <td colSpan={4} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                          Belum ada pembayaran manual yang di-approve akun ini pada periode {MONTH_NAMES[month - 1]} {year}.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
