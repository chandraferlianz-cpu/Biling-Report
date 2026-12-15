'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  FilePlus2,
  ShieldAlert,
  MessageSquare,
  Banknote,
  ExternalLink,
  Printer,
  Search,
  CalendarRange,
  CheckSquare,
  RefreshCw,
} from 'lucide-react';
import { apiFetch, formatDate, formatDateTime, formatRupiah, MONTH_NAMES } from '@/lib/api';
import { Modal } from '@/components/Modal';
import { Pagination } from '@/components/Pagination';
import { LiveStatusBadge, useLiveMikrotikSessions } from '@/components/LiveStatusBadge';
import { ReceiptData, ThermalReceipt } from '@/components/ThermalReceipt';

interface InvoiceItem {
  id: string;
  invoiceNo: string;
  periodMonth: number;
  periodYear: number;
  dueDate: string;
  totalAmount: string;
  paidAmount: string;
  status: 'UNPAID' | 'PARTIAL' | 'PAID' | 'OVERDUE' | 'VOID';
  paymentToken: string;
  customer: {
    id: string;
    customerCode: string;
    fullName: string;
    phoneWa: string;
    pppoeUsername: string;
    status: string;
    package: { name: string; bandwidthLabel: string };
    router: { id?: string; name: string; areaPop: string };
  };
  payments: Array<{
    id: string;
    paymentNo: string;
    amount: string;
    method: string;
    paidAt: string;
    cashier?: { name: string } | null;
  }>;
}

interface CustomerOption {
  id: string;
  customerCode: string;
  fullName: string;
  pppoeUsername: string;
  status: string;
  router: { name: string };
  package: { name: string; bandwidthLabel: string; price: string; taxPercent?: string };
}

interface NotificationLogItem {
  id: string;
  type: string;
  recipientPhone: string;
  messageBody: string;
  status: string;
  providerName?: string;
  sentAt?: string;
  createdAt: string;
  customer: { customerCode: string; fullName: string };
  invoice?: { invoiceNo: string } | null;
}

