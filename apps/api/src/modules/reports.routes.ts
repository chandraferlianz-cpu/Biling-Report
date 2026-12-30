import { Router } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';
import { requireAuth } from '../lib/auth';
import { createMikrotikAdapter } from '../integrations/mikrotik';
import { formatRupiah } from '../integrations/whatsapp';
import { getUserCustomerScope } from '../lib/customer-scope';

const router = Router();
router.use(requireAuth);

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function parseDateRange(query: Record<string, unknown>) {
  const now = new Date();
  const year = query.year ? Number(query.year) : now.getFullYear();
  const month = query.month ? Number(query.month) : now.getMonth() + 1;
  const start = query.startDate
    ? new Date(String(query.startDate))
    : new Date(year, month - 1, 1);
  const end = query.endDate
    ? new Date(`${String(query.endDate)}T23:59:59.999Z`)
    : new Date(year, month, 0, 23, 59, 59, 999);
  return { start, end, month, year };
}

// 1. Dashboard KPI Utama
router.get('/dashboard', async (req, res, next) => {
  try {
    const scope = await getUserCustomerScope(req.user?.userId);
    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();
    const startOfMonth = new Date(year, month - 1, 1);
    const endOfMonth = new Date(year, month, 0, 23, 59, 59, 999);

    const customerWhere = scope.restricted ? { id: { in: scope.customerIds ?? [] } } : {};
    const invoiceCustomerWhere = scope.restricted
      ? { customerId: { in: scope.customerIds ?? [] } }
      : {};
    const paymentScopeWhere = scope.restricted
      ? {
          OR: [
            { cashierId: req.user?.userId },
            { invoice: { customerId: { in: scope.customerIds ?? [] } } },
          ],
        }
      : {};

    const [
      customerStats,
      currentMonthInvoices,
      currentMonthPayments,
      currentMonthExpenses,
      unpaidInvoices,
      routers,
      recentPayments,
      failedSyncCount,
      scopedUsernames,
    ] = await Promise.all([
      prisma.customer.groupBy({
        by: ['status'],
        where: customerWhere,
        _count: { id: true },
      }),
      prisma.invoice.findMany({
        where: { periodMonth: month, periodYear: year, ...invoiceCustomerWhere },
        select: { totalAmount: true, paidAmount: true, status: true },
      }),
      prisma.payment.aggregate({
        where: { paidAt: { gte: startOfMonth, lte: endOfMonth }, ...paymentScopeWhere },
        _sum: { amount: true },
        _count: { id: true },
      }),
      scope.restricted
        ? Promise.resolve({ _sum: { amount: 0 } })
        : prisma.expense.aggregate({
            where: { expenseDate: { gte: startOfMonth, lte: endOfMonth } },
            _sum: { amount: true },
          }),
      prisma.invoice.findMany({
        where: { status: { in: ['UNPAID', 'PARTIAL', 'OVERDUE'] }, ...invoiceCustomerWhere },
        select: { totalAmount: true, paidAmount: true },
      }),
      prisma.router.findMany({
        where: { isActive: true },
        include: {
          customers: {
            where: {
              ...customerWhere,
              status: { not: 'TERMINATED' },
            },
            select: {
              id: true,
              customerCode: true,
              fullName: true,
              pppoeUsername: true,
              status: true,
              phoneWa: true,
              address: true,
            },
            orderBy: { pppoeUsername: 'asc' },
          },
        },
      }),
      prisma.payment.findMany({
        where: paymentScopeWhere,
        take: 6,
        orderBy: { paidAt: 'desc' },
        include: {
          invoice: {
            select: {
              invoiceNo: true,
              customer: { select: { fullName: true, customerCode: true } },
            },
          },
        },
      }),
      scope.restricted
        ? Promise.resolve(0)
        : prisma.mikrotikSyncLog.count({ where: { status: 'FAILED' } }),
      scope.restricted
        ? prisma.customer.findMany({
            where: customerWhere,
            select: { routerId: true, pppoeUsername: true },
          })
        : Promise.resolve([]),
    ]);

    const allowedKeys = new Set(
      scopedUsernames.map((u) => `${u.routerId}:${u.pppoeUsername.toLowerCase()}`),
    );

    // Hitung sesi online & daftar pelanggan offline PPPoE dari router aktif
    let totalOnlineSessions = 0;
    const routerSummaries = await Promise.all(
      routers.map(async (r) => {
        try {
          const adapter = createMikrotikAdapter(r);
          const active = await adapter.listActiveSessions();
          const filteredActive = scope.restricted
            ? active.filter((s) => allowedKeys.has(`${r.id}:${(s.name || '').toLowerCase()}`))
            : active;
          const onlineSet = new Set(
            filteredActive.map((s) => (s.name || '').trim().toLowerCase()).filter(Boolean),
          );
          const offlineCustomers = r.customers.filter(
            (c) => !onlineSet.has(c.pppoeUsername.trim().toLowerCase()),
          );
          totalOnlineSessions += filteredActive.length;
          return {
            id: r.id,
            name: r.name,
            areaPop: r.areaPop,
            protocol: r.protocol,
            status: 'ONLINE',
            rosVersion: r.rosVersion || '7.x',
            totalCustomers: r.customers.length,
            onlineCount: filteredActive.length,
            offlineCount: offlineCustomers.length,
            offlineCustomers,
          };
        } catch {
          return {
            id: r.id,
            name: r.name,
            areaPop: r.areaPop,
            protocol: r.protocol,
            status: 'OFFLINE',
            rosVersion: r.rosVersion || '-',
            totalCustomers: r.customers.length,
            onlineCount: 0,
            offlineCount: r.customers.length,
            offlineCustomers: r.customers,
          };
        }
      }),
    );

    // Trend 6 bulan terakhir (Pendapatan vs Pengeluaran)
    const monthlyTrend: Array<{ label: string; revenue: number; expense: number; profit: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(year, month - 1 - i, 1);
      const mStart = new Date(d.getFullYear(), d.getMonth(), 1);
      const mEnd = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
      const [rev, exp] = await Promise.all([
        prisma.payment.aggregate({
          where: { paidAt: { gte: mStart, lte: mEnd }, ...paymentScopeWhere },
          _sum: { amount: true },
        }),
        scope.restricted
          ? Promise.resolve({ _sum: { amount: 0 } })
          : prisma.expense.aggregate({
              where: { expenseDate: { gte: mStart, lte: mEnd } },
              _sum: { amount: true },
            }),
      ]);
      const revenue = Number(rev._sum.amount ?? 0);
      const expense = Number(exp._sum.amount ?? 0);
      monthlyTrend.push({
        label: `${MONTH_SHORT[d.getMonth()]} ${d.getFullYear()}`,
        revenue,
        expense,
        profit: revenue - expense,
      });
    }

    const statusMap = Object.fromEntries(customerStats.map((s) => [s.status, s._count.id]));
    const totalBilledMonth = currentMonthInvoices.reduce((s, inv) => s + Number(inv.totalAmount), 0);
    const totalPaidMonth = currentMonthInvoices.reduce((s, inv) => s + Number(inv.paidAmount), 0);
    const collectionRate = totalBilledMonth > 0 ? Math.round((totalPaidMonth / totalBilledMonth) * 100) : 0;
    const totalArrears = unpaidInvoices.reduce(
      (s, inv) => s + Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount)),
      0,
    );
    const monthlyRevenue = Number(currentMonthPayments._sum.amount ?? 0);
    const monthlyExpense = Number(currentMonthExpenses._sum.amount ?? 0);

    res.json({
      period: { month, year },
      scope: {
        restricted: scope.restricted,
        assignedCustomerCount: scope.customerIds?.length ?? null,
      },
      kpi: {
        totalCustomers:
          (statusMap.ACTIVE ?? 0) + (statusMap.ISOLATED ?? 0) + (statusMap.SUSPENDED ?? 0),
        activeCustomers: statusMap.ACTIVE ?? 0,
        isolatedCustomers: statusMap.ISOLATED ?? 0,
        onlinePppoe: totalOnlineSessions,
        monthlyRevenue,
        monthlyExpense,
        netProfit: monthlyRevenue - monthlyExpense,
        totalBilledMonth,
        collectionRate,
        totalArrears,
        unpaidInvoiceCount: unpaidInvoices.length,
        failedSyncCount,
      },
      routers: routerSummaries,
      monthlyTrend,
      recentPayments,
    });
  } catch (err) {
    next(err);
  }
});

