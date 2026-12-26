'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Users,
  Receipt,
  Router as RouterIcon,
  Wallet,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
  Wifi,
} from 'lucide-react';
import { AuthUser, clearAuthSession, getStoredToken, getStoredUser } from '@/lib/api';

const NAV_ITEMS = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard, group: 'Utama' },
  { href: '/customers', label: 'Pelanggan PPPoE', icon: Users, group: 'Operasional' },
  { href: '/billing', label: 'Tagihan & Kasir', icon: Receipt, group: 'Operasional' },
  { href: '/mikrotik', label: 'MikroTik & Sync', icon: RouterIcon, group: 'Jaringan' },
  { href: '/expenses', label: 'Pengeluaran', icon: Wallet, group: 'Keuangan' },
  { href: '/reports', label: 'Laporan & Ekspor', icon: BarChart3, group: 'Keuangan' },
  { href: '/settings', label: 'Pengaturan & User', icon: Settings, group: 'Sistem' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const token = getStoredToken();
    const storedUser = getStoredUser();
    if (!token || !storedUser) {
      router.replace('/login');
      return;
    }
    setUser(storedUser);
    setReady(true);
  }, [router]);

  function handleLogout() {
    clearAuthSession();
    router.replace('/login');
  }

  if (!ready) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', color: 'var(--text-secondary)' }}>
        Memuat panel Biling-Report...
      </div>
    );
  }

  const isRestrictedCashier =
    user?.role === 'CASHIER' && Boolean(user?.restrictToAssignedCustomers);

  const visibleNavItems = isRestrictedCashier
    ? NAV_ITEMS.filter((item) => !['/mikrotik', '/expenses'].includes(item.href))
    : NAV_ITEMS;

  const currentNav = NAV_ITEMS.find((item) => item.href === pathname);

  return (
    <div className="shell">
      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-mark">
            <Wifi size={20} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="brand-title">Biling-Report</div>
            <div className="brand-sub">ISP PPPoE & MikroTik v7</div>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Navigasi utama">
          <div className="nav-section-label">Menu Navigasi</div>
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`nav-item ${active ? 'active' : ''}`}
                onClick={() => setMenuOpen(false)}
              >
                <Icon size={17} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="user-meta">
            <div className="user-name">{user?.name}</div>
            <div className="user-role">{user?.role}</div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="btn btn-sm"
            style={{
              background: 'rgba(255,255,255,0.08)',
              color: '#e2e8f0',
              padding: '0 9px',
            }}
            title="Keluar"
            id="btn-logout"
          >
            <LogOut size={14} />
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Toggle Menu"
            >
              {menuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
            <span style={{ fontWeight: 700, fontSize: 15 }}>
              {currentNav?.label || 'Biling-Report'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="badge badge-info">RouterOS v7 REST</span>
            <span className="badge badge-neutral">{user?.role}</span>
          </div>
        </header>

        <main className="page-content">{children}</main>
      </div>
    </div>
  );
}