export default function BillingPage() {
  const now = new Date();
  const [tab, setTab] = useState<'invoices' | 'notifications'>('invoices');
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [notifications, setNotifications] = useState<NotificationLogItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [routerFilter, setRouterFilter] = useState('ALL');
  const [liveFilter, setLiveFilter] = useState<'ALL' | 'ONLINE' | 'OFFLINE'>('ALL');
  const [search, setSearch] = useState('');
  const [invPage, setInvPage] = useState(1);
  const [invPageSize, setInvPageSize] = useState(20);
  const [waPage, setWaPage] = useState(1);
  const [waPageSize, setWaPageSize] = useState(20);
  const [busy, setBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  const liveSessions = useLiveMikrotikSessions(30000);

  // Single payment modal
  const [payModalInv, setPayModalInv] = useState<InvoiceItem | null>(null);
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payMethod, setPayMethod] = useState<'CASH' | 'BANK_TRANSFER'>('CASH');
  const [payNotes, setPayNotes] = useState('');
  const [receiptData, setReceiptData] = useState<ReceiptData | null>(null);

  // Bulk payment (Pembayaran Massal)
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [openBulkModal, setOpenBulkModal] = useState(false);
  const [bulkMethod, setBulkMethod] = useState<'CASH' | 'BANK_TRANSFER'>('CASH');
  const [bulkNotes, setBulkNotes] = useState('');
  const [bulkSendWa, setBulkSendWa] = useState(true);

  // Multi-month advance payment (Pembayaran Masa Aktif Multi-Bulan)
  const [openMultiModal, setOpenMultiModal] = useState(false);
  const [multiCustomerSearch, setMultiCustomerSearch] = useState('');
  const [multiCustomerId, setMultiCustomerId] = useState('');
  const [multiStartMonth, setMultiStartMonth] = useState(now.getMonth() + 1);
  const [multiStartYear, setMultiStartYear] = useState(now.getFullYear());
  const [multiMonthsCount, setMultiMonthsCount] = useState(3);
  const [multiDiscount, setMultiDiscount] = useState(0);
  const [multiMethod, setMultiMethod] = useState<'CASH' | 'BANK_TRANSFER'>('CASH');
  const [multiNotes, setMultiNotes] = useState('');
  const [multiSendWa, setMultiSendWa] = useState(true);

  async function loadData() {
    const qs = new URLSearchParams();
    if (statusFilter !== 'ALL') qs.set('status', statusFilter);
    if (search.trim()) qs.set('search', search.trim());

    const [invs, logs, custs] = await Promise.all([
      apiFetch<InvoiceItem[]>(`/invoices?${qs.toString()}`),
      apiFetch<NotificationLogItem[]>('/notifications'),
      apiFetch<CustomerOption[]>('/customers'),
    ]);
    setInvoices(invs);
    setNotifications(logs);
    setCustomers(custs);
    setInvPage(1);
    setSelectedIds((prev) => prev.filter((id) => invs.some((inv) => inv.id === id && inv.status !== 'PAID' && inv.status !== 'VOID')));
  }

  useEffect(() => {
    loadData().catch((err) =>
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal memuat tagihan' }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter]);

  const routerNames = useMemo(
    () => Array.from(new Set(invoices.map((i) => i.customer.router.name))).sort(),
    [invoices],
  );

  const routerFilteredInvoices = useMemo(
    () =>
      routerFilter === 'ALL'
        ? invoices
        : invoices.filter((i) => i.customer.router.name === routerFilter),
    [invoices, routerFilter],
  );

  const liveCounts = useMemo(() => {
    let online = 0;
    let offline = 0;
    for (const inv of routerFilteredInvoices) {
      const st = liveSessions.lookupSession(inv.customer.pppoeUsername, inv.customer.router.id).state;
      if (st === 'ONLINE') online += 1;
      else if (st === 'OFFLINE') offline += 1;
    }
    return { online, offline };
  }, [routerFilteredInvoices, liveSessions]);

  const visibleInvoices = useMemo(() => {
    if (liveFilter === 'ALL') return routerFilteredInvoices;
    return routerFilteredInvoices.filter((inv) => {
      const st = liveSessions.lookupSession(inv.customer.pppoeUsername, inv.customer.router.id).state;
      return st === liveFilter;
    });
  }, [routerFilteredInvoices, liveFilter, liveSessions]);

  const paginatedInvoices = useMemo(() => {
    const start = (invPage - 1) * invPageSize;
    return visibleInvoices.slice(start, start + invPageSize);
  }, [visibleInvoices, invPage, invPageSize]);

  const paginatedNotifications = useMemo(() => {
    const start = (waPage - 1) * waPageSize;
    return notifications.slice(start, start + waPageSize);
  }, [notifications, waPage, waPageSize]);

  const selectableInvoices = useMemo(
    () => visibleInvoices.filter((i) => i.status !== 'PAID' && i.status !== 'VOID'),
    [visibleInvoices],
  );

  const selectableOnPage = useMemo(
    () => paginatedInvoices.filter((i) => i.status !== 'PAID' && i.status !== 'VOID'),
    [paginatedInvoices],
  );

  const selectedInvoices = useMemo(
    () => visibleInvoices.filter((i) => selectedIds.includes(i.id)),
    [visibleInvoices, selectedIds],
  );

  const selectedTotalAmount = useMemo(
    () =>
      selectedInvoices.reduce(
        (sum, inv) => sum + Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount)),
        0,
      ),
    [selectedInvoices],
  );

  const allOnPageChecked =
    selectableOnPage.length > 0 &&
    selectableOnPage.every((i) => selectedIds.includes(i.id));

  function toggleSelectPage() {
    const pageIds = selectableOnPage.map((i) => i.id);
    if (allOnPageChecked) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  }

  function selectAllFilteredUnpaid() {
    setSelectedIds(selectableInvoices.map((i) => i.id));
  }

  function toggleSelectOne(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  const filteredCustomersForMulti = useMemo(() => {
    const q = multiCustomerSearch.trim().toLowerCase();
    const activeList = customers.filter((c) => c.status !== 'TERMINATED');
    if (!q) return activeList.slice(0, 80);
    return activeList
      .filter(
        (c) =>
          c.fullName.toLowerCase().includes(q) ||
          c.pppoeUsername.toLowerCase().includes(q) ||
          c.customerCode.toLowerCase().includes(q),
      )
      .slice(0, 80);
  }, [customers, multiCustomerSearch]);

  const selectedMultiCustomer = useMemo(
    () => customers.find((c) => c.id === multiCustomerId) || null,
    [customers, multiCustomerId],
  );

  const multiPreview = useMemo(() => {
    const unitPrice = selectedMultiCustomer ? Number(selectedMultiCustomer.package.price) : 0;
    const gross = unitPrice * multiMonthsCount;
    const net = Math.max(0, gross - multiDiscount);
    const startDate = new Date(multiStartYear, multiStartMonth - 1, 1);
    const endDate = new Date(multiStartYear, multiStartMonth - 1 + multiMonthsCount - 1, 1);
    const rangeLabel =
      multiMonthsCount === 1
        ? `${MONTH_NAMES[startDate.getMonth()]} ${startDate.getFullYear()}`
        : `${MONTH_NAMES[startDate.getMonth()]} ${startDate.getFullYear()} s/d ${MONTH_NAMES[endDate.getMonth()]} ${endDate.getFullYear()}`;
    return { unitPrice, gross, net, rangeLabel };
  }, [selectedMultiCustomer, multiMonthsCount, multiDiscount, multiStartMonth, multiStartYear]);

  async function runGenerate() {
    setBusy('generate');
    setBanner(null);
    try {
      const res = await apiFetch<{ created: number; skipped: number; month: number; year: number }>(
        '/invoices/generate',
        { method: 'POST', body: JSON.stringify({ sendWhatsApp: true, prorateNewCustomers: false }) },
      );
      setBanner({
        type: 'success',
        text: `Generate Invoice ${MONTH_NAMES[res.month - 1]} ${res.year}: ${res.created} invoice baru diterbitkan, ${res.skipped} sudah ada sebelumnya.`,
      });
      await loadData();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal generate invoice' });
    } finally {
      setBusy(null);
    }
  }

  async function runSyncPackagePrices() {
    setBusy('sync-prices');
    setBanner(null);
    try {
      const res = await apiFetch<{
        updatedPackagesCount: number;
        updatedInvoicesCount: number;
      }>('/invoices/sync-package-prices', {
        method: 'POST',
        body: JSON.stringify({ updateUnpaidInvoices: true }),
      });
      setBanner({
        type: 'success',
        text: `Penyesuaian harga selesai: ${res.updatedPackagesCount} paket diperbarui dari nama paket (mis. 150K → Rp 150.000) & ${res.updatedInvoicesCount} tagihan belum lunas disesuaikan ke harga penuh.`,
      });
      await loadData();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal menyesuaikan harga paket' });
    } finally {
      setBusy(null);
    }
  }

  async function runAutoIsolir() {
    setBusy('isolir');
    setBanner(null);
    try {
      const res = await apiFetch<{
        checkedCount: number;
        isolatedCount: number;
        skippedBeforeStartDate?: boolean;
        message?: string;
      }>(
        '/invoices/run-auto-isolir',
        { method: 'POST' },
      );
      setBanner({
        type: 'success',
        text: res.skippedBeforeStartDate && res.message
          ? res.message
          : `Auto-Isolir selesai: ${res.checkedCount} invoice overdue diperiksa, ${res.isolatedCount} pelanggan baru diisolir ke MikroTik & dikirim WA.`,
      });
      await loadData();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal auto-isolir' });
    } finally {
      setBusy(null);
    }
  }

  async function runSendReminders() {
    setBusy('reminders');
    setBanner(null);
    try {
      const res = await apiFetch<{ sentCount: number }>('/invoices/send-reminders', {
        method: 'POST',
        body: JSON.stringify({ daysBefore: 3 }),
      });
      setBanner({
        type: 'success',
        text: `Pengingat WhatsApp berhasil dikirim ke ${res.sentCount} pelanggan yang mendekati/melewati jatuh tempo.`,
      });
      await loadData();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal kirim pengingat WA' });
    } finally {
      setBusy(null);
    }
  }

  function openPayModal(inv: InvoiceItem) {
    const remaining = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
    setPayModalInv(inv);
    setPayAmount(remaining);
    setPayMethod('CASH');
    setPayNotes('');
  }

  async function submitCashierPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payModalInv) return;
    setBusy('pay-submit');
    setBanner(null);
    try {
      const res = await apiFetch<{
        payment: { paymentNo: string; paidAt: string; method: string; amount: string; cashier?: { name: string } };
        unisolated: boolean;
        isp: { name: string; phone: string; address: string };
      }>('/payments/manual', {
        method: 'POST',
        body: JSON.stringify({
          invoiceId: payModalInv.id,
          amount: payAmount,
          method: payMethod,
          notes: payNotes || undefined,
        }),
      });

      setReceiptData({
        isp: res.isp,
        paymentNo: res.payment.paymentNo,
        invoiceNo: payModalInv.invoiceNo,
        customerName: payModalInv.customer.fullName,
        customerCode: payModalInv.customer.customerCode,
        packageName: `${payModalInv.customer.package.name} (${payModalInv.customer.package.bandwidthLabel})`,
        periodLabel: `${MONTH_NAMES[payModalInv.periodMonth - 1]} ${payModalInv.periodYear}`,
        method: res.payment.method,
        cashierName: res.payment.cashier?.name,
        amount: Number(res.payment.amount),
        paidAt: res.payment.paidAt,
        unisolated: res.unisolated,
      });

      setPayModalInv(null);
      setBanner({
        type: 'success',
        text: `Pembayaran ${res.payment.paymentNo} tercatat! ${
          res.unisolated ? 'Isolir MikroTik otomatis dibuka & struk WA terkirim.' : 'Struk WA terkirim.'
        }`,
      });
      await loadData();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Pembayaran gagal' });
    } finally {
      setBusy(null);
    }
  }

  async function submitBulkPayment(e: React.FormEvent) {
    e.preventDefault();
    if (selectedIds.length === 0) return;
    setBusy('bulk-submit');
    setBanner(null);
    try {
      const res = await apiFetch<{
        settledCount: number;
        skippedCount: number;
        failedCount: number;
        unisolatedCount: number;
        totalAmount: number;
      }>('/payments/bulk', {
        method: 'POST',
        body: JSON.stringify({
          invoiceIds: selectedIds,
          method: bulkMethod,
          notes: bulkNotes.trim() || undefined,
          sendWhatsApp: bulkSendWa,
        }),
      });

      setOpenBulkModal(false);
      setSelectedIds([]);
      setBulkNotes('');
      setBanner({
        type: res.failedCount > 0 ? 'danger' : 'success',
        text: `Pembayaran massal selesai: ${res.settledCount} tagihan lunas (${formatRupiah(res.totalAmount)}), ${res.unisolatedCount} isolir dibuka otomatis${
          res.failedCount > 0 ? `, ${res.failedCount} gagal` : ''
        }.`,
      });
      await loadData();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Pembayaran massal gagal' });
    } finally {
      setBusy(null);
    }
  }

  async function submitMultiMonthPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!multiCustomerId) return;
    setBusy('multi-submit');
    setBanner(null);
    try {
      const res = await apiFetch<{
        periodRangeLabel: string;
        monthsPaid: number;
        totalPaid: number;
        unisolated: boolean;
        skippedAlreadyPaid: string[];
        receipt: ReceiptData;
      }>('/payments/multi-month', {
        method: 'POST',
        body: JSON.stringify({
          customerId: multiCustomerId,
          startMonth: multiStartMonth,
          startYear: multiStartYear,
          monthsCount: multiMonthsCount,
          method: multiMethod,
          discountTotal: multiDiscount,
          notes: multiNotes.trim() || undefined,
          sendWhatsApp: multiSendWa,
        }),
      });

      setOpenMultiModal(false);
      setMultiDiscount(0);
      setMultiNotes('');
      setReceiptData(res.receipt);
      setBanner({
        type: 'success',
        text: `Pembayaran multi-bulan berhasil (${res.periodRangeLabel}, total ${formatRupiah(res.totalPaid)}). ${
          res.unisolated ? 'Isolir MikroTik otomatis dibuka.' : ''
        }${res.skippedAlreadyPaid.length > 0 ? ` Dilewati (sudah lunas): ${res.skippedAlreadyPaid.join(', ')}.` : ''}`,
      });
      await loadData();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Pembayaran multi-bulan gagal' });
    } finally {
      setBusy(null);
    }
  }

  async function openExistingReceipt(paymentId: string) {
    try {
      const res = await apiFetch<{
        isp: { name: string; phone: string; address: string };
        payment: {
          paymentNo: string;
          amount: string;
          method: string;
          paidAt: string;
          cashier?: { name: string } | null;
          invoice: {
            invoiceNo: string;
            periodMonth: number;
            periodYear: number;
            customer: { customerCode: string; fullName: string; package: { name: string; bandwidthLabel: string } };
          };
        };
      }>(`/payments/${paymentId}/receipt`);

      setReceiptData({
        isp: res.isp,
        paymentNo: res.payment.paymentNo,
        invoiceNo: res.payment.invoice.invoiceNo,
        customerName: res.payment.invoice.customer.fullName,
        customerCode: res.payment.invoice.customer.customerCode,
        packageName: `${res.payment.invoice.customer.package.name} (${res.payment.invoice.customer.package.bandwidthLabel})`,
        periodLabel: `${MONTH_NAMES[res.payment.invoice.periodMonth - 1]} ${res.payment.invoice.periodYear}`,
        method: res.payment.method,
        cashierName: res.payment.cashier?.name,
        amount: Number(res.payment.amount),
        paidAt: res.payment.paidAt,
      });
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal memuat struk' });
    }
  }

  async function sendSingleWa(invId: string) {
    setBusy(`wa-${invId}`);
    try {
      await apiFetch(`/invoices/${invId}/send-wa`, { method: 'POST' });
      setBanner({ type: 'success', text: 'Notifikasi tagihan WhatsApp berhasil dikirim.' });
      await loadData();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal kirim WA' });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Tagihan, Kasir & Pembayaran Masa</h1>
          <p className="page-subtitle">
            Generate invoice bulanan, pembayaran satuan, pembayaran massal banyak pelanggan, bayar multi-bulan di muka, dan struk thermal.
          </p>
        </div>
        <div className="actions-row">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy === 'sync-prices'}
            onClick={runSyncPackagePrices}
            title="Baca nominal harga dari nama paket (mis. Paket 150K -> Rp 150.000) dan perbarui tagihan belum lunas"
            id="btn-sync-package-prices"
          >
            <Banknote size={14} />
            {busy === 'sync-prices' ? 'Menyesuaikan...' : 'Sesuaikan Harga Paket'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              if (!multiCustomerId && customers[0]) setMultiCustomerId(customers[0].id);
              setOpenMultiModal(true);
            }}
            id="btn-open-multi-month"
          >
            <CalendarRange size={14} />
            Bayar Multi-Bulan
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy === 'reminders'}
            onClick={runSendReminders}
          >
            <MessageSquare size={14} />
            Pengingat WA
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy === 'isolir'}
            onClick={runAutoIsolir}
            id="btn-run-auto-isolir"
          >
            <ShieldAlert size={14} />
            Auto-Isolir
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy === 'generate'}
            onClick={runGenerate}
            id="btn-generate-invoices"
          >
            <FilePlus2 size={14} />
            Generate Invoice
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
        <button
          type="button"
          className={`tab-btn ${tab === 'invoices' ? 'active' : ''}`}
          onClick={() => setTab('invoices')}
        >
          Daftar Tagihan ({visibleInvoices.length})
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'notifications' ? 'active' : ''}`}
          onClick={() => setTab('notifications')}
        >
          Log WhatsApp ({notifications.length})
        </button>
      </div>

      {tab === 'invoices' ? (
        <div className="card">
          <div className="card-header" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 12 }}>
            <form
              className="toolbar"
              style={{ marginBottom: 0, width: '100%' }}
              onSubmit={(e) => {
                e.preventDefault();
                loadData();
              }}
            >
              <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: 320 }}>
                <Search
                  size={15}
                  style={{
                    position: 'absolute',
                    left: 11,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--text-muted)',
                  }}
                />
                <input
                  className="input"
                  style={{ width: '100%', paddingLeft: 34 }}
                  placeholder="Cari no invoice, nama pelanggan, PPPoE..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <select
                className="select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="ALL">Semua Status</option>
                <option value="UNPAID">Belum Bayar (UNPAID)</option>
                <option value="OVERDUE">Lewat Jatuh Tempo (OVERDUE)</option>
                <option value="PARTIAL">Cicilan (PARTIAL)</option>
                <option value="PAID">Lunas (PAID)</option>
              </select>
              <select
                className="select"
                value={routerFilter}
                onChange={(e) => {
                  setRouterFilter(e.target.value);
                  setInvPage(1);
                }}
              >
                <option value="ALL">Semua Router / POP</option>
                {routerNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                className="select"
                value={liveFilter}
                onChange={(e) => {
                  setLiveFilter(e.target.value as 'ALL' | 'ONLINE' | 'OFFLINE');
                  setInvPage(1);
                }}
              >
                <option value="ALL">Semua Koneksi</option>
                <option value="ONLINE">Online Live ({liveCounts.online})</option>
                <option value="OFFLINE">Offline ({liveCounts.offline})</option>
              </select>
              <button type="submit" className="btn btn-secondary">
                Filter
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={liveSessions.loading}
                onClick={() => liveSessions.refresh(true)}
                title="Tarik status PPPoE live terbaru dari MikroTik"
              >
                <RefreshCw size={14} />
                {liveSessions.loading ? 'Cek...' : 'Refresh Live'}
              </button>
            </form>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12.5 }}>
              <span className="badge badge-success">
                <span className="live-dot live-dot-online" />
                Online Live: {liveCounts.online}
              </span>
              <span className="badge badge-danger">
                <span className="live-dot live-dot-offline" />
                Offline: {liveCounts.offline}
              </span>
              {liveSessions.data?.fetchedAt && (
                <span style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                  Update live terakhir: {formatDateTime(liveSessions.data.fetchedAt)} (auto-refresh 30 dtk)
                </span>
              )}
            </div>

            {selectedIds.length > 0 && (
              <div
                className="alert alert-info"
                style={{ marginBottom: 0, padding: '10px 14px' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <CheckSquare size={16} />
                  <span>
                    <strong>{selectedIds.length} tagihan dipilih</strong> — Total:{' '}
                    <strong className="mono">{formatRupiah(selectedTotalAmount)}</strong>
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {selectedIds.length < selectableInvoices.length && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={selectAllFilteredUnpaid}
                    >
                      Pilih Semua ({selectableInvoices.length})
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setSelectedIds([])}
                  >
                    Batal Pilih
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setOpenBulkModal(true)}
                    id="btn-open-bulk-pay"
                  >
                    <Banknote size={14} />
                    Bayar Massal ({selectedIds.length})
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 40, textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      aria-label="Pilih semua tagihan di halaman ini"
                      checked={allOnPageChecked}
                      disabled={selectableOnPage.length === 0}
                      onChange={toggleSelectPage}
                    />
                  </th>
                  <th>Invoice & Periode</th>
                  <th>Pelanggan</th>
                  <th>Koneksi MikroTik</th>
                  <th>Jatuh Tempo</th>
                  <th>Total / Terbayar</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {paginatedInvoices.map((inv) => {
                  const remaining = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
                  const canSelect = inv.status !== 'PAID' && inv.status !== 'VOID';
                  const live = liveSessions.lookupSession(inv.customer.pppoeUsername, inv.customer.router.id);
                  return (
                    <tr key={inv.id}>
                      <td style={{ textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          disabled={!canSelect}
                          checked={selectedIds.includes(inv.id)}
                          onChange={() => toggleSelectOne(inv.id)}
                          aria-label={`Pilih ${inv.invoiceNo}`}
                        />
                      </td>
                      <td>
                        <div className="mono" style={{ fontWeight: 700 }}>{inv.invoiceNo}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          {MONTH_NAMES[inv.periodMonth - 1]} {inv.periodYear}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{inv.customer.fullName}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          {inv.customer.package.name} • {inv.customer.router.name} •{' '}
                          <span
                            className={`badge ${inv.customer.status === 'ISOLATED' ? 'badge-danger' : 'badge-neutral'}`}
                            style={{ padding: '0 6px', fontSize: 10.5 }}
                          >
                            {inv.customer.status}
                          </span>
                        </div>
                      </td>
                      <td>
                        <LiveStatusBadge state={live.state} session={live.session} />
                      </td>
                      <td>{formatDate(inv.dueDate)}</td>
                      <td>
                        <div className="mono" style={{ fontWeight: 700 }}>{formatRupiah(inv.totalAmount)}</div>
                        {remaining > 0 && Number(inv.paidAmount) > 0 && (
                          <div className="mono" style={{ fontSize: 11.5, color: 'var(--warning)' }}>
                            Sisa: {formatRupiah(remaining)}
                          </div>
                        )}
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            inv.status === 'PAID'
                              ? 'badge-success'
                              : inv.status === 'OVERDUE'
                                ? 'badge-danger'
                                : inv.status === 'PARTIAL'
                                  ? 'badge-info'
                                  : 'badge-warning'
                          }`}
                        >
                          {inv.status}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          {inv.status !== 'PAID' ? (
                            <>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => openPayModal(inv)}
                              >
                                <Banknote size={13} />
                                Bayar Kasir
                              </button>
                              <Link
                                href={`/pay/${inv.paymentToken}`}
                                target="_blank"
                                className="btn btn-secondary btn-sm"
                                title="Buka Portal Bayar Pelanggan (QRIS/VA)"
                              >
                                <ExternalLink size={13} />
                                Link PG
                              </Link>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                disabled={busy === `wa-${inv.id}`}
                                onClick={() => sendSingleWa(inv.id)}
                                title="Kirim tagihan via WhatsApp"
                              >
                                <MessageSquare size={13} />
                                WA
                              </button>
                            </>
                          ) : (
                            inv.payments[0] && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => openExistingReceipt(inv.payments[0].id)}
                              >
                                <Printer size={13} />
                                Struk
                              </button>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            totalItems={visibleInvoices.length}
            currentPage={invPage}
            pageSize={invPageSize}
            onPageChange={setInvPage}
            onPageSizeChange={setInvPageSize}
            itemLabel="tagihan"
          />
        </div>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Pelanggan / No WA</th>
                  <th>Tipe</th>
                  <th>Provider</th>
                  <th>Status</th>
                  <th>Isi Pesan</th>
                </tr>
              </thead>
              <tbody>
                {paginatedNotifications.map((n) => (
                  <tr key={n.id}>
                    <td>{formatDateTime(n.sentAt || n.createdAt)}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{n.customer.fullName}</div>
                      <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                        {n.recipientPhone}
                      </div>
                    </td>
                    <td>
                      <span className="badge badge-info">{n.type}</span>
                    </td>
                    <td className="mono">{n.providerName || '-'}</td>
                    <td>
                      <span
                        className={`badge ${
                          n.status === 'SENT' ? 'badge-success' : n.status === 'FAILED' ? 'badge-danger' : 'badge-warning'
                        }`}
                      >
                        {n.status}
                      </span>
                    </td>
                    <td style={{ maxWidth: 360, fontSize: 12, whiteSpace: 'pre-line', color: 'var(--text-secondary)' }}>
                      {n.messageBody.slice(0, 160)}
                      {n.messageBody.length > 160 ? '...' : ''}
                    </td>
                  </tr>
                ))}
                {notifications.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                      Belum ada log pengiriman WhatsApp.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            totalItems={notifications.length}
            currentPage={waPage}
            pageSize={waPageSize}
            onPageChange={setWaPage}
            onPageSizeChange={setWaPageSize}
            itemLabel="notifikasi"
          />
        </div>
      )}

      {/* Modal Bayar Kasir Satuan */}
      <Modal
        open={Boolean(payModalInv)}
        title={`Terima Pembayaran — ${payModalInv?.invoiceNo || ''}`}
        onClose={() => setPayModalInv(null)}
        maxWidth={460}
      >
        {payModalInv && (
          <form onSubmit={submitCashierPayment} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ background: 'var(--bg-canvas)', padding: 14, borderRadius: 10 }}>
              <div style={{ fontWeight: 700 }}>{payModalInv.customer.fullName}</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                {payModalInv.customer.package.name} • Status: <strong>{payModalInv.customer.status}</strong>
              </div>
              <div className="mono" style={{ marginTop: 8, fontWeight: 700, fontSize: 16 }}>
                Sisa Tagihan: {formatRupiah(Number(payModalInv.totalAmount) - Number(payModalInv.paidAmount))}
              </div>
            </div>

            <div className="field">
              <label>Nominal Dibayar (IDR)</label>
              <input
                type="number"
                className="input mono"
                required
                min={1000}
                value={payAmount}
                onChange={(e) => setPayAmount(Number(e.target.value))}
              />
            </div>

            <div className="field">
              <label>Metode Pembayaran</label>
              <select
                className="select"
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as 'CASH' | 'BANK_TRANSFER')}
              >
                <option value="CASH">Tunai Kasir</option>
                <option value="BANK_TRANSFER">Transfer Bank Manual</option>
              </select>
            </div>

            <div className="field">
              <label>Catatan (Opsional)</label>
              <input
                className="input"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                placeholder="cth: Transfer BCA a.n Budi"
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setPayModalInv(null)}>
                Batal
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy === 'pay-submit'}>
                {busy === 'pay-submit' ? 'Memproses...' : 'Konfirmasi Lunas & Buka Isolir'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal Pembayaran Massal (Bulk Payment) */}
      <Modal
        open={openBulkModal}
        title={`Konfirmasi Pembayaran Massal (${selectedIds.length} Tagihan)`}
        onClose={() => setOpenBulkModal(false)}
        maxWidth={500}
      >
        <form onSubmit={submitBulkPayment} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ background: 'var(--bg-canvas)', padding: 14, borderRadius: 10 }}>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              Total tagihan yang akan dilunasi sekaligus:
            </div>
            <div className="mono" style={{ fontSize: 20, fontWeight: 700, color: 'var(--brand-text)', marginTop: 4 }}>
              {formatRupiah(selectedTotalAmount)}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
              {selectedIds.length} invoice terpilih • Pelanggan terisolir yang lunas akan otomatis dibuka isolirnya di MikroTik.
            </div>
          </div>

          <div className="field">
            <label>Metode Pembayaran</label>
            <select
              className="select"
              value={bulkMethod}
              onChange={(e) => setBulkMethod(e.target.value as 'CASH' | 'BANK_TRANSFER')}
            >
              <option value="CASH">Tunai Kasir / Setoran Kolektor</option>
              <option value="BANK_TRANSFER">Transfer Bank</option>
            </select>
          </div>

          <div className="field">
            <label>Catatan Kolektif (Opsional)</label>
            <input
              className="input"
              value={bulkNotes}
              onChange={(e) => setBulkNotes(e.target.value)}
              placeholder="cth: Setoran kolektor area Ngimbang"
            />
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={bulkSendWa}
              onChange={(e) => setBulkSendWa(e.target.checked)}
            />
            Kirim bukti bayar lunas via WhatsApp ke masing-masing pelanggan
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setOpenBulkModal(false)}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy === 'bulk-submit'} id="btn-confirm-bulk-pay">
              {busy === 'bulk-submit' ? 'Melunasi...' : `Lunasi ${selectedIds.length} Tagihan Sekarang`}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Pembayaran Multi-Bulan / Masa Aktif */}
      <Modal
        open={openMultiModal}
        title="Pembayaran Masa Aktif (Multi-Bulan)"
        onClose={() => setOpenMultiModal(false)}
        maxWidth={560}
      >
        <form onSubmit={submitMultiMonthPayment} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="field">
            <label>Cari Pelanggan (Nama / PPPoE / Kode)</label>
            <input
              className="input"
              placeholder="Ketik nama atau username PPPoE..."
              value={multiCustomerSearch}
              onChange={(e) => setMultiCustomerSearch(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Pilih Pelanggan</label>
            <select
              className="select"
              required
              value={multiCustomerId}
              onChange={(e) => setMultiCustomerId(e.target.value)}
            >
              <option value="">-- Pilih pelanggan --</option>
              {filteredCustomersForMulti.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.fullName} ({c.pppoeUsername}) — {c.package.name} ({formatRupiah(c.package.price)}/bln)
                </option>
              ))}
            </select>
          </div>

          <div className="form-grid">
            <div className="field">
              <label>Mulai Bulan</label>
              <select
                className="select"
                value={multiStartMonth}
                onChange={(e) => setMultiStartMonth(Number(e.target.value))}
              >
                {MONTH_NAMES.map((m, idx) => (
                  <option key={m} value={idx + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Tahun Mulai</label>
              <select
                className="select"
                value={multiStartYear}
                onChange={(e) => setMultiStartYear(Number(e.target.value))}
              >
                {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1, now.getFullYear() + 2].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="field">
            <label>Durasi Masa Aktif (Bulan)</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {[2, 3, 6, 12].map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`btn btn-sm ${multiMonthsCount === n ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setMultiMonthsCount(n)}
                >
                  {n} Bulan
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={24}
                className="input mono"
                style={{ width: 82, height: 30 }}
                value={multiMonthsCount}
                onChange={(e) => setMultiMonthsCount(Math.max(1, Math.min(24, Number(e.target.value))))}
              />
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label>Potongan / Diskon Total (IDR)</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="number"
                  min={0}
                  className="input mono"
                  style={{ flex: 1 }}
                  value={multiDiscount}
                  onChange={(e) => setMultiDiscount(Math.max(0, Number(e.target.value)))}
                />
                {multiPreview.unitPrice > 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    style={{ height: 36 }}
                    onClick={() => setMultiDiscount(multiPreview.unitPrice)}
                    title="Set potongan sebesar 1 bulan gratis"
                  >
                    Gratis 1 Bln
                  </button>
                )}
              </div>
            </div>
            <div className="field">
              <label>Metode Pembayaran</label>
              <select
                className="select"
                value={multiMethod}
                onChange={(e) => setMultiMethod(e.target.value as 'CASH' | 'BANK_TRANSFER')}
              >
                <option value="CASH">Tunai Kasir</option>
                <option value="BANK_TRANSFER">Transfer Bank</option>
              </select>
            </div>
          </div>

          <div className="field">
            <label>Catatan (Opsional)</label>
            <input
              className="input"
              value={multiNotes}
              onChange={(e) => setMultiNotes(e.target.value)}
              placeholder="cth: Promo bayar 12 bulan gratis 1 bulan"
            />
          </div>

          {selectedMultiCustomer && (
            <div style={{ background: 'var(--bg-canvas)', padding: 14, borderRadius: 10, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                <span style={{ color: 'var(--text-secondary)' }}>Periode Masa Aktif</span>
                <strong>{multiPreview.rangeLabel}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                <span style={{ color: 'var(--text-secondary)' }}>
                  Subtotal ({multiMonthsCount} × {formatRupiah(multiPreview.unitPrice)})
                </span>
                <span className="mono">{formatRupiah(multiPreview.gross)}</span>
              </div>
              {multiDiscount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, color: 'var(--success)' }}>
                  <span>Potongan / Diskon</span>
                  <span className="mono">- {formatRupiah(multiDiscount)}</span>
                </div>
              )}
              <div
                style={{
                  borderTop: '1px solid var(--border-subtle)',
                  marginTop: 8,
                  paddingTop: 8,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <strong>Total Harus Dibayar</strong>
                <strong className="mono" style={{ fontSize: 18, color: 'var(--brand-text)' }}>
                  {formatRupiah(multiPreview.net)}
                </strong>
              </div>
            </div>
          )}

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={multiSendWa}
              onChange={(e) => setMultiSendWa(e.target.checked)}
            />
            Kirim 1 struk WhatsApp ringkas untuk seluruh masa aktif
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setOpenMultiModal(false)}>
              Batal
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy === 'multi-submit' || !multiCustomerId}
              id="btn-confirm-multi-month"
            >
              {busy === 'multi-submit' ? 'Memproses...' : `Proses Bayar ${multiMonthsCount} Bulan`}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal Struk Thermal */}
      <Modal
        open={Boolean(receiptData)}
        title="Struk Pembayaran Kasir"
        onClose={() => setReceiptData(null)}
        maxWidth={400}
      >
        {receiptData && <ThermalReceipt data={receiptData} />}
      </Modal>
    </div>
  );
}
