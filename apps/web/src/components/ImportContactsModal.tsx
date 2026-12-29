'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  Info,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import { Modal } from './Modal';
import { apiFetch } from '@/lib/api';

type MatchType = 'EXACT' | 'REVERSED_OR_ALIAS' | 'DUSUN_PLUS_NAME' | 'UNIQUE_NAME';
type MatchConfidence = 'HIGH' | 'MEDIUM';

interface MatchedContactPreview {
  customerId: string;
  customerCode: string;
  pppoeUsername: string;
  routerName: string;
  areaPop: string;
  status: string;
  excelRowNumber: number;
  excelName: string;
  matchType: MatchType;
  confidence: MatchConfidence;
  matchReason: string;
  currentPhoneWa: string;
  newPhoneWa: string | null;
  phoneNote: string | null;
  phoneChanged: boolean;
  currentAddress: string;
  newAddress: string | null;
  addressChanged: boolean;
  hasChanges: boolean;
}

interface UnmatchedExcelRowPreview {
  excelRowNumber: number;
  excelName: string;
  cleanedPhone: string | null;
  address: string | null;
  reason: string;
}

interface ContactImportPreviewResult {
  sheetName: string;
  totalExcelRows: number;
  totalActiveMikrotikCustomers: number;
  matchedCount: number;
  changedCount: number;
  unmatchedCount: number;
  matched: MatchedContactPreview[];
  unmatched: UnmatchedExcelRowPreview[];
}

interface ImportContactsModalProps {
  open: boolean;
  onClose: () => void;
  onApplied: (message: string) => void;
}

