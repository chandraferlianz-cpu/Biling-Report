'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, ShieldAlert, ShieldCheck, Search, Package as PackageIcon, Pencil, Trash2, FileSpreadsheet } from 'lucide-react';
import { apiFetch, formatDateTime, formatRupiah, getStoredUser } from '@/lib/api';
import { Modal } from '@/components/Modal';
import { Pagination } from '@/components/Pagination';
import { LiveStatusBadge, useLiveMikrotikSessions } from '@/components/LiveStatusBadge';
import { ImportContactsModal } from '@/components/ImportContactsModal';

interface RouterItem {
  id: string;
  name: string;
  areaPop: string;
}

interface PackageItem {
  id: string;
  code: string;
  name: string;
  bandwidthLabel: string;
  mikrotikProfile: string;
  price: string;
  taxPercent: string;
  _count?: { customers: number };
}

interface CustomerItem {
  id: string;
  customerCode: string;
  fullName: string;
  nik?: string | null;
  phoneWa: string;
  address: string;
  odpInfo?: string | null;
  pppoeUsername: string;
  pppoePassword: string;
  mikrotikSecretId?: string | null;
  billingDay: number;
  graceDays: number;
  status: 'ACTIVE' | 'ISOLATED' | 'SUSPENDED' | 'TERMINATED';
  router: { id: string; name: string; areaPop: string };
  package: { id: string; name: string; bandwidthLabel: string; price: string; mikrotikProfile: string };
  _count: { invoices: number };
}

