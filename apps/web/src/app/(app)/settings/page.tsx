'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Users,
  UserPlus,
  KeyRound,
  Building2,
  Shield,
  Pencil,
  Trash2,
  Power,
  Eye,
  EyeOff,
  Search,
  CheckCircle2,
  RefreshCw,
  UserCheck,
  MessageSquare,
} from 'lucide-react';
import {
  apiFetch,
  AuthUser,
  formatDate,
  formatRupiah,
  getStoredUser,
} from '@/lib/api';
import { Modal } from '@/components/Modal';
import { WhatsappGatewayTab } from '@/components/WhatsappGatewayTab';

type UserRole = 'OWNER' | 'ADMIN' | 'CASHIER' | 'TECHNICIAN';

interface StaffUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  restrictToAssignedCustomers?: boolean;
  createdAt: string;
  updatedAt?: string;
  _count?: {
    payments: number;
    expenses: number;
    assignedCustomers?: number;
  };
}

interface AssignableCustomer {
  id: string;
  customerCode: string;
  fullName: string;
  pppoeUsername: string;
  address: string;
  status: string;
  router: { id: string; name: string; areaPop: string };
  package: { name: string; price: string };
  assignedTo: Array<{ id: string; name: string }>;
}

interface IspSettings {
  ispName: string;
  ispPhone: string;
  ispAddress: string;
  paymentTransferInfo?: string;
  webUrl?: string;
  paymentGatewayProvider: string;
  whatsappProvider: string;
  enableCron: boolean;
  autoIsolirStartDate?: string;
  bandwidthMonitorInterface?: string;
}

const ROLE_META: Record<
  UserRole,
  { label: string; badgeClass: string; desc: string }
> = {
  OWNER: {
    label: 'Owner',
    badgeClass: 'badge-danger',
    desc: 'Akses penuh seluruh sistem, termasuk kelola akun Owner/Admin, Pengaturan ISP, Keuangan, Kasir, dan MikroTik.',
  },
  ADMIN: {
    label: 'Admin',
    badgeClass: 'badge-info',
    desc: 'Kelola pelanggan, paket, tagihan, kasir, pengeluaran, laporan, MikroTik, Pengaturan ISP, dan akun staf (non-Owner).',
  },
  CASHIER: {
    label: 'Kasir / Kolektor',
    badgeClass: 'badge-success',
    desc: 'Terima & approve pembayaran manual (satuan, masal, multi-bulan), kirim WA tagihan/struk, buka isolir setelah bayar, cetak nota. Bisa dibatasi hanya ke klien tertentu!',
  },
  TECHNICIAN: {
    label: 'Teknisi',
    badgeClass: 'badge-warning',
    desc: 'Kelola router MikroTik, sinkronisasi PPPoE, isolir/buka isolir, kick sesi aktif, tambah & edit data teknis pelanggan.',
  },
};

