import { prisma } from './prisma';

export class HttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface UserCustomerScope {
  restricted: boolean;
  customerIds: string[] | null;
}

/**
 * Menentukan apakah user yang sedang login dibatasi hanya untuk melihat & memproses
 * pelanggan yang ditugaskan oleh Admin (Profil Kasir Lapangan / Kolektor).
 * OWNER dan ADMIN selalu memiliki akses penuh.
 */
export async function getUserCustomerScope(userId?: string): Promise<UserCustomerScope> {
  if (!userId) {
    return { restricted: true, customerIds: [] };
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      role: true,
      isActive: true,
      restrictToAssignedCustomers: true,
      assignedCustomers: {
        select: { customerId: true },
      },
    },
  });

  if (!user || !user.isActive) {
    throw new HttpError(401, 'Akun tidak aktif atau tidak ditemukan');
  }

  if (user.role === 'OWNER' || user.role === 'ADMIN' || !user.restrictToAssignedCustomers) {
    return { restricted: false, customerIds: null };
  }

  return {
    restricted: true,
    customerIds: user.assignedCustomers.map((a) => a.customerId),
  };
}

export async function assertCustomerAllowed(userId: string | undefined, customerId: string): Promise<void> {
  const scope = await getUserCustomerScope(userId);
  if (!scope.restricted) return;
  if (!scope.customerIds?.includes(customerId)) {
    throw new HttpError(
      403,
      'Anda tidak memiliki izin mengakses atau memproses pembayaran untuk pelanggan ini.',
    );
  }
}

export async function assertCustomersAllowed(
  userId: string | undefined,
  customerIds: string[],
): Promise<void> {
  const scope = await getUserCustomerScope(userId);
  if (!scope.restricted) return;
  const allowedSet = new Set(scope.customerIds ?? []);
  const forbidden = customerIds.some((cid) => !allowedSet.has(cid));
  if (forbidden) {
    throw new HttpError(
      403,
      'Sebagian atau seluruh tagihan yang dipilih bukan termasuk pelanggan tanggung jawab Anda.',
    );
  }
}
