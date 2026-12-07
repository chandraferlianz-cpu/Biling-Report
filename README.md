# Biling-Report — Sistem Billing Internet PPPoE, Reporting & Sinkronisasi MikroTik (RouterOS v7)

Platform manajemen billing ISP / RT-RW Net berbasis **TypeScript Full-Stack** (Next.js App Router + Express + Prisma + PostgreSQL + Redis/BullMQ) dengan sinkronisasi langsung ke **MikroTik RouterOS v7 REST API**, pembayaran kasir & Payment Gateway, notifikasi WhatsApp otomatis, serta laporan keuangan lengkap (Excel & PDF).

## Fitur Utama

1. **Sinkronisasi MikroTik RouterOS v7 (Multi-Router / Multi-POP)**
   - Menggunakan RouterOS v7 **REST API** (`/rest/ppp/secret`, `/rest/ppp/active`, `/rest/ppp/profile`, `/rest/system/resource`) dengan enkripsi kredensial **AES-256-GCM**.
   - Mendukung mode isolir **Change Profile (`ISOLIR`)** (direkomendasikan) atau **Disable Secret**, disertai pemutusan sesi aktif otomatis (*kick `/ppp/active`*) agar perubahan langsung aktif.
   - Monitoring PPPoE Active real-time, Import Secret eksisting dari MikroTik ke billing, Audit Log sinkronisasi + tombol Retry & antrean retry BullMQ.
   - Dilengkapi **Mode Simulator MikroTik** bawaan untuk pengujian lokal tanpa router fisik.
2. **Engine Billing & Pembayaran**
   - Generate invoice bulanan otomatis (dukungan prorata pelanggan baru) + cron harian auto-isolir melewati masa tenggang (`grace_days`).
   - Pembayaran manual kasir dengan cetak **Struk Thermal 58mm/80mm**.
   - Portal pembayaran pelanggan tanpa login (`/pay/[token]`) terintegrasi **Tripay / Midtrans / Xendit / Simulator** + Webhook idempotent yang langsung membuka isolir MikroTik secara instan.
3. **Notifikasi WhatsApp Otomatis**
   - Pluggable adapter untuk **Fonnte**, **Wablas**, **WAHA (self-hosted)**, dan **Simulator**.
   - Template pesan tagihan baru, pengingat jatuh tempo (H-3), overdue, info isolir, dan bukti pembayaran lunas.
4. **Laporan Keuangan & Operasional Lengkap**
   - Dashboard KPI real-time + grafik tren Pendapatan vs Pengeluaran 6 bulan.
   - Laporan Pendapatan (breakdown metode bayar, paket, dan router/POP).
   - Rekonsiliasi Setoran Kasir harian/bulanan.
   - Aging Tunggakan / Piutang (Belum Jatuh Tempo, 1–7 hari, 8–30 hari, >30 hari).
   - Laporan Laba/Rugi & Arus Kas (terhubung ke modul Pengeluaran Operasional).
   - Ekspor **Excel Multi-Sheet (`.xlsx`)** dan **PDF (`.pdf`)**.

## Cara Menjalankan Secara Lokal

### 1. Jalankan PostgreSQL & Redis (Docker)
```bash
cp .env.example .env
docker compose up -d
```

### 2. Install Dependensi & Setup Database
```bash
npm install
npm run db:setup
```

### 3. Jalankan Backend API & Frontend Web
```bash
npm run dev
```
- **Web Dashboard**: `http://localhost:3000`
- **Backend API**: `http://localhost:4000/api/health`

### Akun Demo Default (Hasil Seed)
| Role | Email | Password |
| :--- | :--- | :--- |
| Owner | `owner@nusantarafiber.id` | `admin123` |
| Kasir | `kasir@nusantarafiber.id` | `kasir123` |
| Teknisi | `teknisi@nusantarafiber.id` | `kasir123` |

## Setup Router MikroTik RouterOS v7 Asli
Salin dan sesuaikan skrip RouterOS v7 yang tersedia di [`docs/mikrotik-isolir-setup.rsc`](docs/mikrotik-isolir-setup.rsc) ke terminal MikroTik Anda untuk mengaktifkan REST API, user khusus `billing-api`, IP Pool `POOL-ISOLIR`, profile `ISOLIR`, serta firewall filter/NAT redirect.
