#!/usr/bin/env bash
set -euo pipefail

echo "=== Setup Biling-Report untuk Raspberry Pi (ARM64) ==="

if [ ! -f ".env" ]; then
  echo "-> Menyalin .env.pi.example ke .env (Port Web: 3100, API: 4000, Postgres: 5433, Redis: 6380)"
  cp .env.pi.example .env
fi

set -a
source .env
set +a

echo "-> Menjalankan container PostgreSQL (:${POSTGRES_PORT:-5433}) & Redis (:${REDIS_PORT:-6380})..."
docker compose up -d

echo "-> Menginstall dependensi npm..."
npm install
npm rebuild @prisma/client @prisma/engines prisma esbuild || true

echo "-> Sinkronisasi skema PostgreSQL & seeding data awal..."
npm run db:setup

echo "-> Membuild backend API & frontend Next.js..."
npm run build

echo ""
echo "✅ Setup selesai!"
echo "Jalankan produksi dengan:"
echo "  set -a && source .env && set +a"
echo "  npm run start --workspace=@biling-report/api &"
echo "  npm run start --workspace=@biling-report/web &"
echo ""
echo "Lalu buka di browser: http://192.168.3.97:${WEB_PORT:-3100}"
