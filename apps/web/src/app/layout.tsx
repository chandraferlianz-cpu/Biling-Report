import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  themeColor: '#0e3b43',
};

export const metadata: Metadata = {
  title: 'Biling-Report — Billing Internet PPPoE, Laporan Keuangan & Sinkronisasi MikroTik',
  description:
    'Platform billing ISP & RT/RW Net dengan manajemen PPPoE RouterOS v7, auto-isolir, pembayaran kasir & Payment Gateway, notifikasi WhatsApp, serta laporan keuangan lengkap.',
  manifest: '/manifest.webmanifest',
  applicationName: 'Biling ISP',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Biling ISP',
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