export default function SettingsPage() {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const canManageUsers =
    currentUser?.role === 'OWNER' || currentUser?.role === 'ADMIN';
  const isOwner = currentUser?.role === 'OWNER';

  const [tab, setTab] = useState<'users' | 'password' | 'isp' | 'whatsapp'>('users');
  const [banner, setBanner] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  // State Manajemen User
  const [users, setUsers] = useState<StaffUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | UserRole>('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Modal Tambah User
  const [openAddUser, setOpenAddUser] = useState(false);
  const [addError, setAddError] = useState('');
  const [showAddPass, setShowAddPass] = useState(false);
  const [addForm, setAddForm] = useState({
    name: '',
    email: '',
    role: 'CASHIER' as UserRole,
    restrictToAssignedCustomers: true,
    password: '',
    confirmPassword: '',
  });

  // Modal Edit User
  const [editingUser, setEditingUser] = useState<StaffUser | null>(null);
  const [editError, setEditError] = useState('');
  const [editForm, setEditForm] = useState({
    name: '',
    email: '',
    role: 'CASHIER' as UserRole,
    restrictToAssignedCustomers: false,
    isActive: true,
  });

  // Modal Penugasan Pelanggan (Atur Klien untuk Kasir Lapangan / Kolektor)
  const [assigningUser, setAssigningUser] = useState<StaffUser | null>(null);
  const [assignLoading, setAssignLoading] = useState(false);
  const [assignError, setAssignError] = useState('');
  const [allAssignableCustomers, setAllAssignableCustomers] = useState<AssignableCustomer[]>([]);
  const [selectedCustomerIds, setSelectedCustomerIds] = useState<Set<string>>(new Set());
  const [assignRestrictFlag, setAssignRestrictFlag] = useState(true);
  const [assignSearch, setAssignSearch] = useState('');
  const [assignRouterFilter, setAssignRouterFilter] = useState('ALL');
  const [assignViewFilter, setAssignViewFilter] = useState<'ALL' | 'SELECTED' | 'UNASSIGNED'>('ALL');

  // Modal Reset Password User
  const [resettingUser, setResettingUser] = useState<StaffUser | null>(null);
  const [resetError, setResetError] = useState('');
  const [showResetPass, setShowResetPass] = useState(false);
  const [resetForm, setResetForm] = useState({
    newPassword: '',
    confirmPassword: '',
  });

  // Modal Hapus User
  const [deletingUser, setDeletingUser] = useState<StaffUser | null>(null);
  const [deleteError, setDeleteError] = useState('');

  // Form Ganti Password Sendiri
  const [showMyPass, setShowMyPass] = useState(false);
  const [myPassForm, setMyPassForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });

  // Form Pengaturan ISP
  const [settings, setSettings] = useState<IspSettings | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [ispForm, setIspForm] = useState({
    ispName: '',
    ispPhone: '',
    ispAddress: '',
    paymentTransferInfo: '',
  });

  useEffect(() => {
    const u = getStoredUser();
    setCurrentUser(u);
    if (u && u.role !== 'OWNER' && u.role !== 'ADMIN') {
      setTab('password');
    }
  }, []);

  async function loadUsers() {
    setLoadingUsers(true);
    try {
      const data = await apiFetch<StaffUser[]>('/auth/users');
      setUsers(data);
    } catch (err) {
      setBanner({
        type: 'danger',
        text: err instanceof Error ? err.message : 'Gagal memuat daftar user',
      });
    } finally {
      setLoadingUsers(false);
    }
  }

  async function loadSettings() {
    setLoadingSettings(true);
    try {
      const data = await apiFetch<IspSettings>('/settings');
      setSettings(data);
      setIspForm({
        ispName: data.ispName || '',
        ispPhone: data.ispPhone || '',
        ispAddress: data.ispAddress || '',
        paymentTransferInfo: data.paymentTransferInfo || '',
      });
    } catch (err) {
      setBanner({
        type: 'danger',
        text: err instanceof Error ? err.message : 'Gagal memuat pengaturan ISP',
      });
    } finally {
      setLoadingSettings(false);
    }
  }

  useEffect(() => {
    if (!currentUser) return;
    loadSettings();
    if (currentUser.role === 'OWNER' || currentUser.role === 'ADMIN') {
      loadUsers();
    }
  }, [currentUser]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q)
      );
    });
  }, [users, search, roleFilter]);

  const userSummary = useMemo(() => {
    let active = 0;
    let inactive = 0;
    const byRole: Record<UserRole, number> = {
      OWNER: 0,
      ADMIN: 0,
      CASHIER: 0,
      TECHNICIAN: 0,
    };
    for (const u of users) {
      if (u.isActive) active += 1;
      else inactive += 1;
      byRole[u.role] = (byRole[u.role] || 0) + 1;
    }
    return { total: users.length, active, inactive, byRole };
  }, [users]);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setAddError('');
    if (addForm.password.length < 6) {
      setAddError('Password minimal 6 karakter.');
      return;
    }
    if (addForm.password !== addForm.confirmPassword) {
      setAddError('Konfirmasi password tidak cocok.');
      return;
    }

    setBusyId('add-user');
    setBanner(null);
    try {
      const created = await apiFetch<StaffUser>('/auth/users', {
        method: 'POST',
        body: JSON.stringify({
          name: addForm.name.trim(),
          email: addForm.email.trim().toLowerCase(),
          role: addForm.role,
          restrictToAssignedCustomers:
            addForm.role === 'OWNER' || addForm.role === 'ADMIN'
              ? false
              : addForm.restrictToAssignedCustomers,
          password: addForm.password,
        }),
      });
      setOpenAddUser(false);
      setAddForm({
        name: '',
        email: '',
        role: 'CASHIER',
        restrictToAssignedCustomers: true,
        password: '',
        confirmPassword: '',
      });
      setBanner({
        type: 'success',
        text: `User ${created.name} (${created.email}) berhasil ditambahkan.${
          created.restrictToAssignedCustomers
            ? ' Silakan klik "Atur Klien" untuk memilih pelanggan tanggung jawabnya.'
            : ''
        }`,
      });
      await loadUsers();
      if (created.restrictToAssignedCustomers) {
        void openAssignCustomersModal(created);
      }
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Gagal membuat user baru');
    } finally {
      setBusyId(null);
    }
  }

  function openEditUserModal(u: StaffUser) {
    setEditError('');
    setEditForm({
      name: u.name,
      email: u.email,
      role: u.role,
      restrictToAssignedCustomers: Boolean(u.restrictToAssignedCustomers),
      isActive: u.isActive,
    });
    setEditingUser(u);
  }

  async function handleSaveEditUser(e: React.FormEvent) {
    e.preventDefault();
    if (!editingUser) return;
    setEditError('');
    setBusyId(`edit-${editingUser.id}`);
    setBanner(null);
    try {
      const updated = await apiFetch<StaffUser>(`/auth/users/${editingUser.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name.trim(),
          email: editForm.email.trim().toLowerCase(),
          role: editForm.role,
          restrictToAssignedCustomers:
            editForm.role === 'OWNER' || editForm.role === 'ADMIN'
              ? false
              : editForm.restrictToAssignedCustomers,
          isActive: editForm.isActive,
        }),
      });
      setEditingUser(null);
      setBanner({
        type: 'success',
        text: `Data user ${updated.name} berhasil diperbarui.`,
      });
      await loadUsers();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Gagal memperbarui user');
    } finally {
      setBusyId(null);
    }
  }

  async function openAssignCustomersModal(u: StaffUser) {
    setAssigningUser(u);
    setAssignError('');
    setAssignSearch('');
    setAssignRouterFilter('ALL');
    setAssignViewFilter('ALL');
    setAssignLoading(true);
    try {
      const res = await apiFetch<{
        user: { restrictToAssignedCustomers: boolean };
        assignedCustomerIds: string[];
        customers: AssignableCustomer[];
      }>(`/auth/users/${u.id}/customers`);
      setAllAssignableCustomers(res.customers);
      setSelectedCustomerIds(new Set(res.assignedCustomerIds));
      setAssignRestrictFlag(
        res.user.restrictToAssignedCustomers || res.assignedCustomerIds.length > 0 || u.role === 'CASHIER',
      );
    } catch (err) {
      setAssignError(err instanceof Error ? err.message : 'Gagal memuat daftar pelanggan');
    } finally {
      setAssignLoading(false);
    }
  }

  const assignableRouters = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of allAssignableCustomers) {
      map.set(c.router.id, c.router.name);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [allAssignableCustomers]);

  const filteredAssignableCustomers = useMemo(() => {
    const q = assignSearch.trim().toLowerCase();
    return allAssignableCustomers.filter((c) => {
      if (assignRouterFilter !== 'ALL' && c.router.id !== assignRouterFilter) return false;
      if (assignViewFilter === 'SELECTED' && !selectedCustomerIds.has(c.id)) return false;
      if (assignViewFilter === 'UNASSIGNED') {
        const assignedElsewhere = c.assignedTo.some((u) => u.id !== assigningUser?.id);
        if (assignedElsewhere || selectedCustomerIds.has(c.id)) return false;
      }
      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.pppoeUsername.toLowerCase().includes(q) ||
        c.customerCode.toLowerCase().includes(q) ||
        c.address.toLowerCase().includes(q)
      );
    });
  }, [
    allAssignableCustomers,
    assignRouterFilter,
    assignViewFilter,
    assignSearch,
    selectedCustomerIds,
    assigningUser?.id,
  ]);

  function toggleCustomerSelection(customerId: string) {
    setSelectedCustomerIds((prev) => {
      const next = new Set(prev);
      if (next.has(customerId)) next.delete(customerId);
      else next.add(customerId);
      return next;
    });
  }

  function selectAllFilteredCustomers() {
    setSelectedCustomerIds((prev) => {
      const next = new Set(prev);
      for (const c of filteredAssignableCustomers) next.add(c.id);
      return next;
    });
  }

  function clearFilteredCustomers() {
    setSelectedCustomerIds((prev) => {
      const next = new Set(prev);
      for (const c of filteredAssignableCustomers) next.delete(c.id);
      return next;
    });
  }

  async function handleSaveAssignedCustomers() {
    if (!assigningUser) return;
    setBusyId(`assign-${assigningUser.id}`);
    setAssignError('');
    setBanner(null);
    try {
      const res = await apiFetch<{ message: string; assignedCount: number }>(
        `/auth/users/${assigningUser.id}/customers`,
        {
          method: 'PUT',
          body: JSON.stringify({
            customerIds: Array.from(selectedCustomerIds),
            restrictToAssignedCustomers: assignRestrictFlag,
          }),
        },
      );
      setAssigningUser(null);
      setBanner({ type: 'success', text: res.message });
      await loadUsers();
    } catch (err) {
      setAssignError(err instanceof Error ? err.message : 'Gagal menyimpan penugasan pelanggan');
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleActive(u: StaffUser) {
    setBusyId(`toggle-${u.id}`);
    setBanner(null);
    try {
      const updated = await apiFetch<StaffUser>(`/auth/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !u.isActive }),
      });
      setBanner({
        type: 'success',
        text: `Akun ${updated.name} sekarang ${updated.isActive ? 'AKTIF' : 'NONAKTIF'}.`,
      });
      await loadUsers();
    } catch (err) {
      setBanner({
        type: 'danger',
        text: err instanceof Error ? err.message : 'Gagal mengubah status user',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleResetUserPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resettingUser) return;
    setResetError('');
    if (resetForm.newPassword.length < 6) {
      setResetError('Password baru minimal 6 karakter.');
      return;
    }
    if (resetForm.newPassword !== resetForm.confirmPassword) {
      setResetError('Konfirmasi password tidak cocok.');
      return;
    }

    setBusyId(`reset-${resettingUser.id}`);
    setBanner(null);
    try {
      const res = await apiFetch<{ message: string }>(
        `/auth/users/${resettingUser.id}/reset-password`,
        {
          method: 'POST',
          body: JSON.stringify({ newPassword: resetForm.newPassword }),
        },
      );
      setResettingUser(null);
      setResetForm({ newPassword: '', confirmPassword: '' });
      setBanner({ type: 'success', text: res.message });
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Gagal mereset password');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteUser() {
    if (!deletingUser) return;
    setDeleteError('');
    setBusyId(`delete-${deletingUser.id}`);
    setBanner(null);
    try {
      await apiFetch(`/auth/users/${deletingUser.id}`, { method: 'DELETE' });
      const name = deletingUser.name;
      setDeletingUser(null);
      setBanner({ type: 'success', text: `Akun ${name} berhasil dihapus permanen.` });
      await loadUsers();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Gagal menghapus user');
    } finally {
      setBusyId(null);
    }
  }

  async function handleChangeMyPassword(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    if (myPassForm.newPassword.length < 6) {
      setBanner({ type: 'danger', text: 'Password baru minimal 6 karakter.' });
      return;
    }
    if (myPassForm.newPassword !== myPassForm.confirmPassword) {
      setBanner({ type: 'danger', text: 'Konfirmasi password baru tidak cocok.' });
      return;
    }

    setBusyId('my-pass');
    try {
      const res = await apiFetch<{ message: string }>('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: myPassForm.currentPassword,
          newPassword: myPassForm.newPassword,
        }),
      });
      setMyPassForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setBanner({ type: 'success', text: res.message });
    } catch (err) {
      setBanner({
        type: 'danger',
        text: err instanceof Error ? err.message : 'Gagal mengganti password',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveIsp(e: React.FormEvent) {
    e.preventDefault();
    setBusyId('save-isp');
    setBanner(null);
    try {
      const res = await apiFetch<{ message: string; ispName: string; ispPhone: string; ispAddress: string }>(
        '/settings',
        {
          method: 'PATCH',
          body: JSON.stringify(ispForm),
        },
      );
      setBanner({ type: 'success', text: res.message });
      await loadSettings();
    } catch (err) {
      setBanner({
        type: 'danger',
        text: err instanceof Error ? err.message : 'Gagal menyimpan pengaturan ISP',
      });
    } finally {
      setBusyId(null);
    }
  }

  const availableRolesForManage: UserRole[] = isOwner
    ? ['OWNER', 'ADMIN', 'CASHIER', 'TECHNICIAN']
    : ['ADMIN', 'CASHIER', 'TECHNICIAN'];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Pengaturan & Manajemen User</h1>
          <p className="page-subtitle">
            Kelola akun staf (Owner, Admin, Kasir, Teknisi), ganti password, dan atur profil ISP Anda.
          </p>
        </div>
        {canManageUsers && tab === 'users' && (
          <div className="actions-row">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={loadUsers}
              disabled={loadingUsers}
            >
              <RefreshCw size={14} />
              Refresh
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setAddError('');
                setOpenAddUser(true);
              }}
              id="btn-open-add-user"
            >
              <UserPlus size={15} />
              Tambah User / Staf
            </button>
          </div>
        )}
      </div>

      {banner && (
        <div
          className={`alert alert-${banner.type}`}
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setBanner(null)}
          >
            Tutup
          </button>
        </div>
      )}

      <div className="tabs">
        {canManageUsers && (
          <button
            type="button"
            className={`tab-btn ${tab === 'users' ? 'active' : ''}`}
            onClick={() => setTab('users')}
          >
            <Users size={14} style={{ marginRight: 6, verticalAlign: 'text-bottom' }} />
            Manajemen User ({users.length})
          </button>
        )}
        <button
          type="button"
          className={`tab-btn ${tab === 'password' ? 'active' : ''}`}
          onClick={() => setTab('password')}
        >
          <KeyRound size={14} style={{ marginRight: 6, verticalAlign: 'text-bottom' }} />
          Ganti Password Saya
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'isp' ? 'active' : ''}`}
          onClick={() => setTab('isp')}
        >
          <Building2 size={14} style={{ marginRight: 6, verticalAlign: 'text-bottom' }} />
          Profil ISP & Sistem
        </button>
        {canManageUsers && (
          <button
            type="button"
            className={`tab-btn ${tab === 'whatsapp' ? 'active' : ''}`}
            onClick={() => setTab('whatsapp')}
          >
            <MessageSquare size={14} style={{ marginRight: 6, verticalAlign: 'text-bottom' }} />
            WhatsApp Gateway
          </button>
        )}
      </div>

      {/* === TAB WHATSAPP GATEWAY (WAHA / FONNTE / WABLAS) === */}
      {tab === 'whatsapp' && canManageUsers && (
        <WhatsappGatewayTab onNotify={setBanner} />
      )}

      {/* === TAB 1: MANAJEMEN USER === */}
      {tab === 'users' && canManageUsers && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <section className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-head">
                <span>Total Akun Staf</span>
                <Users size={16} color="var(--brand)" />
              </div>
              <div className="kpi-value">{userSummary.total}</div>
              <div className="kpi-foot">
                <span className="badge badge-success">{userSummary.active} aktif</span>
                {userSummary.inactive > 0 && (
                  <span className="badge badge-neutral">{userSummary.inactive} nonaktif</span>
                )}
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-head">
                <span>Owner & Admin</span>
                <Shield size={16} color="var(--info)" />
              </div>
              <div className="kpi-value">
                {userSummary.byRole.OWNER + userSummary.byRole.ADMIN}
              </div>
              <div className="kpi-foot">
                <span>{userSummary.byRole.OWNER} Owner</span>
                <span>{userSummary.byRole.ADMIN} Admin</span>
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-head">
                <span>Kasir</span>
                <CheckCircle2 size={16} color="var(--success)" />
              </div>
              <div className="kpi-value">{userSummary.byRole.CASHIER}</div>
              <div className="kpi-foot">
                <span>Akses pembayaran & cetak nota</span>
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-head">
                <span>Teknisi Lapangan</span>
                <KeyRound size={16} color="var(--warning)" />
              </div>
              <div className="kpi-value">{userSummary.byRole.TECHNICIAN}</div>
              <div className="kpi-foot">
                <span>Akses MikroTik & PPPoE</span>
              </div>
            </div>
          </section>

          <div className="card">
            <div
              className="card-header"
              style={{ flexWrap: 'wrap', gap: 10, alignItems: 'center' }}
            >
              <div>
                <h2 className="card-title">Daftar Akun Staf & Hak Akses</h2>
                <p className="card-desc">
                  Tambah kasir, teknisi, atau admin baru; ubah role, nonaktifkan, atau reset password kapan saja.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <div style={{ position: 'relative' }}>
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
                    className="input"
                    style={{ paddingLeft: 32, minWidth: 210 }}
                    placeholder="Cari nama atau email..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <select
                  className="select"
                  style={{ width: 'auto', minWidth: 145 }}
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value as 'ALL' | UserRole)}
                >
                  <option value="ALL">Semua Role</option>
                  <option value="OWNER">Owner</option>
                  <option value="ADMIN">Admin</option>
                  <option value="CASHIER">Kasir</option>
                  <option value="TECHNICIAN">Teknisi</option>
                </select>
              </div>
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Staf</th>
                    <th>Role & Akses Klien</th>
                    <th>Status</th>
                    <th>Aktivitas</th>
                    <th>Terdaftar</th>
                    <th style={{ textAlign: 'right' }}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map((u) => {
                    const isSelf = u.id === currentUser?.id;
                    const lockedForAdmin = !isOwner && u.role === 'OWNER';
                    const txCount = (u._count?.payments || 0) + (u._count?.expenses || 0);
                    const assignedCount = u._count?.assignedCustomers || 0;
                    const canAssignClients = u.role === 'CASHIER' || u.role === 'TECHNICIAN';
                    return (
                      <tr key={u.id} style={!u.isActive ? { opacity: 0.65 } : undefined}>
                        <td>
                          <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span>{u.name}</span>
                            {isSelf && <span className="badge badge-info">Anda</span>}
                          </div>
                          <div className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                            {u.email}
                          </div>
                        </td>
                        <td>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                            <span className={`badge ${ROLE_META[u.role].badgeClass}`}>
                              {ROLE_META[u.role].label}
                            </span>
                            {u.restrictToAssignedCustomers ? (
                              <span className="badge badge-warning" style={{ fontSize: 11 }}>
                                Terbatas • {assignedCount} klien
                              </span>
                            ) : (
                              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                                Semua klien
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <span className={`badge ${u.isActive ? 'badge-success' : 'badge-neutral'}`}>
                            {u.isActive ? 'AKTIF' : 'NONAKTIF'}
                          </span>
                        </td>
                        <td style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          {txCount > 0 ? (
                            <span className="mono">
                              {u._count?.payments || 0} bayar • {u._count?.expenses || 0} biaya
                            </span>
                          ) : (
                            <span style={{ color: 'var(--text-muted)' }}>Belum ada transaksi</span>
                          )}
                        </td>
                        <td className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                          {formatDate(u.createdAt)}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                            {canAssignClients && (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => openAssignCustomersModal(u)}
                                title="Pilih pelanggan mana saja yang boleh dilihat & ditagih user ini"
                              >
                                <UserCheck size={13} />
                                Atur Klien ({assignedCount})
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={lockedForAdmin}
                              onClick={() => openEditUserModal(u)}
                              title="Edit nama, email, atau role"
                            >
                              <Pencil size={13} />
                              Edit
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={lockedForAdmin}
                              onClick={() => {
                                setResetError('');
                                setResetForm({ newPassword: '', confirmPassword: '' });
                                setResettingUser(u);
                              }}
                              title="Reset password user"
                            >
                              <KeyRound size={13} />
                              Reset PW
                            </button>
                            {!isSelf && (
                              <button
                                type="button"
                                className={`btn btn-sm ${u.isActive ? 'btn-secondary' : 'btn-success'}`}
                                disabled={lockedForAdmin || busyId === `toggle-${u.id}`}
                                onClick={() => handleToggleActive(u)}
                                title={u.isActive ? 'Nonaktifkan sementara' : 'Aktifkan kembali'}
                              >
                                <Power size={13} />
                                {u.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                              </button>
                            )}
                            {!isSelf && (
                              <button
                                type="button"
                                className="btn btn-danger btn-sm"
                                disabled={lockedForAdmin || txCount > 0}
                                onClick={() => {
                                  setDeleteError('');
                                  setDeletingUser(u);
                                }}
                                title={
                                  txCount > 0
                                    ? 'User sudah memiliki riwayat transaksi; gunakan Nonaktifkan'
                                    : 'Hapus akun secara permanen'
                                }
                              >
                                <Trash2 size={13} />
                                Hapus
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredUsers.length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                        {loadingUsers ? 'Memuat daftar user...' : 'Tidak ada akun staf yang cocok.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Panduan Hak Akses per Role</h2>
                <p className="card-desc">
                  Pembatasan izin otomatis di API & tampilan agar operasional staf aman.
                </p>
              </div>
            </div>
            <div className="card-body">
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: 12,
                }}
              >
                {(['OWNER', 'ADMIN', 'CASHIER', 'TECHNICIAN'] as UserRole[]).map((r) => (
                  <div
                    key={r}
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--bg-canvas)',
                    }}
                  >
                    <span className={`badge ${ROLE_META[r].badgeClass}`}>{ROLE_META[r].label}</span>
                    <p style={{ margin: '8px 0 0', fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                      {ROLE_META[r].desc}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* === TAB 2: GANTI PASSWORD SAYA === */}
      {tab === 'password' && (
        <div className="card" style={{ maxWidth: 560 }}>
          <div className="card-header">
            <div>
              <h2 className="card-title">Ganti Password Akun Saya</h2>
              <p className="card-desc">
                Login sebagai <strong>{currentUser?.name}</strong> ({currentUser?.email})
              </p>
            </div>
          </div>
          <div className="card-body">
            <form onSubmit={handleChangeMyPassword} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="field">
                <label>Password Saat Ini</label>
                <input
                  type={showMyPass ? 'text' : 'password'}
                  className="input"
                  required
                  autoComplete="current-password"
                  value={myPassForm.currentPassword}
                  onChange={(e) => setMyPassForm({ ...myPassForm, currentPassword: e.target.value })}
                  placeholder="Masukkan password lama"
                />
              </div>
              <div className="field">
                <label>Password Baru (minimal 6 karakter)</label>
                <input
                  type={showMyPass ? 'text' : 'password'}
                  className="input"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={myPassForm.newPassword}
                  onChange={(e) => setMyPassForm({ ...myPassForm, newPassword: e.target.value })}
                  placeholder="Minimal 6 karakter, kombinasi huruf & angka"
                />
              </div>
              <div className="field">
                <label>Ulangi Password Baru</label>
                <input
                  type={showMyPass ? 'text' : 'password'}
                  className="input"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={myPassForm.confirmPassword}
                  onChange={(e) => setMyPassForm({ ...myPassForm, confirmPassword: e.target.value })}
                  placeholder="Ketik ulang password baru"
                />
              </div>

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={showMyPass}
                  onChange={(e) => setShowMyPass(e.target.checked)}
                />
                Tampilkan teks password
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={busyId === 'my-pass'}
                >
                  <KeyRound size={14} />
                  {busyId === 'my-pass' ? 'Menyimpan...' : 'Simpan Password Baru'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* === TAB 3: PROFIL ISP & SISTEM === */}
      {tab === 'isp' && (
        <div className="grid-main-side">
          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Identitas ISP (Invoice & Struk Thermal)</h2>
                <p className="card-desc">
                  Nama, nomor WhatsApp CS, dan alamat kantor yang tampil pada tagihan serta struk pembayaran.
                </p>
              </div>
            </div>
            <div className="card-body">
              {loadingSettings && !settings ? (
                <div style={{ color: 'var(--text-muted)' }}>Memuat pengaturan...</div>
              ) : (
                <form onSubmit={handleSaveIsp} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div className="field">
                    <label>Nama ISP / Perusahaan</label>
                    <input
                      className="input"
                      required
                      disabled={!canManageUsers}
                      value={ispForm.ispName}
                      onChange={(e) => setIspForm({ ...ispForm, ispName: e.target.value })}
                      placeholder="PT. Digital Media Telematika"
                    />
                  </div>
                  <div className="field">
                    <label>Nomor Telepon / WhatsApp CS</label>
                    <input
                      className="input mono"
                      required
                      disabled={!canManageUsers}
                      value={ispForm.ispPhone}
                      onChange={(e) => setIspForm({ ...ispForm, ispPhone: e.target.value })}
                      placeholder="0812-3456-7890"
                    />
                  </div>
                  <div className="field">
                    <label>Alamat Kantor ISP</label>
                    <textarea
                      className="textarea"
                      rows={3}
                      required
                      disabled={!canManageUsers}
                      value={ispForm.ispAddress}
                      onChange={(e) => setIspForm({ ...ispForm, ispAddress: e.target.value })}
                      placeholder="Alamat lengkap kantor / NOC"
                    />
                  </div>
                  <div className="field">
                    <label>Rekening Pembayaran Transfer (tampil di pesan WhatsApp Tagihan)</label>
                    <textarea
                      className="textarea mono"
                      rows={3}
                      disabled={!canManageUsers}
                      value={ispForm.paymentTransferInfo}
                      onChange={(e) => setIspForm({ ...ispForm, paymentTransferInfo: e.target.value })}
                      placeholder={'BRI: 1234567890 a.n. Nama Pemilik\nDANA: 0812xxxxxxx'}
                    />
                    <span className="field-hint">
                      Tulis 1 rekening per baris. Otomatis dicantumkan di bawah &ldquo;* Pembayaran Transfer&rdquo; saat kirim WA tagihan.
                    </span>
                  </div>
                  {canManageUsers && (
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={busyId === 'save-isp'}
                      >
                        {busyId === 'save-isp' ? 'Menyimpan...' : 'Simpan Pengaturan ISP'}
                      </button>
                    </div>
                  )}
                </form>
              )}
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Status Integrasi & Penjadwalan</h2>
                <p className="card-desc">Ringkasan konfigurasi aktif server Raspberry Pi</p>
              </div>
            </div>
            <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>URL Publik</span>
                <span className="mono" style={{ fontSize: 12.5 }}>{settings?.webUrl || '-'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Payment Gateway</span>
                <span className="badge badge-neutral">{settings?.paymentGatewayProvider || '-'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>WhatsApp Gateway</span>
                <span className="badge badge-neutral">{settings?.whatsappProvider || '-'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Penjadwalan Cron</span>
                <span className={`badge ${settings?.enableCron ? 'badge-success' : 'badge-warning'}`}>
                  {settings?.enableCron ? 'AKTIF' : 'NONAKTIF'}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Mulai Auto-Isolir Tgl 20</span>
                <span className="mono" style={{ fontWeight: 700 }}>{settings?.autoIsolirStartDate || '2027-01-01'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8, gap: 10 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Aplikasi Android (APK)</div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    Siap pasang di HP Android untuk Admin, Kasir &amp; Teknisi
                  </div>
                </div>
                <a
                  href="/downloads/Biling-ISP-Glink.apk"
                  download="Biling-ISP-Glink.apk"
                  className="btn btn-primary btn-sm"
                >
                  Download APK
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* === MODAL TAMBAH USER === */}
      <Modal
        open={openAddUser}
        title="Tambah Akun User / Staf Baru"
        onClose={() => setOpenAddUser(false)}
      >
        <form onSubmit={handleCreateUser}>
          {addError && <div className="alert alert-danger" style={{ marginBottom: 12 }}>{addError}</div>}
          <div className="form-grid">
            <div className="field full">
              <label>Nama Lengkap</label>
              <input
                className="input"
                required
                value={addForm.name}
                onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                placeholder="Contoh: Budi Santoso (Kasir)"
              />
            </div>
            <div className="field">
              <label>Email Login</label>
              <input
                type="email"
                className="input"
                required
                value={addForm.email}
                onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                placeholder="kasir1@glinknetwork.my.id"
              />
            </div>
            <div className="field">
              <label>Role / Hak Akses</label>
              <select
                className="select"
                value={addForm.role}
                onChange={(e) => setAddForm({ ...addForm, role: e.target.value as UserRole })}
              >
                {availableRolesForManage.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_META[r].label} ({r})
                  </option>
                ))}
              </select>
            </div>
            <div className="field full" style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: -6 }}>
              {ROLE_META[addForm.role].desc}
            </div>
            {(addForm.role === 'CASHIER' || addForm.role === 'TECHNICIAN') && (
              <div className="field full">
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    cursor: 'pointer',
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: 13,
                  }}
                >
                  <input
                    type="checkbox"
                    style={{ marginTop: 3 }}
                    checked={addForm.restrictToAssignedCustomers}
                    onChange={(e) =>
                      setAddForm({ ...addForm, restrictToAssignedCustomers: e.target.checked })
                    }
                  />
                  <span>
                    <strong>Profil Kasir Lapangan / Kolektor (Batasi Klien)</strong>
                    <br />
                    <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      User ini hanya bisa melihat, menerima & approve pembayaran manual untuk klien yang dipilih oleh Admin. Setelah disimpan, popup pilih klien akan otomatis terbuka.
                    </span>
                  </span>
                </label>
              </div>
            )}
            <div className="field">
              <label>Password (min. 6 karakter)</label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showAddPass ? 'text' : 'password'}
                  className="input"
                  required
                  minLength={6}
                  style={{ width: '100%', paddingRight: 36 }}
                  value={addForm.password}
                  onChange={(e) => setAddForm({ ...addForm, password: e.target.value })}
                  placeholder="Minimal 6 karakter"
                />
                <button
                  type="button"
                  onClick={() => setShowAddPass((v) => !v)}
                  style={{
                    position: 'absolute',
                    right: 8,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                  }}
                  aria-label="Lihat password"
                >
                  {showAddPass ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>
            <div className="field">
              <label>Konfirmasi Password</label>
              <input
                type={showAddPass ? 'text' : 'password'}
                className="input"
                required
                minLength={6}
                value={addForm.confirmPassword}
                onChange={(e) => setAddForm({ ...addForm, confirmPassword: e.target.value })}
                placeholder="Ketik ulang password"
              />
            </div>
          </div>
          <div style={{ marginTop: 18, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setOpenAddUser(false)}>
              Batal
            </button>
            <button type="submit" className="btn btn-primary" disabled={busyId === 'add-user'}>
              {busyId === 'add-user' ? 'Menyimpan...' : 'Buat Akun User'}
            </button>
          </div>
        </form>
      </Modal>

      {/* === MODAL EDIT USER === */}
      <Modal
        open={Boolean(editingUser)}
        title={editingUser ? `Edit User — ${editingUser.name}` : 'Edit User'}
        onClose={() => setEditingUser(null)}
      >
        {editingUser && (
          <form onSubmit={handleSaveEditUser}>
            {editError && <div className="alert alert-danger" style={{ marginBottom: 12 }}>{editError}</div>}
            <div className="form-grid">
              <div className="field full">
                <label>Nama Lengkap</label>
                <input
                  className="input"
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Email Login</label>
                <input
                  type="email"
                  className="input"
                  required
                  value={editForm.email}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Role / Hak Akses</label>
                <select
                  className="select"
                  value={editForm.role}
                  onChange={(e) => setEditForm({ ...editForm, role: e.target.value as UserRole })}
                >
                  {availableRolesForManage.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_META[r].label} ({r})
                    </option>
                  ))}
                </select>
              </div>
              {(editForm.role === 'CASHIER' || editForm.role === 'TECHNICIAN') && (
                <div className="field full">
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={editForm.restrictToAssignedCustomers}
                      onChange={(e) =>
                        setEditForm({ ...editForm, restrictToAssignedCustomers: e.target.checked })
                      }
                    />
                    Batasi akses hanya ke pelanggan yang ditugaskan (Profil Kasir Lapangan / Kolektor)
                  </label>
                </div>
              )}
              {editingUser.id !== currentUser?.id && (
                <div className="field full">
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={editForm.isActive}
                      onChange={(e) => setEditForm({ ...editForm, isActive: e.target.checked })}
                    />
                    Akun aktif (dapat login ke sistem)
                  </label>
                </div>
              )}
            </div>
            <div style={{ marginTop: 18, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setEditingUser(null)}>
                Batal
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={busyId === `edit-${editingUser.id}`}
              >
                {busyId === `edit-${editingUser.id}` ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* === MODAL RESET PASSWORD USER === */}
      <Modal
        open={Boolean(resettingUser)}
        title={resettingUser ? `Reset Password — ${resettingUser.name}` : 'Reset Password'}
        onClose={() => setResettingUser(null)}
      >
        {resettingUser && (
          <form onSubmit={handleResetUserPassword}>
            {resetError && <div className="alert alert-danger" style={{ marginBottom: 12 }}>{resetError}</div>}
            <p style={{ marginTop: 0, marginBottom: 14, fontSize: 13.5, color: 'var(--text-secondary)' }}>
              Atur password baru untuk <strong>{resettingUser.name}</strong>{' '}
              <span className="mono">({resettingUser.email})</span>.
            </p>
            <div className="form-grid">
              <div className="field full">
                <label>Password Baru (min. 6 karakter)</label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showResetPass ? 'text' : 'password'}
                    className="input"
                    required
                    minLength={6}
                    style={{ width: '100%', paddingRight: 36 }}
                    value={resetForm.newPassword}
                    onChange={(e) => setResetForm({ ...resetForm, newPassword: e.target.value })}
                    placeholder="Masukkan password baru"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPass((v) => !v)}
                    style={{
                      position: 'absolute',
                      right: 8,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--text-muted)',
                      cursor: 'pointer',
                    }}
                    aria-label="Lihat password"
                  >
                    {showResetPass ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
              <div className="field full">
                <label>Ulangi Password Baru</label>
                <input
                  type={showResetPass ? 'text' : 'password'}
                  className="input"
                  required
                  minLength={6}
                  value={resetForm.confirmPassword}
                  onChange={(e) => setResetForm({ ...resetForm, confirmPassword: e.target.value })}
                  placeholder="Ketik ulang password baru"
                />
              </div>
            </div>
            <div style={{ marginTop: 18, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setResettingUser(null)}>
                Batal
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={busyId === `reset-${resettingUser.id}`}
              >
                {busyId === `reset-${resettingUser.id}` ? 'Menyimpan...' : 'Simpan Password Baru'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* === MODAL KONFIRMASI HAPUS USER === */}
      <Modal
        open={Boolean(deletingUser)}
        title={deletingUser ? `Hapus Akun — ${deletingUser.name}` : 'Hapus Akun'}
        onClose={() => setDeletingUser(null)}
      >
        {deletingUser && (
          <div>
            {deleteError && <div className="alert alert-danger" style={{ marginBottom: 12 }}>{deleteError}</div>}
            <p style={{ marginTop: 0, lineHeight: 1.5 }}>
              Yakin ingin menghapus akun <strong>{deletingUser.name}</strong>{' '}
              <span className="mono">({deletingUser.email})</span> secara permanen?
            </p>
            <div className="alert alert-warning" style={{ fontSize: 13, marginBottom: 16 }}>
              Akun yang sudah pernah mencatat transaksi pembayaran/pengeluaran tidak bisa dihapus permanen — gunakan tombol <strong>Nonaktifkan</strong> agar riwayat audit tetap utuh.
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setDeletingUser(null)}>
                Batal
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={busyId === `delete-${deletingUser.id}`}
                onClick={handleDeleteUser}
              >
                <Trash2 size={14} />
                {busyId === `delete-${deletingUser.id}` ? 'Menghapus...' : 'Ya, Hapus Permanen'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* === MODAL ATUR KLIEN TANGGUNG JAWAB USER === */}
      <Modal
        open={Boolean(assigningUser)}
        title={assigningUser ? `Atur Klien Tanggung Jawab — ${assigningUser.name}` : 'Atur Klien'}
        onClose={() => setAssigningUser(null)}
        maxWidth={760}
      >
        {assigningUser && (
          <div>
            {assignError && <div className="alert alert-danger" style={{ marginBottom: 12 }}>{assignError}</div>}

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-subtle)',
                marginBottom: 12,
                fontSize: 13,
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={assignRestrictFlag}
                onChange={(e) => setAssignRestrictFlag(e.target.checked)}
              />
              <span>
                <strong>Aktifkan Pembatasan Klien</strong> — User hanya bisa melihat & approve pembayaran untuk{' '}
                <strong>{selectedCustomerIds.size} pelanggan</strong> yang dicentang di bawah ini.
              </span>
            </label>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
              <input
                className="input"
                style={{ flex: '1 1 200px' }}
                placeholder="Cari nama / PPPoE / area (misal: pule, kanyar, mampir)..."
                value={assignSearch}
                onChange={(e) => setAssignSearch(e.target.value)}
              />
              <select
                className="select"
                style={{ width: 'auto', minWidth: 160 }}
                value={assignRouterFilter}
                onChange={(e) => setAssignRouterFilter(e.target.value)}
              >
                <option value="ALL">Semua Router / POP</option>
                {assignableRouters.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <select
                className="select"
                style={{ width: 'auto', minWidth: 155 }}
                value={assignViewFilter}
                onChange={(e) => setAssignViewFilter(e.target.value as 'ALL' | 'SELECTED' | 'UNASSIGNED')}
              >
                <option value="ALL">Semua ({allAssignableCustomers.length})</option>
                <option value="SELECTED">Dipilih ({selectedCustomerIds.size})</option>
                <option value="UNASSIGNED">Belum Ditugaskan</option>
              </select>
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
                marginBottom: 8,
                fontSize: 12.5,
              }}
            >
              <span style={{ color: 'var(--text-secondary)' }}>
                Menampilkan <strong>{filteredAssignableCustomers.length}</strong> pelanggan • Terpilih:{' '}
                <strong style={{ color: 'var(--brand)' }}>{selectedCustomerIds.size}</strong>
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={selectAllFilteredCustomers}
                >
                  Pilih Semua Hasil ({filteredAssignableCustomers.length})
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={clearFilteredCustomers}
                >
                  Hapus Pilihan Hasil
                </button>
              </div>
            </div>

            <div
              style={{
                maxHeight: 340,
                overflowY: 'auto',
                border: '1px solid var(--border-subtle)',
                borderRadius: 10,
                background: 'var(--bg-surface)',
              }}
            >
              {assignLoading ? (
                <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>
                  Memuat daftar pelanggan...
                </div>
              ) : filteredAssignableCustomers.length === 0 ? (
                <div style={{ padding: 28, textAlign: 'center', color: 'var(--text-muted)' }}>
                  Tidak ada pelanggan yang cocok dengan filter.
                </div>
              ) : (
                filteredAssignableCustomers.map((c) => {
                  const checked = selectedCustomerIds.has(c.id);
                  const otherOwners = c.assignedTo.filter((u) => u.id !== assigningUser.id);
                  return (
                    <label
                      key={c.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '9px 12px',
                        borderBottom: '1px solid var(--border-subtle)',
                        background: checked ? 'var(--brand-soft)' : 'transparent',
                        cursor: 'pointer',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCustomerSelection(c.id)}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>
                            {c.fullName}{' '}
                            <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                              ({c.pppoeUsername})
                            </span>
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                            {c.router.name} • {c.package.name} ({formatRupiah(c.package.price)})
                            {otherOwners.length > 0 && (
                              <span className="badge badge-neutral" style={{ marginLeft: 6, fontSize: 10.5 }}>
                                Juga di: {otherOwners.map((o) => o.name).join(', ')}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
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
                    </label>
                  );
                })
              )}
            </div>

            <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setAssigningUser(null)}>
                Batal
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busyId === `assign-${assigningUser.id}`}
                onClick={handleSaveAssignedCustomers}
              >
                <UserCheck size={14} />
                {busyId === `assign-${assigningUser.id}`
                  ? 'Menyimpan...'
                  : `Simpan Penugasan (${selectedCustomerIds.size} Klien)`}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