// 2. Laporan Pendapatan (Revenue)
router.get('/revenue', async (req, res, next) => {
  try {
    const scope = await getUserCustomerScope(req.user?.userId);
    const { start, end } = parseDateRange(req.query as Record<string, unknown>);
    const method = typeof req.query.method === 'string' && req.query.method !== 'ALL' ? req.query.method : undefined;
    const routerId = typeof req.query.routerId === 'string' && req.query.routerId !== 'ALL' ? req.query.routerId : undefined;

    const payments = await prisma.payment.findMany({
      where: {
        paidAt: { gte: start, lte: end },
        ...(method ? { method: method as never } : {}),
        ...(routerId ? { invoice: { customer: { routerId } } } : {}),
        ...(scope.restricted
          ? {
              OR: [
                { cashierId: req.user?.userId },
                { invoice: { customerId: { in: scope.customerIds ?? [] } } },
              ],
            }
          : {}),
      },
      include: {
        cashier: { select: { name: true } },
        invoice: {
          include: {
            customer: {
              include: {
                package: { select: { name: true, bandwidthLabel: true } },
                router: { select: { name: true, areaPop: true } },
              },
            },
          },
        },
      },
      orderBy: { paidAt: 'desc' },
    });

    const totalRevenue = payments.reduce((sum, p) => sum + Number(p.amount), 0);
    const byMethod: Record<string, { count: number; total: number }> = {};
    const byPackage: Record<string, { count: number; total: number }> = {};
    const byRouter: Record<string, { count: number; total: number }> = {};

    for (const p of payments) {
      const amt = Number(p.amount);
      byMethod[p.method] = {
        count: (byMethod[p.method]?.count ?? 0) + 1,
        total: (byMethod[p.method]?.total ?? 0) + amt,
      };
      const pkgName = p.invoice.customer.package.name;
      byPackage[pkgName] = {
        count: (byPackage[pkgName]?.count ?? 0) + 1,
        total: (byPackage[pkgName]?.total ?? 0) + amt,
      };
      const routerName = `${p.invoice.customer.router.name} (${p.invoice.customer.router.areaPop})`;
      byRouter[routerName] = {
        count: (byRouter[routerName]?.count ?? 0) + 1,
        total: (byRouter[routerName]?.total ?? 0) + amt,
      };
    }

    res.json({
      range: { start, end },
      summary: { totalRevenue, transactionCount: payments.length },
      byMethod,
      byPackage,
      byRouter,
      transactions: payments,
    });
  } catch (err) {
    next(err);
  }
});

