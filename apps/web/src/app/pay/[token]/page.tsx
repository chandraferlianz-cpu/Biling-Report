'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { CheckCircle2, CreditCard, QrCode, ShieldCheck, Wifi } from 'lucide-react';
import { apiFetch, formatDate, formatRupiah, MONTH_NAMES } from '@/lib/api';

interface PublicInvoiceResponse {
  isp: { name: string; phone: string; address: string };
  gatewayProvider: string;
  invoice: {
    id: string;
    invoiceNo: string;
    periodMonth: number;
    periodYear: number;
    dueDate: string;
    totalAmount: string;
    paidAmount: string;
    status: string;
    paymentToken: string;
    customer: {
      customerCode: string;
      fullName: string;
      address: string;
      status: string;
      package: { name: string; bandwidthLabel: string };
    };
  };
}

interface GatewayTx {
  provider: string;
  reference: string;
  channel: string;
  checkoutUrl: string;
  payCode?: string;
  qrString?: string;
  amount: number;
}

const CHANNELS = [
  { id: 'QRIS', label: 'QRIS (Semua Bank & E-Wallet)' },
  { id: 'BRIVA', label: 'BRI Virtual Account' },
  { id: 'BCAVA', label: 'BCA Virtual Account' },
  { id: 'MANDIRIVA', label: 'Mandiri Virtual Account' },
  { id: 'DANA', label: 'DANA E-Wallet' },
  { id: 'OVO', label: 'OVO E-Wallet' },
] as const;

