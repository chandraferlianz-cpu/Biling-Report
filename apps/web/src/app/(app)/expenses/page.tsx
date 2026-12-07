'use client';

import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { apiFetch, formatDate, formatRupiah } from '@/lib/api';
import { Modal } from '@/components/Modal';

interface ExpenseItem {
  id: string;
  expenseDate: string;
  category: string;
  description: string;
  amount: string;
  createdBy: { name: string };
}

const CATEGORIES = [
  { value: 'BANDWIDTH', label: 'Bandwidth Upstream' },
  { value: 'ELECTRICITY', label: 'Listrik POP / UPS' },
  { value: 'SALARY', label: 'Gaji Teknisi & Staf' },
  { value: 'EQUIPMENT', label: 'Perangkat (OLT/MikroTik/ONT)' },
  { value: 'MAINTENANCE', label: 'Perawatan Kabel & ODP' },
  { value: 'OTHER', label: 'Operasional Lainnya' },
];

export default function ExpensesPage() {
  const [expenses, setExpenses] = useState<ExpenseItem[]>([]);
  const [openAdd, setOpenAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  const [form, setForm] = useState({
    expenseDate: new Date().toISOString().slice(0, 10),
    category: 'BANDWIDTH',
    description: '',
    amount: 250000,
  });

  async function load() {
    const res = await apiFetch<ExpenseItem[]>('/expenses');
    setExpenses(res);
  }

  useEffect(() => {
    load().catch((err) =>
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal memuat pengeluaran' }),
    );
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/expenses', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setOpenAdd(false);
      setForm({
        expenseDate: new Date().toISOString().slice(0, 10),
        category: 'BANDWIDTH',
        description: '',
        amount: 250000,
      });
      setBanner({ type: 'success', text: 'Pengeluaran operasional berhasil dicatat.' });
      await load();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal menyimpan pengeluaran' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      await apiFetch(`/expenses/${id}`, { method: 'DELETE' });
      setBanner({ type: 'success', text: 'Catatan pengeluaran dihapus.' });
      await load();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal menghapus' });
    }
  }

  const total = expenses.reduce((s, e) => s + Number(e.amount), 0);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Pengeluaran Operasional</h1>
          <p className="page-subtitle">
            Catat biaya bandwidth upstream, listrik POP, perangkat, dan perawatan jaringan untuk laporan Laba/Rugi.
          </p>
        </div>
        <div className="actions-row">
          <button type="button" className="btn btn-primary" onClick={() => setOpenAdd(true)} id="btn-add-expense">
            <Plus size={15} />
            Catat Pengeluaran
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

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Riwayat Pengeluaran</h2>
            <p className="card-desc">Total tercatat: <strong className="mono">{formatRupiah(total)}</strong></p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Tanggal</th>
                <th>Kategori</th>
                <th>Keterangan</th>
                <th>Dicatat Oleh</th>
                <th style={{ textAlign: 'right' }}>Nominal</th>
                <th style={{ textAlign: 'right' }}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {expenses.map((e) => (
                <tr key={e.id}>
                  <td>{formatDate(e.expenseDate)}</td>
                  <td>
                    <span className="badge badge-neutral">{e.category}</span>
                  </td>
                  <td style={{ fontWeight: 500 }}>{e.description}</td>
                  <td style={{ color: 'var(--text-secondary)' }}>{e.createdBy.name}</td>
                  <td className="mono" style={{ textAlign: 'right', fontWeight: 700, color: 'var(--danger)' }}>
                    {formatRupiah(e.amount)}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => handleDelete(e.id)}
                      title="Hapus"
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
              {expenses.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                    Belum ada catatan pengeluaran.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal open={openAdd} title="Catat Pengeluaran Operasional" onClose={() => setOpenAdd(false)} maxWidth={480}>
        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="field">
            <label>Tanggal</label>
            <input
              type="date"
              className="input"
              required
              value={form.expenseDate}
              onChange={(e) => setForm({ ...form, expenseDate: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Kategori</label>
            <select
              className="select"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Keterangan</label>
            <input
              className="input"
              required
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="cth: Pembelian kabel fiber dropcore 1000m"
            />
          </div>
          <div className="field">
            <label>Nominal (IDR)</label>
            <input
              type="number"
              className="input mono"
              required
              min={1000}
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setOpenAdd(false)}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Simpan Pengeluaran
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