// Helper 3: Rekap Pendapatan & Collect per User / Kasir / Kolektor
async function buildCashierReconciliationData(params: {
  start: Date;
  end: Date;
  month: number;
  year: number;
  requesterId?: string;
  isAdminOrOwner: boolean;
  isRestricted: boolean;
}) {
  const { start, end, month, year, requesterId, isAdminOrOwner, isRestricted } = params;
  const restrictToSelf = !isAdminOrOwner && isRestricted;

  const [allPayments, staffUsers] = await Promise.all([
    prisma.payment.findMany({
      where: {
        paidAt: { gte: start, lte: end },
        ...(restrictToSelf ? { cashierId: requesterId } : {}),
      },
      include: {
        cashier: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            isActive: true,
            restrictToAssignedCustomers: true,
          },
        },
        invoice: {
          select: {
            customerId: true,
          },
        },
      },
    }),
    prisma.user.findMany({
      where: restrictToSelf
        ? { id: requesterId }
        : {
            OR: [
              { role: { in: ['OWNER', 'ADMIN', 'CASHIER'] } },
              { restrictToAssignedCustomers: true },
              { assignedCustomers: { some: {} } },
              { payments: { some: { paidAt: { gte: start, lte: end } } } },
            ],
          },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        restrictToAssignedCustomers: true,
        assignedCustomers: {
          include: {
            customer: {
              select: {
                id: true,
                status: true,
                package: { select: { price: true } },
                invoices: {
                  where: { periodMonth: month, periodYear: year },
                  select: {
                    id: true,
                    totalAmount: true,
                    paidAmount: true,
                    status: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: [{ restrictToAssignedCustomers: 'desc' }, { name: 'asc' }],
    }),
  ]);

  type CashierEntry = {
    userId: string | null;
    cashierName: string;
    email: string | null;
    role: string;
    isActive: boolean;
    restrictToAssignedCustomers: boolean;
    assignedCustomerCount: number;
    assignedTargetTotal: number;
    assignedPaidCount: number;
    assignedUnpaidCount: number;
    assignedPaidTotal: number;
    assignedUnpaidTotal: number;
    collectionRate: number;
    collectedClientCount: number;
    cashTotal: number;
    transferTotal: number;
    txCount: number;
    grandTotal: number;
  };

  const map = new Map<string, CashierEntry>();
  const collectedCustomerSets = new Map<string, Set<string>>();

  for (const u of staffUsers) {
    let assignedTargetTotal = 0;
    let assignedPaidCount = 0;
    let assignedUnpaidCount = 0;
    let assignedPaidTotal = 0;
    let assignedUnpaidTotal = 0;

    for (const rel of u.assignedCustomers) {
      const cust = rel.customer;
      const inv = cust.invoices[0];
      const pkgPrice = Number(cust.package.price);
      if (cust.status === 'TERMINATED' && !inv) continue;

      if (inv) {
        if (inv.status === 'VOID') continue;
        const total = Number(inv.totalAmount);
        const paid = Number(inv.paidAmount);
        const remaining = Math.max(0, total - paid);
        assignedTargetTotal += total;
        assignedPaidTotal += paid;
        assignedUnpaidTotal += remaining;
        if (inv.status === 'PAID' || remaining <= 0) {
          assignedPaidCount += 1;
        } else {
          assignedUnpaidCount += 1;
        }
      } else if (pkgPrice > 0) {
        assignedTargetTotal += pkgPrice;
        assignedUnpaidTotal += pkgPrice;
        assignedUnpaidCount += 1;
      }
    }

    const collectionRate =
      assignedTargetTotal > 0
        ? Math.round((assignedPaidTotal / assignedTargetTotal) * 100)
        : 0;

    map.set(u.id, {
      userId: u.id,
      cashierName: u.name,
      email: u.email,
      role: u.role,
      isActive: u.isActive,
      restrictToAssignedCustomers: u.restrictToAssignedCustomers,
      assignedCustomerCount: u.assignedCustomers.length,
      assignedTargetTotal,
      assignedPaidCount,
      assignedUnpaidCount,
      assignedPaidTotal,
      assignedUnpaidTotal,
      collectionRate,
      collectedClientCount: 0,
      cashTotal: 0,
      transferTotal: 0,
      txCount: 0,
      grandTotal: 0,
    });
    collectedCustomerSets.set(u.id, new Set());
  }

  let totalRevenueAll = 0;
  let totalCash = 0;
  let totalTransfer = 0;
  let totalOnlineGateway = 0;
  const allCollectedCustomers = new Set<string>();

  for (const p of allPayments) {
    const amt = Number(p.amount);
    totalRevenueAll += amt;
    if (p.invoice.customerId) {
      allCollectedCustomers.add(p.invoice.customerId);
    }

    const isManual = p.method === 'CASH' || p.method === 'BANK_TRANSFER';
    if (!isManual) {
      totalOnlineGateway += amt;
      if (!p.cashier?.id) continue;
    } else if (p.method === 'CASH') {
      totalCash += amt;
    } else {
      totalTransfer += amt;
    }

    const key = p.cashier?.id ?? 'system';
    const entry = map.get(key) ?? {
      userId: p.cashier?.id ?? null,
      cashierName: p.cashier?.name ?? 'Otomatis / Sistem',
      email: p.cashier?.email ?? null,
      role: p.cashier?.role ?? 'SYSTEM',
      isActive: p.cashier?.isActive ?? true,
      restrictToAssignedCustomers: p.cashier?.restrictToAssignedCustomers ?? false,
      assignedCustomerCount: 0,
      assignedTargetTotal: 0,
      assignedPaidCount: 0,
      assignedUnpaidCount: 0,
      assignedPaidTotal: 0,
      assignedUnpaidTotal: 0,
      collectionRate: 0,
      collectedClientCount: 0,
      cashTotal: 0,
      transferTotal: 0,
      txCount: 0,
      grandTotal: 0,
    };

    if (p.method === 'CASH') entry.cashTotal += amt;
    else entry.transferTotal += amt;
    entry.txCount += 1;
    entry.grandTotal += amt;

    const custSet = collectedCustomerSets.get(key) ?? new Set<string>();
    if (p.invoice.customerId) custSet.add(p.invoice.customerId);
    collectedCustomerSets.set(key, custSet);
    entry.collectedClientCount = custSet.size;

    map.set(key, entry);
  }

  const cashiers = Array.from(map.values()).sort((a, b) => {
    if (b.grandTotal !== a.grandTotal) return b.grandTotal - a.grandTotal;
    if (b.assignedCustomerCount !== a.assignedCustomerCount) {
      return b.assignedCustomerCount - a.assignedCustomerCount;
    }
    return a.cashierName.localeCompare(b.cashierName);
  });

  return {
    period: { month, year },
    range: { start, end },
    ownerSummary: {
      totalRevenueAll,
      totalCash,
      totalTransfer,
      totalOnlineGateway,
      totalCollectedClients: allCollectedCustomers.size,
      totalTransactions: allPayments.length,
      staffCount: cashiers.filter((c) => c.userId !== null).length,
    },
    cashiers,
  };
}

// Helper 3b: Detail Laporan Bulanan Khusus 1 User / Kolektor
async function buildCollectorDetailData(params: {
  targetUserId: string;
  start: Date;
  end: Date;
  month: number;
  year: number;
}) {
  const { targetUserId, start, end, month, year } = params;

  const [targetUser, assignedRows, paymentsReceived] = await Promise.all([
    prisma.user.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        restrictToAssignedCustomers: true,
      },
    }),
    prisma.userCustomerAccess.findMany({
      where: { userId: targetUserId },
      include: {
        customer: {
          select: {
            id: true,
            customerCode: true,
            fullName: true,
            phoneWa: true,
            pppoeUsername: true,
            status: true,
            router: { select: { name: true, areaPop: true } },
            package: { select: { name: true, price: true } },
            invoices: {
              where: { periodMonth: month, periodYear: year },
              include: {
                payments: {
                  orderBy: { paidAt: 'desc' },
                  include: { cashier: { select: { name: true } } },
                },
              },
            },
          },
        },
      },
      orderBy: { customer: { fullName: 'asc' } },
    }),
    prisma.payment.findMany({
      where: {
        cashierId: targetUserId,
        paidAt: { gte: start, lte: end },
      },
      include: {
        invoice: {
          select: {
            invoiceNo: true,
            periodMonth: true,
            periodYear: true,
            customerId: true,
            customer: {
              select: {
                customerCode: true,
                fullName: true,
                pppoeUsername: true,
                package: { select: { name: true } },
              },
            },
          },
        },
      },
      orderBy: { paidAt: 'desc' },
    }),
  ]);

  if (!targetUser) {
    return null;
  }

  let assignedTargetTotal = 0;
  let assignedPaidCount = 0;
  let assignedUnpaidCount = 0;
  let assignedPaidTotal = 0;
  let assignedUnpaidTotal = 0;

  const assignedClients = assignedRows.map((rel) => {
    const c = rel.customer;
    const inv = c.invoices[0];
    const pkgPrice = Number(c.package.price);
    const totalAmount = inv ? Number(inv.totalAmount) : pkgPrice;
    const paidAmount = inv ? Number(inv.paidAmount) : 0;
    const remaining = Math.max(0, totalAmount - paidAmount);
    const invoiceStatus = inv ? inv.status : pkgPrice <= 0 ? 'GRATIS' : 'BELUM_TERBIT';

    if (c.status !== 'TERMINATED' || inv) {
      if (invoiceStatus !== 'VOID' && invoiceStatus !== 'GRATIS') {
        assignedTargetTotal += totalAmount;
        assignedPaidTotal += paidAmount;
        assignedUnpaidTotal += remaining;
        if (invoiceStatus === 'PAID' || remaining <= 0) {
          assignedPaidCount += 1;
        } else {
          assignedUnpaidCount += 1;
        }
      }
    }

    const lastPayment = inv?.payments[0];
    return {
      customerId: c.id,
      customerCode: c.customerCode,
      fullName: c.fullName,
      phoneWa: c.phoneWa,
      pppoeUsername: c.pppoeUsername,
      customerStatus: c.status,
      routerName: c.router.name,
      packageName: c.package.name,
      packagePrice: pkgPrice,
      invoiceId: inv?.id ?? null,
      invoiceNo: inv?.invoiceNo ?? null,
      invoiceStatus,
      totalAmount,
      paidAmount,
      remaining,
      paidAt: lastPayment?.paidAt ?? null,
      approvedBy: lastPayment?.cashier?.name ?? (lastPayment?.gatewayName || null),
    };
  });

  let cashTotal = 0;
  let transferTotal = 0;
  const collectedCustomerIds = new Set<string>();
  for (const p of paymentsReceived) {
    const amt = Number(p.amount);
    if (p.method === 'CASH') cashTotal += amt;
    else transferTotal += amt;
    if (p.invoice.customerId) collectedCustomerIds.add(p.invoice.customerId);
  }

  return {
    user: targetUser,
    period: { month, year },
    summary: {
      assignedCustomerCount: assignedClients.length,
      assignedTargetTotal,
      assignedPaidCount,
      assignedUnpaidCount,
      assignedPaidTotal,
      assignedUnpaidTotal,
      collectionRate:
        assignedTargetTotal > 0
          ? Math.round((assignedPaidTotal / assignedTargetTotal) * 100)
          : 0,
      collectedClientCount: collectedCustomerIds.size,
      cashTotal,
      transferTotal,
      txCount: paymentsReceived.length,
      grandTotal: cashTotal + transferTotal,
    },
    assignedClients,
    paymentsReceived: paymentsReceived.map((p) => ({
      id: p.id,
      paymentNo: p.paymentNo,
      paidAt: p.paidAt,
      method: p.method,
      amount: Number(p.amount),
      notes: p.notes,
      invoiceNo: p.invoice.invoiceNo,
      period: `${MONTH_SHORT[p.invoice.periodMonth - 1]} ${p.invoice.periodYear}`,
      customerCode: p.invoice.customer.customerCode,
      customerName: p.invoice.customer.fullName,
      pppoeUsername: p.invoice.customer.pppoeUsername,
      packageName: p.invoice.customer.package.name,
    })),
  };
}

// 3. Laporan Rekonsiliasi & Tanggung Jawab Bulanan per Akun Kasir / Kolektor
router.get('/cashier-reconciliation', async (req, res, next) => {
  try {
    const scope = await getUserCustomerScope(req.user?.userId);
    const { start, end, month, year } = parseDateRange(req.query as Record<string, unknown>);
    const isAdminOrOwner = req.user?.role === 'OWNER' || req.user?.role === 'ADMIN';

    const data = await buildCashierReconciliationData({
      start,
      end,
      month,
      year,
      requesterId: req.user?.userId,
      isAdminOrOwner,
      isRestricted: scope.restricted,
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// 3b. Detail Tanggung Jawab Klien & Setoran Bulanan untuk 1 Akun Kasir / Kolektor
router.get('/collectors/:userId', async (req, res, next) => {
  try {
    const targetUserId = String(req.params.userId);
    const isAdminOrOwner = req.user?.role === 'OWNER' || req.user?.role === 'ADMIN';
    if (!isAdminOrOwner && req.user?.userId !== targetUserId) {
      res.status(403).json({ error: 'Anda hanya dapat melihat laporan milik akun Anda sendiri' });
      return;
    }

    const { start, end, month, year } = parseDateRange(req.query as Record<string, unknown>);
    const detail = await buildCollectorDetailData({ targetUserId, start, end, month, year });

    if (!detail) {
      res.status(404).json({ error: 'Akun user tidak ditemukan' });
      return;
    }

    res.json(detail);
  } catch (err) {
    next(err);
  }
});

// 4. Laporan Tunggakan / Aging Piutang
router.get('/arrears', async (req, res, next) => {
  try {
    const scope = await getUserCustomerScope(req.user?.userId);
    const now = new Date();
    const invoices = await prisma.invoice.findMany({
      where: {
        status: { in: ['UNPAID', 'PARTIAL', 'OVERDUE'] },
        ...(scope.restricted ? { customerId: { in: scope.customerIds ?? [] } } : {}),
      },
      include: {
        customer: {
          include: {
            package: { select: { name: true, bandwidthLabel: true } },
            router: { select: { name: true, areaPop: true } },
          },
        },
      },
      orderBy: { dueDate: 'asc' },
    });

    const buckets = {
      notDueYet: { count: 0, total: 0 },
      days1to7: { count: 0, total: 0 },
      days8to30: { count: 0, total: 0 },
      over30Days: { count: 0, total: 0 },
    };

    const items = invoices.map((inv) => {
      const remaining = Math.max(0, Number(inv.totalAmount) - Number(inv.paidAmount));
      const daysOverdue = Math.floor((now.getTime() - inv.dueDate.getTime()) / 86400000);
      let bucket = 'Belum Jatuh Tempo';
      if (daysOverdue <= 0) {
        buckets.notDueYet.count += 1;
        buckets.notDueYet.total += remaining;
      } else if (daysOverdue <= 7) {
        bucket = '1 - 7 Hari';
        buckets.days1to7.count += 1;
        buckets.days1to7.total += remaining;
      } else if (daysOverdue <= 30) {
        bucket = '8 - 30 Hari';
        buckets.days8to30.count += 1;
        buckets.days8to30.total += remaining;
      } else {
        bucket = '> 30 Hari';
        buckets.over30Days.count += 1;
        buckets.over30Days.total += remaining;
      }

      return {
        id: inv.id,
        invoiceNo: inv.invoiceNo,
        period: `${MONTH_SHORT[inv.periodMonth - 1]} ${inv.periodYear}`,
        dueDate: inv.dueDate,
        daysOverdue: Math.max(0, daysOverdue),
        bucket,
        remaining,
        status: inv.status,
        paymentToken: inv.paymentToken,
        customer: inv.customer,
      };
    });

    res.json({
      totalArrears: items.reduce((s, i) => s + i.remaining, 0),
      totalInvoices: items.length,
      buckets,
      items,
    });
  } catch (err) {
    next(err);
  }
});

// 5. Laporan Laba/Rugi & Arus Kas (Profit & Loss)
router.get('/profit-loss', async (req, res, next) => {
  try {
    const { start, end } = parseDateRange(req.query as Record<string, unknown>);
    const [payments, expenses] = await Promise.all([
      prisma.payment.findMany({ where: { paidAt: { gte: start, lte: end } } }),
      prisma.expense.findMany({
        where: { expenseDate: { gte: start, lte: end } },
        orderBy: { expenseDate: 'desc' },
      }),
    ]);

    const totalRevenue = payments.reduce((s, p) => s + Number(p.amount), 0);
    const totalExpense = expenses.reduce((s, e) => s + Number(e.amount), 0);
    const netProfit = totalRevenue - totalExpense;
    const profitMargin = totalRevenue > 0 ? Math.round((netProfit / totalRevenue) * 100) : 0;

    const expenseByCategory: Record<string, number> = {};
    for (const e of expenses) {
      expenseByCategory[e.category] = (expenseByCategory[e.category] ?? 0) + Number(e.amount);
    }

    res.json({
      range: { start, end },
      totalRevenue,
      totalExpense,
      netProfit,
      profitMargin,
      expenseByCategory,
      expenses,
    });
  } catch (err) {
    next(err);
  }
});

function slugifyFilePart(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'user'
  );
}

// 6. Export Excel (.xlsx) — Per User (?userId= atau akun terbatas) & Rekap Lengkap Owner
router.get('/export/excel', async (req, res, next) => {
  try {
    const { start, end, month, year } = parseDateRange(req.query as Record<string, unknown>);
    const isAdminOrOwner = req.user?.role === 'OWNER' || req.user?.role === 'ADMIN';
    const requestedUserId =
      typeof req.query.userId === 'string' && req.query.userId.trim() && req.query.userId !== 'ALL'
        ? req.query.userId.trim()
        : null;

    // Non-Owner/Admin dikunci hanya bisa export laporan milik akun sendiri
    const targetUserId = !isAdminOrOwner ? req.user?.userId || null : requestedUserId;

    const wb = new ExcelJS.Workbook();
    wb.creator = env.ISP_NAME;
    wb.created = new Date();

    if (targetUserId) {
      const detail = await buildCollectorDetailData({ targetUserId, start, end, month, year });
      if (!detail) {
        res.status(404).json({ error: 'Akun user tidak ditemukan' });
        return;
      }

      // Sheet 1: Ringkasan User
      const sSummary = wb.addWorksheet('Ringkasan User');
      sSummary.columns = [
        { header: 'Metrik', key: 'metric', width: 34 },
        { header: 'Nilai', key: 'value', width: 28 },
      ];
      sSummary.addRows([
        { metric: 'Nama ISP', value: env.ISP_NAME },
        { metric: 'Nama User / Kolektor', value: detail.user.name },
        { metric: 'Role', value: detail.user.role },
        { metric: 'Periode Laporan', value: `${MONTH_SHORT[month - 1]} ${year}` },
        { metric: 'Jumlah Klien Sudah Di-collect', value: detail.summary.collectedClientCount },
        { metric: 'Jumlah Transaksi Di-approve', value: detail.summary.txCount },
        { metric: 'Total Setoran Tunai (IDR)', value: detail.summary.cashTotal },
        { metric: 'Total Setoran Transfer (IDR)', value: detail.summary.transferTotal },
        { metric: 'Total Setoran Masuk (IDR)', value: detail.summary.grandTotal },
        { metric: 'Total Klien Tanggung Jawab', value: detail.summary.assignedCustomerCount },
        { metric: 'Klien Binaan Lunas', value: detail.summary.assignedPaidCount },
        { metric: 'Klien Binaan Belum Bayar', value: detail.summary.assignedUnpaidCount },
        { metric: 'Sisa Tagihan Belum Tertagih (IDR)', value: detail.summary.assignedUnpaidTotal },
      ]);
      sSummary.getRow(1).font = { bold: true };

      // Sheet 2: Detail Klien Sudah Di-collect
      const sCollected = wb.addWorksheet('Klien Sudah Di-collect');
      sCollected.columns = [
        { header: 'No', key: 'no', width: 6 },
        { header: 'Tanggal Bayar', key: 'paidAt', width: 18 },
        { header: 'No. Pembayaran', key: 'paymentNo', width: 22 },
        { header: 'No. Invoice', key: 'invoiceNo', width: 22 },
        { header: 'Nama Klien', key: 'customerName', width: 24 },
        { header: 'PPPoE', key: 'pppoeUsername', width: 22 },
        { header: 'Paket', key: 'packageName', width: 16 },
        { header: 'Periode', key: 'period', width: 14 },
        { header: 'Metode', key: 'method', width: 16 },
        { header: 'Nominal (IDR)', key: 'amount', width: 18 },
        { header: 'Catatan', key: 'notes', width: 26 },
      ];
      detail.paymentsReceived.forEach((p, idx) => {
        sCollected.addRow({
          no: idx + 1,
          paidAt: new Date(p.paidAt).toISOString().slice(0, 16).replace('T', ' '),
          paymentNo: p.paymentNo,
          invoiceNo: p.invoiceNo,
          customerName: p.customerName,
          pppoeUsername: p.pppoeUsername,
          packageName: p.packageName,
          period: p.period,
          method: p.method,
          amount: p.amount,
          notes: p.notes || '',
        });
      });
      sCollected.getRow(1).font = { bold: true };

      // Sheet 3: Daftar Klien Tanggung Jawab (jika ada)
      if (detail.assignedClients.length > 0) {
        const sClients = wb.addWorksheet('Klien Tanggung Jawab');
        sClients.columns = [
          { header: 'No', key: 'no', width: 6 },
          { header: 'Kode', key: 'code', width: 14 },
          { header: 'Nama Klien', key: 'name', width: 24 },
          { header: 'PPPoE', key: 'pppoe', width: 22 },
          { header: 'No. WA', key: 'wa', width: 16 },
          { header: 'Router', key: 'router', width: 20 },
          { header: 'Paket', key: 'pkg', width: 14 },
          { header: 'Status Bulan Ini', key: 'status', width: 16 },
          { header: 'Tagihan (IDR)', key: 'total', width: 16 },
          { header: 'Terbayar (IDR)', key: 'paid', width: 16 },
          { header: 'Sisa (IDR)', key: 'remaining', width: 16 },
          { header: 'Di-approve Oleh', key: 'approvedBy', width: 18 },
        ];
        detail.assignedClients.forEach((c, idx) => {
          sClients.addRow({
            no: idx + 1,
            code: c.customerCode,
            name: c.fullName,
            pppoe: c.pppoeUsername,
            wa: c.phoneWa,
            router: c.routerName,
            pkg: c.packageName,
            status: c.invoiceStatus,
            total: c.totalAmount,
            paid: c.paidAmount,
            remaining: c.remaining,
            approvedBy: c.approvedBy || '-',
          });
        });
        sClients.getRow(1).font = { bold: true };
      }

      const userSlug = slugifyFilePart(detail.user.name);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="laporan-user-${userSlug}-${year}-${String(month).padStart(2, '0')}.xlsx"`,
      );
      await wb.xlsx.write(res);
      res.end();
      return;
    }

    // === Export Rekap Lengkap Owner / Admin ===
    const [payments, expenses, arrears, recon] = await Promise.all([
      prisma.payment.findMany({
        where: { paidAt: { gte: start, lte: end } },
        include: {
          cashier: { select: { name: true } },
          invoice: {
            include: {
              customer: { include: { package: true, router: true } },
            },
          },
        },
        orderBy: { paidAt: 'desc' },
      }),
      prisma.expense.findMany({
        where: { expenseDate: { gte: start, lte: end } },
        orderBy: { expenseDate: 'desc' },
      }),
      prisma.invoice.findMany({
        where: { status: { in: ['UNPAID', 'PARTIAL', 'OVERDUE'] } },
        include: { customer: { include: { package: true, router: true } } },
        orderBy: { dueDate: 'asc' },
      }),
      buildCashierReconciliationData({
        start,
        end,
        month,
        year,
        requesterId: req.user?.userId,
        isAdminOrOwner: true,
        isRestricted: false,
      }),
    ]);

    // Sheet 1: Ringkasan Laba Rugi
    const totalRev = payments.reduce((s, p) => s + Number(p.amount), 0);
    const totalExp = expenses.reduce((s, e) => s + Number(e.amount), 0);
    const totalArr = arrears.reduce((s, i) => s + Math.max(0, Number(i.totalAmount) - Number(i.paidAmount)), 0);

    const sheetSummary = wb.addWorksheet('Ringkasan Keuangan');
    sheetSummary.columns = [
      { header: 'Metrik', key: 'metric', width: 34 },
      { header: 'Nilai (IDR)', key: 'value', width: 22 },
    ];
    sheetSummary.addRows([
      { metric: 'Nama ISP', value: env.ISP_NAME },
      { metric: 'Periode Laporan', value: `${MONTH_SHORT[month - 1]} ${year}` },
      { metric: 'Total Klien Sudah Di-collect', value: recon.ownerSummary.totalCollectedClients },
      { metric: 'Total Pendapatan Masuk (Semua)', value: totalRev },
      { metric: '  - Tunai Kasir', value: recon.ownerSummary.totalCash },
      { metric: '  - Transfer Bank', value: recon.ownerSummary.totalTransfer },
      { metric: '  - Online Payment Gateway', value: recon.ownerSummary.totalOnlineGateway },
      { metric: 'Total Pengeluaran Operasional', value: totalExp },
      { metric: 'Laba Bersih (Net Profit)', value: totalRev - totalExp },
      { metric: 'Total Piutang / Tunggakan Aktif', value: totalArr },
    ]);
    sheetSummary.getRow(1).font = { bold: true };

    // Sheet 2: Rekap per User / Kolektor
    const sheetUsers = wb.addWorksheet('Rekap per User');
    sheetUsers.columns = [
      { header: 'Nama User / Kolektor', key: 'name', width: 24 },
      { header: 'Role', key: 'role', width: 14 },
      { header: 'Klien Di-collect', key: 'collected', width: 16 },
      { header: 'Jumlah Transaksi', key: 'txCount', width: 16 },
      { header: 'Tunai (IDR)', key: 'cash', width: 18 },
      { header: 'Transfer (IDR)', key: 'transfer', width: 18 },
      { header: 'Total Setoran (IDR)', key: 'grandTotal', width: 20 },
      { header: 'Klien Binaan', key: 'assigned', width: 14 },
      { header: 'Binaan Lunas', key: 'paid', width: 14 },
      { header: 'Binaan Belum Bayar', key: 'unpaid', width: 18 },
      { header: 'Sisa Tagihan Binaan (IDR)', key: 'unpaidTotal', width: 22 },
    ];
    recon.cashiers.forEach((c) => {
      sheetUsers.addRow({
        name: c.cashierName,
        role: c.role,
        collected: c.collectedClientCount,
        txCount: c.txCount,
        cash: c.cashTotal,
        transfer: c.transferTotal,
        grandTotal: c.grandTotal,
        assigned: c.assignedCustomerCount,
        paid: c.assignedPaidCount,
        unpaid: c.assignedUnpaidCount,
        unpaidTotal: c.assignedUnpaidTotal,
      });
    });
    sheetUsers.getRow(1).font = { bold: true };

    // Sheet 3: Pendapatan
    const sheetRev = wb.addWorksheet('Pendapatan');
    sheetRev.columns = [
      { header: 'Tanggal Bayar', key: 'paidAt', width: 18 },
      { header: 'No. Pembayaran', key: 'paymentNo', width: 22 },
      { header: 'No. Invoice', key: 'invoiceNo', width: 22 },
      { header: 'Pelanggan', key: 'customer', width: 24 },
      { header: 'PPPoE', key: 'pppoe', width: 20 },
      { header: 'Paket', key: 'pkg', width: 16 },
      { header: 'Router/POP', key: 'router', width: 20 },
      { header: 'Metode', key: 'method', width: 16 },
      { header: 'User / Kasir', key: 'actor', width: 18 },
      { header: 'Nominal (IDR)', key: 'amount', width: 18 },
    ];
    payments.forEach((p) => {
      sheetRev.addRow({
        paidAt: p.paidAt.toISOString().slice(0, 10),
        paymentNo: p.paymentNo,
        invoiceNo: p.invoice.invoiceNo,
        customer: p.invoice.customer.fullName,
        pppoe: p.invoice.customer.pppoeUsername,
        pkg: p.invoice.customer.package.name,
        router: p.invoice.customer.router.name,
        method: p.method,
        actor: p.cashier?.name || p.gatewayName || 'Online',
        amount: Number(p.amount),
      });
    });
    sheetRev.getRow(1).font = { bold: true };

    // Sheet 4: Tunggakan
    const sheetArr = wb.addWorksheet('Tunggakan');
    sheetArr.columns = [
      { header: 'No. Invoice', key: 'invoiceNo', width: 22 },
      { header: 'Kode Pelanggan', key: 'code', width: 16 },
      { header: 'Nama Pelanggan', key: 'name', width: 24 },
      { header: 'No. WhatsApp', key: 'wa', width: 18 },
      { header: 'Status Pelanggan', key: 'status', width: 16 },
      { header: 'Jatuh Tempo', key: 'dueDate', width: 15 },
      { header: 'Sisa Tagihan (IDR)', key: 'remaining', width: 18 },
    ];
    arrears.forEach((i) => {
      sheetArr.addRow({
        invoiceNo: i.invoiceNo,
        code: i.customer.customerCode,
        name: i.customer.fullName,
        wa: i.customer.phoneWa,
        status: i.customer.status,
        dueDate: i.dueDate.toISOString().slice(0, 10),
        remaining: Math.max(0, Number(i.totalAmount) - Number(i.paidAmount)),
      });
    });
    sheetArr.getRow(1).font = { bold: true };

    // Sheet 5: Pengeluaran
    const sheetExp = wb.addWorksheet('Pengeluaran');
    sheetExp.columns = [
      { header: 'Tanggal', key: 'date', width: 15 },
      { header: 'Kategori', key: 'category', width: 18 },
      { header: 'Keterangan', key: 'desc', width: 38 },
      { header: 'Nominal (IDR)', key: 'amount', width: 18 },
    ];
    expenses.forEach((e) => {
      sheetExp.addRow({
        date: e.expenseDate.toISOString().slice(0, 10),
        category: e.category,
        desc: e.description,
        amount: Number(e.amount),
      });
    });
    sheetExp.getRow(1).font = { bold: true };

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="laporan-rekap-semua-${year}-${String(month).padStart(2, '0')}.xlsx"`,
    );
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    next(err);
  }
});

// 7. Export PDF — Per User (?userId= atau akun terbatas) & Rekap Lengkap Owner
router.get('/export/pdf', async (req, res, next) => {
  try {
    const { start, end, month, year } = parseDateRange(req.query as Record<string, unknown>);
    const isAdminOrOwner = req.user?.role === 'OWNER' || req.user?.role === 'ADMIN';
    const requestedUserId =
      typeof req.query.userId === 'string' && req.query.userId.trim() && req.query.userId !== 'ALL'
        ? req.query.userId.trim()
        : null;

    const targetUserId = !isAdminOrOwner ? req.user?.userId || null : requestedUserId;

    if (targetUserId) {
      const detail = await buildCollectorDetailData({ targetUserId, start, end, month, year });
      if (!detail) {
        res.status(404).json({ error: 'Akun user tidak ditemukan' });
        return;
      }

      const userSlug = slugifyFilePart(detail.user.name);
      const doc = new PDFDocument({ margin: 45, size: 'A4' });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="laporan-user-${userSlug}-${year}-${String(month).padStart(2, '0')}.pdf"`,
      );
      doc.pipe(res);

      doc.fontSize(18).font('Helvetica-Bold').text(env.ISP_NAME);
      doc.fontSize(10).font('Helvetica').fillColor('#475569').text(`${env.ISP_ADDRESS} | Telp: ${env.ISP_PHONE}`);
      doc.moveDown(0.5);
      doc
        .fontSize(13)
        .font('Helvetica-Bold')
        .fillColor('#0f172a')
        .text(`LAPORAN COLLECT PER USER: ${detail.user.name.toUpperCase()} — ${MONTH_SHORT[month - 1].toUpperCase()} ${year}`);
      doc.moveDown(0.8);

      doc.fontSize(11).font('Helvetica-Bold').text('1. Ringkasan Setoran & Collect User');
      doc.moveDown(0.3);
      doc.fontSize(10).font('Helvetica');
      doc.text(`User / Kolektor              : ${detail.user.name} (${detail.user.role})`);
      doc.text(`Klien Sudah Di-collect       : ${detail.summary.collectedClientCount} klien (${detail.summary.txCount} transaksi)`);
      doc.text(`Total Setoran Tunai          : ${formatRupiah(detail.summary.cashTotal)}`);
      doc.text(`Total Setoran Transfer       : ${formatRupiah(detail.summary.transferTotal)}`);
      doc.text(`Total Setoran Masuk          : ${formatRupiah(detail.summary.grandTotal)}`);
      if (detail.summary.assignedCustomerCount > 0) {
        doc.text(
          `Tanggung Jawab Klien Binaan  : ${detail.summary.assignedPaidCount} lunas / ${detail.summary.assignedCustomerCount} klien (Sisa: ${formatRupiah(detail.summary.assignedUnpaidTotal)})`,
        );
      }
      doc.moveDown(0.9);

      doc.fontSize(11).font('Helvetica-Bold').text(`2. Detail Nama Klien Sudah Di-collect (${detail.paymentsReceived.length})`);
      doc.moveDown(0.35);
      doc.fontSize(9).font('Helvetica');
      if (detail.paymentsReceived.length === 0) {
        doc.text('Belum ada pembayaran klien yang di-collect pada periode ini.');
      } else {
        detail.paymentsReceived.forEach((p, idx) => {
          doc.text(
            `${idx + 1}. [${new Date(p.paidAt).toISOString().slice(0, 10)}] ${p.customerName} (${p.pppoeUsername}) — ${p.packageName} [${p.method}] : ${formatRupiah(p.amount)}`,
          );
        });
      }

      const unpaidAssigned = detail.assignedClients.filter(
        (c) => c.invoiceStatus !== 'PAID' && c.invoiceStatus !== 'GRATIS' && c.remaining > 0,
      );
      if (unpaidAssigned.length > 0) {
        doc.moveDown(0.9);
        doc.fontSize(11).font('Helvetica-Bold').text(`3. Daftar Klien Binaan Belum Bayar (${unpaidAssigned.length})`);
        doc.moveDown(0.35);
        doc.fontSize(9).font('Helvetica');
        unpaidAssigned.forEach((c, idx) => {
          doc.text(
            `${idx + 1}. ${c.fullName} (${c.pppoeUsername}) — ${c.packageName} [${c.invoiceStatus}] : Sisa ${formatRupiah(c.remaining)}`,
          );
        });
      }

      doc.end();
      return;
    }

    // === Export PDF Rekap Lengkap Owner / Admin ===
    const [payments, expenses, arrears, recon] = await Promise.all([
      prisma.payment.findMany({
        where: { paidAt: { gte: start, lte: end } },
        include: {
          cashier: { select: { name: true } },
          invoice: { include: { customer: true } },
        },
        orderBy: { paidAt: 'desc' },
        take: 60,
      }),
      prisma.expense.findMany({
        where: { expenseDate: { gte: start, lte: end } },
        orderBy: { expenseDate: 'desc' },
      }),
      prisma.invoice.findMany({
        where: { status: { in: ['UNPAID', 'PARTIAL', 'OVERDUE'] } },
      }),
      buildCashierReconciliationData({
        start,
        end,
        month,
        year,
        requesterId: req.user?.userId,
        isAdminOrOwner: true,
        isRestricted: false,
      }),
    ]);

    const totalRev = recon.ownerSummary.totalRevenueAll;
    const totalExp = expenses.reduce((s, e) => s + Number(e.amount), 0);
    const totalArr = arrears.reduce((s, i) => s + Math.max(0, Number(i.totalAmount) - Number(i.paidAmount)), 0);

    const doc = new PDFDocument({ margin: 45, size: 'A4' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="laporan-rekap-semua-${year}-${String(month).padStart(2, '0')}.pdf"`,
    );
    doc.pipe(res);

    doc.fontSize(18).font('Helvetica-Bold').text(env.ISP_NAME);
    doc.fontSize(10).font('Helvetica').fillColor('#475569').text(`${env.ISP_ADDRESS} | Telp: ${env.ISP_PHONE}`);
    doc.moveDown(0.5);
    doc.fontSize(13).font('Helvetica-Bold').fillColor('#0f172a').text(`REKAP LAPORAN KEUANGAN & PER USER — ${MONTH_SHORT[month - 1].toUpperCase()} ${year}`);
    doc.moveDown(0.9);

    // 1. Ringkasan Keuangan Semua Pendapatan
    doc.fontSize(11).font('Helvetica-Bold').text('1. Ringkasan Semua Pendapatan (Owner)');
    doc.moveDown(0.3);
    doc.fontSize(10).font('Helvetica');
    doc.text(`Total Klien Sudah Di-collect : ${recon.ownerSummary.totalCollectedClients} klien (${recon.ownerSummary.totalTransactions} transaksi)`);
    doc.text(`Total Pendapatan Masuk       : ${formatRupiah(totalRev)} (Tunai ${formatRupiah(recon.ownerSummary.totalCash)} | TF ${formatRupiah(recon.ownerSummary.totalTransfer)} | Online ${formatRupiah(recon.ownerSummary.totalOnlineGateway)})`);
    doc.text(`Total Pengeluaran            : ${formatRupiah(totalExp)}`);
    doc.text(`Laba Bersih (Net Profit)     : ${formatRupiah(totalRev - totalExp)}`);
    doc.text(`Total Tunggakan Aktif        : ${formatRupiah(totalArr)} (${arrears.length} invoice)`);
    doc.moveDown(0.9);

    // 2. Rekap per User / Kolektor
    doc.fontSize(11).font('Helvetica-Bold').text('2. Rekap Pendapatan & Collect per User');
    doc.moveDown(0.35);
    doc.fontSize(9).font('Helvetica');
    if (recon.cashiers.length === 0) {
      doc.text('Belum ada data setoran user pada periode ini.');
    } else {
      recon.cashiers.forEach((c, idx) => {
        doc.text(
          `${idx + 1}. ${c.cashierName} (${c.role}) — ${c.collectedClientCount} klien di-collect (${c.txCount} tx) | Tunai: ${formatRupiah(c.cashTotal)} | TF: ${formatRupiah(c.transferTotal)} | Total: ${formatRupiah(c.grandTotal)}`,
        );
      });
    }
    doc.moveDown(0.9);

    // 3. Rincian Pembayaran Masuk
    doc.fontSize(11).font('Helvetica-Bold').text('3. Rincian Pembayaran Masuk');
    doc.moveDown(0.35);
    doc.fontSize(9).font('Helvetica');
    if (payments.length === 0) {
      doc.text('Belum ada transaksi pembayaran pada periode ini.');
    } else {
      payments.forEach((p, idx) => {
        const actor = p.cashier?.name || p.gatewayName || 'Online';
        doc.text(
          `${idx + 1}. [${p.paidAt.toISOString().slice(0, 10)}] ${p.invoice.customer.fullName} — ${p.invoice.invoiceNo} (${p.method} • ${actor}) : ${formatRupiah(Number(p.amount))}`,
        );
      });
    }

    doc.moveDown(0.9);
    doc.fontSize(11).font('Helvetica-Bold').text('4. Rincian Pengeluaran Operasional');
    doc.moveDown(0.35);
    doc.fontSize(9).font('Helvetica');
    if (expenses.length === 0) {
      doc.text('Tidak ada catatan pengeluaran pada periode ini.');
    } else {
      expenses.forEach((e, idx) => {
        doc.text(
          `${idx + 1}. [${e.expenseDate.toISOString().slice(0, 10)}] (${e.category}) ${e.description} : ${formatRupiah(Number(e.amount))}`,
        );
      });
    }

    doc.end();
  } catch (err) {
    next(err);
  }
});

export default router;
