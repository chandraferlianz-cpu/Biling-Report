import { createApp } from './app';
import { env } from './config/env';
import { initBackgroundWorkers } from './jobs/queue';

const app = createApp();
initBackgroundWorkers();

app.listen(env.API_PORT, '0.0.0.0', () => {
  console.log(`🚀 Biling-Report API berjalan di http://localhost:${env.API_PORT}`);
  console.log(`📡 Payment Gateway: ${env.PAYMENT_GATEWAY_PROVIDER} | WhatsApp: ${env.WHATSAPP_PROVIDER}`);
});
