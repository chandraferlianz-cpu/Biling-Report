'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  FilePlus2,
  ShieldAlert,
  MessageSquare,
  Banknote,
  ExternalLink,
  Printer,
  Search,
} from 'lucide-react';
import { apiFetch, formatDate, formatDateTime, formatRupiah, MONTH_NAMES } from '@/lib/api';
import { Modal } from '@/components/Modal';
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
    router: { name: string; areaPop: string };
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
  const [tab, setTab] = useState<'invoices' | 'notifications'>('invoices');
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationLogItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  const [payModalInv, setPayModalInv] = useState<InvoiceItem | null>(null);
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payMethod, setPayMethod] = useState<'CASH' | 'BANK_TRANSFER'>('CASH');
  const [payNotes, setPayNotes] = useState('');
  const [receiptData, setReceiptData] = useState<ReceiptData | null>(null);

  async function loadData() {
    const qs = new URLSearchParams();
    if (statusFilter !== 'ALL') qs.set('status', statusFilter);
    if (search.trim()) qs.set('search', search.trim());

    const [invs, logs] = await Promise.all([
      apiFetch<InvoiceItem[]>(`/invoices?${qs.toString()}`),
      apiFetch<NotificationLogItem[]>('/notifications'),
    ]);
    setInvoices(invs);
    setNotifications(logs);
  }

  useEffect(() => {
    loadData().catch((err) =>
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal memuat tagihan' }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter]);

  async function runGenerate() {
    setBusy('generate');
    setBanner(null);
    try {
      const res = await apiFetch<{ created: number; skipped: number; month: number; year: number }>(
        '/invoices/generate',
        { method: 'POST', body: JSON.stringify({ sendWhatsApp: true, prorateNewCustomers: true }) },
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

  async function runAutoIsolir() {
    setBusy('isolir');
    setBanner(null);
    try {
      const res = await apiFetch<{ checkedCount: number; isolatedCount: number }>(
        '/invoices/run-auto-isolir',
        { method: 'POST' },
      );
      setBanner({
        type: 'success',
        text: `Auto-Isolir selesai: ${res.checkedCount} invoice overdue diperiksa, ${res.isolatedCount} pelanggan baru diisolir ke MikroTik & dikirim WA.`,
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
          <h1 className="page-title">Tagihan, Kasir & Notifikasi WA</h1>
          <p className="page-subtitle">
            Generate invoice bulanan, pembayaran kasir dengan struk thermal, auto-isolir, dan link bayar Payment Gateway.
          </p>
        </div>
        <div className="actions-row">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy === 'reminders'}
            onClick={runSendReminders}
          >
            <MessageSquare size={14} />
            Kirim Pengingat WA
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy === 'isolir'}
            onClick={runAutoIsolir}
            id="btn-run-auto-isolir"
          >
            <ShieldAlert size={14} />
            Jalankan Auto-Isolir
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy === 'generate'}
            onClick={runGenerate}
            id="btn-generate-invoices"
          >
            <FilePlus2 size={14} />
            Generate Invoice Bulan Ini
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
          Daftar Tagihan ({invoices.length})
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
          <div className="card-header">
            <form
              className="toolbar"
              style={{ marginBottom: 0, width: '100%' }}
              onSubmit={(e) => {
                e.preventDefault();
                loadData();
              }}
            >
              <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 340 }}>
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
              <button type="submit" className="btn btn-secondary">
                Filter
              </button>
            </form>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Invoice & Periode</th>
                  <th>Pelanggan</th>
                  <th>Jatuh Tempo</th>
                  <th>Total / Terbayar</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => {
                  const remaining = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
                  return (
                    <tr key={inv.id}>
                      <td>
                        <div className="mono" style={{ fontWeight: 700 }}>{inv.invoiceNo}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          {MONTH_NAMES[inv.periodMonth - 1]} {inv.periodYear}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{inv.customer.fullName}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          {inv.customer.package.name} •{' '}
                          <span
                            className={`badge ${inv.customer.status === 'ISOLATED' ? 'badge-danger' : 'badge-neutral'}`}
                            style={{ padding: '0 6px', fontSize: 10.5 }}
                          >
                            {inv.customer.status}
                          </span>
                        </div>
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
                {notifications.map((n) => (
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
        </div>
      )}

      {/* Modal Bayar Kasir */}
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