export default function PublicPayPage() {
  const params = useParams<{ token: string }>();
  const [data, setData] = useState<PublicInvoiceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [channel, setChannel] = useState<string>('QRIS');
  const [tx, setTx] = useState<GatewayTx | null>(null);
  const [busy, setBusy] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');

  async function loadInvoice() {
    try {
      const res = await apiFetch<PublicInvoiceResponse>(`/invoices/public/${params.token}`, {
        auth: false,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tagihan tidak ditemukan');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (params.token) loadInvoice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.token]);

  async function handleCreatePayment() {
    if (!data) return;
    setBusy(true);
    setError('');
    try {
      const created = await apiFetch<GatewayTx>('/payments/gateway/create', {
        method: 'POST',
        auth: false,
        body: JSON.stringify({
          paymentToken: data.invoice.paymentToken,
          channel,
        }),
      });
      setTx(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat transaksi');
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulatePaid() {
    if (!data || !tx) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ paymentNo: string; unisolated: boolean }>(
        '/payments/webhook/simulator',
        {
          method: 'POST',
          auth: false,
          body: JSON.stringify({
            reference: tx.reference,
            invoiceNo: data.invoice.invoiceNo,
            amount: tx.amount,
            channel: tx.channel,
            status: 'PAID',
          }),
        },
      );
      setSuccessMsg(
        `Pembayaran berhasil (${res.paymentNo}). ${
          res.unisolated
            ? 'Isolir MikroTik otomatis dibuka — koneksi internet aktif kembali!'
            : 'Status tagihan kini LUNAS.'
        }`,
      );
      setTx(null);
      await loadInvoice();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses pembayaran');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <main className="pay-screen">
        <div className="pay-card" style={{ padding: 32, textAlign: 'center', color: 'var(--text-secondary)' }}>
          Memuat rincian tagihan internet...
        </div>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="pay-screen">
        <div className="pay-card" style={{ padding: 32 }}>
          <div className="alert alert-danger" style={{ marginBottom: 0 }}>
            {error || 'Link pembayaran tidak valid'}
          </div>
        </div>
      </main>
    );
  }

  const inv = data.invoice;
  const remaining = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
  const isPaid = inv.status === 'PAID';

  return (
    <main className="pay-screen">
      <div className="pay-card">
        <div
          style={{
            background: 'var(--bg-sidebar)',
            color: '#fff',
            padding: '22px 24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div className="brand-mark">
              <Wifi size={20} />
            </div>
            <div>
              <h1 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>{data.isp.name}</h1>
              <div style={{ fontSize: 12, color: 'var(--text-on-dark-muted)' }}>
                Portal Pembayaran Tagihan Internet
              </div>
            </div>
          </div>
          <span className={`badge ${isPaid ? 'badge-success' : inv.status === 'OVERDUE' ? 'badge-danger' : 'badge-warning'}`}>
            {isPaid ? 'LUNAS' : inv.status}
          </span>
        </div>

        <div style={{ padding: 24 }}>
          {error && <div className="alert alert-danger">{error}</div>}
          {successMsg && <div className="alert alert-success">{successMsg}</div>}

          <div
            style={{
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 12,
              padding: 16,
              marginBottom: 18,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>Pelanggan</span>
              <strong>{inv.customer.fullName}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>No. Invoice</span>
              <span className="mono">{inv.invoiceNo}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>Paket Layanan</span>
              <span>
                {inv.customer.package.name} ({inv.customer.package.bandwidthLabel})
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>Periode / Jatuh Tempo</span>
              <span>
                {MONTH_NAMES[inv.periodMonth - 1]} {inv.periodYear} • {formatDate(inv.dueDate)}
              </span>
            </div>
            <div
              style={{
                borderTop: '1px solid var(--border-subtle)',
                marginTop: 10,
                paddingTop: 10,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span style={{ fontWeight: 600 }}>Total Harus Dibayar</span>
              <span className="mono" style={{ fontSize: 20, fontWeight: 700, color: 'var(--brand-text)' }}>
                {formatRupiah(isPaid ? inv.totalAmount : remaining)}
              </span>
            </div>
          </div>

          {isPaid ? (
            <div style={{ textAlign: 'center', padding: '18px 8px' }}>
              <CheckCircle2 size={44} color="var(--success)" style={{ marginBottom: 8 }} />
              <div style={{ fontWeight: 700, fontSize: 16 }}>Tagihan Sudah Lunas</div>
              <p style={{ color: 'var(--text-secondary)', fontSize: 13, marginTop: 4 }}>
                Status layanan internet Anda saat ini: <strong>{inv.customer.status}</strong>. Terima kasih!
              </p>
            </div>
          ) : !tx ? (
            <div>
              <div className="field" style={{ marginBottom: 14 }}>
                <label htmlFor="pg-channel">Pilih Metode Pembayaran Online</label>
                <select
                  id="pg-channel"
                  className="select"
                  value={channel}
                  onChange={(e) => setChannel(e.target.value)}
                >
                  {CHANNELS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%', height: 42 }}
                disabled={busy}
                onClick={handleCreatePayment}
                id="btn-create-pg"
              >
                <CreditCard size={16} />
                {busy ? 'Menyiapkan pembayaran...' : `Bayar Sekarang (${formatRupiah(remaining)})`}
              </button>
              <div
                style={{
                  marginTop: 12,
                  fontSize: 12,
                  color: 'var(--text-muted)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                }}
              >
                <ShieldCheck size={14} />
                Otomatis buka isolir MikroTik & kirim struk WA setelah lunas
              </div>
            </div>
          ) : (
            <div
              style={{
                border: '1px solid var(--border-strong)',
                borderRadius: 12,
                padding: 18,
                textAlign: 'center',
              }}
            >
              <div className="badge badge-info" style={{ marginBottom: 10 }}>
                {tx.provider.toUpperCase()} • {tx.channel}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Kode Referensi</div>
              <div className="mono" style={{ fontWeight: 700, marginBottom: 12 }}>
                {tx.reference}
              </div>

              {tx.payCode ? (
                <div
                  style={{
                    background: 'var(--bg-canvas)',
                    padding: 12,
                    borderRadius: 8,
                    marginBottom: 14,
                  }}
                >
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>Nomor Virtual Account</div>
                  <div className="mono" style={{ fontSize: 19, fontWeight: 700, letterSpacing: '0.06em' }}>
                    {tx.payCode}
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    background: 'var(--bg-canvas)',
                    padding: 16,
                    borderRadius: 8,
                    marginBottom: 14,
                  }}
                >
                  <QrCode size={68} color="var(--text-primary)" />
                  <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 6 }}>
                    Scan QRIS dengan m-Banking / GoPay / OVO / DANA
                  </div>
                </div>
              )}

              {tx.provider === 'simulator' ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: '100%', height: 40 }}
                  disabled={busy}
                  onClick={handleSimulatePaid}
                  id="btn-simulate-webhook-paid"
                >
                  {busy ? 'Memproses Webhook...' : 'Simulasikan Pembayaran Lunas (Trigger Webhook)'}
                </button>
              ) : (
                <a href={tx.checkoutUrl} className="btn btn-primary" style={{ width: '100%', height: 40 }}>
                  Lanjutkan ke Halaman Pembayaran
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
