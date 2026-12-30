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
import { WaBillingTemplateModal } from '@/components/WaBillingTemplateModal';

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
  collectedClientCount: number;
  cashTotal: number;
  transferTotal: number;
  txCount: number;
  grandTotal: number;
}

interface OwnerSummary {
  totalRevenueAll: number;
  totalCash: number;
  totalTransfer: number;
  totalOnlineGateway: number;
  totalCollectedClients: number;
  totalTransactions: number;
  staffCount: number;
}

interface CashierReport {
  period?: { month: number; year: number };
  ownerSummary?: OwnerSummary;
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
    collectedClientCount: number;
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
    pppoeUsername: string;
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
  const isAdminOrOwner = Boolean(
    currentUser && (currentUser.role === 'OWNER' || currentUser.role === 'ADMIN'),
  );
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

  // Filter per user di tab Laporan per User & Rekap ('ALL' = Rekap Owner, atau userId spesifik mis. Rizky)
  const [selectedUserId, setSelectedUserId] = useState<string>('ALL');
  const [inlineUserDetail, setInlineUserDetail] = useState<CollectorDetail | null>(null);
  const [inlineUserLoading, setInlineUserLoading] = useState(false);
  const [inlineSubTab, setInlineSubTab] = useState<'payments' | 'clients'>('payments');
  const [inlineClientFilter, setInlineClientFilter] = useState<'ALL' | 'PAID' | 'UNPAID'>('ALL');
  const [openWaTemplateModal, setOpenWaTemplateModal] = useState(false);

