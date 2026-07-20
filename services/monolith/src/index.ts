import express, { Response } from 'express';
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
import { authenticate, requirePermission, AuthenticatedRequest } from './shared/auth';
import { writeAuditLog } from './shared/audit-logger';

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
    const includeArchived = req.query.include_archived === 'true';
    const categories = await prisma.menuCategory.findMany({
      orderBy: { sort_order: 'asc' },
      include: {
        items: {
          where: includeArchived ? undefined : { is_active: true },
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

// 5. Create Menu Item
app.post('/api/menu/items', authenticate, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  const { category_id, name, base_price_minor, station } = req.body;
  if (!category_id || !name || base_price_minor === undefined || !station) {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'category_id, name, base_price_minor, and station are required.' } });
  }

  try {
    const branch = await prisma.branch.findUnique({
      where: { id: req.staff!.branch_id },
    });

    if (!branch) {
      return res.status(404).json({ error: { code: 'BRANCH_NOT_FOUND', message: 'Staff branch not found.' } });
    }

    const item = await prisma.menuItem.create({
      data: {
        company_id: branch.company_id,
        category_id,
        name,
        base_price_minor: parseInt(base_price_minor),
        station,
        is_active: true,
      },
    });

    await writeAuditLog({
      actorId: req.staff!.id,
      action: 'menu.item.create',
      entityType: 'MenuItem',
      entityId: item.id,
      after: item,
    });

    res.json({ item });
  } catch (err) {
    console.error('Create menu item error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to create menu item.' } });
  }
});

// 6. Soft Delete (Archive) Menu Item
app.delete('/api/menu/items/:id', authenticate, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  try {
    const item = await prisma.menuItem.update({
      where: { id },
      data: { is_active: false },
    });

    await writeAuditLog({
      actorId: req.staff!.id,
      action: 'menu.item.archive',
      entityType: 'MenuItem',
      entityId: id,
      before: { is_active: true },
      after: { is_active: false },
    });

    res.json({ success: true, item });
  } catch (err) {
    console.error('Archive menu item error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to archive menu item.' } });
  }
});

// 7. Restore (Unarchive) Menu Item
app.post('/api/menu/items/:id/restore', authenticate, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  try {
    const item = await prisma.menuItem.update({
      where: { id },
      data: { is_active: true },
    });

    await writeAuditLog({
      actorId: req.staff!.id,
      action: 'menu.item.restore',
      entityType: 'MenuItem',
      entityId: id,
      before: { is_active: false },
      after: { is_active: true },
    });

    res.json({ success: true, item });
  } catch (err) {
    console.error('Restore menu item error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to restore menu item.' } });
  }
});

// 8. Get All Branches
app.get('/api/branches', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branches = await prisma.branch.findMany({
      orderBy: { name: 'asc' },
    });
    res.json({ branches });
  } catch (err) {
    console.error('Fetch branches error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to fetch branches.' } });
  }
});

// 9. Create Branch
app.post('/api/branches', authenticate, requirePermission('staff:manage'), async (req: AuthenticatedRequest, res: Response) => {
  const { name, address, timezone, currency, locale } = req.body;
  if (!name || !address) {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Name and address are required.' } });
  }
  try {
    const firstBranch = await prisma.branch.findFirst();
    const companyId = firstBranch ? firstBranch.company_id : '';
    const regionId = firstBranch ? firstBranch.region_id : '';

    const newBranch = await prisma.branch.create({
      data: {
        company_id: companyId,
        region_id: regionId,
        name,
        address,
        timezone: timezone || 'America/New_York',
        currency: currency || 'USD',
        locale: locale || 'en-US',
      },
    });

    // Auto-seed default ingredients
    const defaultIngredients = [
      { name: 'Espresso Roast Beans', unit: 'g', reorder_point: 3000, reorder_qty: 10000 },
      { name: 'Drip Coffee Beans', unit: 'g', reorder_point: 2000, reorder_qty: 5000 },
      { name: 'Whole Milk', unit: 'ml', reorder_point: 5000, reorder_qty: 10000 },
      { name: 'Oat Milk', unit: 'ml', reorder_point: 3000, reorder_qty: 8000 },
      { name: 'Uji Matcha Powder', unit: 'g', reorder_point: 200, reorder_qty: 500 },
      { name: 'Frozen Chocolate Croissants', unit: 'pcs', reorder_point: 10, reorder_qty: 30 },
      { name: 'Frozen Blueberry Muffins', unit: 'pcs', reorder_point: 10, reorder_qty: 30 },
      { name: 'Turkey Breast Slices', unit: 'pcs', reorder_point: 15, reorder_qty: 50 },
      { name: 'Panini Bread Loaves', unit: 'pcs', reorder_point: 10, reorder_qty: 30 },
    ];

    for (const ing of defaultIngredients) {
      await prisma.ingredient.create({
        data: {
          branch_id: newBranch.id,
          ...ing,
        },
      });
    }

    res.json({ branch: newBranch });
  } catch (err) {
    console.error('Create branch error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to create branch.' } });
  }
});

// 10. Update Branch
app.put('/api/branches/:id', authenticate, requirePermission('staff:manage'), async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { name, address, timezone, currency, locale } = req.body;
  try {
    const updatedBranch = await prisma.branch.update({
      where: { id },
      data: { name, address, timezone, currency, locale },
    });
    res.json({ branch: updatedBranch });
  } catch (err) {
    console.error('Update branch error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to update branch.' } });
  }
});

// 11. Delete Branch
app.delete('/api/branches/:id', authenticate, requirePermission('staff:manage'), async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  try {
    const ordersCount = await prisma.order.count({ where: { branch_id: id } });
    if (ordersCount > 0) {
      return res.status(400).json({
        error: {
          code: 'ACTIVE_ORDERS_EXIST',
          message: 'Cannot delete branch because it has transactional order history.',
        },
      });
    }
    await prisma.branch.delete({ where: { id } });
    res.json({ success: true });
  } catch (err) {
    console.error('Delete branch error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to delete branch.' } });
  }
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