export default function CustomersPage() {
  const [tab, setTab] = useState<'customers' | 'packages'>('customers');
  const [customers, setCustomers] = useState<CustomerItem[]>([]);
  const [routers, setRouters] = useState<RouterItem[]>([]);
  const [packages, setPackages] = useState<PackageItem[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [routerFilter, setRouterFilter] = useState('ALL');
  const [liveFilter, setLiveFilter] = useState<'ALL' | 'ONLINE' | 'OFFLINE'>('ALL');
  const [custPage, setCustPage] = useState(1);
  const [custPageSize, setCustPageSize] = useState(20);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  const liveSessions = useLiveMikrotikSessions(30000);

  const liveCounts = useMemo(() => {
    let online = 0;
    let offline = 0;
    for (const c of customers) {
      const st = liveSessions.lookupSession(c.pppoeUsername, c.router.id).state;
      if (st === 'ONLINE') online += 1;
      else if (st === 'OFFLINE') offline += 1;
    }
    return { online, offline };
  }, [customers, liveSessions]);

  const visibleCustomers = useMemo(() => {
    if (liveFilter === 'ALL') return customers;
    return customers.filter((c) => {
      const st = liveSessions.lookupSession(c.pppoeUsername, c.router.id).state;
      return st === liveFilter;
    });
  }, [customers, liveFilter, liveSessions]);

  const [openAddCustomer, setOpenAddCustomer] = useState(false);
  const [openAddPackage, setOpenAddPackage] = useState(false);
  const [openImportContacts, setOpenImportContacts] = useState(false);
  const [canImportContacts, setCanImportContacts] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerItem | null>(null);

  useEffect(() => {
    const user = getStoredUser();
    setCanImportContacts(user?.role === 'OWNER' || user?.role === 'ADMIN');
  }, []);
  const [editError, setEditError] = useState('');
  const [deletingCustomer, setDeletingCustomer] = useState<CustomerItem | null>(null);
  const [deleteFromMikrotik, setDeleteFromMikrotik] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [form, setForm] = useState({
    fullName: '',
    nik: '',
    phoneWa: '',
    address: '',
    odpInfo: '',
    routerId: '',
    packageId: '',
    pppoeUsername: '',
    pppoePassword: '',
    billingDay: 20,
    graceDays: 0,
    syncToMikrotik: true,
  });

  const [editForm, setEditForm] = useState({
    fullName: '',
    nik: '',
    phoneWa: '',
    address: '',
    odpInfo: '',
    routerId: '',
    packageId: '',
    pppoeUsername: '',
    pppoePassword: '',
    billingDay: 20,
    graceDays: 0,
    status: 'ACTIVE' as CustomerItem['status'],
    syncToMikrotik: true,
  });

  const [pkgForm, setPkgForm] = useState({
    code: '',
    name: '',
    bandwidthLabel: '',
    mikrotikProfile: '',
    price: 200000,
    taxPercent: 0,
    description: '',
  });

  async function loadAll() {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (routerFilter !== 'ALL') qs.set('routerId', routerFilter);

      const [custs, rts, pkgs] = await Promise.all([
        apiFetch<CustomerItem[]>(`/customers?${qs.toString()}`),
        apiFetch<RouterItem[]>('/routers'),
        apiFetch<PackageItem[]>('/packages'),
      ]);
      setCustomers(custs);
      setCustPage(1);
      setRouters(rts);
      setPackages(pkgs);
      if (!form.routerId && rts[0]) {
        setForm((prev) => ({
          ...prev,
          routerId: prev.routerId || rts[0].id,
          packageId: prev.packageId || pkgs[0]?.id || '',
        }));
      }
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal memuat data' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, routerFilter]);

  function openEditModal(c: CustomerItem) {
    setEditError('');
    setEditingCustomer(c);
    setEditForm({
      fullName: c.fullName,
      nik: c.nik || '',
      phoneWa: c.phoneWa,
      address: c.address,
      odpInfo: c.odpInfo || '',
      routerId: c.router.id,
      packageId: c.package.id,
      pppoeUsername: c.pppoeUsername,
      pppoePassword: c.pppoePassword,
      billingDay: c.billingDay,
      graceDays: c.graceDays,
      status: c.status,
      syncToMikrotik: true,
    });
  }

  async function handleUpdateCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (!editingCustomer) return;
    setBusyId('edit-cust');
    setEditError('');
    setBanner(null);
    try {
      const res = await apiFetch<{ customer: CustomerItem; mikrotikSync?: { ok: boolean; error?: string } | null }>(
        `/customers/${editingCustomer.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify(editForm),
        },
      );
      setEditingCustomer(null);
      setBanner({
        type: 'success',
        text: `Data pelanggan ${res.customer.fullName} (${res.customer.customerCode}) berhasil diperbarui.${
          res.mikrotikSync
            ? res.mikrotikSync.ok
              ? ' Secret PPPoE tersinkron ke MikroTik.'
              : ` Peringatan sync MikroTik: ${res.mikrotikSync.error}`
            : ''
        }`,
      });
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memperbarui data pelanggan';
      setEditError(msg);
      setBanner({ type: 'danger', text: msg });
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateCustomer(e: React.FormEvent) {
    e.preventDefault();
    setBusyId('create-cust');
    setBanner(null);
    try {
      const res = await apiFetch<{ customer: CustomerItem; mikrotikSync?: { ok: boolean; error?: string } }>(
        '/customers',
        {
          method: 'POST',
          body: JSON.stringify(form),
        },
      );
      setOpenAddCustomer(false);
      setForm((prev) => ({
        ...prev,
        fullName: '',
        nik: '',
        phoneWa: '',
        address: '',
        odpInfo: '',
        pppoeUsername: '',
        pppoePassword: '',
      }));
      setBanner({
        type: 'success',
        text: `Pelanggan ${res.customer.fullName} (${res.customer.customerCode}) berhasil ditambahkan. ${
          res.mikrotikSync?.ok ? 'Secret PPPoE tersinkron ke MikroTik.' : 'Antrean sync MikroTik dicatat.'
        }`,
      });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal tambah pelanggan' });
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreatePackage(e: React.FormEvent) {
    e.preventDefault();
    setBusyId('create-pkg');
    try {
      await apiFetch('/packages', {
        method: 'POST',
        body: JSON.stringify(pkgForm),
      });
      setOpenAddPackage(false);
      setPkgForm({
        code: '',
        name: '',
        bandwidthLabel: '',
        mikrotikProfile: '',
        price: 200000,
        taxPercent: 0,
        description: '',
      });
      setBanner({ type: 'success', text: 'Paket internet baru berhasil disimpan.' });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Gagal tambah paket' });
    } finally {
      setBusyId(null);
    }
  }

  async function handleMikrotikAction(customer: CustomerItem, action: 'isolate' | 'unisolate' | 'sync') {
    setBusyId(`${action}-${customer.id}`);
    setBanner(null);
    try {
      await apiFetch(`/customers/${customer.id}/${action}`, { method: 'POST' });
      const labels = {
        isolate: `Pelanggan ${customer.fullName} berhasil di-ISOLIR dan sesi PPPoE aktif diputus.`,
        unisolate: `Isolir ${customer.fullName} berhasil DIBUKA — profile kembali ke ${customer.package.mikrotikProfile}.`,
        sync: `Secret PPPoE ${customer.pppoeUsername} berhasil disinkronkan ke ${customer.router.name}.`,
      };
      setBanner({ type: 'success', text: labels[action] });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'danger', text: err instanceof Error ? err.message : 'Aksi MikroTik gagal' });
    } finally {
      setBusyId(null);
    }
  }

  function openDeleteModal(customer: CustomerItem) {
    setDeleteError('');
    setDeleteFromMikrotik(false);
    setDeletingCustomer(customer);
  }

  async function handleDeleteCustomer() {
    if (!deletingCustomer) return;
    setBusyId(`delete-${deletingCustomer.id}`);
    setDeleteError('');
    setBanner(null);
    try {
      const res = await apiFetch<{
        deleted: boolean;
        customer: { customerCode: string; fullName: string; pppoeUsername: string };
        deletedCounts: { invoices: number; payments: number; notifications: number };
        mikrotikDelete?: { ok: boolean; deleted: boolean; error?: string } | null;
      }>(`/customers/${deletingCustomer.id}?deleteFromMikrotik=${deleteFromMikrotik ? 'true' : 'false'}`, {
        method: 'DELETE',
      });

      const mkNote = !deleteFromMikrotik
        ? ' (data di MikroTik tidak diubah).'
        : res.mikrotikDelete?.ok
          ? res.mikrotikDelete.deleted
            ? ' Secret PPPoE juga dihapus dari MikroTik.'
            : ' Secret PPPoE memang sudah tidak ada di MikroTik.'
          : ` Catatan MikroTik: ${res.mikrotikDelete?.error || 'gagal menghapus di MikroTik'}.`;

      setBanner({
        type: 'success',
        text: `Pelanggan ${res.customer.fullName} (${res.customer.customerCode}) berhasil dihapus.${mkNote}`,
      });
      setDeletingCustomer(null);
      await loadAll();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Gagal menghapus pelanggan');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Pelanggan PPPoE & Paket Internet</h1>
          <p className="page-subtitle">
            Kelola pelanggan bulanan, kredensial PPPoE, profile MikroTik, dan aksi isolir / buka isolir instan.
          </p>
        </div>
        <div className="actions-row">
          {canImportContacts && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setOpenImportContacts(true)}
              id="btn-open-import-contacts"
            >
              <FileSpreadsheet size={15} />
              Import WA & Alamat (Excel)
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => setOpenAddPackage(true)}>
            <PackageIcon size={15} />
            Tambah Paket
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setOpenAddCustomer(true)}
            id="btn-open-add-customer"
          >
            <Plus size={15} />
            Tambah Pelanggan PPPoE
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
          className={`tab-btn ${tab === 'customers' ? 'active' : ''}`}
          onClick={() => setTab('customers')}
        >
          Daftar Pelanggan ({customers.length})
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'packages' ? 'active' : ''}`}
          onClick={() => setTab('packages')}
        >
          Paket Internet ({packages.length})
        </button>
      </div>

      {tab === 'customers' ? (
        <div className="card">
          <div className="card-header" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
            <form
              className="toolbar"
              style={{ marginBottom: 0, width: '100%' }}
              onSubmit={(e) => {
                e.preventDefault();
                loadAll();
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
                  placeholder="Cari nama, NIK, ID, username PPPoE, no WA..."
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
                <option value="ACTIVE">Aktif</option>
                <option value="ISOLATED">Terisolir</option>
                <option value="SUSPENDED">Suspended</option>
                <option value="TERMINATED">Terminated</option>
              </select>
              <select
                className="select"
                value={routerFilter}
                onChange={(e) => setRouterFilter(e.target.value)}
              >
                <option value="ALL">Semua Router / POP</option>
                {routers.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <select
                className="select"
                value={liveFilter}
                onChange={(e) => {
                  setLiveFilter(e.target.value as 'ALL' | 'ONLINE' | 'OFFLINE');
                  setCustPage(1);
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
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Pelanggan</th>
                  <th>NIK (KTP)</th>
                  <th>PPPoE & Router</th>
                  <th>Koneksi Live</th>
                  <th>Paket / Profile</th>
                  <th>Jatuh Tempo</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {visibleCustomers
                  .slice((custPage - 1) * custPageSize, custPage * custPageSize)
                  .map((c) => {
                  const live = liveSessions.lookupSession(c.pppoeUsername, c.router.id);
                  return (
                  <tr key={c.id}>
                    <td>
                      <div style={{ fontWeight: 700 }}>{c.fullName}</div>
                      <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                        {c.customerCode} • WA {c.phoneWa}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                        {c.address} {c.odpInfo ? `(${c.odpInfo})` : ''}
                      </div>
                    </td>
                    <td className="mono" style={{ fontSize: 12, color: c.nik ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                      {c.nik || '-'}
                    </td>
                    <td>
                      <div className="mono" style={{ fontWeight: 600 }}>{c.pppoeUsername}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        {c.router.name} • {c.router.areaPop}
                      </div>
                    </td>
                    <td>
                      <LiveStatusBadge state={live.state} session={live.session} />
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{c.package.name}</div>
                      <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                        {formatRupiah(c.package.price)}
                      </div>
                    </td>
                    <td>
                      <div>{c.graceDays > 0 ? `Tgl ${c.billingDay} (+${c.graceDays}h)` : `Isolir Tgl ${c.billingDay}`}</div>
                      {c._count.invoices > 0 && (
                        <span className="badge badge-danger">{c._count.invoices} tagihan belum lunas</span>
                      )}
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          c.status === 'ACTIVE'
                            ? 'badge-success'
                            : c.status === 'ISOLATED'
                              ? 'badge-danger'
                              : 'badge-warning'
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => openEditModal(c)}
                          title="Edit data pelanggan (Nama, NIK, WA, Alamat, Paket, PPPoE)"
                        >
                          <Pencil size={13} />
                          Edit
                        </button>
                        {c.status === 'ISOLATED' ? (
                          <button
                            type="button"
                            className="btn btn-success btn-sm"
                            disabled={busyId === `unisolate-${c.id}`}
                            onClick={() => handleMikrotikAction(c, 'unisolate')}
                          >
                            <ShieldCheck size={13} />
                            Buka Isolir
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            disabled={busyId === `isolate-${c.id}`}
                            onClick={() => handleMikrotikAction(c, 'isolate')}
                          >
                            <ShieldAlert size={13} />
                            Isolir
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busyId === `sync-${c.id}`}
                          onClick={() => handleMikrotikAction(c, 'sync')}
                          title="Push ulang PPPoE secret ke MikroTik"
                        >
                          <RefreshCw size={13} />
                          Sync
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={busyId === `delete-${c.id}`}
                          onClick={() => openDeleteModal(c)}
                          title="Hapus pelanggan dari database (opsional hapus dari MikroTik)"
                        >
                          <Trash2 size={13} />
                          Hapus
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
                {!loading && visibleCustomers.length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: 28, color: 'var(--text-muted)' }}>
                      Tidak ada pelanggan ditemukan.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            totalItems={visibleCustomers.length}
            currentPage={custPage}
            pageSize={custPageSize}
            onPageChange={setCustPage}
            onPageSizeChange={setCustPageSize}
            itemLabel="pelanggan"
          />
        </div>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Kode</th>
                  <th>Nama Paket</th>
                  <th>Bandwidth</th>
                  <th>Profile MikroTik</th>
                  <th>Harga / Bulan</th>
                  <th>PPN</th>
                  <th>Pelanggan</th>
                </tr>
              </thead>
              <tbody>
                {packages.map((p) => (
                  <tr key={p.id}>
                    <td className="mono">{p.code}</td>
                    <td style={{ fontWeight: 700 }}>{p.name}</td>
                    <td>
                      <span className="badge badge-info">{p.bandwidthLabel}</span>
                    </td>
                    <td className="mono">{p.mikrotikProfile}</td>
                    <td className="mono" style={{ fontWeight: 700 }}>{formatRupiah(p.price)}</td>
                    <td className="mono">{Number(p.taxPercent)}%</td>
                    <td>{p._count?.customers ?? 0} aktif</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={openAddCustomer}
        title="Tambah Pelanggan PPPoE Baru"
        onClose={() => setOpenAddCustomer(false)}
      >
        <form onSubmit={handleCreateCustomer}>
          <div className="form-grid">
            <div className="field">
              <label>Nama Lengkap</label>
              <input
                className="input"
                required
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                placeholder="cth: Andi Saputra"
              />
            </div>
            <div className="field">
              <label>NIK (KTP) — Opsional</label>
              <input
                className="input mono"
                maxLength={32}
                value={form.nik}
                onChange={(e) => setForm({ ...form, nik: e.target.value })}
                placeholder="3524xxxxxxxxxxxx"
              />
            </div>
            <div className="field">
              <label>Nomor WhatsApp</label>
              <input
                className="input"
                required
                value={form.phoneWa}
                onChange={(e) => setForm({ ...form, phoneWa: e.target.value })}
                placeholder="0812xxxxxxxx"
              />
            </div>
            <div className="field">
              <label>Info ODP / Tiang (Opsional)</label>
              <input
                className="input"
                value={form.odpInfo}
                onChange={(e) => setForm({ ...form, odpInfo: e.target.value })}
                placeholder="ODP-UTR-05 Port 3"
              />
            </div>
            <div className="field full">
              <label>Alamat Pemasangan</label>
              <input
                className="input"
                required
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Jl. Merdeka No. 10, RT 02/05"
              />
            </div>
            <div className="field">
              <label>Router MikroTik (POP)</label>
              <select
                className="select"
                required
                value={form.routerId}
                onChange={(e) => setForm({ ...form, routerId: e.target.value })}
              >
                {routers.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.areaPop})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Paket Internet</label>
              <select
                className="select"
                required
                value={form.packageId}
                onChange={(e) => setForm({ ...form, packageId: e.target.value })}
              >
                {packages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — {formatRupiah(p.price)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Username PPPoE</label>
              <input
                className="input mono"
                required
                value={form.pppoeUsername}
                onChange={(e) => setForm({ ...form, pppoeUsername: e.target.value })}
                placeholder="andi.saputra@nf"
              />
            </div>
            <div className="field">
              <label>Password PPPoE</label>
              <input
                className="input mono"
                required
                value={form.pppoePassword}
                onChange={(e) => setForm({ ...form, pppoePassword: e.target.value })}
                placeholder="pass1234"
              />
            </div>
            <div className="field">
              <label>Tgl Jatuh Tempo (1-28)</label>
              <input
                type="number"
                min={1}
                max={28}
                className="input"
                value={form.billingDay}
                onChange={(e) => setForm({ ...form, billingDay: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>Masa Tenggang Isolir (Hari)</label>
              <input
                type="number"
                min={0}
                max={30}
                className="input"
                value={form.graceDays}
                onChange={(e) => setForm({ ...form, graceDays: Number(e.target.value) })}
              />
            </div>
          </div>

          <div style={{ marginTop: 18, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setOpenAddCustomer(false)}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={busyId === 'create-cust'}>
              {busyId === 'create-cust' ? 'Menyimpan & Sync...' : 'Simpan & Push ke MikroTik'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(editingCustomer)}
        title={`Edit Data Pelanggan — ${editingCustomer?.customerCode || ''}`}
        onClose={() => setEditingCustomer(null)}
        maxWidth={620}
      >
        {editingCustomer && (
          <form onSubmit={handleUpdateCustomer}>
            {editError && <div className="alert alert-danger">{editError}</div>}
            <div className="form-grid">
              <div className="field">
                <label>Nama Lengkap</label>
                <input
                  className="input"
                  required
                  value={editForm.fullName}
                  onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
                />
              </div>
              <div className="field">
                <label>NIK (KTP)</label>
                <input
                  className="input mono"
                  maxLength={32}
                  value={editForm.nik}
                  onChange={(e) => setEditForm({ ...editForm, nik: e.target.value })}
                  placeholder="3524xxxxxxxxxxxx"
                />
              </div>
              <div className="field">
                <label>Nomor WhatsApp</label>
                <input
                  className="input"
                  required
                  value={editForm.phoneWa}
                  onChange={(e) => setEditForm({ ...editForm, phoneWa: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Info ODP / Tiang (Opsional)</label>
                <input
                  className="input"
                  value={editForm.odpInfo}
                  onChange={(e) => setEditForm({ ...editForm, odpInfo: e.target.value })}
                />
              </div>
              <div className="field full">
                <label>Alamat Pemasangan</label>
                <input
                  className="input"
                  required
                  value={editForm.address}
                  onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Router MikroTik (POP)</label>
                <select
                  className="select"
                  required
                  value={editForm.routerId}
                  onChange={(e) => setEditForm({ ...editForm, routerId: e.target.value })}
                >
                  {routers.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.areaPop})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Paket Internet</label>
                <select
                  className="select"
                  required
                  value={editForm.packageId}
                  onChange={(e) => setEditForm({ ...editForm, packageId: e.target.value })}
                >
                  {packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatRupiah(p.price)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Username PPPoE</label>
                <input
                  className="input mono"
                  required
                  value={editForm.pppoeUsername}
                  onChange={(e) => setEditForm({ ...editForm, pppoeUsername: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Password PPPoE</label>
                <input
                  className="input mono"
                  required
                  value={editForm.pppoePassword}
                  onChange={(e) => setEditForm({ ...editForm, pppoePassword: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Tgl Jatuh Tempo (1-28)</label>
                <input
                  type="number"
                  min={1}
                  max={28}
                  className="input"
                  value={editForm.billingDay}
                  onChange={(e) => setEditForm({ ...editForm, billingDay: Number(e.target.value) })}
                />
              </div>
              <div className="field">
                <label>Masa Tenggang Isolir (Hari)</label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  className="input"
                  value={editForm.graceDays}
                  onChange={(e) => setEditForm({ ...editForm, graceDays: Number(e.target.value) })}
                />
              </div>
              <div className="field full">
                <label>Status Pelanggan</label>
                <select
                  className="select"
                  value={editForm.status}
                  onChange={(e) => setEditForm({ ...editForm, status: e.target.value as CustomerItem['status'] })}
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="ISOLATED">ISOLATED</option>
                  <option value="SUSPENDED">SUSPENDED</option>
                  <option value="TERMINATED">TERMINATED</option>
                </select>
              </div>
              <div className="field full">
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={editForm.syncToMikrotik}
                    onChange={(e) => setEditForm({ ...editForm, syncToMikrotik: e.target.checked })}
                  />
                  Sinkronkan perubahan (PPPoE / Paket / Status) ke MikroTik
                </label>
              </div>
            </div>

            <div style={{ marginTop: 18, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setEditingCustomer(null)}>
                Batal
              </button>
              <button type="submit" className="btn btn-primary" disabled={busyId === 'edit-cust'} id="btn-save-edit-customer">
                {busyId === 'edit-cust' ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={openAddPackage}
        title="Tambah Paket Internet"
        onClose={() => setOpenAddPackage(false)}
      >
        <form onSubmit={handleCreatePackage}>
          <div className="form-grid">
            <div className="field">
              <label>Kode Paket</label>
              <input
                className="input mono"
                required
                value={pkgForm.code}
                onChange={(e) => setPkgForm({ ...pkgForm, code: e.target.value })}
                placeholder="HOME-30"
              />
            </div>
            <div className="field">
              <label>Nama Paket</label>
              <input
                className="input"
                required
                value={pkgForm.name}
                onChange={(e) => setPkgForm({ ...pkgForm, name: e.target.value })}
                placeholder="Home Extra 30M"
              />
            </div>
            <div className="field">
              <label>Label Bandwidth</label>
              <input
                className="input"
                required
                value={pkgForm.bandwidthLabel}
                onChange={(e) => setPkgForm({ ...pkgForm, bandwidthLabel: e.target.value })}
                placeholder="30 Mbps"
              />
            </div>
            <div className="field">
              <label>Nama PPP Profile di MikroTik</label>
              <input
                className="input mono"
                required
                value={pkgForm.mikrotikProfile}
                onChange={(e) => setPkgForm({ ...pkgForm, mikrotikProfile: e.target.value })}
                placeholder="HOME-30M"
              />
            </div>
            <div className="field">
              <label>Harga Bulanan (IDR)</label>
              <input
                type="number"
                className="input mono"
                required
                value={pkgForm.price}
                onChange={(e) => setPkgForm({ ...pkgForm, price: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label>PPN (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                className="input mono"
                value={pkgForm.taxPercent}
                onChange={(e) => setPkgForm({ ...pkgForm, taxPercent: Number(e.target.value) })}
              />
            </div>
          </div>
          <div style={{ marginTop: 18, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setOpenAddPackage(false)}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={busyId === 'create-pkg'}>
              Simpan Paket
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(deletingCustomer)}
        title={deletingCustomer ? `Hapus Pelanggan — ${deletingCustomer.fullName}` : 'Hapus Pelanggan'}
        onClose={() => {
          setDeletingCustomer(null);
          setDeleteError('');
        }}
      >
        {deletingCustomer && (
          <div>
            {deleteError && (
              <div className="alert alert-danger" style={{ marginBottom: 14 }}>
                {deleteError}
              </div>
            )}
            <p style={{ marginBottom: 12, lineHeight: 1.5 }}>
              Apakah Anda yakin ingin menghapus pelanggan{' '}
              <strong>{deletingCustomer.fullName}</strong>{' '}
              <span className="mono">({deletingCustomer.customerCode})</span> dengan username PPPoE{' '}
              <strong className="mono">{deletingCustomer.pppoeUsername}</strong> di router{' '}
              <strong>{deletingCustomer.router.name}</strong>?
            </p>
            <div className="alert alert-warning" style={{ marginBottom: 14, fontSize: 13 }}>
              Data pelanggan beserta riwayat tagihan/notifikasi miliknya di database biling akan dihapus permanen.
            </div>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 13.5,
                cursor: 'pointer',
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--bg-subtle, #f8fafc)',
                border: '1px solid var(--border-color, #e2e8f0)',
              }}
            >
              <input
                type="checkbox"
                checked={deleteFromMikrotik}
                onChange={(e) => setDeleteFromMikrotik(e.target.checked)}
              />
              <span>
                Hapus juga akun PPPoE <strong className="mono">{deletingCustomer.pppoeUsername}</strong> di router MikroTik (jika masih ada)
              </span>
            </label>

            <div style={{ marginTop: 18, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setDeletingCustomer(null);
                  setDeleteError('');
                }}
              >
                Batal
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={busyId === `delete-${deletingCustomer.id}`}
                onClick={handleDeleteCustomer}
                id="btn-confirm-delete-customer"
              >
                <Trash2 size={14} />
                {busyId === `delete-${deletingCustomer.id}` ? 'Menghapus...' : 'Ya, Hapus Permanen'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ImportContactsModal
        open={openImportContacts}
        onClose={() => setOpenImportContacts(false)}
        onApplied={(msg) => {
          setBanner({ type: 'success', text: msg });
          loadAll();
        }}
      />
    </div>
  );
}
