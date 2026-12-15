'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Users,
  Receipt,
  Router as RouterIcon,
  BarChart3,
  Share,
  PlusSquare,
  Smartphone,
  X,
} from 'lucide-react';
import { Modal } from '@/components/Modal';

const MOBILE_TABS = [
  { href: '/', label: 'Beranda', icon: LayoutDashboard },
  { href: '/customers', label: 'Pelanggan', icon: Users },
  { href: '/billing', label: 'Kasir', icon: Receipt },
  { href: '/mikrotik', label: 'MikroTik', icon: RouterIcon },
  { href: '/reports', label: 'Laporan', icon: BarChart3 },
];

const DISMISS_KEY = 'biling_ios_install_dismissed_at';

export function MobileIosShell() {
  const pathname = usePathname();
  const [showIosBanner, setShowIosBanner] = useState(false);
  const [openGuide, setOpenGuide] = useState(false);

  useEffect(() => {
    // Daftarkan Service Worker saat diakses via HTTPS atau localhost
    if (
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      (window.location.protocol === 'https:' || window.location.hostname === 'localhost')
    ) {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Abaikan jika browser memblokir SW di mode private/HTTP LAN
      });
    }

    // Deteksi iPhone / iPad yang belum terpasang sebagai aplikasi Home Screen
    if (typeof window === 'undefined') return;
    const ua = window.navigator.userAgent || '';
    const isIos =
      /iPhone|iPad|iPod/i.test(ua) ||
      (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
    const isStandalone =
      Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone) ||
      window.matchMedia('(display-mode: standalone)').matches;

    if (!isIos || isStandalone) return;

    try {
      const dismissedAt = Number(window.localStorage.getItem(DISMISS_KEY) || 0);
      if (dismissedAt && Date.now() - dismissedAt < 7 * 24 * 60 * 60 * 1000) {
        return;
      }
    } catch {
      // ignore
    }

    setShowIosBanner(true);
  }, []);

  function dismissBanner() {
    setShowIosBanner(false);
    try {
      window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      // ignore
    }
  }

  return (
    <>
      {showIosBanner && (
        <div className="ios-install-banner" role="region" aria-label="Pasang aplikasi di iPhone">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <img
              src="/apple-touch-icon.png"
              alt="Biling ISP"
              width={38}
              height={38}
              style={{ borderRadius: 9, flexShrink: 0 }}
            />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 13, lineHeight: 1.25 }}>
                Pasang Biling ISP di iPhone
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                Buka layar penuh seperti aplikasi asli dari Layar Utama
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setOpenGuide(true)}
            >
              <Smartphone size={13} />
              Cara Pasang
            </button>
            <button
              type="button"
              onClick={dismissBanner}
              aria-label="Tutup"
              style={{
                border: 'none',
                background: 'transparent',
                color: 'var(--text-muted)',
                padding: 4,
                cursor: 'pointer',
                display: 'inline-flex',
              }}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* Bottom Tab Bar bergaya iOS (tampil otomatis di layar HP / iPhone) */}
      <nav className="ios-bottom-nav" aria-label="Navigasi cepat iPhone">
        {MOBILE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = pathname === tab.href;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`ios-tab-item ${active ? 'active' : ''}`}
            >
              <span className="ios-tab-icon">
                <Icon size={20} strokeWidth={active ? 2.3 : 1.9} />
              </span>
              <span className="ios-tab-label">{tab.label}</span>
            </Link>
          );
        })}
      </nav>

      <Modal
        open={openGuide}
        title="Pasang Biling ISP di iPhone (iOS)"
        onClose={() => setOpenGuide(false)}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: 12,
              borderRadius: 12,
              background: 'var(--bg-canvas)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <img
              src="/apple-touch-icon.png"
              alt="Ikon Biling ISP"
              width={52}
              height={52}
              style={{ borderRadius: 12, flexShrink: 0 }}
            />
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Biling ISP</div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Aplikasi layar penuh tanpa bilah alamat Safari — cepat, ringan, tanpa perlu App Store.
              </div>
            </div>
          </div>

          <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13.5, lineHeight: 1.5 }}>
            <li>
              Pastikan halaman ini dibuka menggunakan browser <strong>Safari</strong> di iPhone Anda.
            </li>
            <li>
              Ketuk tombol <strong>Bagikan / Share</strong>{' '}
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  verticalAlign: 'middle',
                  padding: '2px 6px',
                  borderRadius: 6,
                  background: 'var(--info-soft)',
                  color: 'var(--info)',
                }}
              >
                <Share size={13} />
              </span>{' '}
              di bagian bawah tengah layar Safari.
            </li>
            <li>
              Geser ke bawah lalu pilih{' '}
              <strong>Tambahkan ke Layar Utama / Add to Home Screen</strong>{' '}
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  verticalAlign: 'middle',
                  padding: '2px 6px',
                  borderRadius: 6,
                  background: 'var(--brand-soft)',
                  color: 'var(--brand-text)',
                }}
              >
                <PlusSquare size={13} />
              </span>
              .
            </li>
            <li>
              Ketuk <strong>Tambah (Add)</strong> di pojok kanan atas. Ikon <strong>Biling ISP</strong> langsung muncul di Home Screen iPhone Anda!
            </li>
          </ol>

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
            <button type="button" className="btn btn-primary" onClick={() => setOpenGuide(false)}>
              Mengerti
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
