import { prisma } from '../lib/prisma';
import { pullSyncAllRouters } from '../integrations/mikrotik';

async function main() {
  console.log('🔄 Menarik & memperbarui seluruh data PPPoE dari semua router MikroTik aktif...\n');
  const results = await pullSyncAllRouters({
    updateExisting: true,
    markMissingTerminated: true,
  });

  for (const r of results) {
    if ('error' in r && !r.ok) {
      console.error(`❌ [${r.routerName}] GAGAL: ${r.error}`);
    } else if (r.ok && 'totalFound' in r) {
      console.log(`✅ [${r.routerName}]`);
      console.log(`   Total di MikroTik  : ${r.totalFound}`);
      console.log(`   VPN dilewati (aman): ${r.skippedVpn}`);
      console.log(`   Baru di-import     : ${r.imported}`);
      console.log(`   Diperbarui (update): ${r.updated}`);
      console.log(`   Tidak berubah      : ${r.unchanged}`);
      console.log(`   Dihapus bersih     : ${r.deletedMissing}`);
      if (r.deletedUsernames && r.deletedUsernames.length > 0) {
        console.log(`     -> ${r.deletedUsernames.join(', ')}`);
      }
      console.log(`   Ditandai TERMINATED: ${r.markedTerminated}\n`);
    }
  }

  const summary = await prisma.customer.groupBy({
    by: ['status'],
    _count: { id: true },
  });
  console.log('📊 Ringkasan Status Pelanggan di Database Sekarang:');
  for (const row of summary) {
    console.log(`   - ${row.status}: ${row._count.id}`);
  }
}

main()
  .catch((err) => {
    console.error('❌ Sync error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
