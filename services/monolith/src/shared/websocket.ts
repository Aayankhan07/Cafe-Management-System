import * as http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { eventBus } from './event-bus';
import { Principal, principalForToken, principalForDeviceKey, hasCrossBranchScope, getBranchCompanyId } from './auth';
import { config } from './config';

// Events pushed to clients. Each payload carries a branchId and is only delivered to
// principals allowed to see that branch.
const BROADCAST_EVENTS = [
  'order.placed',
  'order.item.status_changed',
  'order.completed',
  'order.voided',
  'order.refunded',
  'payment.captured',
  'inventory.low_stock',
  'inventory.oversell_risk',
  'menu.item_86d',
  'menu.updated',
];

interface Client {
  ws: WebSocket;
  principal: Principal;
}

export function attachWebSocket(server: http.Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  const clients = new Set<Client>();

  server.on('upgrade', async (request, socket, head) => {
    try {
      const origin = request.headers.origin;
      if (origin && !config.corsOrigins.includes(origin)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        return socket.destroy();
      }

      const url = new URL(request.url || '/', 'http://localhost');
      const token = url.searchParams.get('token');
      const deviceKey = url.searchParams.get('device_key');
      const principal = token ? await principalForToken(token) : deviceKey ? await principalForDeviceKey(deviceKey) : null;

      if (!principal) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        return socket.destroy();
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        const client: Client = { ws, principal };
        clients.add(client);
        ws.send(JSON.stringify({ type: 'welcome', message: 'Connected to CaféOS Live Sync Bus' }));
        ws.on('close', () => clients.delete(client));
        ws.on('error', (err) => console.error('[WebSocket] Client error:', err.message));
      });
    } catch (err) {
      console.error('[WebSocket] Upgrade failed:', err);
      socket.destroy();
    }
  });

  async function canSee(p: Principal, branchId: string | undefined) {
    if (!branchId) return false;
    if (p.branch_id === branchId) return true;
    if (!hasCrossBranchScope(p)) return false;
    return (await getBranchCompanyId(branchId)) === p.company_id;
  }

  for (const type of BROADCAST_EVENTS) {
    eventBus.subscribe(type, async (data: any) => {
      const branchId = data?.branchId ?? data?.order?.branch_id;
      const message = JSON.stringify({ type, data });
      for (const c of clients) {
        if (c.ws.readyState !== WebSocket.OPEN) continue;
        // menu.updated without a branch is company-wide.
        const visible = type === 'menu.updated' && !branchId ? data?.companyId === c.principal.company_id : await canSee(c.principal, branchId);
        if (visible) c.ws.send(message);
      }
    });
  }

  // Drop dead connections.
  const heartbeat = setInterval(() => {
    for (const c of clients) {
      if (c.ws.readyState !== WebSocket.OPEN) clients.delete(c);
    }
  }, 30_000);
  heartbeat.unref();

  return wss;
}
