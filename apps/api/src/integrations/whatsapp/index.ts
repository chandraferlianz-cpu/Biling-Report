import { NotificationType } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../lib/prisma';

function normalizeIndonesianPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  return `62${digits}`;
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
        session: env.WAHA_SESSION,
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

  try {
    const result = await dispatchToProvider(params.phone, params.message);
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
