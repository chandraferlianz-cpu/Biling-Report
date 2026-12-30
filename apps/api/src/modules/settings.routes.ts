import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { requireAuth, requireRoles } from '../lib/auth';
import { sendDirectTestWhatsApp } from '../integrations/whatsapp';

const router = Router();
router.use(requireAuth);

const updateSettingsSchema = z.object({
  ispName: z.string().trim().min(2, 'Nama ISP minimal 2 karakter').max(120),
  ispPhone: z.string().trim().min(4, 'No. telepon/WA minimal 4 karakter').max(50),
  ispAddress: z.string().trim().min(4, 'Alamat ISP minimal 4 karakter').max(250),
  paymentTransferInfo: z.string().max(500).optional(),
});

const updateWhatsappSchema = z.object({
  whatsappProvider: z.enum(['simulator', 'waha', 'fonnte', 'wablas']),
  wahaUrl: z.string().trim().optional(),
  wahaApiKey: z.string().trim().optional(),
  wahaSession: z.string().trim().optional(),
  fonnteToken: z.string().trim().optional(),
  wablasDomain: z.string().trim().optional(),
  wablasToken: z.string().trim().optional(),
});

const testWhatsappSchema = z.object({
  phone: z.string().trim().min(8, 'Nomor WA minimal 8 digit'),
  message: z.string().trim().min(1).max(1000).optional(),
});

function wahaHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    ...(env.WAHA_API_KEY ? { 'X-Api-Key': env.WAHA_API_KEY } : {}),
    ...(extra || {}),
  };
}

function wahaBaseUrl(): string {
  return (env.WAHA_URL || 'http://127.0.0.1:3005').replace(/\/$/, '');
}

