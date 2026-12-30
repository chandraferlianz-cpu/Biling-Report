'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
} from 'lucide-react';
import { Modal } from './Modal';
import { apiFetch, formatDate, formatRupiah, MONTH_NAMES } from '@/lib/api';

type TemplatePresetKey = 'OVERDUE' | 'REMINDER' | 'ISOLATED';

interface InvoiceCandidate {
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
    router: { id: string; name: string; areaPop: string };
  };
}

interface IspSettings {
  ispName: string;
  ispPhone: string;
  webUrl?: string;
}

const DEFAULT_TEMPLATES: Record<
  TemplatePresetKey,
  { label: string; badge: string; desc: string; body: string }
> = {
  OVERDUE: {
    label: 'Telat Bayar (SOP Resmi)',
    badge: 'Paling Sopan & Formal',
    desc: 'Untuk pelanggan yang sudah melewati tanggal jatuh tempo (tgl 20).',
    body: `*PEMBERITAHUAN TAGIHAN TERLAMBAT*
*{nama_isp}*

Yth. Bapak/Ibu *{nama}*,
Semoga Bapak/Ibu beserta keluarga senantiasa dalam keadaan sehat dan lancar segala aktivitasnya.

Dengan penuh hormat kami informasikan bahwa tagihan layanan internet Bapak/Ibu telah melewati tanggal jatuh tempo:
• ID / PPPoE : {pppoe}
• Paket : {paket}
• Periode : {periode}
• No. Invoice : {no_invoice}
• Total Tagihan : *{nominal}*
• Jatuh Tempo : {jatuh_tempo} (terlambat {hari_telat})

Mohon kesediaan Bapak/Ibu untuk segera menyelesaikan pembayaran melalui petugas lapangan resmi kami, transfer bank, atau link berikut agar layanan internet tetap berjalan lancar tanpa isolir otomatis:
{link_bayar}

Apabila Bapak/Ibu sudah melakukan pembayaran, mohon berkenan mengabaikan pesan ini atau mengirimkan bukti transfer kepada kami.

Terima kasih atas kepercayaan dan kerja sama Bapak/Ibu.
Hormat kami,
*Bagian Administrasi & Billing {nama_isp}*
CS / Info: {telp_isp}`,
  },
  REMINDER: {
    label: 'Pengingat Halus (H-3)',
    badge: 'Ramah & Preventif',
    desc: 'Pengingat sopan sebelum jatuh tempo tanggal 20.',
    body: `*PENGINGAT TAGIHAN INTERNET*
*{nama_isp}*

Yth. Bapak/Ibu *{nama}*,
Terima kasih telah setia menggunakan layanan internet *{nama_isp}*.

Sebagai pengingat yang sopan, tagihan layanan internet Bapak/Ibu untuk periode *{periode}* akan segera jatuh tempo:
• ID / PPPoE : {pppoe}
• Paket : {paket}
• No. Invoice : {no_invoice}
• Total Tagihan : *{nominal}*
• Jatuh Tempo : *{jatuh_tempo}*

Pembayaran dapat dilakukan melalui kolektor resmi, transfer bank, atau link pembayaran berikut:
{link_bayar}

Mohon abaikan pesan ini apabila pembayaran telah diselesaikan. Terima kasih atas perhatian Bapak/Ibu.
*CS {nama_isp}* ({telp_isp})`,
  },
  ISOLATED: {
    label: 'Info Isolir Santun',
    badge: 'SOP Layanan Terisolir',
    desc: 'Pemberitahuan sopan saat koneksi pelanggan sedang terisolir otomatis.',
    body: `*PEMBERITAHUAN ISOLIR SEMENTARA*
*{nama_isp}*

Yth. Bapak/Ibu *{nama}*,
Dengan penuh hormat kami informasikan bahwa layanan internet Bapak/Ibu saat ini sedang *terisolir sementara secara otomatis* oleh sistem karena tagihan berikut belum terselesaikan:
• ID / PPPoE : {pppoe}
• Paket : {paket}
• Periode : {periode}
• No. Invoice : {no_invoice}
• Total Tagihan : *{nominal}*
• Jatuh Tempo : {jatuh_tempo}

Layanan internet Bapak/Ibu akan *otomatis aktif kembali dalam hitungan detik* segera setelah pembayaran diterima dan terverifikasi:
{link_bayar}

Apabila terdapat kendala atau sudah melakukan pembayaran, silakan balas pesan ini atau hubungi CS kami di {telp_isp}. Terima kasih atas pengertian Bapak/Ibu.
*Tim Billing {nama_isp}*`,
  },
};