  useEffect(() => {
    const u = getStoredUser();
    setCurrentUser(u);
    setTab('cashier');
    if (u && u.role !== 'OWNER' && u.role !== 'ADMIN') {
      setSelectedUserId(u.id);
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

  useEffect(() => {
    if (!selectedUserId || selectedUserId === 'ALL') {
      setInlineUserDetail(null);
      return;
    }
    let cancelled = false;
    setInlineUserLoading(true);
    apiFetch<CollectorDetail>(`/reports/collectors/${selectedUserId}?month=${month}&year=${year}`)
      .then((detail) => {
        if (!cancelled) {
          setInlineUserDetail(detail);
          setInlineSubTab('payments');
          setInlineClientFilter('ALL');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setInlineUserDetail(null);
          setBanner({
            type: 'danger',
            text: err instanceof Error ? err.message : 'Gagal memuat laporan per user',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setInlineUserLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedUserId, month, year]);

  function handleExport(type: 'excel' | 'pdf', userId?: string) {
    const token = getStoredToken();
    const targetUser = userId && userId !== 'ALL' ? `&userId=${encodeURIComponent(userId)}` : '';
    const url = `/api/reports/export/${type}?month=${month}&year=${year}${targetUser}&token=${encodeURIComponent(token || '')}`;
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
            onClick={() => handleExport('excel', selectedUserId !== 'ALL' ? selectedUserId : undefined)}
            id="btn-export-excel"
          >
            <FileSpreadsheet size={15} />
            {isAdminOrOwner && selectedUserId === 'ALL'
              ? 'Export Rekap Excel'
              : 'Export Excel (.xlsx)'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => handleExport('pdf', selectedUserId !== 'ALL' ? selectedUserId : undefined)}
            id="btn-export-pdf"
          >
            <FileText size={15} />
            {isAdminOrOwner && selectedUserId === 'ALL' ? 'Export Rekap PDF' : 'Export PDF'}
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
          {isAdminOrOwner
            ? `Rekap & Laporan per User (${cashier?.cashiers.length ?? 0})`
            : 'Laporan Collect Saya'}
        </button>
        <button type="button" className={`tab-btn ${tab === 'revenue' ? 'active' : ''}`} onClick={() => setTab('revenue')}>
          {isAdminOrOwner ? 'Semua Pendapatan' : 'Riwayat Pembayaran'}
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Rekap Semua Pendapatan Khusus Owner / Admin */}
          {isAdminOrOwner && cashier.ownerSummary && (
            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-head">
                  <span>Rekap Semua Pendapatan (Owner)</span>
                </div>
                <div className="kpi-value" style={{ color: 'var(--success)' }}>
                  {formatRupiah(cashier.ownerSummary.totalRevenueAll)}
                </div>
                <div className="kpi-foot">
                  Gabungan seluruh user &amp; payment gateway ({MONTH_NAMES[month - 1]} {year})
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-head">
                  <span>Total Klien Sudah Di-collect</span>
                </div>
                <div className="kpi-value" style={{ color: 'var(--brand-text)' }}>
                  {cashier.ownerSummary.totalCollectedClients} klien
                </div>
                <div className="kpi-foot">
                  {cashier.ownerSummary.totalTransactions} transaksi pembayaran masuk
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-head">
                  <span>Tunai vs Transfer (Semua User)</span>
                </div>
                <div className="kpi-value" style={{ fontSize: 18 }}>
                  {formatRupiah(cashier.ownerSummary.totalCash)}
                </div>
                <div className="kpi-foot">
                  Transfer Bank: <strong>{formatRupiah(cashier.ownerSummary.totalTransfer)}</strong>
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-head">
                  <span>Online Gateway &amp; User Aktif</span>
                </div>
                <div className="kpi-value" style={{ fontSize: 18 }}>
                  {formatRupiah(cashier.ownerSummary.totalOnlineGateway)}
                </div>
                <div className="kpi-foot">
                  {cashier.ownerSummary.staffCount} akun user / kolektor tercatat
                </div>
              </div>
            </div>
          )}

          {/* Header Filter Pilih User (Owner bisa pilih Rekap Semua atau 1 User tertentu mis. Rizky) */}
          <div className="card">
            <div className="card-header" style={{ flexWrap: 'wrap', gap: 12 }}>
              <div>
                <h2 className="card-title">
                  {selectedUserId === 'ALL'
                    ? `Rekap Laporan per User (${MONTH_NAMES[month - 1]} ${year})`
                    : `Laporan Detail User: ${inlineUserDetail?.user.name || currentUser?.name || ''} (${MONTH_NAMES[month - 1]} ${year})`}
                </h2>
                <p className="card-desc">
                  {selectedUserId === 'ALL'
                    ? 'Lihat jumlah klien yang sudah di-collect setiap user beserta total setorannya. Pilih salah satu user untuk melihat detail daftar nama kliennya atau ekspor langsung.'
                    : 'Rincian berapa klien yang sudah di-collect oleh user ini beserta daftar nama klien dan status klien binaan.'}
                </p>
              </div>
              {isAdminOrOwner && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <select
                    className="select"
                    value={selectedUserId}
                    onChange={(e) => setSelectedUserId(e.target.value)}
                    aria-label="Pilih User untuk Laporan"
                    id="select-report-user"
                  >
                    <option value="ALL">Semua User (Rekap Owner)</option>
                    {cashier.cashiers
                      .filter((c) => Boolean(c.userId))
                      .map((c) => (
                        <option key={c.userId!} value={c.userId!}>
                          {c.cashierName} ({c.collectedClientCount} klien • {formatRupiah(c.grandTotal)})
                        </option>
                      ))}
                  </select>
                  {selectedUserId !== 'ALL' && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setSelectedUserId('ALL')}
                    >
                      Kembali ke Semua User
                    </button>
                  )}
                </div>
              )}
            </div>

            {selectedUserId === 'ALL' ? (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Nama User / Kolektor</th>
                      <th>Sudah Di-collect</th>
                      <th>Tanggung Jawab Klien</th>
                      <th style={{ textAlign: 'right' }}>Total Setoran Masuk</th>
                      <th style={{ textAlign: 'right' }}>Sisa Belum Bayar</th>
                      <th style={{ textAlign: 'right' }}>Aksi &amp; Ekspor</th>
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
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span
                              className={`badge ${
                                c.collectedClientCount > 0 ? 'badge-success' : 'badge-neutral'
                              }`}
                            >
                              {c.collectedClientCount} klien
                            </span>
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
                            {c.txCount} transaksi di-approve
                          </div>
                        </td>
                        <td>
                          {c.assignedCustomerCount > 0 ? (
                            <div style={{ minWidth: 150 }}>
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
                                {c.assignedCustomerCount} klien • {c.collectionRate}% ({formatRupiah(c.assignedTargetTotal)})
                              </div>
                            </div>
                          ) : (
                            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                              {c.restrictToAssignedCustomers ? 'Belum ada klien ditugaskan' : 'Akses semua klien'}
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
                        </td>
                        <td className="mono" style={{ textAlign: 'right', fontWeight: 700, color: c.assignedUnpaidTotal > 0 ? 'var(--danger)' : 'var(--success)' }}>
                          {c.assignedCustomerCount > 0 ? formatRupiah(c.assignedUnpaidTotal) : '-'}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          {c.userId ? (
                            <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => setSelectedUserId(c.userId!)}
                                title={`Buka laporan detail ${c.cashierName}`}
                              >
                                <Eye size={13} />
                                Detail Klien
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => handleExport('excel', c.userId!)}
                                title={`Export Excel khusus ${c.cashierName}`}
                              >
                                <FileSpreadsheet size={13} />
                                Excel
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => handleExport('pdf', c.userId!)}
                                title={`Export PDF khusus ${c.cashierName}`}
                              >
                                <FileText size={13} />
                                PDF
                              </button>
                            </div>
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
            ) : (
              <div className="card-body">
                {inlineUserLoading ? (
                  <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>
                    Memuat detail laporan user...
                  </div>
                ) : inlineUserDetail ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                        gap: 10,
                      }}
                    >
                      <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-canvas)', border: '1px solid var(--border-subtle)' }}>
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Klien Sudah Di-collect</div>
                        <div className="mono" style={{ fontSize: 20, fontWeight: 800, color: 'var(--success)' }}>
                          {inlineUserDetail.summary.collectedClientCount} klien
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {inlineUserDetail.summary.txCount} transaksi di-approve
                        </div>
                      </div>

                      <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-canvas)', border: '1px solid var(--border-subtle)' }}>
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Total Setoran Masuk</div>
                        <div className="mono" style={{ fontSize: 20, fontWeight: 800, color: 'var(--brand-text)' }}>
                          {formatRupiah(inlineUserDetail.summary.grandTotal)}
                        </div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          Tunai {formatRupiah(inlineUserDetail.summary.cashTotal)} • TF {formatRupiah(inlineUserDetail.summary.transferTotal)}
                        </div>
                      </div>

                      <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-canvas)', border: '1px solid var(--border-subtle)' }}>
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Klien Tanggung Jawab</div>
                        <div className="mono" style={{ fontSize: 20, fontWeight: 800 }}>
                          {inlineUserDetail.summary.assignedCustomerCount} klien
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {inlineUserDetail.summary.assignedPaidCount} lunas • {inlineUserDetail.summary.assignedUnpaidCount} belum ({inlineUserDetail.summary.collectionRate}%)
                        </div>
                      </div>

                      <div style={{ padding: 12, borderRadius: 10, background: 'var(--bg-canvas)', border: '1px solid var(--border-subtle)' }}>
                        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Sisa Belum Tertagih</div>
                        <div
                          className="mono"
                          style={{
                            fontSize: 20,
                            fontWeight: 800,
                            color: inlineUserDetail.summary.assignedUnpaidTotal > 0 ? 'var(--danger)' : 'var(--success)',
                          }}
                        >
                          {formatRupiah(inlineUserDetail.summary.assignedUnpaidTotal)}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          Target {formatRupiah(inlineUserDetail.summary.assignedTargetTotal)}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <div className="tabs" style={{ marginBottom: 0 }}>
                        <button
                          type="button"
                          className={`tab-btn ${inlineSubTab === 'payments' ? 'active' : ''}`}
                          onClick={() => setInlineSubTab('payments')}
                        >
                          Detail Klien Sudah Di-collect ({inlineUserDetail.paymentsReceived.length})
                        </button>
                        <button
                          type="button"
                          className={`tab-btn ${inlineSubTab === 'clients' ? 'active' : ''}`}
                          onClick={() => setInlineSubTab('clients')}
                        >
                          Daftar Klien Binaan ({inlineUserDetail.assignedClients.length})
                        </button>
                      </div>

                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => handleExport('excel', inlineUserDetail.user.id)}
                        >
                          <FileSpreadsheet size={13} />
                          Export Excel ({inlineUserDetail.user.name})
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => handleExport('pdf', inlineUserDetail.user.id)}
                        >
                          <FileText size={13} />
                          Export PDF ({inlineUserDetail.user.name})
                        </button>
                      </div>
                    </div>

                    {inlineSubTab === 'payments' && (
                      <div className="table-wrap">
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th style={{ width: 42 }}>No</th>
                              <th>Tanggal Bayar</th>
                              <th>Nama Klien &amp; PPPoE</th>
                              <th>Invoice &amp; Paket</th>
                              <th>Metode</th>
                              <th style={{ textAlign: 'right' }}>Nominal</th>
                            </tr>
                          </thead>
                          <tbody>
                            {inlineUserDetail.paymentsReceived.map((pm, idx) => (
                              <tr key={pm.id}>
                                <td>{idx + 1}</td>
                                <td style={{ fontSize: 12 }}>{formatDateTime(pm.paidAt)}</td>
                                <td>
                                  <div style={{ fontWeight: 700 }}>{pm.customerName}</div>
                                  <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                    {pm.pppoeUsername} • {pm.customerCode}
                                  </div>
                                </td>
                                <td>
                                  <div className="mono" style={{ fontSize: 12 }}>{pm.invoiceNo}</div>
                                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                    {pm.packageName} • {pm.period}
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
                            {inlineUserDetail.paymentsReceived.length === 0 && (
                              <tr>
                                <td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                                  Belum ada klien yang di-collect oleh {inlineUserDetail.user.name} pada periode {MONTH_NAMES[month - 1]} {year}.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {inlineSubTab === 'clients' && (
                      <>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className={`btn btn-sm ${inlineClientFilter === 'ALL' ? 'btn-primary' : 'btn-secondary'}`}
                            onClick={() => setInlineClientFilter('ALL')}
                          >
                            Semua ({inlineUserDetail.assignedClients.length})
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${inlineClientFilter === 'PAID' ? 'btn-primary' : 'btn-secondary'}`}
                            onClick={() => setInlineClientFilter('PAID')}
                          >
                            Sudah Bayar ({inlineUserDetail.summary.assignedPaidCount})
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm ${inlineClientFilter === 'UNPAID' ? 'btn-primary' : 'btn-secondary'}`}
                            onClick={() => setInlineClientFilter('UNPAID')}
                          >
                            Belum Bayar ({inlineUserDetail.summary.assignedUnpaidCount})
                          </button>
                        </div>
                        <div className="table-wrap">
                          <table className="data-table">
                            <thead>
                              <tr>
                                <th style={{ width: 42 }}>No</th>
                                <th>Nama Klien &amp; PPPoE</th>
                                <th>Paket</th>
                                <th>Status Bulan Ini</th>
                                <th style={{ textAlign: 'right' }}>Tagihan</th>
                                <th style={{ textAlign: 'right' }}>Sisa</th>
                              </tr>
                            </thead>
                            <tbody>
                              {inlineUserDetail.assignedClients
                                .filter((cl) => {
                                  if (inlineClientFilter === 'PAID') return cl.invoiceStatus === 'PAID';
                                  if (inlineClientFilter === 'UNPAID') {
                                    return cl.invoiceStatus !== 'PAID' && cl.invoiceStatus !== 'GRATIS' && cl.remaining > 0;
                                  }
                                  return true;
                                })
                                .map((cl, idx) => (
                                  <tr key={cl.customerId}>
                                    <td>{idx + 1}</td>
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
                                          Di-collect: {cl.approvedBy}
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
                              {inlineUserDetail.assignedClients.length === 0 && (
                                <tr>
                                  <td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                                    Belum ada pelanggan yang ditugaskan khusus ke akun ini.
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
                    Data laporan user tidak ditemukan.
                  </div>
                )}
              </div>
            )}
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
            <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
              <h2 className="card-title">Daftar Piutang Pelanggan ({formatRupiah(arrears.totalArrears)})</h2>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setOpenWaTemplateModal(true)}
                id="btn-open-wa-template-from-arrears"
              >
                <MessageSquare size={14} />
                Penagihan WA (Template SOP)
              </button>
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

      <WaBillingTemplateModal
        open={openWaTemplateModal}
        initialFilter="OVERDUE"
        onClose={() => setOpenWaTemplateModal(false)}
        onSent={(msg) => {
          setBanner({ type: 'success', text: msg });
        }}
      />
    </div>
  );
}
