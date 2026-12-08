import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import { config } from './shared/config';
import { staffRouter } from './modules/staff/staff.controller';
import { orderRouter } from './modules/order/order.controller';
import { inventoryRouter } from './modules/inventory/inventory.controller';
import { paymentRouter } from './modules/payment/payment.controller';
import { reportingRouter } from './modules/reporting/reporting.controller';
import { menuRouter } from './modules/menu/menu.controller';
import { branchRouter } from './modules/branch/branch.controller';
import { customerRouter, loyaltyRouter } from './modules/customer/customer.controller';
import { tableRouter, reservationRouter } from './modules/table/table.controller';
import { loyaltyPortalHtml } from './modules/customer/loyalty-portal';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY === 'true');

  // Basic security headers.
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || config.corsOrigins.includes(origin)),
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'x-manager-pin', 'x-device-key'],
    }),
  );
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/staff', staffRouter);
  app.use('/api/orders', orderRouter);
  app.use('/api/inventory', inventoryRouter);
  app.use('/api/payments', paymentRouter);
  app.use('/api/reports', reportingRouter);
  app.use('/api/menu', menuRouter);
  app.use('/api/branches', branchRouter);
  app.use('/api/customers', customerRouter);
  app.use('/api/loyalty', loyaltyRouter);
  app.use('/api/tables', tableRouter);
  app.use('/api/reservations', reservationRouter);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date() });
  });

  app.get('/loyalty', (_req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'unsafe-inline'; connect-src 'self'");
    res.type('html').send(loyaltyPortalHtml);
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown API route.' } });
  });

  // Malformed JSON and other uncaught errors -> standard envelope.
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON.' } });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large.' } });
    }
    console.error('Unhandled error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error.' } });
  });

  return app;
}