const TEMPLATE_VARIABLES = [
  { tag: '{nama}', hint: 'Nama Klien' },
  { tag: '{pppoe}', hint: 'PPPoE' },
  { tag: '{paket}', hint: 'Paket' },
  { tag: '{periode}', hint: 'Periode' },
  { tag: '{no_invoice}', hint: 'No Invoice' },
  { tag: '{nominal}', hint: 'Nominal' },
  { tag: '{jatuh_tempo}', hint: 'Jatuh Tempo' },
  { tag: '{hari_telat}', hint: 'Hari Telat' },
  { tag: '{link_bayar}', hint: 'Link Bayar' },
];

const STORAGE_KEY = 'biling_wa_sop_templates_v1';

function isValidWa(phone: string | null | undefined): boolean {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 15) return false;
  if (
    digits === '081200000000' ||
    digits === '6281200000000' ||
    /^0+$/.test(digits) ||
    /^(08|628)0{6,}$/.test(digits)
  ) {
    return false;
  }
  return true;
}

function getDaysLate(dueDateStr: string): number {
  const due = new Date(dueDateStr);
  const now = new Date();
  return Math.max(0, Math.floor((now.getTime() - due.getTime()) / 86400000));
}

function renderPreviewText(
  template: string,
  inv: InvoiceCandidate | null,
  isp: IspSettings,
): string {
  const remaining = inv ? Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount)) : 150000;
  const daysLate = inv ? getDaysLate(inv.dueDate) : 3;
  const periodLabel = inv
    ? `${MONTH_NAMES[inv.periodMonth - 1] || inv.periodMonth} ${inv.periodYear}`
    : 'Januari 2027';
  const dueLabel = inv ? formatDate(inv.dueDate) : '20 Jan 2027';
  const baseUrl = (isp.webUrl || 'https://biling.glinknetwork.my.id').replace(/\/$/, '');
  const payUrl = inv ? `${baseUrl}/pay/${inv.paymentToken}` : `${baseUrl}/pay/contoh-token`;

  return template
    .replace(/\{nama\}/gi, inv?.customer.fullName || 'Bapak/Ibu Contoh Pelanggan')
    .replace(/\{pppoe\}/gi, inv?.customer.pppoeUsername || 'pule-cakdi')
    .replace(/\{paket\}/gi, inv?.customer.package.name || '150K')
    .replace(/\{periode\}/gi, periodLabel)
    .replace(/\{no_invoice\}/gi, inv?.invoiceNo || 'INV-202701-0001-123')
    .replace(/\{nominal\}/gi, formatRupiah(remaining))
    .replace(/\{jatuh_tempo\}/gi, dueLabel)
    .replace(/\{hari_telat\}/gi, `${daysLate} hari`)
    .replace(/\{link_bayar\}/gi, payUrl)
    .replace(/\{nama_isp\}/gi, isp.ispName || 'PT. Digital Media Telematika')
    .replace(/\{telp_isp\}/gi, isp.ispPhone || '0812-2713-554');
}

interface WaBillingTemplateModalProps {
  open: boolean;
  onClose: () => void;
  onSent: (message: string) => void;
  initialFilter?: 'ALL_UNPAID' | 'OVERDUE' | 'ISOLATED';
}

