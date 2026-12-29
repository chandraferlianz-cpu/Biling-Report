'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  MessageSquare,
  QrCode,
  RefreshCw,
  Send,
  Play,
  LogOut,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';

interface WahaStatus {
  reachable: boolean;
  status: string;
  session: string;
  me: { id?: string; pushName?: string } | null;
  error: string | null;
}

interface WhatsappSettingsResponse {
  whatsappProvider: 'simulator' | 'waha' | 'fonnte' | 'wablas';
  wahaUrl: string;
  wahaSession: string;
  hasWahaApiKey: boolean;
  hasFonnteToken: boolean;
  wablasDomain: string;
  hasWablasToken: boolean;
  waha: WahaStatus | null;
}

export function WhatsappGatewayTab({
  onNotify,
}: {
  onNotify: (banner: { type: 'success' | 'danger'; text: string }) => void;
}) {
  const [data, setData] = useState<WhatsappSettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState('');

  const [form, setForm] = useState({
    whatsappProvider: 'waha' as 'simulator' | 'waha' | 'fonnte' | 'wablas',
    wahaUrl: 'http://127.0.0.1:3005',
    wahaApiKey: '',
    wahaSession: 'default',
    fonnteToken: '',
    wablasDomain: '',
    wablasToken: '',
  });

  const [testForm, setTestForm] = useState({
    phone: '',
    message: '',
  });

  const loadStatus = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiFetch<WhatsappSettingsResponse>('/settings/whatsapp');
      setData(res);
      setForm((prev) => ({
        ...prev,
        whatsappProvider: res.whatsappProvider,
        wahaUrl: res.wahaUrl || 'http://127.0.0.1:3005',
        wahaSession: res.wahaSession || 'default',
        wablasDomain: res.wablasDomain || '',
      }));
      if (res.waha?.status === 'WORKING') {
        setQrDataUrl(null);
        setQrError('');
      }
      return res;
    } catch (err) {
      if (!silent) {
        onNotify({
          type: 'danger',
          text: err instanceof Error ? err.message : 'Gagal memuat status WhatsApp Gateway',
        });
      }
      return null;
    } finally {
      if (!silent) setLoading(false);
    }
  }, [onNotify]);

  const fetchQr = useCallback(async () => {
    setBusy('qr');
    setQrError('');
    try {
      const res = await apiFetch<{ dataUrl: string }>('/settings/whatsapp/qr');
      setQrDataUrl(res.dataUrl);
    } catch (err) {
      setQrDataUrl(null);
      setQrError(err instanceof Error ? err.message : 'QR Code belum siap');
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => {
    void loadStatus(false);
  }, [loadStatus]);

  // Saat status WAHA adalah SCAN_QR_CODE atau STARTING, auto-refresh tiap 5 detik
  useEffect(() => {
    if (data?.whatsappProvider !== 'waha') return;
    const st = data.waha?.status;
    if (st !== 'SCAN_QR_CODE' && st !== 'STARTING') return;

    if (st === 'SCAN_QR_CODE' && !qrDataUrl && !qrError) {
      void fetchQr();
    }

    const timer = setInterval(async () => {
      const latest = await loadStatus(true);
      if (latest?.waha?.status === 'SCAN_QR_CODE') {
        try {
          const qr = await apiFetch<{ dataUrl: string }>('/settings/whatsapp/qr');
          setQrDataUrl(qr.dataUrl);
          setQrError('');
        } catch {
          // ignore transient QR refresh error
        }
      } else if (latest?.waha?.status === 'WORKING') {
        setQrDataUrl(null);
        onNotify({
          type: 'success',
          text: 'WhatsApp berhasil terhubung ke WAHA! Siap mengirim notifikasi & struk otomatis.',
        });
      }
    }, 5000);

    return () => clearInterval(timer);
  }, [data?.whatsappProvider, data?.waha?.status, qrDataUrl, qrError, fetchQr, loadStatus, onNotify]);

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setBusy('save');
    try {
      const res = await apiFetch<{ message: string }>('/settings/whatsapp', {
        method: 'PATCH',
        body: JSON.stringify(form),
      });
      setForm((prev) => ({ ...prev, wahaApiKey: '', fonnteToken: '', wablasToken: '' }));
      onNotify({ type: 'success', text: res.message });
      await loadStatus(false);
    } catch (err) {
      onNotify({
        type: 'danger',
        text: err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi WA',
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleStartSession() {
    setBusy('start');
    setQrError('');
    setQrDataUrl(null);
    try {
      const res = await apiFetch<{ message: string; waha: WahaStatus }>('/settings/whatsapp/start', {
        method: 'POST',
      });
      onNotify({ type: 'success', text: `${res.message} (status: ${res.waha.status}).` });
      await loadStatus(true);
      if (res.waha.status === 'SCAN_QR_CODE') {
        await fetchQr();
      } else if (res.waha.status === 'STARTING') {
        setTimeout(() => {
          void fetchQr();
        }, 1500);
      }
    } catch (err) {
      onNotify({
        type: 'danger',
        text: err instanceof Error ? err.message : 'Gagal memulai sesi WAHA',
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleLogoutSession() {
    setBusy('logout');
    try {
      const res = await apiFetch<{ message: string }>('/settings/whatsapp/logout', {
        method: 'POST',
      });
      setQrDataUrl(null);
      onNotify({ type: 'success', text: res.message });
      await loadStatus(true);
    } catch (err) {
      onNotify({
        type: 'danger',
        text: err instanceof Error ? err.message : 'Gagal memutus sesi WAHA',
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleTestSend(e: React.FormEvent) {
    e.preventDefault();
    setBusy('test');
    try {
      const res = await apiFetch<{ message: string }>('/settings/whatsapp/test', {
        method: 'POST',
        body: JSON.stringify({
          phone: testForm.phone,
          message: testForm.message.trim() || undefined,
        }),
      });
      onNotify({ type: 'success', text: res.message });
    } catch (err) {
      onNotify({
        type: 'danger',
        text: err instanceof Error ? err.message : 'Gagal mengirim pesan tes WA',
      });
    } finally {
      setBusy(null);
    }
  }

  const waha = data?.waha;
  const wahaStatus = waha?.status || 'OFFLINE';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="grid-main-side">
        {/* Panel Kiri: Status & Scan QR WAHA */}
        <div className="card">
          <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <MessageSquare size={17} color="var(--brand)" />
                Status Koneksi WhatsApp Gateway
              </h2>
              <p className="card-desc">
                Scan QR Code langsung dari sini untuk menautkan nomor WhatsApp CS/Billing ke WAHA.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => loadStatus(false)}
              disabled={loading || busy !== null}
            >
              <RefreshCw size={13} />
              Cek Status
            </button>
          </div>

          <div className="card-body">
            {loading && !data ? (
              <div style={{ color: 'var(--text-muted)' }}>Memeriksa koneksi WhatsApp Gateway...</div>
            ) : data?.whatsappProvider !== 'waha' ? (
              <div className="alert alert-warning" style={{ marginBottom: 0 }}>
                Provider aktif saat ini adalah <strong>{data?.whatsappProvider?.toUpperCase()}</strong>.
                Untuk menggunakan WAHA gratis di Raspberry Pi, pilih <strong>WAHA (Self-Hosted)</strong> pada formulir di samping lalu simpan.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                    padding: 14,
                    borderRadius: 12,
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      Sesi WAHA: <strong className="mono">{waha?.session || 'default'}</strong>
                    </div>
                    <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span
                        className={`badge ${
                          wahaStatus === 'WORKING'
                            ? 'badge-success'
                            : wahaStatus === 'SCAN_QR_CODE' || wahaStatus === 'STARTING'
                              ? 'badge-warning'
                              : 'badge-danger'
                        }`}
                      >
                        {wahaStatus === 'WORKING'
                          ? 'TERHUBUNG (WORKING)'
                          : wahaStatus === 'SCAN_QR_CODE'
                            ? 'SIAP SCAN QR'
                            : wahaStatus}
                      </span>
                      {waha?.me?.id && (
                        <span className="mono" style={{ fontSize: 12.5, fontWeight: 600 }}>
                          {waha.me.pushName ? `${waha.me.pushName} • ` : ''}
                          {waha.me.id.replace('@c.us', '')}
                        </span>
                      )}
                    </div>
                    {waha?.error && (
                      <div style={{ fontSize: 12, color: 'var(--danger)', marginTop: 6 }}>
                        {waha.error}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {wahaStatus !== 'WORKING' && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busy !== null}
                        onClick={handleStartSession}
                      >
                        <Play size={13} />
                        {busy === 'start'
                          ? 'Memulai ulang...'
                          : wahaStatus === 'FAILED'
                            ? 'Restart Sesi & Buat QR Baru'
                            : 'Mulai Sesi'}
                      </button>
                    )}
                    {wahaStatus !== 'WORKING' && wahaStatus !== 'FAILED' && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busy !== null}
                        onClick={fetchQr}
                      >
                        <QrCode size={13} />
                        {busy === 'qr' ? 'Memuat QR...' : 'Tampilkan QR'}
                      </button>
                    )}
                    {wahaStatus === 'WORKING' && (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={busy !== null}
                        onClick={handleLogoutSession}
                      >
                        <LogOut size={13} />
                        Ganti Nomor
                      </button>
                    )}
                  </div>
                </div>

                {wahaStatus === 'FAILED' && (
                  <div className="alert alert-warning" style={{ marginBottom: 0, display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                    <div style={{ fontSize: 12.5 }}>
                      Sesi WAHA berstatus <strong>FAILED</strong> (biasanya karena QR sebelumnya kadaluarsa setelah &gt; 2 menit belum di-scan, atau sesi lama terputus). Klik tombol <strong>Restart Sesi &amp; Buat QR Baru</strong> di atas untuk membuat QR baru.
                    </div>
                  </div>
                )}

                {wahaStatus === 'WORKING' && (
                  <div className="alert alert-success" style={{ marginBottom: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckCircle2 size={16} />
                    <span>
                      WhatsApp terhubung! Pengiriman tagihan bulanan, pengingat H-3, isolir, dan struk lunas akan dikirim otomatis dengan jeda anti-banned (3.5–5.5 detik) &amp; otomatis melewati nomor placeholder <code>081200000000</code>.
                    </span>
                  </div>
                )}

                {wahaStatus === 'OFFLINE' && (
                  <div className="alert alert-warning" style={{ marginBottom: 0, display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                    <div style={{ fontSize: 12.5 }}>
                      Container Docker WAHA belum berjalan di <code>{data.wahaUrl}</code>. Jalankan{' '}
                      <code>docker compose -f docker-compose.waha.yml up -d</code> di Raspberry Pi lalu klik <strong>Cek Status</strong>.
                    </div>
                  </div>
                )}

                {qrError && (
                  <div className="alert alert-warning" style={{ marginBottom: 0, fontSize: 12.5 }}>
                    {qrError}
                  </div>
                )}

                {qrDataUrl && wahaStatus !== 'WORKING' && (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 10,
                      padding: 18,
                      borderRadius: 12,
                      background: '#ffffff',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <img
                      src={qrDataUrl}
                      alt="QR Code WhatsApp WAHA"
                      style={{ width: 240, height: 240, borderRadius: 8, border: '1px solid #e2e8f0' }}
                    />
                    <div style={{ textAlign: 'center', fontSize: 12.5, color: 'var(--text-secondary)', maxWidth: 340 }}>
                      Buka <strong>WhatsApp di HP khusus CS/Billing</strong> → ketuk titik 3 (atau Pengaturan di iPhone) →{' '}
                      <strong>Perangkat Tertaut (Linked Devices)</strong> → <strong>Tautkan Perangkat</strong> → scan QR di atas.
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Panel Kanan: Form Tes Kirim Pesan */}
        <div className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">Tes Kirim Pesan WhatsApp</h2>
              <p className="card-desc">
                Uji pengiriman pesan nyata ke nomor HP Anda sendiri setelah QR terhubung.
              </p>
            </div>
          </div>
          <div className="card-body">
            <form onSubmit={handleTestSend} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field">
                <label>Nomor WhatsApp Tujuan</label>
                <input
                  className="input mono"
                  required
                  value={testForm.phone}
                  onChange={(e) => setTestForm({ ...testForm, phone: e.target.value })}
                  placeholder="081234567890"
                />
              </div>
              <div className="field">
                <label>Pesan Tes (opsional)</label>
                <textarea
                  className="textarea"
                  rows={3}
                  value={testForm.message}
                  onChange={(e) => setTestForm({ ...testForm, message: e.target.value })}
                  placeholder="Kosongkan untuk memakai pesan tes bawaan..."
                />
              </div>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={busy === 'test'}
              >
                <Send size={14} />
                {busy === 'test' ? 'Mengirim...' : 'Kirim Pesan Tes WA'}
              </button>
            </form>
          </div>
        </div>
      </div>

      {/* Form Konfigurasi Provider WhatsApp (.env) */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Konfigurasi Provider WhatsApp (.env)</h2>
            <p className="card-desc">
              Perubahan langsung disimpan ke file <code>.env</code> server dan aktif seketika tanpa perlu restart.
            </p>
          </div>
        </div>
        <div className="card-body">
          <form onSubmit={handleSaveConfig}>
            <div className="form-grid">
              <div className="field">
                <label>Provider WhatsApp Aktif</label>
                <select
                  className="select"
                  value={form.whatsappProvider}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      whatsappProvider: e.target.value as 'simulator' | 'waha' | 'fonnte' | 'wablas',
                    })
                  }
                >
                  <option value="waha">WAHA (Self-Hosted Gratis di Pi)</option>
                  <option value="fonnte">Fonnte (Cloud)</option>
                  <option value="wablas">Wablas (Cloud)</option>
                  <option value="simulator">Simulator (Mode Uji Coba)</option>
                </select>
              </div>

              {form.whatsappProvider === 'waha' && (
                <>
                  <div className="field">
                    <label>URL Server WAHA</label>
                    <input
                      className="input mono"
                      value={form.wahaUrl}
                      onChange={(e) => setForm({ ...form, wahaUrl: e.target.value })}
                      placeholder="http://127.0.0.1:3005"
                    />
                  </div>
                  <div className="field">
                    <label>Nama Session WAHA</label>
                    <input
                      className="input mono"
                      value={form.wahaSession}
                      onChange={(e) => setForm({ ...form, wahaSession: e.target.value })}
                      placeholder="default"
                    />
                  </div>
                  <div className="field">
                    <label>
                      WAHA API Key{' '}
                      {data?.hasWahaApiKey && (
                        <span className="badge badge-success" style={{ marginLeft: 6, fontSize: 10 }}>
                          Sudah diatur
                        </span>
                      )}
                    </label>
                    <input
                      type="password"
                      className="input mono"
                      value={form.wahaApiKey}
                      onChange={(e) => setForm({ ...form, wahaApiKey: e.target.value })}
                      placeholder={
                        data?.hasWahaApiKey
                          ? 'Kosongkan jika tidak ingin mengubah API Key'
                          : 'Masukkan WAHA_API_KEY sesuai docker-compose'
                      }
                    />
                  </div>
                </>
              )}

              {form.whatsappProvider === 'fonnte' && (
                <div className="field">
                  <label>
                    Fonnte Device Token{' '}
                    {data?.hasFonnteToken && (
                      <span className="badge badge-success" style={{ marginLeft: 6, fontSize: 10 }}>
                        Sudah diatur
                      </span>
                    )}
                  </label>
                  <input
                    type="password"
                    className="input mono"
                    value={form.fonnteToken}
                    onChange={(e) => setForm({ ...form, fonnteToken: e.target.value })}
                    placeholder="Token dari dashboard fonnte.com"
                  />
                </div>
              )}

              {form.whatsappProvider === 'wablas' && (
                <>
                  <div className="field">
                    <label>Wablas Domain</label>
                    <input
                      className="input mono"
                      value={form.wablasDomain}
                      onChange={(e) => setForm({ ...form, wablasDomain: e.target.value })}
                      placeholder="https://pati.wablas.com"
                    />
                  </div>
                  <div className="field">
                    <label>Wablas Token</label>
                    <input
                      type="password"
                      className="input mono"
                      value={form.wablasToken}
                      onChange={(e) => setForm({ ...form, wablasToken: e.target.value })}
                      placeholder="Token Wablas"
                    />
                  </div>
                </>
              )}
            </div>

            <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn-primary" disabled={busy === 'save'}>
                {busy === 'save' ? 'Menyimpan...' : 'Simpan Konfigurasi WhatsApp'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
