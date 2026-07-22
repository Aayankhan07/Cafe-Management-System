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

// Loyalty Customer Lookup API
app.get('/api/loyalty/lookup', async (req, res) => {
  const query = req.query.query as string;
  if (!query) {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Query parameter is required.' } });
  }
  try {
    const customer = await prisma.customer.findFirst({
      where: {
        OR: [
          { name: { contains: query } },
          { contact_hashed: query }
        ]
      },
      include: {
        loyalty_account: true,
        orders: {
          take: 5,
          orderBy: { created_at: 'desc' },
          include: {
            items: {
              include: {
                menu_item: true,
              }
            }
          }
        }
      }
    });

    if (!customer) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Customer loyalty account not found.' } });
    }

    res.json({ customer });
  } catch (err) {
    console.error('Loyalty lookup error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to lookup loyalty account.' } });
  }
});

// Loyalty Portal Page
app.get('/loyalty', async (req, res) => {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>CaféOS Customer Loyalty Portal</title>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;800&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg-base: #1A1D24;
      --surface-card: #252830;
      --accent-primary: #D15741;
      --accent-gold: #D4AF37;
      --accent-silver: #C0C0C0;
      --accent-bronze: #CD7F32;
      --text-primary: #EDEFF3;
      --text-secondary: #9CA3AF;
      --border-color: rgba(255, 255, 255, 0.08);
    }
    body {
      margin: 0;
      font-family: 'Inter', sans-serif;
      background-color: var(--bg-base);
      color: var(--text-primary);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: 20px;
      box-sizing: border-box;
    }
    .container {
      width: 100%;
      max-width: 480px;
      display: flex;
      flex-direction: column;
      gap: 24px;
    }
    .header {
      text-align: center;
    }
    .header h1 {
      font-family: 'Outfit', sans-serif;
      font-size: 32px;
      font-weight: 800;
      color: var(--accent-primary);
      margin: 0;
      letter-spacing: -0.5px;
    }
    .header p {
      color: var(--text-secondary);
      margin: 8px 0 0 0;
      font-size: 14px;
    }
    .card {
      background-color: var(--surface-card);
      border: 1px solid var(--border-color);
      border-radius: 20px;
      padding: 24px;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25);
    }
    .search-box {
      display: flex;
      gap: 12px;
      margin-top: 8px;
    }
    input {
      flex: 1;
      height: 48px;
      border-radius: 12px;
      border: 1px solid var(--border-color);
      background-color: #1F2229;
      color: var(--text-primary);
      padding: 0 16px;
      font-size: 15px;
      outline: none;
      box-shadow: inset 0 2px 4px rgba(0, 0, 0, 0.2);
    }
    button {
      height: 48px;
      padding: 0 24px;
      border-radius: 12px;
      border: none;
      background-color: var(--accent-primary);
      color: #FFFFFF;
      font-weight: 700;
      font-size: 15px;
      cursor: pointer;
      transition: opacity 0.2s ease;
    }
    button:hover {
      opacity: 0.9;
    }
    .loyalty-info {
      display: flex;
      flex-direction: column;
      gap: 20px;
      margin-top: 12px;
    }
    .points-badge {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 16px;
      background-color: #1F2229;
      border-radius: 14px;
      border: 1px solid var(--border-color);
    }
    .points-number {
      font-family: 'Outfit', sans-serif;
      font-size: 36px;
      font-weight: 800;
      color: var(--accent-primary);
    }
    .tier-badge {
      padding: 4px 12px;
      border-radius: 20px;
      font-weight: 700;
      text-transform: uppercase;
      font-size: 11px;
      letter-spacing: 0.5px;
    }
    .tier-bronze { background-color: rgba(205, 127, 50, 0.2); color: #CD7F32; }
    .tier-silver { background-color: rgba(192, 192, 192, 0.2); color: #C0C0C0; }
    .tier-gold { background-color: rgba(212, 175, 55, 0.2); color: #D4AF37; }
    .history-title {
      font-size: 14px;
      color: var(--text-secondary);
      font-weight: 600;
      margin: 12px 0 8px 0;
    }
    .order-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 12px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.04);
    }
    .order-row:last-child {
      border: none;
    }
    .order-items {
      font-size: 13px;
      font-weight: 500;
      color: var(--text-primary);
    }
    .order-meta {
      font-size: 11px;
      color: var(--text-secondary);
      margin-top: 4px;
    }
    .order-price {
      font-weight: 700;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>CaféOS Loyalty</h1>
      <p>Enter name or number to check your rewards</p>
    </div>
    
    <div class="card">
      <div class="search-box">
        <input type="text" id="queryInput" placeholder="Name or Hashed Number" value="Tx Customer">
        <button onclick="lookupLoyalty()">Check</button>
      </div>
      <div id="errorArea" style="color: #EF4444; font-size: 13px; text-align: center; margin-top: 16px; display: none;"></div>
    </div>
    
    <div id="resultCard" class="card" style="display: none;">
      <div class="loyalty-info">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <h2 id="custName" style="margin: 0; font-family: 'Outfit', sans-serif; font-size: 22px;"></h2>
          <span id="custTier" class="tier-badge"></span>
        </div>
        
        <div class="points-badge">
          <div>
            <div style="font-size: 12px; color: var(--text-secondary); font-weight: 600; text-transform: uppercase;">Points Balance</div>
            <div id="custPoints" class="points-number">0</div>
          </div>
          <svg style="width: 42px; height: 42px; fill: var(--accent-primary);" viewBox="0 0 24 24"><path d="M12,17.27L18.18,21L16.54,13.97L22,9.24L14.81,8.62L12,2L9.19,8.62L2,9.24L7.45,13.97L5.82,21L12,17.27Z"/></svg>
        </div>
        
        <div>
          <div class="history-title">Recent Purchase History</div>
          <div id="orderList" style="background-color: #1F2229; border-radius: 14px; border: 1px solid var(--border-color); display: flex; flexDirection: column; overflow: hidden;">
          </div>
        </div>
      </div>
    </div>
  </div>

  <script>
    async function lookupLoyalty() {
      const query = document.getElementById('queryInput').value;
      const errorArea = document.getElementById('errorArea');
      const resultCard = document.getElementById('resultCard');
      
      errorArea.style.display = 'none';
      resultCard.style.display = 'none';
      
      if (!query) return;
      
      try {
        const res = await fetch('/api/loyalty/lookup?query=' + encodeURIComponent(query));
        const data = await res.json();
        
        if (!res.ok) {
          errorArea.innerText = data.error?.message || 'Loyalty account lookup failed.';
          errorArea.style.display = 'block';
          return;
        }
        
        const customer = data.customer;
        document.getElementById('custName').innerText = customer.name;
        
        const tier = customer.loyalty_account?.tier || 'bronze';
        const tierBadge = document.getElementById('custTier');
        tierBadge.innerText = tier;
        tierBadge.className = 'tier-badge tier-' + tier;
        
        document.getElementById('custPoints').innerText = customer.loyalty_account?.points_balance || 0;
        
        const orderList = document.getElementById('orderList');
        orderList.innerHTML = '';
        
        const orders = customer.orders || [];
        if (orders.length === 0) {
          orderList.innerHTML = '<div style="padding: 16px; text-align: center; font-size: 13px; color: var(--text-secondary);">No recent orders found.</div>';
        } else {
          orders.forEach(order => {
            const itemsText = order.items.map(i => i.menu_item?.name || 'Item').join(', ');
            const dateStr = new Date(order.created_at).toLocaleDateString() + ' ' + new Date(order.created_at).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
            
            const row = document.createElement('div');
            row.className = 'order-row';
            row.innerHTML = \`
              <div style="flex: 1; min-width: 0; padding-right: 12px;">
                <div class="order-items" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">\${itemsText}</div>
                <div class="order-meta">\${dateStr} • <span style="text-transform: uppercase; font-weight: 600;">\${order.status}</span></div>
              </div>
              <div class="order-price">\$\${(order.total_minor / 100).toFixed(2)}</div>
            \`;
            orderList.appendChild(row);
          });
        }
        
        resultCard.style.display = 'block';
      } catch (err) {
        console.error(err);
        errorArea.innerText = 'Connection error.';
        errorArea.style.display = 'block';
      }
    }
    
    // Auto lookup on load if search has value
    window.onload = () => {
      if (document.getElementById('queryInput').value) {
        lookupLoyalty();
      }
    }
  </script>
</body>
</html>`;
  res.send(html);
});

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
            recipes: {
              include: {
                ingredient: true,
              },
            },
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