export function WaBillingTemplateModal({
  open,
  onClose,
  onSent,
  initialFilter = 'ALL_UNPAID',
}: WaBillingTemplateModalProps) {
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  const [invoices, setInvoices] = useState<InvoiceCandidate[]>([]);
  const [isp, setIsp] = useState<IspSettings>({
    ispName: 'PT. Digital Media Telematika',
    ispPhone: '0812-2713-554',
    webUrl: 'https://biling.glinknetwork.my.id',
  });

  const [preset, setPreset] = useState<TemplatePresetKey>('OVERDUE');
  const [templates, setTemplates] = useState<Record<TemplatePresetKey, string>>({
    OVERDUE: DEFAULT_TEMPLATES.OVERDUE.body,
    REMINDER: DEFAULT_TEMPLATES.REMINDER.body,
    ISOLATED: DEFAULT_TEMPLATES.ISOLATED.body,
  });

  const [statusFilter, setStatusFilter] = useState<'ALL_UNPAID' | 'OVERDUE' | 'ISOLATED'>(
    initialFilter,
  );
  const [routerFilter, setRouterFilter] = useState('ALL');
  const [onlyValidWa, setOnlyValidWa] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Load saved custom templates from localStorage once
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Record<TemplatePresetKey, string>>;
        setTemplates((prev) => ({
          OVERDUE: parsed.OVERDUE || prev.OVERDUE,
          REMINDER: parsed.REMINDER || prev.REMINDER,
          ISOLATED: parsed.ISOLATED || prev.ISOLATED,
        }));
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  // Load unpaid/overdue invoices whenever modal opens
  useEffect(() => {
    if (!open) return;
    setError('');
    setSavedNotice('');
    setStatusFilter(initialFilter);
    setLoading(true);

    Promise.all([
      apiFetch<InvoiceCandidate[]>('/invoices'),
      apiFetch<IspSettings>('/settings').catch(() => null),
    ])
      .then(([allInv, settings]) => {
        const unpaid = allInv.filter((i) => i.status !== 'PAID' && i.status !== 'VOID');
        setInvoices(unpaid);
        if (settings) {
          setIsp({
            ispName: settings.ispName || 'PT. Digital Media Telematika',
            ispPhone: settings.ispPhone || '-',
            webUrl: settings.webUrl || 'https://biling.glinknetwork.my.id',
          });
        }
        // Default: jangan auto-centang semua dulu agar admin bebas pilih sendiri siapa yang mau dikirimi
        setSelectedIds(new Set());
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Gagal memuat daftar tagihan belum bayar');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [open, initialFilter]);

  const routers = useMemo(() => {
    const map = new Map<string, string>();
    for (const inv of invoices) {
      map.set(inv.customer.router.id, inv.customer.router.name);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [invoices]);

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      const daysLate = getDaysLate(inv.dueDate);
      const isOverdue = inv.status === 'OVERDUE' || daysLate > 0;
      const isIso = inv.customer.status === 'ISOLATED';

      if (statusFilter === 'OVERDUE' && !isOverdue) return false;
      if (statusFilter === 'ISOLATED' && !isIso) return false;
      if (routerFilter !== 'ALL' && inv.customer.router.id !== routerFilter) return false;
      if (onlyValidWa && !isValidWa(inv.customer.phoneWa)) return false;

      if (q) {
        const hay = `${inv.customer.fullName} ${inv.customer.pppoeUsername} ${inv.customer.phoneWa} ${inv.invoiceNo}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [invoices, statusFilter, routerFilter, onlyValidWa, search]);

  const selectableFiltered = useMemo(
    () => filteredInvoices.filter((i) => isValidWa(i.customer.phoneWa)),
    [filteredInvoices],
  );

  const previewInvoice = useMemo(() => {
    for (const inv of filteredInvoices) {
      if (selectedIds.has(inv.id)) return inv;
    }
    return filteredInvoices[0] || invoices[0] || null;
  }, [filteredInvoices, invoices, selectedIds]);

  const currentTemplateText = templates[preset];
  const renderedPreview = useMemo(
    () => renderPreviewText(currentTemplateText, previewInvoice, isp),
    [currentTemplateText, previewInvoice, isp],
  );

  const estimatedMinutes = Math.max(1, Math.ceil((selectedIds.size * 7.5) / 60));

  function updateCurrentTemplate(nextText: string) {
    setTemplates((prev) => ({ ...prev, [preset]: nextText }));
    setSavedNotice('');
  }

  function insertVariable(tag: string) {
    updateCurrentTemplate(`${currentTemplateText}${currentTemplateText.endsWith(' ') || currentTemplateText.endsWith('\n') ? '' : ' '}${tag}`);
  }

  function handleSaveTemplates() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
      setSavedNotice('Template SOP berhasil disimpan di browser ini.');
      setTimeout(() => setSavedNotice(''), 3000);
    } catch {
      setError('Gagal menyimpan template ke browser.');
    }
  }

  function handleResetCurrentTemplate() {
    updateCurrentTemplate(DEFAULT_TEMPLATES[preset].body);
    setSavedNotice('Template dikembalikan ke standar SOP resmi.');
    setTimeout(() => setSavedNotice(''), 2500);
  }

  function toggleOne(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllVisibleValid() {
    setSelectedIds(new Set(selectableFiltered.map((i) => i.id)));
  }

  function clearAll() {
    setSelectedIds(new Set());
  }

  async function handleSendSelected() {
    if (selectedIds.size === 0) {
      setError('Pilih minimal 1 pelanggan yang ingin dikirimi pesan penagihan WhatsApp.');
      return;
    }
    if (currentTemplateText.trim().length < 10) {
      setError('Isi template pesan terlalu pendek.');
      return;
    }

    setSending(true);
    setError('');
    try {
      const res = await apiFetch<{
        message: string;
        queuedCount: number;
        skippedNoWaCount: number;
      }>('/invoices/send-wa-batch', {
        method: 'POST',
        body: JSON.stringify({
          invoiceIds: Array.from(selectedIds),
          template: currentTemplateText,
          type: preset,
        }),
      });
      onSent(res.message);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim penagihan WhatsApp');
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Penagihan WhatsApp — Template SOP & Pilih Pelanggan"
      onClose={() => {
        if (!sending) onClose();
      }}
      maxWidth={1040}
      footer={
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            width: '100%',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            {selectedIds.size > 0 ? (
              <>
                Terpilih <strong>{selectedIds.size} pelanggan</strong> • Jeda aman anti-banned{' '}
                <strong>5–10 detik/pesan</strong> (estimasi ~{estimatedMinutes} menit di background)
              </>
            ) : (
              'Centang pelanggan di daftar bawah yang ingin Anda kirimi pesan penagihan WA.'
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={sending}
              onClick={onClose}
            >
              Tutup
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={sending || selectedIds.size === 0}
              onClick={handleSendSelected}
              id="btn-send-wa-batch-submit"
            >
              {sending ? (
                <>
                  <RefreshCw size={14} className="spin" />
                  Mengantrekan...
                </>
              ) : (
                <>
                  <Send size={14} />
                  Kirim WA ke {selectedIds.size} Pelanggan
                </>
              )}
            </button>
          </div>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {error && (
          <div className="alert alert-danger" style={{ marginBottom: 0 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertCircle size={15} />
              {error}
            </span>
          </div>
        )}

        {savedNotice && (
          <div className="alert alert-success" style={{ marginBottom: 0 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <CheckCircle2 size={15} />
              {savedNotice}
            </span>
          </div>
        )}

        {/* 1. Pilih Preset Template SOP */}
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 8 }}>
            1. Pilih Template Pesan Sopan (Sesuai SOP Penagihan)
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 8,
            }}
          >
            {(['OVERDUE', 'REMINDER', 'ISOLATED'] as TemplatePresetKey[]).map((key) => {
              const info = DEFAULT_TEMPLATES[key];
              const active = preset === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPreset(key)}
                  style={{
                    textAlign: 'left',
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: active ? '2px solid var(--brand)' : '1px solid var(--border-subtle)',
                    background: active ? '#f0f9ff' : '#ffffff',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text-primary)' }}>
                      {info.label}
                    </span>
                    <span className={`badge ${active ? 'badge-success' : 'badge-neutral'}`} style={{ fontSize: 10 }}>
                      {info.badge}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 4 }}>
                    {info.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. Editor Template + Live WhatsApp Preview */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>
                Edit Kata-kata Template (Otomatis isi nama &amp; nominal tiap klien)
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={handleResetCurrentTemplate}
                  title="Kembalikan ke kata-kata default SOP"
                >
                  <RotateCcw size={12} />
                  Reset SOP
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleSaveTemplates}
                  title="Simpan perubahan template untuk pemakaian berikutnya"
                >
                  <Save size={12} />
                  Simpan
                </button>
              </div>
            </div>

            <textarea
              className="input"
              rows={11}
              value={currentTemplateText}
              onChange={(e) => updateCurrentTemplate(e.target.value)}
              style={{
                fontFamily: 'inherit',
                fontSize: 12.2,
                lineHeight: 1.45,
                resize: 'vertical',
              }}
            />

            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Sisipkan variabel:</span>
              {TEMPLATE_VARIABLES.map((v) => (
                <button
                  key={v.tag}
                  type="button"
                  onClick={() => insertVariable(v.tag)}
                  style={{
                    fontSize: 10.5,
                    padding: '2px 7px',
                    borderRadius: 6,
                    border: '1px solid var(--border-subtle)',
                    background: '#f8fafc',
                    cursor: 'pointer',
                    color: 'var(--text-primary)',
                  }}
                  title={`Sisipkan ${v.hint}`}
                >
                  <code>{v.tag}</code>
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
              <MessageSquare size={13} color="#15803d" />
              Preview Pesan WhatsApp ({previewInvoice ? previewInvoice.customer.fullName : 'Contoh Pelanggan'})
            </div>
            <div
              style={{
                background: '#e7f8eb',
                border: '1px solid #bbf7d0',
                borderRadius: 12,
                padding: '12px 14px',
                fontSize: 12,
                lineHeight: 1.5,
                whiteSpace: 'pre-wrap',
                color: '#14532d',
                maxHeight: 265,
                overflowY: 'auto',
              }}
            >
              {renderedPreview}
            </div>
          </div>
        </div>

        {/* 3. Daftar Pelanggan yang Mau Dikirim (Checklist) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <div style={{ fontSize: 12.5, fontWeight: 700 }}>
              2. Pilih Pelanggan yang Ingin Dikirim ({filteredInvoices.length} tampil • {selectedIds.size} dipilih)
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={selectAllVisibleValid}
                disabled={selectableFiltered.length === 0}
              >
                Pilih Semua Valid ({selectableFiltered.length})
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={clearAll}
                disabled={selectedIds.size === 0}
              >
                Batal Semua
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 180 }}>
              <Search
                size={14}
                style={{
                  position: 'absolute',
                  left: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                }}
              />
              <input
                type="text"
                className="input"
                placeholder="Cari nama klien, PPPoE, No. WA..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ paddingLeft: 32, height: 34, fontSize: 12.5 }}
              />
            </div>

            <select
              className="select"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'ALL_UNPAID' | 'OVERDUE' | 'ISOLATED')
              }
              style={{ height: 34, fontSize: 12.5 }}
            >
              <option value="ALL_UNPAID">Semua Belum Lunas</option>
              <option value="OVERDUE">Hanya Telat (Overdue)</option>
              <option value="ISOLATED">Hanya Terisolir</option>
            </select>

            <select
              className="select"
              value={routerFilter}
              onChange={(e) => setRouterFilter(e.target.value)}
              style={{ height: 34, fontSize: 12.5 }}
            >
              <option value="ALL">Semua Router / POP</option>
              {routers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>

            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                cursor: 'pointer',
                userSelect: 'none',
              }}
            >
              <input
                type="checkbox"
                checked={onlyValidWa}
                onChange={(e) => setOnlyValidWa(e.target.checked)}
              />
              Hanya yang Punya WA Asli
            </label>
          </div>

          <div
            style={{
              maxHeight: 260,
              overflowY: 'auto',
              border: '1px solid var(--border-subtle)',
              borderRadius: 10,
            }}
          >
            <table className="data-table" style={{ fontSize: 12.3 }}>
              <thead style={{ position: 'sticky', top: 0, background: '#f8fafc', zIndex: 2 }}>
                <tr>
                  <th style={{ width: 34 }}></th>
                  <th>Nama Pelanggan &amp; PPPoE</th>
                  <th>Paket &amp; Periode</th>
                  <th>Jatuh Tempo</th>
                  <th>No. WhatsApp</th>
                  <th style={{ textAlign: 'right' }}>Sisa Tagihan</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                      Memuat daftar pelanggan belum bayar...
                    </td>
                  </tr>
                ) : filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                      Tidak ada tagihan belum bayar yang cocok dengan filter saat ini.
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((inv) => {
                    const validWa = isValidWa(inv.customer.phoneWa);
                    const checked = selectedIds.has(inv.id);
                    const daysLate = getDaysLate(inv.dueDate);
                    const remaining = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
                    return (
                      <tr
                        key={inv.id}
                        style={{
                          opacity: validWa ? 1 : 0.55,
                          background: checked ? '#f0f9ff' : undefined,
                        }}
                      >
                        <td>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!validWa}
                            onChange={() => toggleOne(inv.id)}
                          />
                        </td>
                        <td>
                          <div style={{ fontWeight: 700 }}>{inv.customer.fullName}</div>
                          <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {inv.customer.pppoeUsername} • {inv.customer.router.name}
                          </div>
                        </td>
                        <td>
                          <div>{inv.customer.package.name}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {MONTH_NAMES[inv.periodMonth - 1]} {inv.periodYear}
                          </div>
                        </td>
                        <td>
                          <div>{formatDate(inv.dueDate)}</div>
                          {daysLate > 0 ? (
                            <span className="badge badge-danger" style={{ fontSize: 10, marginTop: 2 }}>
                              Telat {daysLate} hari
                            </span>
                          ) : (
                            <span className="badge badge-warning" style={{ fontSize: 10, marginTop: 2 }}>
                              Belum jatuh tempo
                            </span>
                          )}
                        </td>
                        <td className="mono" style={{ fontSize: 12 }}>
                          {validWa ? (
                            <span style={{ color: '#15803d', fontWeight: 600 }}>
                              {inv.customer.phoneWa}
                            </span>
                          ) : (
                            <span className="badge badge-neutral" style={{ fontSize: 10 }}>
                              Belum ada WA
                            </span>
                          )}
                        </td>
                        <td className="mono" style={{ textAlign: 'right', fontWeight: 700, color: 'var(--danger)' }}>
                          {formatRupiah(remaining)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Modal>
  );
}
