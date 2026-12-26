import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { requireAuth, requireRoles } from '../lib/auth';

const router = Router();
router.use(requireAuth);

const updateSettingsSchema = z.object({
  ispName: z.string().trim().min(2, 'Nama ISP minimal 2 karakter').max(120),
  ispPhone: z.string().trim().min(4, 'No. telepon/WA minimal 4 karakter').max(50),
  ispAddress: z.string().trim().min(4, 'Alamat ISP minimal 4 karakter').max(250),
});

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

  const nextLines = lines.map((line) => {
    for (const [key, val] of Object.entries(updates)) {
      if (line.startsWith(`${key}=`)) {
        seen.add(key);
        const safeVal = val.replace(/"/g, '\\"').replace(/\r|\n/g, ' ');
        return `${key}="${safeVal}"`;
      }
    }
    return line;
  });

  for (const [key, val] of Object.entries(updates)) {
    if (!seen.has(key)) {
      const safeVal = val.replace(/"/g, '\\"').replace(/\r|\n/g, ' ');
      nextLines.push(`${key}="${safeVal}"`);
    }
  }

  fs.writeFileSync(envPath, nextLines.join('\n'), { encoding: 'utf-8', mode: 0o600 });
}

router.get('/', (_req, res) => {
  res.json({
    ispName: env.ISP_NAME,
    ispPhone: env.ISP_PHONE,
    ispAddress: env.ISP_ADDRESS,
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

    upsertEnvFile({
      ISP_NAME: env.ISP_NAME,
      ISP_PHONE: env.ISP_PHONE,
      ISP_ADDRESS: env.ISP_ADDRESS,
    });

    res.json({
      message: 'Pengaturan ISP berhasil disimpan',
      ispName: env.ISP_NAME,
      ispPhone: env.ISP_PHONE,
      ispAddress: env.ISP_ADDRESS,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
