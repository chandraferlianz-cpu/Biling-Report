import { prisma } from '../lib/prisma';

/**
 * Membaca nominal harga (IDR) dari nama paket atau nama profile MikroTik.
 * Contoh:
 *  - "Paket 150K" / "150k" / "HOME-150K" -> 150000
 *  - "125.5K" / "125,5K"                 -> 125500
 *  - "Paket 175rb" / "175 ribu"          -> 175000
 *  - "Paket 1.5JT" / "1,5 Juta"          -> 1500000
 *  - "Paket Rp 150.000" / "150000"       -> 150000
 *  - "HOME-20M" / "ISOLIR"               -> null (tidak diubah)
 */
export function parsePriceFromPackageName(text: string | null | undefined): number | null {
  if (!text) return null;
  // Buang pola rate-limit MikroTik seperti "512k/512k" atau "10M/20M" agar tidak terbaca sebagai harga
  const s = text
    .replace(/\b\d+(?:[.,]\d+)?\s*[kmgt]?\s*\/\s*\d+(?:[.,]\d+)?\s*[kmgt]?\b/gi, ' ')
    .trim();
  if (!s) return null;

  // 0. Paket Gratis / Internal Admin -> Rp 0
  if (/^(?:paket\s*)?(?:gratis|free|admin|internal|komplimen)(?:\b|$)/i.test(s)) {
    return 0;
  }

  // 1. Pola Juta (1JT, 1.5JT, 1,5 Juta)
  const jtMatch = /(?:^|[^0-9])(\d+(?:[.,]\d+)?)\s*(?:jt|juta)(?![a-z0-9/])/i.exec(s);
  if (jtMatch) {
    const val = Number(jtMatch[1].replace(',', '.'));
    if (Number.isFinite(val) && val > 0) return Math.round(val * 1_000_000);
  }

  // 2. Pola K / Ribu (150K, 150k, 175rb, 175 ribu, 125.5K)
  const kMatch = /(?:^|[^0-9])(\d+(?:[.,]\d+)?)\s*(?:k|rb|ribu)(?![a-z0-9/])/i.exec(s);
  if (kMatch) {
    const val = Number(kMatch[1].replace(',', '.'));
    if (Number.isFinite(val) && val >= 10) return Math.round(val * 1_000);
  }

  // 3. Pola ribuan bertitik (Rp 150.000, 150.000, 1.250.000)
  const dotThousands = /(?:rp\.?\s*)?(\d{1,3}(?:\.\d{3})+)(?![0-9a-z])/i.exec(s);
  if (dotThousands) {
    const val = Number(dotThousands[1].replace(/\./g, ''));
    if (Number.isFinite(val) && val >= 10_000) return val;
  }

  // 4. Pola angka penuh 5-8 digit (150000, Rp150000)
  const plainDigits = /(?:rp\.?\s*)?(\d{5,8})(?![0-9a-z])/i.exec(s);
  if (plainDigits) {
    const val = Number(plainDigits[1]);
    if (Number.isFinite(val) && val >= 10_000) return val;
  }

  return null;
}

export async function syncPackagePricesFromNames(options?: {
  updateUnpaidInvoices?: boolean;
}) {
  const updateUnpaidInvoices = options?.updateUnpaidInvoices ?? true;
  const packages = await prisma.package.findMany({ orderBy: { name: 'asc' } });

  const updatedPackages: Array<{
    id: string;
    code: string;
    name: string;
    mikrotikProfile: string;
    oldPrice: number;
    newPrice: number;
  }> = [];
  const unchangedPackages: Array<{ name: string; price: number; detected: number | null }> = [];

  for (const pkg of packages) {
    const detected =
      parsePriceFromPackageName(pkg.mikrotikProfile) ??
      parsePriceFromPackageName(pkg.name) ??
      parsePriceFromPackageName(pkg.code);

    const oldPrice = Number(pkg.price);
    if (detected !== null && detected !== oldPrice) {
      await prisma.package.update({
        where: { id: pkg.id },
        data: { price: detected },
      });
      updatedPackages.push({
        id: pkg.id,
        code: pkg.code,
        name: pkg.name,
        mikrotikProfile: pkg.mikrotikProfile,
        oldPrice,
        newPrice: detected,
      });
    } else {
      unchangedPackages.push({ name: pkg.name, price: oldPrice, detected });
    }
  }

  // Sesuaikan juga invoice UNPAID / OVERDUE (yang belum ada pembayaran masuk) agar nominalnya tepat sesuai harga paket penuh
  let updatedInvoicesCount = 0;
  let voidedFreeInvoicesCount = 0;
  if (updateUnpaidInvoices) {
    const unpaidInvoices = await prisma.invoice.findMany({
      where: {
        status: { in: ['UNPAID', 'OVERDUE'] },
        paidAmount: 0,
      },
      include: {
        customer: {
          include: { package: true },
        },
      },
    });

    for (const inv of unpaidInvoices) {
      const pkg = inv.customer.package;
      const subtotal = Number(pkg.price);

      // Jika pelanggan sekarang memakai paket GRATIS / ADMIN (Rp 0), batalkan (VOID) tagihan belum lunas agar tidak terisolir
      if (subtotal <= 0) {
        await prisma.invoice.update({
          where: { id: inv.id },
          data: {
            subtotal: 0,
            taxAmount: 0,
            totalAmount: 0,
            status: 'VOID',
            notes: `Dibatalkan otomatis — paket ${pkg.name} (Rp 0)`,
          },
        });
        voidedFreeInvoicesCount += 1;
        continue;
      }

      const taxAmount = Math.round((subtotal * Number(pkg.taxPercent)) / 100);
      const discount = Number(inv.discount);
      const totalAmount = Math.max(0, subtotal + taxAmount - discount);

      if (
        Number(inv.subtotal) !== subtotal ||
        Number(inv.taxAmount) !== taxAmount ||
        Number(inv.totalAmount) !== totalAmount
      ) {
        await prisma.invoice.update({
          where: { id: inv.id },
          data: {
            subtotal,
            taxAmount,
            totalAmount,
            notes: `Tagihan layanan ${pkg.name} (${pkg.bandwidthLabel})`,
          },
        });
        updatedInvoicesCount += 1;
      }
    }
  }

  return {
    totalPackages: packages.length,
    updatedPackagesCount: updatedPackages.length,
    updatedPackages,
    unchangedPackages,
    updatedInvoicesCount,
    voidedFreeInvoicesCount,
  };
}
