export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: 'OWNER' | 'ADMIN' | 'CASHIER' | 'TECHNICIAN';
  restrictToAssignedCustomers?: boolean;
}

const TOKEN_KEY = 'biling_report_token';
const USER_KEY = 'biling_report_user';

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function getStoredUser(): AuthUser | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

export function setAuthSession(token: string, user: AuthUser): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuthSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit & { auth?: boolean } = {},
): Promise<T> {
  const { auth = true, headers, ...rest } = options;
  const token = auth ? getStoredToken() : null;

  const res = await fetch(`/api${path}`, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
  });

  if (res.status === 401 && auth && typeof window !== 'undefined') {
    clearAuthSession();
    if (!window.location.pathname.startsWith('/login')) {
      window.location.href = '/login';
    }
    throw new Error('Sesi berakhir, silakan login ulang');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const parsed = data as { error?: string; details?: Array<{ field: string; message: string }> };
    const detailText = parsed.details?.length
      ? `: ${parsed.details.map((d) => `${d.field} (${d.message})`).join(', ')}`
      : '';
    throw new Error((parsed.error || `Request gagal (${res.status})`) + detailText);
  }
  return data as T;
}

export function formatRupiah(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0);
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(num) ? num : 0);
}

export function formatDate(input: string | Date | null | undefined): string {
  if (!input) return '-';
  const d = new Date(input);
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatDateTime(input: string | Date | null | undefined): string {
  if (!input) return '-';
  const d = new Date(input);
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export const MONTH_NAMES = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export const METHOD_LABELS: Record<string, string> = {
  CASH: 'Tunai Kasir',
  BANK_TRANSFER: 'Transfer Bank',
  PG_QRIS: 'QRIS Online',
  PG_VA: 'Virtual Account',
  PG_EWALLET: 'E-Wallet',
};
