import path from 'path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  API_PORT: z.coerce.number().default(4000),
  WEB_URL: z.string().default('http://localhost:3000'),
  JWT_SECRET: z.string().min(16).default('dev_jwt_secret_minimum_16_chars_2026'),
  APP_ENCRYPTION_KEY: z
    .string()
    .length(64)
    .default('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  ISP_NAME: z.string().default('Nusantara Fiber Net'),
  ISP_PHONE: z.string().default('0812-3456-7890'),
  ISP_ADDRESS: z.string().default('Jl. Merdeka Raya No. 88, Bandung'),
  PAYMENT_TRANSFER_INFO: z.string().default(''),
  PAYMENT_GATEWAY_PROVIDER: z
    .enum(['simulator', 'tripay', 'midtrans', 'xendit'])
    .default('simulator'),
  TRIPAY_API_KEY: z.string().default(''),
  TRIPAY_PRIVATE_KEY: z.string().default(''),
  TRIPAY_MERCHANT_CODE: z.string().default(''),
  TRIPAY_SANDBOX: z.string().default('true'),
  MIDTRANS_SERVER_KEY: z.string().default(''),
  MIDTRANS_SANDBOX: z.string().default('true'),
  XENDIT_SECRET_KEY: z.string().default(''),
  XENDIT_CALLBACK_TOKEN: z.string().default(''),
  WHATSAPP_PROVIDER: z
    .enum(['simulator', 'fonnte', 'wablas', 'waha'])
    .default('simulator'),
  FONNTE_TOKEN: z.string().default(''),
  WABLAS_DOMAIN: z.string().default(''),
  WABLAS_TOKEN: z.string().default(''),
  WAHA_URL: z.string().default('http://localhost:3005'),
  WAHA_API_KEY: z.string().default(''),
  WAHA_SESSION: z.string().default('default'),
  ENABLE_CRON: z.string().default('true'),
  AUTO_ISOLIR_START_DATE: z.string().default('2027-01-01'),
  BANDWIDTH_MONITOR_INTERFACE: z.string().default(''),
  MIKROTIK_ALLOW_SELF_SIGNED_TLS: z.string().default('true'),
});

export const env = envSchema.parse(process.env);
