import type { Metadata } from 'next';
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

export const metadata: Metadata = {
  title: 'Biling-Report — Billing Internet PPPoE, Laporan Keuangan & Sinkronisasi MikroTik',
  description:
    'Platform billing ISP & RT/RW Net dengan manajemen PPPoE RouterOS v7, auto-isolir, pembayaran kasir & Payment Gateway, notifikasi WhatsApp, serta laporan keuangan lengkap.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
