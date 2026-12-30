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

// Antrean berurutan dengan jeda acak 5–10 detik agar pengiriman massal aman dari blokir spam WhatsApp
let sendChain: Promise<void> = Promise.resolve();
let lastRealSendAt = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function enqueueRateLimited<T>(task: () => Promise<T>, bypassDelay = false): Promise<T> {
  const run = async () => {
    if (!bypassDelay && env.WHATSAPP_PROVIDER !== 'simulator') {
      const minGapMs = 5000 + Math.floor(Math.random() * 5001); // 5.0 - 10.0 detik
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

export interface WhatsAppTemplateVars {
  nama: string;
  pppoe: string;
  paket: string;
  periode: string;
  no_invoice: string;
  nominal: string;
  jatuh_tempo: string;
  hari_telat: string;
  link_bayar: string;
  nama_isp: string;
  telp_isp: string;
}

export function renderWhatsAppTemplate(template: string, vars: WhatsAppTemplateVars): string {
  return template
    .replace(/\{nama\}/gi, vars.nama)
    .replace(/\{pppoe\}/gi, vars.pppoe)
    .replace(/\{paket\}/gi, vars.paket)
    .replace(/\{periode\}/gi, vars.periode)
    .replace(/\{no_invoice\}/gi, vars.no_invoice)
    .replace(/\{nominal\}/gi, vars.nominal)
    .replace(/\{jatuh_tempo\}/gi, vars.jatuh_tempo)
    .replace(/\{hari_telat\}/gi, vars.hari_telat)
    .replace(/\{link_bayar\}/gi, vars.link_bayar)
    .replace(/\{nama_isp\}/gi, vars.nama_isp)
    .replace(/\{telp_isp\}/gi, vars.telp_isp);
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
        `*TAGIHAN INTERNET BULANAN*`,
        header,
        '',
        `Yth. Bapak/Ibu *${params.customerName}*,`,
        `Dengan hormat, kami informasikan bahwa tagihan layanan internet periode *${params.periodLabel}* telah terbit:`,
        `• No. Invoice: ${params.invoiceNo}`,
        `• Total Tagihan: *${formatRupiah(params.amount ?? 0)}*`,
        `• Jatuh Tempo: *${params.dueDateLabel}*`,
        '',
        `Pembayaran dapat dilakukan melalui petugas lapangan, transfer bank, atau link berikut:`,
        params.payUrl || env.WEB_URL,
        '',
        `Terima kasih atas kepercayaan Bapak/Ibu menggunakan layanan kami.`,
        `CS / Info: ${env.ISP_PHONE}`,
      ].join('\n');
    case 'REMINDER':
      return [
        `*PENGINGAT TAGIHAN INTERNET*`,
        header,
        '',
        `Yth. Bapak/Ibu *${params.customerName}*,`,
        `Sebagai pengingat dengan penuh hormat, tagihan internet *${params.invoiceNo}* sebesar *${formatRupiah(params.amount ?? 0)}* akan jatuh tempo pada *${params.dueDateLabel}*.`,
        `Mohon kesediaan Bapak/Ibu melakukan pembayaran sebelum tanggal jatuh tempo agar layanan tetap aktif lancar tanpa isolir otomatis.`,
        '',
        `Link pembayaran: ${params.payUrl || env.WEB_URL}`,
        `Mohon abaikan pesan ini apabila pembayaran telah dilakukan. Terima kasih.`,
        `CS / Info: ${env.ISP_PHONE}`,
      ].join('\n');
    case 'OVERDUE':
      return [
        `*PEMBERITAHUAN TAGIHAN TERLAMBAT*`,
        header,
        '',
        `Yth. Bapak/Ibu *${params.customerName}*,`,
        `Dengan hormat kami informasikan bahwa tagihan layanan internet *${params.invoiceNo}* sebesar *${formatRupiah(params.amount ?? 0)}* telah melewati tanggal jatuh tempo (*${params.dueDateLabel}*).`,
        `Mohon kesediaan Bapak/Ibu untuk segera menyelesaikan pembayaran agar layanan internet tetap berjalan lancar tanpa isolir otomatis:`,
        params.payUrl || env.WEB_URL,
        '',
        `Apabila Bapak/Ibu sudah melakukan pembayaran, mohon abaikan pesan ini atau kirimkan bukti transfer kepada kami.`,
        `Terima kasih atas kerja sama Bapak/Ibu.`,
        `*Bagian Billing ${env.ISP_NAME}* (${env.ISP_PHONE})`,
      ].join('\n');
    case 'ISOLATED':
      return [
        `*PEMBERITAHUAN ISOLIR SEMENTARA*`,
        header,
        '',
        `Yth. Bapak/Ibu *${params.customerName}*,`,
        `Dengan hormat kami informasikan bahwa layanan internet Bapak/Ibu saat ini sedang *terisolir sementara secara otomatis* karena tagihan *${params.invoiceNo}* sebesar *${formatRupiah(params.amount ?? 0)}* telah melewati jatuh tempo.`,
        `Layanan internet akan *otomatis aktif kembali dalam hitungan detik* segera setelah pembayaran diterima:`,
        params.payUrl || env.WEB_URL,
        '',
        `Apabila terdapat kendala atau sudah melakukan pembayaran, silakan hubungi CS kami di ${env.ISP_PHONE}. Terima kasih atas pengertian Bapak/Ibu.`,
      ].join('\n');
    case 'RECEIPT':
      return [
        `*BUKTI PEMBAYARAN LUNAS*`,
        header,
        '',
        `Yth. Bapak/Ibu *${params.customerName}*,`,
        `Terima kasih, pembayaran layanan internet Bapak/Ibu telah kami terima dengan baik:`,
        `• No. Invoice: ${params.invoiceNo}`,
        `• Nominal: *${formatRupiah(params.amount ?? 0)}*`,
        `• Metode: ${params.paymentMethodLabel || 'Tunai / Online'}`,
        `• Status Layanan: *AKTIF*`,
        '',
        `Hubungi kami di ${env.ISP_PHONE} jika membutuhkan bantuan. Terima kasih.`,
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
 * HTTP timeout (mis. 100 detik Cloudflare Tunnel) sambil tetap menjaga jeda anti-banned 5–10 detik.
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

