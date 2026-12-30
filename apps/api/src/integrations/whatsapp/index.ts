import { NotificationType } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../lib/prisma';

function normalizeIndonesianPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  return `62${digits}`;
}

export function isValidWhatsAppPhone(phone: string): boolean {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 15) return false;
  // Lewati nomor placeholder bawaan hasil import MikroTik agar tidak memicu blokir spam WA
  if (
    digits === '081200000000' ||
    digits === '6281200000000' ||
    /^0+$/.test(digits) ||
    /^(08|628)0{6,}$/.test(digits)
  ) {
    return false;
  }
  return true;
}

// Antrean berurutan dengan jeda acak 3.5–5.5 detik agar pengiriman massal aman dari blokir spam WhatsApp
let sendChain: Promise<void> = Promise.resolve();
let lastRealSendAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function enqueueRateLimited<T>(task: () => Promise<T>, bypassDelay = false): Promise<T> {
  const run = async () => {
    if (!bypassDelay && env.WHATSAPP_PROVIDER !== 'simulator') {
      const minGapMs = 3500 + Math.floor(Math.random() * 2000); // 3.5 - 5.5 detik
      const elapsed = Date.now() - lastRealSendAt;
      if (lastRealSendAt > 0 && elapsed < minGapMs) {
        await sleep(minGapMs - elapsed);
      }
      lastRealSendAt = Date.now();
    }
    return task();
  };

  const result = sendChain.then(run, run);
  sendChain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function buildWhatsAppMessage(params: {
  type: NotificationType;
  customerName: string;
  invoiceNo?: string;
  periodLabel?: string;
  amount?: number;
  dueDateLabel?: string;
  payUrl?: string;
  paymentMethodLabel?: string;
}): string {
  const header = `*${env.ISP_NAME}*`;
  switch (params.type) {
    case 'INVOICE_NEW':
      return [
        header,
        `Halo Bapak/Ibu *${params.customerName}*,`,
        `Tagihan internet periode *${params.periodLabel}* telah terbit:`,
        `• No. Invoice: ${params.invoiceNo}`,
        `• Total Tagihan: *${formatRupiah(params.amount ?? 0)}*`,
        `• Jatuh Tempo: ${params.dueDateLabel}`,
        '',
        `Bayar mudah via QRIS/VA/E-Wallet di sini:`,
        params.payUrl || env.WEB_URL,
        '',
        `Terima kasih telah menggunakan layanan kami.`,
      ].join('\n');
    case 'REMINDER':
      return [
        header,
        `Pengingat Tagihan untuk *${params.customerName}*`,
        `Invoice *${params.invoiceNo}* sebesar *${formatRupiah(params.amount ?? 0)}* akan jatuh tempo pada *${params.dueDateLabel}*.`,
        `Mohon lakukan pembayaran sebelum jatuh tempo agar layanan internet tetap aktif tanpa isolir.`,
        `Link bayar: ${params.payUrl || env.WEB_URL}`,
      ].join('\n');
    case 'OVERDUE':
      return [
        header,
        `Halo *${params.customerName}*, tagihan internet *${params.invoiceNo}* sebesar *${formatRupiah(params.amount ?? 0)}* telah melewati jatuh tempo (${params.dueDateLabel}).`,
        `Segera selesaikan pembayaran untuk menghindari isolir otomatis:`,
        params.payUrl || env.WEB_URL,
      ].join('\n');
    case 'ISOLATED':
      return [
        header,
        `Mohon maaf *${params.customerName}*, layanan internet Anda sementara *TERISOLIR OTOMATIS* karena tagihan *${params.invoiceNo}* (${formatRupiah(params.amount ?? 0)}) melewati masa tenggang.`,
        `Layanan akan aktif kembali otomatis dalam hitungan detik setelah pembayaran diterima:`,
        params.payUrl || env.WEB_URL,
      ].join('\n');
    case 'RECEIPT':
      return [
        header,
        `*BUKTI PEMBAYARAN LUNAS*`,
        `Terima kasih Bapak/Ibu *${params.customerName}*, pembayaran Anda telah kami terima:`,
        `• No. Invoice: ${params.invoiceNo}`,
        `• Nominal: *${formatRupiah(params.amount ?? 0)}*`,
        `• Metode: ${params.paymentMethodLabel || 'Tunai / Online'}`,
        `• Status Layanan: *AKTIF*`,
        '',
        `Hubungi kami di ${env.ISP_PHONE} jika membutuhkan bantuan.`,
      ].join('\n');
  }
}

async function dispatchToProvider(phone: string, message: string): Promise<{ provider: string; response: string }> {
  const provider = env.WHATSAPP_PROVIDER;
  const target = normalizeIndonesianPhone(phone);

  if (provider === 'fonnte' && env.FONNTE_TOKEN) {
    const res = await fetch('https://api.fonnte.com/send', {
      method: 'POST',
      headers: {
        Authorization: env.FONNTE_TOKEN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ target, message }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Fonnte error (${res.status}): ${text}`);
    return { provider: 'fonnte', response: text };
  }

  if (provider === 'wablas' && env.WABLAS_DOMAIN && env.WABLAS_TOKEN) {
    const res = await fetch(`${env.WABLAS_DOMAIN.replace(/\/$/, '')}/api/send-message`, {
      method: 'POST',
      headers: {
        Authorization: env.WABLAS_TOKEN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ phone: target, message }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Wablas error (${res.status}): ${text}`);
    return { provider: 'wablas', response: text };
  }

  if (provider === 'waha' && env.WAHA_URL) {
    const res = await fetch(`${env.WAHA_URL.replace(/\/$/, '')}/api/sendText`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(env.WAHA_API_KEY ? { 'X-Api-Key': env.WAHA_API_KEY } : {}),
      },
      body: JSON.stringify({
        session: env.WAHA_SESSION || 'default',
        chatId: `${target}@c.us`,
        text: message,
      }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`WAHA error (${res.status}): ${text}`);
    return { provider: 'waha', response: text };
  }

  // Simulator: langsung dianggap terkirim dan dicatat di notification_logs
  return {
    provider: 'simulator',
    response: JSON.stringify({ ok: true, simulated: true, to: target }),
  };
}

export async function sendDirectTestWhatsApp(phone: string, message: string) {
  if (!isValidWhatsAppPhone(phone)) {
    throw new Error('Nomor WhatsApp tujuan tidak valid (minimal 9 digit angka asli).');
  }
  return enqueueRateLimited(() => dispatchToProvider(phone, message), true);
}

export async function sendWhatsAppNotification(params: {
  customerId: string;
  invoiceId?: string;
  type: NotificationType;
  phone: string;
  message: string;
}) {
  const log = await prisma.notificationLog.create({
    data: {
      customerId: params.customerId,
      invoiceId: params.invoiceId,
      type: params.type,
      recipientPhone: params.phone,
      messageBody: params.message,
      status: 'QUEUED',
    },
  });

  if (env.WHATSAPP_PROVIDER !== 'simulator' && !isValidWhatsAppPhone(params.phone)) {
    return prisma.notificationLog.update({
      where: { id: log.id },
      data: {
        status: 'FAILED',
        providerName: env.WHATSAPP_PROVIDER,
        providerResponse: 'Dilewati otomatis: nomor WA pelanggan masih kosong/placeholder (081200000000).',
      },
    });
  }

  try {
    const result = await enqueueRateLimited(() => dispatchToProvider(params.phone, params.message));
    return await prisma.notificationLog.update({
      where: { id: log.id },
      data: {
        status: 'SENT',
        providerName: result.provider,
        providerResponse: result.response.slice(0, 1000),
        sentAt: new Date(),
      },
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Gagal mengirim WhatsApp';
    return await prisma.notificationLog.update({
      where: { id: log.id },
      data: {
        status: 'FAILED',
        providerName: env.WHATSAPP_PROVIDER,
        providerResponse: errMsg.slice(0, 1000),
      },
    });
  }
}

/**
 * Antrekan pengiriman WhatsApp di background (non-blocking) agar aksi massal
 * (generate tagihan, reminder H-3, pembayaran massal, auto-isolir) tidak terkena
 * HTTP timeout (mis. 100 detik Cloudflare Tunnel) sambil tetap menjaga jeda anti-banned 3.5–5.5 detik.
 */
export async function queueWhatsAppNotification(params: {
  customerId: string;
  invoiceId?: string;
  type: NotificationType;
  phone: string;
  message: string;
}): Promise<{ queued: boolean; logId: string }> {
  const log = await prisma.notificationLog.create({
    data: {
      customerId: params.customerId,
      invoiceId: params.invoiceId,
      type: params.type,
      recipientPhone: params.phone,
      messageBody: params.message,
      status: 'QUEUED',
    },
  });

  if (env.WHATSAPP_PROVIDER !== 'simulator' && !isValidWhatsAppPhone(params.phone)) {
    await prisma.notificationLog.update({
      where: { id: log.id },
      data: {
        status: 'FAILED',
        providerName: env.WHATSAPP_PROVIDER,
        providerResponse: 'Dilewati otomatis: nomor WA pelanggan masih kosong/placeholder (081200000000).',
      },
    });
    return { queued: false, logId: log.id };
  }

  void enqueueRateLimited(() => dispatchToProvider(params.phone, params.message))
    .then(async (result) => {
      await prisma.notificationLog.update({
        where: { id: log.id },
        data: {
          status: 'SENT',
          providerName: result.provider,
          providerResponse: result.response.slice(0, 1000),
          sentAt: new Date(),
        },
      });
    })
    .catch(async (err) => {
      const errMsg = err instanceof Error ? err.message : 'Gagal mengirim WhatsApp';
      await prisma.notificationLog
        .update({
          where: { id: log.id },
          data: {
            status: 'FAILED',
            providerName: env.WHATSAPP_PROVIDER,
            providerResponse: errMsg.slice(0, 1000),
          },
        })
        .catch(() => {});
    });

  return { queued: true, logId: log.id };
}

