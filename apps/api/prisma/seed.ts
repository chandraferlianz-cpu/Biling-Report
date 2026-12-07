import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '../src/lib/prisma';
import { encryptSecret } from '../src/lib/crypto';

async function main() {
  console.log('🌱 Memulai seeding database Biling-Report...');

  // 1. Users (Owner, Admin, Kasir, Teknisi)
  const ownerPass = await bcrypt.hash('admin123', 10);
  const cashierPass = await bcrypt.hash('kasir123', 10);

  const owner = await prisma.user.upsert({
    where: { email: 'owner@nusantarafiber.id' },
    update: {},
    create: {
      name: 'Chandra Ferlianz (Owner)',
      email: 'owner@nusantarafiber.id',
      passwordHash: ownerPass,
      role: 'OWNER',
    },
  });

  const cashier1 = await prisma.user.upsert({
    where: { email: 'kasir@nusantarafiber.id' },
    update: {},
    create: {
      name: 'Rina Marlina (Kasir)',
      email: 'kasir@nusantarafiber.id',
      passwordHash: cashierPass,
      role: 'CASHIER',
    },
  });

  await prisma.user.upsert({
    where: { email: 'teknisi@nusantarafiber.id' },
    update: {},
    create: {
      name: 'Dedi Kurniawan (NOC)',
      email: 'teknisi@nusantarafiber.id',
      passwordHash: cashierPass,
      role: 'TECHNICIAN',
    },
  });

  // 2. Routers MikroTik (1 Simulator aktif siap uji + 1 Template RouterOS v7 Real)
  const existingRouters = await prisma.router.findMany();
  let routerMain = existingRouters.find((r) => r.name === 'RB5009-POP-UTARA');
  if (!routerMain) {
    routerMain = await prisma.router.create({
      data: {
        name: 'RB5009-POP-UTARA',
        areaPop: 'POP Bandung Utara',
        host: '10.10.10.1',
        port: 443,
        protocol: 'SIMULATOR',
        username: 'billing-api',
        passwordEncrypted: encryptSecret('MikrotikSecret2026!'),
        isolirProfile: 'ISOLIR',
        isolirMode: 'CHANGE_PROFILE',
        lastStatus: 'ONLINE',
        lastSeenAt: new Date(),
        rosVersion: '7.16.2 (stable) [Simulator]',
      },
    });
  }

  let routerSouth = existingRouters.find((r) => r.name === 'CCR2004-POP-SELATAN');
  if (!routerSouth) {
    routerSouth = await prisma.router.create({
      data: {
        name: 'CCR2004-POP-SELATAN',
        areaPop: 'POP Bandung Selatan',
        host: '10.10.20.1',
        port: 443,
        protocol: 'SIMULATOR',
        username: 'billing-api',
        passwordEncrypted: encryptSecret('MikrotikSecret2026!'),
        isolirProfile: 'ISOLIR',
        isolirMode: 'CHANGE_PROFILE',
        lastStatus: 'ONLINE',
        lastSeenAt: new Date(),
        rosVersion: '7.16.2 (stable) [Simulator]',
      },
    });
  }

  // 3. Paket Internet PPPoE
  const pkgData = [
    {
      code: 'HOME-10',
      name: 'Home Basic 10M',
      bandwidthLabel: '10 Mbps',
      mikrotikProfile: 'HOME-10M',
      price: 150000,
      taxPercent: 0,
      description: 'Ideal untuk 2-4 perangkat rumahan',
    },
    {
      code: 'HOME-20',
      name: 'Home Family 20M',
      bandwidthLabel: '20 Mbps',
      mikrotikProfile: 'HOME-20M',
      price: 225000,
      taxPercent: 0,
      description: 'Streaming HD & WFH lancar',
    },
    {
      code: 'FAST-50',
      name: 'Fast Stream 50M',
      bandwidthLabel: '50 Mbps',
      mikrotikProfile: 'FAST-50M',
      price: 350000,
      taxPercent: 11,
      description: 'Keluarga besar, gaming & konten kreator',
    },
    {
      code: 'BIZ-100',
      name: 'Business Pro 100M',
      bandwidthLabel: '100 Mbps',
      mikrotikProfile: 'BIZ-100M',
      price: 650000,
      taxPercent: 11,
      description: 'Kantor, kafe & UMKM dengan prioritas bandwidth',
    },
  ];

  const packages = [];
  for (const p of pkgData) {
    const pkg = await prisma.package.upsert({
      where: { code: p.code },
      update: {},
      create: p,
    });
    packages.push(pkg);
  }

  // 4. Pelanggan PPPoE realistis
  const existingCustomerCount = await prisma.customer.count();
  if (existingCustomerCount === 0) {
    const customerSeed = [
      { code: 'CUST-0001', name: 'Budi Santoso', wa: '081220010001', addr: 'Jl. Dago Asri No. 12', odp: 'ODP-UTR-01', router: routerMain.id, pkg: packages[1], pppoe: 'budi.santoso@nf', status: 'ACTIVE' as const, day: 10 },
      { code: 'CUST-0002', name: 'Siti Aminah', wa: '081220010002', addr: 'Jl. Setiabudi No. 45', odp: 'ODP-UTR-01', router: routerMain.id, pkg: packages[0], pppoe: 'siti.aminah@nf', status: 'ACTIVE' as const, day: 10 },
      { code: 'CUST-0003', name: 'Agus Pratama', wa: '081220010003', addr: 'Komp. Sukajadi Blok C4', odp: 'ODP-UTR-02', router: routerMain.id, pkg: packages[2], pppoe: 'agus.pratama@nf', status: 'ISOLATED' as const, day: 5 },
      { code: 'CUST-0004', name: 'Dewi Lestari', wa: '081220010004', addr: 'Jl. Ciumbuleuit No. 88', odp: 'ODP-UTR-03', router: routerMain.id, pkg: packages[1], pppoe: 'dewi.lestari@nf', status: 'ACTIVE' as const, day: 15 },
      { code: 'CUST-0005', name: 'Kopi Senja Roastery', wa: '081220010005', addr: 'Jl. Riau No. 102', odp: 'ODP-UTR-04', router: routerMain.id, pkg: packages[3], pppoe: 'kopisenja.biz@nf', status: 'ACTIVE' as const, day: 10 },
      { code: 'CUST-0006', name: 'Hendra Wijaya', wa: '081220010006', addr: 'Jl. Buah Batu No. 21', odp: 'ODP-SLT-01', router: routerSouth.id, pkg: packages[1], pppoe: 'hendra.wijaya@nf', status: 'ACTIVE' as const, day: 10 },
      { code: 'CUST-0007', name: 'Novi Kartika', wa: '081220010007', addr: 'Komp. Margahayu Blok A9', odp: 'ODP-SLT-02', router: routerSouth.id, pkg: packages[0], pppoe: 'novi.kartika@nf', status: 'ISOLATED' as const, day: 3 },
      { code: 'CUST-0008', name: 'Rizky Ramadhan', wa: '081220010008', addr: 'Jl. Kopo Permai No. 17', odp: 'ODP-SLT-02', router: routerSouth.id, pkg: packages[2], pppoe: 'rizky.ramadhan@nf', status: 'ACTIVE' as const, day: 12 },
      { code: 'CUST-0009', name: 'CV Maju Bersama', wa: '081220010009', addr: 'Jl. Soekarno Hatta No. 512', odp: 'ODP-SLT-03', router: routerSouth.id, pkg: packages[3], pppoe: 'majubersama.biz@nf', status: 'ACTIVE' as const, day: 10 },
      { code: 'CUST-0010', name: 'Fajar Nugroho', wa: '081220010010', addr: 'Jl. Cibaduyut Raya No. 7', odp: 'ODP-SLT-04', router: routerSouth.id, pkg: packages[0], pppoe: 'fajar.nugroho@nf', status: 'ACTIVE' as const, day: 20 },
    ];

    const now = new Date();
    const curYear = now.getFullYear();
    const curMonth = now.getMonth() + 1;

    for (let i = 0; i < customerSeed.length; i++) {
      const c = customerSeed[i];
      const created = await prisma.customer.create({
        data: {
          customerCode: c.code,
          fullName: c.name,
          phoneWa: c.wa,
          address: c.addr,
          odpInfo: c.odp,
          routerId: c.router,
          packageId: c.pkg.id,
          pppoeUsername: c.pppoe,
          pppoePassword: `nf-${1000 + i}`,
          mikrotikSecretId: `*SIM${i + 1}`,
          billingDay: c.day,
          graceDays: 3,
          status: c.status,
          installedAt: new Date(curYear, curMonth - 4, 5),
        },
      });

      // Buat riwayat invoice 3 bulan terakhir (2 bulan lalu, bulan lalu, bulan ini)
      for (let offset = 2; offset >= 0; offset--) {
        const d = new Date(curYear, curMonth - 1 - offset, 1);
        const m = d.getMonth() + 1;
        const y = d.getFullYear();
        const subtotal = Number(c.pkg.price);
        const taxAmount = Math.round((subtotal * Number(c.pkg.taxPercent)) / 100);
        const totalAmount = subtotal + taxAmount;
        const periodStr = `${y}${String(m).padStart(2, '0')}`;
        const invoiceNo = `INV-${periodStr}-${c.code.replace('CUST-', '')}`;

        // Pelanggan ISOLATED menunggak bulan ini & bulan lalu; beberapa pelanggan ACTIVE belum bayar bulan ini
        const isCurrentMonth = offset === 0;
        const isUnpaid =
          (c.status === 'ISOLATED' && offset <= 1) ||
          (isCurrentMonth && (i === 3 || i === 9));
        const dueDate = new Date(y, m - 1, c.day, 23, 59, 59);
        const status = !isUnpaid ? 'PAID' : dueDate < now ? 'OVERDUE' : 'UNPAID';

        const inv = await prisma.invoice.create({
          data: {
            invoiceNo,
            customerId: created.id,
            periodMonth: m,
            periodYear: y,
            issueDate: new Date(y, m - 1, 1),
            dueDate,
            subtotal,
            discount: 0,
            taxAmount,
            totalAmount,
            paidAmount: status === 'PAID' ? totalAmount : 0,
            status,
            paymentToken: crypto.randomBytes(16).toString('hex'),
            notes: `Tagihan layanan ${c.pkg.name} (${c.pkg.bandwidthLabel})`,
          },
        });

        if (status === 'PAID') {
          const methods = ['CASH', 'PG_QRIS', 'PG_VA', 'BANK_TRANSFER'] as const;
          const method = methods[(i + offset) % methods.length];
          const paidDate = new Date(y, m - 1, Math.min(c.day, 5 + (i % 5)), 10, 30);
          await prisma.payment.create({
            data: {
              paymentNo: `PAY-${periodStr}-${String(i + 1).padStart(3, '0')}${offset}`,
              invoiceId: inv.id,
              amount: totalAmount,
              method,
              cashierId: method === 'CASH' || method === 'BANK_TRANSFER' ? (i % 2 === 0 ? cashier1.id : owner.id) : null,
              gatewayName: method.startsWith('PG_') ? 'TRIPAY' : null,
              gatewayRef: method.startsWith('PG_') ? `TRP-${periodStr}-${i}-${offset}` : null,
              paidAt: paidDate,
              notes: method.startsWith('PG_') ? 'Lunas otomatis via Payment Gateway' : 'Pembayaran kasir',
            },
          });
        }
      }
    }

    // 5. Pengeluaran Operasional 3 bulan terakhir (untuk Laporan Laba/Rugi)
    for (let offset = 2; offset >= 0; offset--) {
      const d = new Date(curYear, curMonth - 1 - offset, 1);
      const y = d.getFullYear();
      const m = d.getMonth();
      await prisma.expense.createMany({
        data: [
          {
            expenseDate: new Date(y, m, 2),
            category: 'BANDWIDTH',
            description: 'Sewa Bandwidth Upstream Dedicated 200 Mbps',
            amount: 850000,
            createdById: owner.id,
          },
          {
            expenseDate: new Date(y, m, 4),
            category: 'ELECTRICITY',
            description: 'Listrik POP Utara & Selatan + Backup UPS',
            amount: 275000,
            createdById: owner.id,
          },
          {
            expenseDate: new Date(y, m, 5),
            category: 'MAINTENANCE',
            description: 'Kabel dropcore, patchcord & perawatan ODP',
            amount: 180000 + offset * 40000,
            createdById: owner.id,
          },
        ],
      });
    }

    // 6. Log Sinkronisasi & WA awal
    await prisma.mikrotikSyncLog.create({
      data: {
        routerId: routerMain.id,
        action: 'TEST_CONNECTION',
        status: 'SUCCESS',
        payload: { version: '7.16.2 (stable)', boardName: 'RB5009UG+S+IN', uptime: '18d06h42m' },
      },
    });
  }

  console.log('✅ Seeding selesai!');
  console.log('   Owner Login : owner@nusantarafiber.id / admin123');
  console.log('   Kasir Login : kasir@nusantarafiber.id / kasir123');
}

main()
  .catch((e) => {
    console.error('❌ Seed error:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
