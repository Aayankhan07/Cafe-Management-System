import express from 'express';
import cors from 'cors';
import * as http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { prisma } from './shared/db';
import { eventBus } from './shared/event-bus';
import { staffRouter } from './modules/staff/staff.controller';
import { orderRouter } from './modules/order/order.controller';
import { inventoryRouter } from './modules/inventory/inventory.controller';
import { paymentRouter } from './modules/payment/payment.controller';
import { reportingRouter } from './modules/reporting/reporting.controller';

const app = express();
const port = process.env.PORT || 4000;

app.use(cors());
app.use(express.json());

// Bind routers
app.use('/api/staff', staffRouter);
app.use('/api/orders', orderRouter);
app.use('/api/inventory', inventoryRouter);
app.use('/api/payments', paymentRouter);
app.use('/api/reports', reportingRouter);

// 1. Get Menu (Categories + Items + Modifiers)
app.get('/api/menu', async (req, res) => {
  try {
    const categories = await prisma.menuCategory.findMany({
      orderBy: { sort_order: 'asc' },
      include: {
        items: {
          where: { is_active: true },
          include: {
            modifiers: {
              include: { group: true },
            },
            recipes: true,
          },
        },
      },
    });
    res.json({ categories });
  } catch (err) {
    console.error('Fetch menu error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to fetch menu.' } });
  }
});

// 2. Get Tables
app.get('/api/tables', async (req, res) => {
  try {
    const tables = await prisma.table.findMany({
      orderBy: { label: 'asc' },
    });
    res.json({ tables });
  } catch (err) {
    console.error('Fetch tables error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to fetch tables.' } });
  }
});

// 3. Get Customers (for checkout selection)
app.get('/api/customers', async (req, res) => {
  try {
    const customers = await prisma.customer.findMany({
      include: { loyalty_account: true },
    });
    res.json({ customers });
  } catch (err) {
    console.error('Fetch customers error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to fetch customers.' } });
  }
});

// 4. Health Check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date() });
});

// Create HTTP and WebSocket server
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

// Manage WebSocket clients
const clients = new Set<WebSocket>();

wss.on('connection', (ws: WebSocket) => {
  clients.add(ws);
  console.log(`[WebSocket] Client connected (Total: ${clients.size})`);

  ws.send(JSON.stringify({ type: 'welcome', message: 'Connected to CaféOS Live Sync Bus' }));

  ws.on('close', () => {
    clients.delete(ws);
    console.log(`[WebSocket] Client disconnected (Total: ${clients.size})`);
  });

  ws.on('error', (err) => {
    console.error('[WebSocket] Client error:', err);
  });
});

// Upgrade HTTP server to WebSocket on demand
server.on('upgrade', (request, socket, head) => {
  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request);
  });
});

// Broadcast event helpers
function broadcast(payload: any) {
  const data = JSON.stringify(payload);
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  }
}

// Wire EventBus events to real-time WebSockets broadcast
eventBus.subscribe('order.placed', (data) => {
  broadcast({ type: 'order.placed', data });
});

eventBus.subscribe('order.item.status_changed', (data) => {
  broadcast({ type: 'order.item.status_changed', data });
});

eventBus.subscribe('order.completed', (data) => {
  broadcast({ type: 'order.completed', data });
});

eventBus.subscribe('order.voided', (data) => {
  broadcast({ type: 'order.voided', data });
});

eventBus.subscribe('payment.captured', (data) => {
  broadcast({ type: 'payment.captured', data });
});

eventBus.subscribe('inventory.low_stock', (data) => {
  broadcast({ type: 'inventory.low_stock', data });
});

eventBus.subscribe('inventory.oversell_risk', (data) => {
  broadcast({ type: 'inventory.oversell_risk', data });
});

// Boot server
server.listen(port, () => {
  console.log(`=======================================================`);
  console.log(`☕ CaféOS Monolith Backend listening on port ${port}`);
  console.log(`⚡ Live WebSocket Server integrated`);
  console.log(`=======================================================`);
});
