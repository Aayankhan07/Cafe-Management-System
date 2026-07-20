import React, { useState, useEffect } from 'react';
import { Button, Card, Badge } from '@cafeos/design-system';

const API_BASE = 'http://localhost:4000/api';
const WS_BASE = 'ws://localhost:4000';

interface OrderItem {
  id: string;
  menu_item_id: string;
  menu_item: {
    name: string;
    station: string;
  };
  recipe_version_snapshot: number;
  quantity: number;
  modifiers_snapshot: string;
  station: string;
  item_status: string; // "new" | "acknowledged" | "in_progress" | "ready" | "served" | "voided"
}

interface Order {
  id: string;
  order_type: string;
  status: string;
  table?: { label: string } | null;
  table_id: string | null;
  created_at: string;
  items: OrderItem[];
}

export default function App() {
  const [activeStation, setActiveStation] = useState<string>('all'); // 'all' | 'kitchen' | 'espresso'
  const [orders, setOrders] = useState<Order[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [time, setTime] = useState(Date.now());

  // Periodically force re-render to update elapsed timers
  useEffect(() => {
    const timer = setInterval(() => setTime(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Fetch initial orders
  useEffect(() => {
    fetchActiveOrders();
    connectWebSocket();
  }, []);

  const fetchActiveOrders = async () => {
    try {
      const res = await fetch(`${API_BASE}/orders?limit=30`);
      const data = await res.json();
      if (res.ok) {
        // Filter orders that are not in terminal states (COMPLETED, VOIDED, ABANDONED)
        const active = (data.orders || []).filter((o: Order) =>
          ['PLACED', 'IN_PREPARATION', 'READY', 'SERVED'].includes(o.status)
        );
        setOrders(active);
      }
    } catch (err) {
      console.error('Error fetching KDS orders:', err);
    }
  };

  const connectWebSocket = () => {
    const ws = new WebSocket(WS_BASE);

    ws.onopen = () => {
      setWsConnected(true);
      console.log('[KDS WS] Connected to backend');
    };

    ws.onmessage = (event) => {
      const payload = JSON.parse(event.data);
      console.log('[KDS WS] Message received:', payload);

      // Refresh active orders when a new order is placed, updated, or paid
      if (
        payload.type === 'order.placed' ||
        payload.type === 'order.item.status_changed' ||
        payload.type === 'order.completed' ||
        payload.type === 'order.voided'
      ) {
        fetchActiveOrders();
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
      setTimeout(connectWebSocket, 5000); // Reconnect
    };
  };

  // Update item status on the backend
  const handleItemStatusClick = async (orderId: string, itemId: string, currentStatus: string) => {
    let nextStatus = 'acknowledged';
    if (currentStatus === 'new') nextStatus = 'acknowledged';
    else if (currentStatus === 'acknowledged') nextStatus = 'in_progress';
    else if (currentStatus === 'in_progress') nextStatus = 'ready';
    else if (currentStatus === 'ready') nextStatus = 'served';
    else return;

    try {
      const res = await fetch(`${API_BASE}/orders/${orderId}/items/${itemId}/status`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-staff-pin': '1234' // Default PIN bypass
        },
        body: JSON.stringify({ status: nextStatus }),
      });

      if (res.ok) {
        fetchActiveOrders();
      } else {
        const errData = await res.json();
        alert(errData.error?.message || 'Failed to update item status.');
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Bump entire ticket (transitions all non-served items to 'ready' or 'served')
  const handleBumpTicket = async (order: Order) => {
    try {
      const filteredItems = getItemsForStation(order.items);
      const unservedItems = filteredItems.filter(item => item.item_status !== 'served' && item.item_status !== 'voided');

      for (const item of unservedItems) {
        // Move directly to 'ready' or 'served'
        let targetStatus = item.item_status === 'ready' ? 'served' : 'ready';
        
        // If takeaway/delivery and moving to ready, it can bump off KDS
        await fetch(`${API_BASE}/orders/${order.id}/items/${item.id}/status`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-staff-pin': '1234'
          },
          body: JSON.stringify({ status: targetStatus }),
        });
      }
      fetchActiveOrders();
    } catch (err) {
      console.error(err);
    }
  };

  // Filter items matching active KDS station
  const getItemsForStation = (items: OrderItem[]) => {
    if (activeStation === 'all') return items;
    return items.filter(i => i.station === activeStation);
  };

  // Filter orders containing items for the current station
  const getFilteredOrders = () => {
    return orders
      .map(order => ({
        ...order,
        items: getItemsForStation(order.items)
      }))
      .filter(order => order.items.length > 0)
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()); // Oldest first
  };

  // Helper to render ticket elapsed times and alerts
  const renderElapsedTime = (createdAt: string) => {
    const elapsedSeconds = Math.floor((Date.now() - new Date(createdAt).getTime()) / 1000);
    const minutes = Math.floor(elapsedSeconds / 60);
    const seconds = elapsedSeconds % 60;
    const timeText = `${minutes}m ${seconds}s`;

    let badgeType: 'success' | 'warning' | 'error' = 'success';
    let statusText = 'Normal';

    if (elapsedSeconds >= 600) {
      badgeType = 'error';
      statusText = 'OVERDUE';
    } else if (elapsedSeconds >= 300) {
      badgeType = 'warning';
      statusText = 'LATE';
    }

    return { timeText, badgeType, statusText, overdue: elapsedSeconds >= 600 };
  };

  const filteredOrders = getFilteredOrders();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', backgroundColor: '#2B2F38', color: '#EDEFF3' }}>
      {/* KDS Header */}
      <header style={{ height: '72px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 24px', borderBottom: '1px solid #1E2127', backgroundColor: '#2B2F38', boxShadow: 'var(--elevation-raised-sm)', zIndex: 100 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <span style={{ fontSize: '24px', fontWeight: 700, color: 'var(--accent-primary)' }}>CaféOS KDS Screen</span>
          <Badge type={wsConnected ? 'success' : 'error'} label={wsConnected ? 'Live Connection' : 'Sync Offline'} />
        </div>

        {/* Station Selectors */}
        <div style={{ display: 'flex', gap: '12px' }}>
          {['all', 'kitchen', 'espresso'].map((station) => (
            <Button
              key={station}
              onClick={() => setActiveStation(station)}
              style={{
                padding: '8px 16px',
                borderRadius: '12px',
                backgroundColor: activeStation === station ? 'var(--accent-primary)' : '#363B46',
                color: activeStation === station ? '#FFFFFF' : '#EDEFF3',
                fontSize: '14px',
                fontWeight: 600,
                boxShadow: 'none'
              }}
            >
              {station === 'all' ? 'All Stations' : station.toUpperCase()}
            </Button>
          ))}
        </div>

        <span style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>
          Active tickets on screen: {filteredOrders.length}
        </span>
      </header>

      {/* Ticket Grid Area */}
      <div style={{ flex: 1, display: 'flex', gap: '20px', padding: '20px', overflowX: 'auto', alignItems: 'flex-start' }}>
        {filteredOrders.length === 0 ? (
          <div style={{ margin: 'auto', fontSize: '20px', color: 'var(--text-secondary)' }}>
            📭 No active tickets routing to this station.
          </div>
        ) : (
          filteredOrders.map((order) => {
            const timeReport = renderElapsedTime(order.created_at);

            return (
              <Card
                key={order.id}
                style={{
                  width: '300px',
                  flexShrink: 0,
                  backgroundColor: '#2B2F38',
                  border: timeReport.overdue ? '2px solid var(--status-error)' : 'none',
                  display: 'flex',
                  flexDirection: 'column',
                  maxHeight: '100%',
                  padding: '16px',
                  gap: '12px',
                  boxShadow: 'var(--elevation-raised-sm)'
                }}
              >
                {/* Ticket Title */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '18px', fontWeight: 700 }}>
                    {order.order_type === 'dine_in' ? `🪑 Table` : '🛍️ Takeaway'}
                  </span>
                  <Badge type={timeReport.badgeType} label={`${timeReport.statusText} (${timeReport.timeText})`} />
                </div>

                <div style={{ fontSize: '13px', color: '#A6ABB5' }}>
                  Placed: {new Date(order.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </div>

                {/* Ticket items list */}
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '10px', overflowY: 'auto', paddingRight: '4px' }}>
                  {order.items.map((item) => {
                    let modifiersList: any[] = [];
                    try {
                      modifiersList = JSON.parse(item.modifiers_snapshot);
                    } catch {}

                    return (
                      <div
                        key={item.id}
                        onClick={() => handleItemStatusClick(order.id, item.id, item.item_status)}
                        style={{
                          padding: '10px',
                          backgroundColor: '#363B46',
                          borderRadius: '8px',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '4px',
                          borderLeft: item.item_status === 'served'
                            ? '4px solid var(--accent-secondary)'
                            : item.item_status === 'ready'
                            ? '4px solid var(--accent-info)'
                            : '4px solid var(--accent-primary)'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                          <div>{item.quantity}x {item.menu_item.name}</div>
                          <span style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--accent-secondary)' }}>
                            {item.item_status}
                          </span>
                        </div>

                        {modifiersList.length > 0 && (
                          <div style={{ fontSize: '12px', color: '#A6ABB5' }}>
                            {modifiersList.map(m => m.name).join(', ')}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Bump Ticket Footer Button */}
                <Button
                  variant="accent"
                  onClick={() => handleBumpTicket(order)}
                  style={{
                    height: '64px', // Touch screen specification requirement
                    borderRadius: '12px',
                    fontSize: '18px',
                    fontWeight: 700,
                    backgroundColor: 'var(--accent-secondary)',
                    boxShadow: 'none'
                  }}
                >
                  Bump Ticket ✅
                </Button>
              </Card>
            );
          })
        )}
      </div>
    </div>
  );
}
