'use client';

import React, { useEffect, useState } from 'react';
import { FileSpreadsheet, FileText, MessageSquare } from 'lucide-react';
import {
  apiFetch,
  formatDate,
  formatDateTime,
  formatRupiah,
  getStoredToken,
  METHOD_LABELS,
  MONTH_NAMES,
} from '@/lib/api';
import { Pagination } from '@/components/Pagination';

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

interface CashierReport {
  cashiers: Array<{
    cashierName: string;
    cashTotal: number;
    transferTotal: number;
    txCount: number;
    grandTotal: number;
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
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [tab, setTab] = useState<'revenue' | 'cashier' | 'arrears' | 'pnl'>('revenue');

  const [revenue, setRevenue] = useState<RevenueReport | null>(null);
  const [cashier, setCashier] = useState<CashierReport | null>(null);
  const [arrears, setArrears] = useState<ArrearsReport | null>(null);
  const [pnl, setPnl] = useState<ProfitLossReport | null>(null);
  const [revPage, setRevPage] = useState(1);
  const [revPageSize, setRevPageSize] = useState(20);
  const [arrPage, setArrPage] = useState(1);
  const [arrPageSize, setArrPageSize] = useState(20);
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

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
        <button type="button" className={`tab-btn ${tab === 'revenue' ? 'active' : ''}`} onClick={() => setTab('revenue')}>
          Laporan Pendapatan
        </button>
        <button type="button" className={`tab-btn ${tab === 'cashier' ? 'active' : ''}`} onClick={() => setTab('cashier')}>
          Rekonsiliasi Kasir
        </button>
        <button type="button" className={`tab-btn ${tab === 'arrears' ? 'active' : ''}`} onClick={() => setTab('arrears')}>
          Aging Tunggakan ({arrears?.totalInvoices ?? 0})
        </button>
        <button type="button" className={`tab-btn ${tab === 'pnl' ? 'active' : ''}`} onClick={() => setTab('pnl')}>
          Laba / Rugi (P&L)
        </button>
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
              <h2 className="card-title">Rekonsiliasi Setoran Kasir ({MONTH_NAMES[month - 1]} {year})</h2>
              <p className="card-desc">Total uang tunai dan transfer manual yang diterima masing-masing kasir</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Nama Kasir</th>
                  <th>Jumlah Transaksi</th>
                  <th style={{ textAlign: 'right' }}>Tunai (Cash)</th>
                  <th style={{ textAlign: 'right' }}>Transfer Manual</th>
                  <th style={{ textAlign: 'right' }}>Total Setoran</th>
                </tr>
              </thead>
              <tbody>
                {cashier.cashiers.map((c) => (
                  <tr key={c.cashierName}>
                    <td style={{ fontWeight: 700 }}>{c.cashierName}</td>
                    <td className="mono">{c.txCount} transaksi</td>
                    <td className="mono" style={{ textAlign: 'right' }}>{formatRupiah(c.cashTotal)}</td>
                    <td className="mono" style={{ textAlign: 'right' }}>{formatRupiah(c.transferTotal)}</td>
                    <td className="mono" style={{ textAlign: 'right', fontWeight: 700, color: 'var(--brand-text)' }}>
                      {formatRupiah(c.grandTotal)}
                    </td>
                  </tr>
                ))}
                {cashier.cashiers.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                      Belum ada penerimaan kasir pada periode ini.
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
    </div>
  );
}