export function ImportContactsModal({ open, onClose, onApplied }: ImportContactsModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<ContactImportPreviewResult | null>(null);
  const [activeTab, setActiveTab] = useState<'matched' | 'unmatched'>('matched');
  const [filterText, setFilterText] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  function resetState() {
    setFileName('');
    setError('');
    setPreview(null);
    setActiveTab('matched');
    setFilterText('');
    setSelectedIds(new Set());
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  function handleClose() {
    if (loadingPreview || applying) return;
    resetState();
    onClose();
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      setError('Mohon pilih file Excel berformat .xlsx');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setError('Ukuran file maksimal 4 MB.');
      return;
    }

    setError('');
    setFileName(file.name);
    setLoadingPreview(true);
    setPreview(null);

    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Gagal membaca file Excel di browser'));
        reader.readAsDataURL(file);
      });

      const res = await apiFetch<ContactImportPreviewResult>('/customers/import-contacts/preview', {
        method: 'POST',
        body: JSON.stringify({ fileBase64: base64 }),
      });

      setPreview(res);
      setActiveTab('matched');
      // Default-select all matched rows that actually have phone or address changes
      const initialSelected = new Set(
        res.matched.filter((m) => m.hasChanges).map((m) => m.customerId),
      );
      setSelectedIds(initialSelected);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menganalisis file Excel');
    } finally {
      setLoadingPreview(false);
    }
  }

  const filteredMatched = useMemo(() => {
    if (!preview) return [];
    const q = filterText.trim().toLowerCase();
    if (!q) return preview.matched;
    return preview.matched.filter(
      (m) =>
        m.pppoeUsername.toLowerCase().includes(q) ||
        m.excelName.toLowerCase().includes(q) ||
        (m.newPhoneWa || '').includes(q) ||
        (m.newAddress || '').toLowerCase().includes(q) ||
        m.routerName.toLowerCase().includes(q),
    );
  }, [preview, filterText]);

  const filteredUnmatched = useMemo(() => {
    if (!preview) return [];
    const q = filterText.trim().toLowerCase();
    if (!q) return preview.unmatched;
    return preview.unmatched.filter(
      (u) =>
        u.excelName.toLowerCase().includes(q) ||
        (u.cleanedPhone || '').includes(q) ||
        (u.address || '').toLowerCase().includes(q),
    );
  }, [preview, filterText]);

  function toggleOne(customerId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(customerId)) next.delete(customerId);
      else next.add(customerId);
      return next;
    });
  }

  function selectAllChanged() {
    if (!preview) return;
    setSelectedIds(new Set(preview.matched.filter((m) => m.hasChanges).map((m) => m.customerId)));
  }

  function selectHighOnly() {
    if (!preview) return;
    setSelectedIds(
      new Set(
        preview.matched
          .filter((m) => m.hasChanges && m.confidence === 'HIGH')
          .map((m) => m.customerId),
      ),
    );
  }

  function clearSelection() {
    setSelectedIds(new Set());
  }

  async function handleApply() {
    if (!preview || selectedIds.size === 0) return;

    const updates = preview.matched
      .filter((m) => selectedIds.has(m.customerId) && m.hasChanges)
      .map((m) => ({
        customerId: m.customerId,
        phoneWa: m.phoneChanged ? m.newPhoneWa : undefined,
        address: m.addressChanged ? m.newAddress : undefined,
      }));

    if (updates.length === 0) {
      setError('Tidak ada perubahan No. WA atau Alamat pada baris yang dipilih.');
      return;
    }

    setApplying(true);
    setError('');
    try {
      const res = await apiFetch<{ message: string; updatedCount: number; skippedCount: number }>(
        '/customers/import-contacts/apply',
        {
          method: 'POST',
          body: JSON.stringify({ updates }),
        },
      );
      resetState();
      onApplied(res.message);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan pembaruan kontak');
    } finally {
      setApplying(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Import No. WA & Alamat dari Excel (.xlsx)"
      onClose={handleClose}
      maxWidth={980}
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
          <div>
            {preview && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={resetState}
                disabled={applying}
              >
                <Upload size={14} />
                Pilih File Lain
              </button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleClose}
              disabled={loadingPreview || applying}
            >
              Batal
            </button>
            {preview && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleApply}
                disabled={applying || selectedIds.size === 0}
                id="btn-apply-import-contacts"
              >
                {applying ? (
                  <>
                    <RefreshCw size={14} className="spin" />
                    Menyimpan...
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={14} />
                    Terapkan Update ({selectedIds.size} Pelanggan)
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div
          style={{
            background: '#eff6ff',
            border: '1px solid #bfdbfe',
            borderRadius: 10,
            padding: '10px 14px',
            fontSize: 12.5,
            color: '#1e3a8a',
            display: 'flex',
            gap: 10,
            alignItems: 'flex-start',
          }}
        >
          <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <div>
            <strong>Acuan HANYA PPPoE aktif di MikroTik:</strong> Sistem hanya mengisi{' '}
            <strong>No. Telepon / WA</strong> dan <strong>Alamat</strong> untuk pelanggan yang
            PPPoE-nya cocok di database MikroTik. Baris Excel yang tidak ada di MikroTik otomatis
            dilewati, dan data paket/router/secret MikroTik tidak diubah.
          </div>
        </div>

        {error && (
          <div className="alert alert-danger" style={{ marginBottom: 0 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertCircle size={16} />
              {error}
            </span>
          </div>
        )}

        {!preview ? (
          <div
            style={{
              border: '2px dashed var(--border-subtle)',
              borderRadius: 12,
              padding: '32px 20px',
              textAlign: 'center',
              background: '#f8fafc',
            }}
          >
            <FileSpreadsheet size={36} style={{ color: '#0f766e', marginBottom: 10 }} />
            <div style={{ fontWeight: 600, fontSize: 14.5, marginBottom: 4 }}>
              {loadingPreview
                ? `Menganalisis ${fileName} & mencocokkan dengan PPPoE MikroTik...`
                : 'Pilih File Excel Pelanggan (.xlsx)'}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 16 }}>
              Mendukung sheet <code>PELANGGAN</code> / <code>LANGGANAN</code> (seperti{' '}
              <code>BILLING_DMT-CHANDRA.xlsx</code>) atau Excel dengan kolom nama/PPPoE, no
              WA/telepon, dan alamat.
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              onChange={handleFileChange}
              disabled={loadingPreview}
              style={{ display: 'none' }}
              id="input-import-contacts-xlsx"
            />
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => fileInputRef.current?.click()}
              disabled={loadingPreview}
            >
              {loadingPreview ? (
                <>
                  <RefreshCw size={14} className="spin" />
                  Memproses Preview...
                </>
              ) : (
                <>
                  <Upload size={14} />
                  Pilih File .xlsx
                </>
              )}
            </button>
          </div>
        ) : (
          <>
            {/* Summary strip */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                gap: 10,
              }}
            >
              <div
                style={{
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 10,
                  padding: '10px 12px',
                  background: '#fff',
                }}
              >
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  Baris Excel ({preview.sheetName})
                </div>
                <div style={{ fontSize: 20, fontWeight: 700 }}>{preview.totalExcelRows}</div>
              </div>
              <div
                style={{
                  border: '1px solid #bbf7d0',
                  borderRadius: 10,
                  padding: '10px 12px',
                  background: '#f0fdf4',
                }}
              >
                <div style={{ fontSize: 11.5, color: '#166534' }}>Cocok PPPoE MikroTik</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: '#15803d' }}>
                  {preview.matchedCount}
                </div>
              </div>
              <div
                style={{
                  border: '1px solid #bfdbfe',
                  borderRadius: 10,
                  padding: '10px 12px',
                  background: '#eff6ff',
                }}
              >
                <div style={{ fontSize: 11.5, color: '#1e40af' }}>Siap Diperbarui</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: '#1d4ed8' }}>
                  {preview.changedCount}
                </div>
              </div>
              <div
                style={{
                  border: '1px solid #fed7aa',
                  borderRadius: 10,
                  padding: '10px 12px',
                  background: '#fff7ed',
                }}
              >
                <div style={{ fontSize: 11.5, color: '#9a3412' }}>Tidak di MikroTik (Skip)</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: '#c2410c' }}>
                  {preview.unmatchedCount}
                </div>
              </div>
            </div>

            {/* Tabs & Search */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div className="tabs" style={{ marginBottom: 0 }}>
                <button
                  type="button"
                  className={`tab-btn ${activeTab === 'matched' ? 'active' : ''}`}
                  onClick={() => setActiveTab('matched')}
                >
                  Cocok di MikroTik ({preview.matchedCount})
                </button>
                <button
                  type="button"
                  className={`tab-btn ${activeTab === 'unmatched' ? 'active' : ''}`}
                  onClick={() => setActiveTab('unmatched')}
                >
                  Dilewati ({preview.unmatchedCount})
                </button>
              </div>

              <div style={{ position: 'relative', minWidth: 220, flex: '0 1 280px' }}>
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
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  placeholder="Cari PPPoE / nama / WA..."
                  style={{ paddingLeft: 32, height: 34, fontSize: 12.5 }}
                />
              </div>
            </div>

            {activeTab === 'matched' ? (
              <>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={selectAllChanged}
                  >
                    Pilih Semua Berubah ({preview.changedCount})
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={selectHighOnly}
                  >
                    Hanya Akurasi Tinggi (HIGH)
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={clearSelection}
                  >
                    Batal Semua
                  </button>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 'auto' }}>
                    Terpilih: <strong>{selectedIds.size}</strong> pelanggan
                  </span>
                </div>

                <div
                  style={{
                    maxHeight: 380,
                    overflow: 'auto',
                    border: '1px solid var(--border-subtle)',
                    borderRadius: 10,
                  }}
                >
                  <table className="table" style={{ fontSize: 12.5 }}>
                    <thead style={{ position: 'sticky', top: 0, background: '#f8fafc', zIndex: 2 }}>
                      <tr>
                        <th style={{ width: 34 }}></th>
                        <th>PPPoE MikroTik</th>
                        <th>Cocok dari Excel</th>
                        <th>No. WA</th>
                        <th>Alamat</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredMatched.length === 0 ? (
                        <tr>
                          <td colSpan={5} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                            Tidak ada data cocok yang sesuai filter.
                          </td>
                        </tr>
                      ) : (
                        filteredMatched.map((row) => {
                          const checked = selectedIds.has(row.customerId);
                          return (
                            <tr
                              key={row.customerId}
                              style={{ opacity: row.hasChanges ? 1 : 0.6 }}
                            >
                              <td>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={!row.hasChanges}
                                  onChange={() => toggleOne(row.customerId)}
                                />
                              </td>
                              <td>
                                <div style={{ fontWeight: 600 }}>{row.pppoeUsername}</div>
                                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                  {row.customerCode} • {row.routerName}
                                </div>
                              </td>
                              <td>
                                <div style={{ fontWeight: 600 }}>
                                  {row.excelName}{' '}
                                  <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>
                                    (brs {row.excelRowNumber})
                                  </span>
                                </div>
                                <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 2, flexWrap: 'wrap' }}>
                                  <span
                                    className={`badge ${
                                      row.confidence === 'HIGH' ? 'badge-success' : 'badge-warning'
                                    }`}
                                    style={{ fontSize: 10 }}
                                  >
                                    {row.confidence}
                                  </span>
                                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                    {row.matchReason}
                                  </span>
                                </div>
                              </td>
                              <td>
                                {row.phoneChanged ? (
                                  <div>
                                    <div
                                      style={{
                                        fontSize: 11,
                                        color: 'var(--text-muted)',
                                        textDecoration: 'line-through',
                                      }}
                                    >
                                      {row.currentPhoneWa}
                                    </div>
                                    <div style={{ fontWeight: 600, color: '#15803d' }}>
                                      {row.newPhoneWa}
                                    </div>
                                  </div>
                                ) : (
                                  <div style={{ color: 'var(--text-muted)' }}>
                                    {row.currentPhoneWa}{' '}
                                    <span style={{ fontSize: 11 }}>(tetap)</span>
                                  </div>
                                )}
                                {row.phoneNote && (
                                  <div style={{ fontSize: 10.5, color: '#b45309', marginTop: 2 }}>
                                    {row.phoneNote}
                                  </div>
                                )}
                              </td>
                              <td style={{ maxWidth: 260 }}>
                                {row.addressChanged ? (
                                  <div>
                                    <div
                                      style={{
                                        fontSize: 11,
                                        color: 'var(--text-muted)',
                                        textDecoration: 'line-through',
                                      }}
                                    >
                                      {row.currentAddress}
                                    </div>
                                    <div style={{ color: '#0f172a', fontWeight: 500 }}>
                                      {row.newAddress}
                                    </div>
                                  </div>
                                ) : (
                                  <div style={{ color: 'var(--text-muted)' }}>
                                    {row.currentAddress}{' '}
                                    <span style={{ fontSize: 11 }}>(tetap)</span>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div
                style={{
                  maxHeight: 380,
                  overflow: 'auto',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 10,
                }}
              >
                <table className="table" style={{ fontSize: 12.5 }}>
                  <thead style={{ position: 'sticky', top: 0, background: '#f8fafc', zIndex: 2 }}>
                    <tr>
                      <th style={{ width: 65 }}>Baris</th>
                      <th>Nama di Excel</th>
                      <th>No. WA</th>
                      <th>Alamat</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUnmatched.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                          Semua baris Excel cocok dengan PPPoE MikroTik.
                        </td>
                      </tr>
                    ) : (
                      filteredUnmatched.map((u) => (
                        <tr key={`${u.excelRowNumber}-${u.excelName}`}>
                          <td>{u.excelRowNumber}</td>
                          <td style={{ fontWeight: 600 }}>{u.excelName}</td>
                          <td>{u.cleanedPhone || '-'}</td>
                          <td style={{ maxWidth: 260 }}>{u.address || '-'}</td>
                          <td>
                            <span className="badge badge-warning" style={{ fontSize: 10.5 }}>
                              Dilewati (tidak di MikroTik)
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
