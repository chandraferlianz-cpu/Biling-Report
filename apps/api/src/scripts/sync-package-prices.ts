import { prisma } from '../lib/prisma';
import { syncPackagePricesFromNames } from '../utils/package-price';

function fmt(n: number) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);
}

async function main() {
  console.log('💰 Menyesuaikan harga paket berdasarkan nama paket & memperbarui tagihan belum lunas...\n');
  const res = await syncPackagePricesFromNames({ updateUnpaidInvoices: true });

  console.log(`Total paket diperiksa : ${res.totalPackages}`);
  console.log(`Paket diubah harganya : ${res.updatedPackagesCount}`);
  for (const p of res.updatedPackages) {
    console.log(`  ✅ ${p.name} (${p.mikrotikProfile}): ${fmt(p.oldPrice)} -> ${fmt(p.newPrice)}`);
  }

  if (res.unchangedPackages.length > 0) {
    console.log('\nPaket tidak berubah:');
    for (const p of res.unchangedPackages) {
      console.log(`  • ${p.name}: ${fmt(p.price)}${p.detected === null ? ' (tidak ada angka harga di nama)' : ' (sudah sesuai)'}`);
    }
  }

  console.log(`\n🧾 Tagihan UNPAID/OVERDUE disesuaikan ke harga paket penuh: ${res.updatedInvoicesCount} invoice`);
  if (res.voidedFreeInvoicesCount > 0) {
    console.log(`🆓 Tagihan paket GRATIS/ADMIN dibatalkan (VOID): ${res.voidedFreeInvoicesCount} invoice`);
  }
}

main()
  .catch((err) => {
    console.error('❌ Gagal sync harga paket:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