async function fetchWahaSessionStatus() {
  const session = env.WAHA_SESSION || 'default';
  const base = wahaBaseUrl();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${base}/api/sessions/${encodeURIComponent(session)}`, {
      headers: wahaHeaders(),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.status === 404) {
      return {
        reachable: true,
        status: 'STOPPED',
        session,
        me: null,
        error: null,
      };
    }

    const text = await res.text();
    if (!res.ok) {
      return {
        reachable: true,
        status: res.status === 401 ? 'UNAUTHORIZED' : 'ERROR',
        session,
        me: null,
        error: `WAHA HTTP ${res.status}: ${text.slice(0, 200)}`,
      };
    }

    const json = JSON.parse(text) as {
      status?: string;
      me?: { id?: string; pushName?: string } | null;
    };
    return {
      reachable: true,
      status: json.status || 'UNKNOWN',
      session,
      me: json.me || null,
      error: null,
    };
  } catch (err) {
    return {
      reachable: false,
      status: 'OFFLINE',
      session,
      me: null,
      error: err instanceof Error ? err.message : 'WAHA tidak dapat dihubungi',
    };
  }
}

function resolveEnvPath(): string {
  const candidates = [
    path.resolve(__dirname, '../../../../.env'),
    path.resolve(process.cwd(), '../../.env'),
    path.resolve(process.cwd(), '.env'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

function upsertEnvFile(updates: Record<string, string>) {
  const envPath = resolveEnvPath();
  const raw = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf-8') : '';
  const lines = raw.split(/\r?\n/);
  const seen = new Set<string>();

  const encodeVal = (val: string) =>
    val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n');

  const nextLines = lines.map((line) => {
    for (const [key, val] of Object.entries(updates)) {
      if (line.startsWith(`${key}=`)) {
        seen.add(key);
        return `${key}="${encodeVal(val)}"`;
      }
    }
    return line;
  });

  for (const [key, val] of Object.entries(updates)) {
    if (!seen.has(key)) {
      nextLines.push(`${key}="${encodeVal(val)}"`);
    }
  }

  fs.writeFileSync(envPath, nextLines.join('\n'), { encoding: 'utf-8', mode: 0o600 });
}

router.get('/', (_req, res) => {
  res.json({
    ispName: env.ISP_NAME,
    ispPhone: env.ISP_PHONE,
    ispAddress: env.ISP_ADDRESS,
    paymentTransferInfo: (env.PAYMENT_TRANSFER_INFO || '').replace(/\\n/g, '\n'),
    webUrl: env.WEB_URL,
    paymentGatewayProvider: env.PAYMENT_GATEWAY_PROVIDER,
    whatsappProvider: env.WHATSAPP_PROVIDER,
    enableCron: env.ENABLE_CRON === 'true',
    autoIsolirStartDate: env.AUTO_ISOLIR_START_DATE,
    bandwidthMonitorInterface: env.BANDWIDTH_MONITOR_INTERFACE,
  });
});

router.patch('/', requireRoles('OWNER', 'ADMIN'), (req, res, next) => {
  try {
    const body = updateSettingsSchema.parse(req.body);
    env.ISP_NAME = body.ispName.trim();
    env.ISP_PHONE = body.ispPhone.trim();
    env.ISP_ADDRESS = body.ispAddress.trim();
    const transferClean =
      body.paymentTransferInfo !== undefined
        ? body.paymentTransferInfo.replace(/\r\n/g, '\n').trim()
        : (env.PAYMENT_TRANSFER_INFO || '').replace(/\\n/g, '\n');
    env.PAYMENT_TRANSFER_INFO = transferClean;

    upsertEnvFile({
      ISP_NAME: env.ISP_NAME,
      ISP_PHONE: env.ISP_PHONE,
      ISP_ADDRESS: env.ISP_ADDRESS,
      PAYMENT_TRANSFER_INFO: transferClean,
    });

    res.json({
      message: 'Pengaturan ISP berhasil disimpan',
      ispName: env.ISP_NAME,
      ispPhone: env.ISP_PHONE,
      ispAddress: env.ISP_ADDRESS,
      paymentTransferInfo: transferClean,
    });
  } catch (err) {
    next(err);
  }
});

// === WhatsApp Gateway (WAHA / Fonnte / Wablas) ===
router.get('/whatsapp', requireRoles('OWNER', 'ADMIN'), async (_req, res, next) => {
  try {
    const waha = env.WHATSAPP_PROVIDER === 'waha' ? await fetchWahaSessionStatus() : null;
    res.json({
      whatsappProvider: env.WHATSAPP_PROVIDER,
      wahaUrl: env.WAHA_URL,
      wahaSession: env.WAHA_SESSION || 'default',
      hasWahaApiKey: Boolean(env.WAHA_API_KEY),
      hasFonnteToken: Boolean(env.FONNTE_TOKEN),
      wablasDomain: env.WABLAS_DOMAIN,
      hasWablasToken: Boolean(env.WABLAS_TOKEN),
      waha,
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/whatsapp', requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    const body = updateWhatsappSchema.parse(req.body);
    const updates: Record<string, string> = {
      WHATSAPP_PROVIDER: body.whatsappProvider,
    };
    env.WHATSAPP_PROVIDER = body.whatsappProvider;

    if (body.wahaUrl !== undefined && body.wahaUrl.length > 0) {
      env.WAHA_URL = body.wahaUrl;
      updates.WAHA_URL = body.wahaUrl;
    }
    if (body.wahaSession !== undefined && body.wahaSession.length > 0) {
      env.WAHA_SESSION = body.wahaSession;
      updates.WAHA_SESSION = body.wahaSession;
    }
    if (body.wahaApiKey !== undefined && body.wahaApiKey.length > 0) {
      env.WAHA_API_KEY = body.wahaApiKey;
      updates.WAHA_API_KEY = body.wahaApiKey;
    }
    if (body.fonnteToken !== undefined && body.fonnteToken.length > 0) {
      env.FONNTE_TOKEN = body.fonnteToken;
      updates.FONNTE_TOKEN = body.fonnteToken;
    }
    if (body.wablasDomain !== undefined && body.wablasDomain.length > 0) {
      env.WABLAS_DOMAIN = body.wablasDomain;
      updates.WABLAS_DOMAIN = body.wablasDomain;
    }
    if (body.wablasToken !== undefined && body.wablasToken.length > 0) {
      env.WABLAS_TOKEN = body.wablasToken;
      updates.WABLAS_TOKEN = body.wablasToken;
    }

    upsertEnvFile(updates);
    const waha = env.WHATSAPP_PROVIDER === 'waha' ? await fetchWahaSessionStatus() : null;
    res.json({
      message: `Konfigurasi WhatsApp Gateway (${env.WHATSAPP_PROVIDER.toUpperCase()}) berhasil disimpan`,
      whatsappProvider: env.WHATSAPP_PROVIDER,
      waha,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/whatsapp/start', requireRoles('OWNER', 'ADMIN'), async (_req, res) => {
  try {
    const session = env.WAHA_SESSION || 'default';
    const base = wahaBaseUrl();
    const enc = encodeURIComponent(session);

    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const current = await fetchWahaSessionStatus();

    let r: Response;
    if (current.status === 'FAILED' || current.status === 'STARTING' || current.status === 'SCAN_QR_CODE') {
      // Di WAHA, sesi berstatus FAILED (misal QR kadaluarsa > 2 menit) harus di-restart, bukan /start
      r = await fetch(`${base}/api/sessions/${enc}/restart`, {
        method: 'POST',
        headers: wahaHeaders({ 'Content-Type': 'application/json' }),
      });
    } else {
      r = await fetch(`${base}/api/sessions/${enc}/start`, {
        method: 'POST',
        headers: wahaHeaders({ 'Content-Type': 'application/json' }),
      });
      if (r.status === 404) {
        r = await fetch(`${base}/api/sessions/start`, {
          method: 'POST',
          headers: wahaHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ name: session }),
        });
      }
    }

    const text = await r.text();
    if (!r.ok && r.status !== 422) {
      res.status(502).json({ error: `Gagal memulai/restart sesi WAHA (${r.status}): ${text.slice(0, 250)}` });
      return;
    }

    // Tunggu sebentar hingga WAHA berpindah dari STARTING -> SCAN_QR_CODE / WORKING
    let status = await fetchWahaSessionStatus();
    for (let i = 0; i < 6 && (status.status === 'STARTING' || status.status === 'STOPPED'); i += 1) {
      await sleep(800);
      status = await fetchWahaSessionStatus();
    }

    // Jika masih FAILED setelah restart, bersihkan auth lama via logout lalu start ulang
    if (status.status === 'FAILED') {
      await fetch(`${base}/api/sessions/${enc}/logout`, {
        method: 'POST',
        headers: wahaHeaders(),
      }).catch(() => {});
      await sleep(600);
      await fetch(`${base}/api/sessions/${enc}/start`, {
        method: 'POST',
        headers: wahaHeaders({ 'Content-Type': 'application/json' }),
      }).catch(() => {});
      for (let i = 0; i < 6; i += 1) {
        await sleep(800);
        status = await fetchWahaSessionStatus();
        if (status.status === 'SCAN_QR_CODE' || status.status === 'WORKING') break;
      }
    }

    res.json({
      message:
        current.status === 'FAILED'
          ? 'Sesi WAHA di-restart untuk membuat QR baru'
          : 'Sesi WAHA dimulai',
      waha: status,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'WAHA tidak dapat dihubungi',
    });
  }
});

router.post('/whatsapp/logout', requireRoles('OWNER', 'ADMIN'), async (_req, res) => {
  try {
    const session = env.WAHA_SESSION || 'default';
    const base = wahaBaseUrl();
    const r = await fetch(`${base}/api/sessions/${encodeURIComponent(session)}/logout`, {
      method: 'POST',
      headers: wahaHeaders(),
    });
    const text = await r.text();
    if (!r.ok) {
      res.status(502).json({ error: `Gagal logout sesi WAHA (${r.status}): ${text.slice(0, 200)}` });
      return;
    }
    const status = await fetchWahaSessionStatus();
    res.json({ message: 'Sesi WhatsApp berhasil diputus. Anda bisa scan ulang QR dengan nomor baru.', waha: status });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'WAHA tidak dapat dihubungi',
    });
  }
});

router.get('/whatsapp/qr', requireRoles('OWNER', 'ADMIN'), async (_req, res) => {
  try {
    const session = env.WAHA_SESSION || 'default';
    const base = wahaBaseUrl();
    const r = await fetch(`${base}/api/${encodeURIComponent(session)}/auth/qr?format=image`, {
      headers: wahaHeaders({ Accept: 'image/png' }),
    });
    if (!r.ok) {
      const text = await r.text().catch(() => '');
      res.status(r.status === 404 || r.status === 422 ? 409 : 502).json({
        error: `QR belum tersedia (${r.status}). Pastikan sesi WAHA sudah dimulai dan berstatus SCAN_QR_CODE. ${text.slice(0, 150)}`,
      });
      return;
    }
    const buf = Buffer.from(await r.arrayBuffer());
    const contentType = r.headers.get('content-type') || 'image/png';
    res.json({
      dataUrl: `data:${contentType};base64,${buf.toString('base64')}`,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Gagal mengambil QR Code dari WAHA',
    });
  }
});

router.post('/whatsapp/test', requireRoles('OWNER', 'ADMIN'), async (req, res, next) => {
  try {
    const body = testWhatsappSchema.parse(req.body);
    const msg =
      body.message ||
      `✅ Tes WhatsApp Gateway *${env.ISP_NAME}* berhasil!\nSistem Biling-Report siap mengirim tagihan & struk otomatis via ${env.WHATSAPP_PROVIDER.toUpperCase()}.`;
    const result = await sendDirectTestWhatsApp(body.phone, msg);
    res.json({
      ok: true,
      provider: result.provider,
      message: `Pesan tes berhasil dikirim ke ${body.phone} via ${result.provider.toUpperCase()}.`,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
