import cron from 'node-cron';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';
import { generateMonthlyInvoices, runAutoIsolirJob, sendDueDateReminders } from './billing-engine';
import { startBandwidthSampler } from './bandwidth-monitor';
import {
  isolateCustomerOnMikrotik,
  pullSyncAllRouters,
  syncCustomerToMikrotik,
  unisolateCustomerOnMikrotik,
} from '../integrations/mikrotik';

let mikrotikQueue: Queue | null = null;
let mikrotikWorker: Worker | null = null;
let pullSyncRunning = false;
let invoiceGenRunning = false;

async function runAutoMonthlyInvoiceGeneration(reason: 'cron-tgl-1' | 'catch-up') {
  if (invoiceGenRunning) return;
  const now = new Date();
  const startDate = new Date(`${env.AUTO_ISOLIR_START_DATE}T00:00:00`);
  if (!Number.isNaN(startDate.getTime()) && now < startDate) {
    return;
  }

  const month = now.getMonth() + 1;
  const year = now.getFullYear();

  // Pada mode catch-up (mis. Pi sempat mati listrik tgl 1), hanya jalan jika bulan ini belum ada 1 pun invoice
  if (reason === 'catch-up') {
    const existingCount = await prisma.invoice.count({
      where: { periodMonth: month, periodYear: year },
    });
    if (existingCount > 0) return;
  }

  invoiceGenRunning = true;
  try {
    console.log(`[AUTO-BILLING] (${reason}) Sinkron MikroTik sebelum menerbitkan tagihan ${month}/${year}...`);
    try {
      await pullSyncAllRouters({
        updateExisting: true,
        markMissingTerminated: true,
        deleteMissingWithoutInvoices: true,
        quietWhenUnchanged: true,
      });
    } catch (syncErr) {
      console.error('[AUTO-BILLING] Peringatan sync MikroTik sebelum generate invoice:', syncErr);
    }

    const res = await generateMonthlyInvoices({
      month,
      year,
      sendWhatsApp: true,
      prorateNewCustomers: false,
    });
    console.log(
      `[AUTO-BILLING] (${reason}) Tagihan ${month}/${year} selesai: ${res.created} terbit, ${res.skipped} dilewati.`,
    );
  } catch (err) {
    console.error(`[AUTO-BILLING] (${reason}) Gagal generate invoice:`, err);
  } finally {
    invoiceGenRunning = false;
  }
}

export function initBackgroundWorkers() {
  // 1. Setup BullMQ + Redis untuk antrean sinkronisasi MikroTik (dengan retry otomatis)
  try {
    const connection = new IORedis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      retryStrategy: (times) => (times > 3 ? null : Math.min(times * 500, 2000)),
    });

    connection.on('error', () => {
      // Redis opsional saat pengembangan; fallback langsung ke eksekusi in-process
    });

    mikrotikQueue = new Queue('mikrotik-sync', {
      connection,
      defaultJobOptions: {
        attempts: 4,
        backoff: { type: 'exponential', delay: 30000 },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });

    mikrotikWorker = new Worker(
      'mikrotik-sync',
      async (job) => {
        const { customerId, action } = job.data as { customerId: string; action: string };
        if (action === 'ISOLATE') {
          const res = await isolateCustomerOnMikrotik(customerId);
          if (!res.ok) throw new Error(res.error);
        } else if (action === 'UNISOLATE') {
          const res = await unisolateCustomerOnMikrotik(customerId);
          if (!res.ok) throw new Error(res.error);
        } else {
          const res = await syncCustomerToMikrotik(customerId, 'UPDATE_SECRET');
          if (!res.ok) throw new Error(res.error);
        }
      },
      { connection },
    );

    mikrotikWorker.on('error', () => {
      // ignore transient redis connection errors
    });
  } catch {
    mikrotikQueue = null;
  }

  // 2. Penjadwalan Cron Harian (Generate Invoice, Auto-Isolir, Pengingat WA, Auto-Sync MikroTik)
  if (env.ENABLE_CRON === 'true') {
    // Setiap tanggal 1 jam 00:05 WIB -> sinkron MikroTik & terbitkan invoice bulanan otomatis
    cron.schedule('5 0 1 * *', async () => {
      await runAutoMonthlyInvoiceGeneration('cron-tgl-1');
    });

    // Catch-up anti mati listrik: cek setiap hari jam 06:00 WIB + 15 detik setelah server menyala
    cron.schedule('0 6 * * *', async () => {
      await runAutoMonthlyInvoiceGeneration('catch-up');
    });
    const bootTimer = setTimeout(() => {
      void runAutoMonthlyInvoiceGeneration('catch-up');
    }, 15_000);
    bootTimer.unref?.();

    // Setiap hari jam 00:15 -> jalankan auto-isolir pelanggan lewat masa tenggang
    cron.schedule('15 0 * * *', async () => {
      try {
        console.log('[CRON] Menjalankan pengecekan auto-isolir...');
        await runAutoIsolirJob();
      } catch (err) {
        console.error('[CRON] Gagal auto-isolir:', err);
      }
    });

    // Setiap hari jam 09:00 -> kirim pengingat WA H-3 jatuh tempo
    cron.schedule('0 9 * * *', async () => {
      try {
        console.log('[CRON] Mengirim pengingat tagihan WhatsApp...');
        await sendDueDateReminders(3);
      } catch (err) {
        console.error('[CRON] Gagal pengingat WA:', err);
      }
    });

    // Setiap 10 menit -> sinkronisasi otomatis PPPoE MikroTik -> Database Biling (termasuk hapus klien yang sudah dihapus di Winbox)
    cron.schedule('*/10 * * * *', async () => {
      if (pullSyncRunning) return;
      pullSyncRunning = true;
      try {
        await pullSyncAllRouters({
          updateExisting: true,
          markMissingTerminated: true,
          deleteMissingWithoutInvoices: true,
          quietWhenUnchanged: true,
        });
      } catch (err) {
        console.error('[CRON] Gagal auto pull-sync MikroTik:', err);
      } finally {
        pullSyncRunning = false;
      }
    });
  }

  // 3. Sampling otomatis trafik bandwidth interface MikroTik (default: VLAN 501 Metro) tiap 30 detik
  startBandwidthSampler();
}

export async function enqueueMikrotikRetry(customerId: string, action: 'SYNC' | 'ISOLATE' | 'UNISOLATE') {
  if (mikrotikQueue) {
    await mikrotikQueue.add(`mikrotik-${action.toLowerCase()}`, { customerId, action });
  }
}
