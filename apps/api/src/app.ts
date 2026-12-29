import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { env } from './config/env';

import authRoutes from './modules/auth.routes';
import routersRoutes from './modules/routers.routes';
import packagesRoutes from './modules/packages.routes';
import customersRoutes from './modules/customers.routes';
import invoicesRoutes from './modules/invoices.routes';
import paymentsRoutes from './modules/payments.routes';
import expensesRoutes from './modules/expenses.routes';
import reportsRoutes from './modules/reports.routes';
import settingsRoutes from './modules/settings.routes';
import { HttpError } from './lib/customer-scope';

export function createApp() {
  const app = express();

  app.use(helmet({ crossOriginResourcePolicy: false }));
  app.use(
    cors({
      origin: true,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'biling-report-api',
      ispName: env.ISP_NAME,
      paymentGateway: env.PAYMENT_GATEWAY_PROVIDER,
      whatsappProvider: env.WHATSAPP_PROVIDER,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/routers', routersRoutes);
  app.use('/api/packages', packagesRoutes);
  app.use('/api/customers', customersRoutes);
  app.use('/api/invoices', invoicesRoutes);
  app.use('/api/payments', paymentsRoutes);
  app.use('/api', expensesRoutes);
  app.use('/api/reports', reportsRoutes);
  app.use('/api/settings', settingsRoutes);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }

    if (err instanceof ZodError) {
      res.status(400).json({
        error: 'Validasi input gagal',
        details: err.errors.map((e) => ({ field: e.path.join('.'), message: e.message })),
      });
      return;
    }

    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') {
        res.status(409).json({
          error: 'Data duplikat — nilai unik sudah terdaftar sebelumnya',
          meta: err.meta,
        });
        return;
      }
      if (err.code === 'P2025') {
        res.status(404).json({ error: 'Data yang diminta tidak ditemukan' });
        return;
      }
    }

    const message = err instanceof Error ? err.message : 'Terjadi kesalahan internal server';
    console.error('[API ERROR]', err);
    res.status(500).json({ error: message });
  });

  return app;
}
