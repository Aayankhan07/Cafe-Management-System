import * as http from 'http';
import { createApp } from './app';
import { prisma } from './shared/db';
import { config } from './shared/config';
import { ensureDefaultRoles } from './shared/auth';
import { secretLookup } from './shared/security';
import { attachWebSocket } from './shared/websocket';

const port = process.env.PORT || 4000;

// Development convenience: make sure one KDS terminal accepts the dev device key,
// so a fresh or older dev database works with the KDS app's default .env.development.
async function ensureDevDeviceKey() {
  if (config.isProduction) return;
  const key = process.env.SEED_KDS_DEVICE_KEY || 'dev-kds-device-key';
  const lookup = secretLookup(`device:${key}`);
  const holder = await prisma.terminal.findUnique({ where: { device_key_lookup: lookup } });
  if (holder) return;
  const kds = await prisma.terminal.findFirst({ where: { type: 'kds' }, orderBy: { id: 'asc' } });
  if (kds) {
    await prisma.terminal.update({ where: { id: kds.id }, data: { device_key_lookup: lookup } });
    console.log(`[Dev] Assigned the dev KDS device key to terminal ${kds.id}.`);
  }
}

async function main() {
  await ensureDefaultRoles();
  await ensureDevDeviceKey();

  const server = http.createServer(createApp());
  attachWebSocket(server);

  server.listen(port, () => {
    console.log(`=======================================================`);
    console.log(`☕ CaféOS Monolith Backend listening on port ${port}`);
    console.log(`⚡ Live WebSocket Server integrated`);
    if (config.paymentGateway === 'mock') console.log('💳 Payment gateway: MOCK (development only)');
    console.log(`=======================================================`);
  });

  const shutdown = async () => {
    server.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start CaféOS backend:', err);
  process.exit(1);
});
