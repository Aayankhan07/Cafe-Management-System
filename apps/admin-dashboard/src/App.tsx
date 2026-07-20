import React, { useState, useEffect } from 'react';
import {
  Button,
  Input,
  Card,
  Badge,
  Modal
} from '@cafeos/design-system';

const API_BASE = 'http://localhost:4000/api';

interface KPIS {
  today_sales_minor: number;
  orders_count: number;
  average_ticket_minor: number;
  void_rate_percentage: number;
}

interface Ingredient {
  id: string;
  name: string;
  unit: string;
  reorder_point: number;
  reorder_qty: number;
  current_stock_qty: number;
}

interface COGSItem {
  id: string;
  name: string;
  quantity_sold: number;
  revenue_minor: number;
  total_cogs_minor: number;
  gross_margin_minor: number;
  margin_percentage: number;
}

interface AuditLog {
  id: string;
  actor_id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  before: string | null;
  after: string | null;
  reason: string | null;
  created_at: string;
}

export default function App() {
  // Authentication
  const [email, setEmail] = useState('admin@cafeos.dev');
  const [password, setPassword] = useState('CafeOS-2026-Secure!');
  const [token, setToken] = useState<string | null>(null);
  const [authError, setAuthError] = useState('');
  const [staffProfile, setStaffProfile] = useState<any>(null);

  // Active View
  const [activeTab, setActiveTab] = useState<'analytics' | 'inventory' | 'cogs' | 'audit'>('analytics');

  // View States
  const [kpis, setKpis] = useState<KPIS | null>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [cogsReport, setCogsReport] = useState<COGSItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // Stock Adjustment Modal
  const [isAdjustingStock, setIsAdjustingStock] = useState<Ingredient | null>(null);
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustReason, setAdjustReason] = useState<'receiving' | 'waste' | 'adjustment'>('receiving');

  // Trigger loads when token or tab changes
  useEffect(() => {
    if (token) {
      loadData();
    }
  }, [token, activeTab]);

  const loadData = () => {
    if (activeTab === 'analytics') {
      fetchKPIs();
      fetchOrders();
    } else if (activeTab === 'inventory') {
      fetchIngredients();
    } else if (activeTab === 'cogs') {
      fetchCOGS();
    } else if (activeTab === 'audit') {
      fetchAuditLogs();
    }
  };

  // API Calls
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_BASE}/staff/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (res.ok) {
        setToken(data.token);
        setStaffProfile(data.staff);
        setAuthError('');
      } else {
        setAuthError(data.error?.message || 'Login failed.');
      }
    } catch (err) {
      setAuthError('Connection error to server.');
    }
  };

  const fetchKPIs = async () => {
    try {
      const res = await fetch(`${API_BASE}/reports/kpis`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) setKpis(data.kpis);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchOrders = async () => {
    try {
      const res = await fetch(`${API_BASE}/orders?limit=20`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) setOrders(data.orders || []);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchIngredients = async () => {
    try {
      const res = await fetch(`${API_BASE}/inventory/ingredients`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) setIngredients(data.ingredients || []);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchCOGS = async () => {
    try {
      const res = await fetch(`${API_BASE}/reports/cogs`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) setCogsReport(data.cogs_report || []);
    } catch (err) {
      console.error(err);
    }
  };

  const fetchAuditLogs = async () => {
    try {
      const res = await fetch(`${API_BASE}/reports/audit-logs?limit=30`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) setAuditLogs(data.audit_logs || []);
    } catch (err) {
      console.error(err);
    }
  };

  const handleAdjustStockSubmit = async () => {
    if (!isAdjustingStock) return;
    const delta = parseFloat(adjustQty);
    if (isNaN(delta)) {
      alert('Please enter a valid numeric value');
      return;
    }

    // Waste is a subtraction
    const finalDelta = adjustReason === 'waste' ? -Math.abs(delta) : delta;

    try {
      const res = await fetch(`${API_BASE}/inventory/adjust`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          ingredient_id: isAdjustingStock.id,
          delta_qty: finalDelta,
          reason: adjustReason,
        }),
      });

      const data = await res.json();
      if (res.ok) {
        alert('Stock adjusted successfully.');
        setIsAdjustingStock(null);
        setAdjustQty('');
        fetchIngredients();
      } else {
        alert(data.error?.message || 'Adjustment failed.');
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleLogout = () => {
    setToken(null);
    setStaffProfile(null);
  };

  // 1. Unauthenticated Login Screen
  if (!token) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', gap: '24px', backgroundColor: 'var(--bg-base)' }}>
        <h1 style={{ fontSize: '32px', fontWeight: 700, color: 'var(--accent-primary)' }}>☕ CaféOS HQ</h1>
        <Card elevation="lg" style={{ padding: '32px', width: '380px' }}>
          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <h2 style={{ textAlign: 'center', color: 'var(--text-primary)', marginBottom: '8px' }}>Manager Dashboard Access</h2>
            <Input
              label="Email Account"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Input
              label="Password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {authError && (
              <div style={{ color: 'var(--status-error)', fontSize: '13px', textAlign: 'center' }}>
                {authError}
              </div>
            )}
            <Button variant="accent" type="submit" style={{ height: '48px', fontWeight: 700, fontSize: '16px', borderRadius: '12px' }}>
              Verify & Enter Dashboard
            </Button>
          </form>
        </Card>
      </div>
    );
  }

  // 2. Dashboard Layout
  return (
    <div style={{ display: 'flex', height: '100vh', backgroundColor: 'var(--bg-base)' }}>
      {/* Sidebar Navigation */}
      <div style={{ width: '260px', backgroundColor: 'var(--surface-raised)', borderRight: '1px solid var(--shadow-dark)', display: 'flex', flexDirection: 'column', padding: '24px 16px', justifyContent: 'space-between', boxShadow: 'var(--elevation-raised-sm)', zIndex: 10 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '32px' }}>
          <h2 style={{ fontSize: '22px', fontWeight: 700, color: 'var(--accent-primary)', paddingLeft: '8px' }}>CaféOS Admin</h2>

          <nav style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <Button
              onClick={() => setActiveTab('analytics')}
              variant={activeTab === 'analytics' ? 'accent' : 'neutral'}
              style={{ justifyContent: 'flex-start', padding: '12px 16px', borderRadius: '12px', fontSize: '15px' }}
            >
              📈 Financial KPIs
            </Button>
            <Button
              onClick={() => setActiveTab('inventory')}
              variant={activeTab === 'inventory' ? 'accent' : 'neutral'}
              style={{ justifyContent: 'flex-start', padding: '12px 16px', borderRadius: '12px', fontSize: '15px' }}
            >
              📦 Branch Stock
            </Button>
            <Button
              onClick={() => setActiveTab('cogs')}
              variant={activeTab === 'cogs' ? 'accent' : 'neutral'}
              style={{ justifyContent: 'flex-start', padding: '12px 16px', borderRadius: '12px', fontSize: '15px' }}
            >
              📊 COGS & Margins
            </Button>
            <Button
              onClick={() => setActiveTab('audit')}
              variant={activeTab === 'audit' ? 'accent' : 'neutral'}
              style={{ justifyContent: 'flex-start', padding: '12px 16px', borderRadius: '12px', fontSize: '15px' }}
            >
              🛡️ Audit Logs
            </Button>
          </nav>
        </div>

        {/* User Info footer */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', borderTop: '1px solid var(--shadow-dark)', paddingTop: '16px' }}>
          <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', paddingLeft: '8px' }}>👤 {staffProfile?.name}</span>
          <Button onClick={handleLogout} style={{ padding: '8px 16px', fontSize: '13px' }}>Logout Account</Button>
        </div>
      </div>

      {/* Main Body view */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {/* Sub-header */}
        <header style={{ height: '72px', borderBottom: '1px solid var(--shadow-dark)', display: 'flex', alignItems: 'center', padding: '0 24px', backgroundColor: 'var(--surface-raised)' }}>
          <h1 style={{ fontSize: '22px', fontWeight: 700, color: 'var(--text-primary)', textTransform: 'capitalize' }}>
            {activeTab === 'cogs' ? 'Cost of Goods Sold (COGS)' : activeTab + ' panel'}
          </h1>
        </header>

        {/* View Scroll Area */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '24px' }}>
          {/* TAB 1: FINANCIAL KEY STATS */}
          {activeTab === 'analytics' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '24px' }}>
                <Card style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }}>Today's Sales Revenue</div>
                  <div style={{ fontSize: '32px', fontWeight: 700, color: 'var(--accent-primary)' }}>
                    ${kpis ? (kpis.today_sales_minor / 100).toFixed(2) : '0.00'}
                  </div>
                </Card>
                <Card style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }}>Transactions Completed</div>
                  <div style={{ fontSize: '32px', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {kpis?.orders_count || 0}
                  </div>
                </Card>
                <Card style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }}>Average Ticket Size</div>
                  <div style={{ fontSize: '32px', fontWeight: 700, color: 'var(--text-primary)' }}>
                    ${kpis ? (kpis.average_ticket_minor / 100).toFixed(2) : '0.00'}
                  </div>
                </Card>
                <Card style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }}>Order Void Rate</div>
                  <div style={{ fontSize: '32px', fontWeight: 700, color: kpis && kpis.void_rate_percentage > 5 ? 'var(--status-error)' : 'var(--text-primary)' }}>
                    {kpis?.void_rate_percentage || 0}%
                  </div>
                </Card>
              </div>

              {/* Orders History list */}
              <Card style={{ padding: '24px' }}>
                <h3 style={{ fontSize: '18px', fontWeight: 700, marginBottom: '16px' }}>Today's Sales Transactions</h3>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                    <thead>
                      <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                        <th>Order ID</th>
                        <th>Type</th>
                        <th>Created At</th>
                        <th>Total Amount</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orders.map((ord) => (
                        <tr key={ord.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                          <td style={{ fontSize: '14px', fontFamily: 'monospace' }}>{ord.id.slice(0, 8)}...</td>
                          <td style={{ textTransform: 'capitalize' }}>{ord.order_type.replace('_', ' ')}</td>
                          <td>{new Date(ord.created_at).toLocaleTimeString()}</td>
                          <td style={{ fontWeight: 600 }}>${(ord.total_minor / 100).toFixed(2)}</td>
                          <td>
                            <Badge
                              type={ord.status === 'COMPLETED' ? 'success' : ord.status === 'VOIDED' ? 'error' : 'warning'}
                              label={ord.status}
                              style={{ fontSize: '11px', padding: '3px 8px' }}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          )}

          {/* TAB 2: INVENTORY STOCK CONTROL */}
          {activeTab === 'inventory' && (
            <Card style={{ padding: '24px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                <h3 style={{ fontSize: '18px', fontWeight: 700 }}>Stock Balance Ledger</h3>
                <Button onClick={fetchIngredients} style={{ padding: '6px 12px', fontSize: '13px' }}>🔄 Refresh</Button>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                      <th>Ingredient Name</th>
                      <th>Current Balance</th>
                      <th>Unit</th>
                      <th>Reorder Point</th>
                      <th>Status Check</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ingredients.map((ing) => {
                      const isLow = ing.current_stock_qty < ing.reorder_point;
                      return (
                        <tr key={ing.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                          <td style={{ fontWeight: 600 }}>{ing.name}</td>
                          <td style={{ fontWeight: 700, color: ing.current_stock_qty < 0 ? 'var(--status-error)' : isLow ? 'var(--status-warning)' : 'inherit' }}>
                            {ing.current_stock_qty}
                          </td>
                          <td>{ing.unit}</td>
                          <td>{ing.reorder_point}</td>
                          <td>
                            {ing.current_stock_qty < 0 ? (
                              <Badge type="error" label="Oversold Risk" />
                            ) : isLow ? (
                              <Badge type="warning" label="Low Stock" />
                            ) : (
                              <Badge type="success" label="Healthy" />
                            )}
                          </td>
                          <td>
                            <Button
                              onClick={() => setIsAdjustingStock(ing)}
                              style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                            >
                              ⚙️ Adjust Stock
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* TAB 3: COGS & REVENUE MARGINS */}
          {activeTab === 'cogs' && (
            <Card style={{ padding: '24px' }}>
              <h3 style={{ fontSize: '18px', fontWeight: 700, marginBottom: '16px' }}>Recipe Cost Analysis & Gross Margins</h3>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                      <th>Menu Item</th>
                      <th>Qty Sold</th>
                      <th>Revenue</th>
                      <th>Recipe Cost (COGS)</th>
                      <th>Gross Margin</th>
                      <th>Margin %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cogsReport.map((item) => (
                      <tr key={item.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                        <td style={{ fontWeight: 600 }}>{item.name}</td>
                        <td>{item.quantity_sold}</td>
                        <td>${(item.revenue_minor / 100).toFixed(2)}</td>
                        <td>${(item.total_cogs_minor / 100).toFixed(2)}</td>
                        <td style={{ fontWeight: 600, color: item.gross_margin_minor >= 0 ? 'var(--status-success)' : 'var(--status-error)' }}>
                          ${(item.gross_margin_minor / 100).toFixed(2)}
                        </td>
                        <td>
                          <Badge
                            type={item.margin_percentage > 50 ? 'success' : item.margin_percentage > 25 ? 'info' : 'warning'}
                            label={`${item.margin_percentage}%`}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* TAB 4: AUDIT LOGS */}
          {activeTab === 'audit' && (
            <Card style={{ padding: '24px' }}>
              <h3 style={{ fontSize: '18px', fontWeight: 700, marginBottom: '16px' }}>Immutable Event Audit Trail</h3>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                      <th>Timestamp</th>
                      <th>Action</th>
                      <th>Target Entity</th>
                      <th>Entity ID</th>
                      <th>Notes / Approval Chain</th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditLogs.map((log) => (
                      <tr key={log.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '56px', color: 'var(--text-primary)' }}>
                        <td style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
                          {new Date(log.created_at).toLocaleString()}
                        </td>
                        <td>
                          <Badge type="info" label={log.action} style={{ fontSize: '11px', padding: '3px 8px' }} />
                        </td>
                        <td>{log.entity_type}</td>
                        <td style={{ fontSize: '12px', fontFamily: 'monospace' }}>{log.entity_id.slice(0, 8)}...</td>
                        <td style={{ fontSize: '14px', maxWidth: '300px', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                          {log.reason || 'System Automations'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      </div>

      {/* Manual Stock Adjust Modal */}
      <Modal
        isOpen={!!isAdjustingStock}
        onClose={() => setIsAdjustingStock(null)}
        title={`Adjust Stock for ${isAdjustingStock?.name}`}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', padding: '8px 0' }}>
          <div>
            <div style={{ fontWeight: 600, marginBottom: '8px', color: 'var(--text-primary)' }}>Adjustment Operation</div>
            <div style={{ display: 'flex', gap: '12px' }}>
              {['receiving', 'waste', 'adjustment'].map((r) => (
                <Button
                  key={r}
                  onClick={() => setAdjustReason(r as any)}
                  variant={adjustReason === r ? 'accent' : 'neutral'}
                  style={{ flex: 1, textTransform: 'capitalize' }}
                >
                  {r}
                </Button>
              ))}
            </div>
          </div>

          <Input
            label={`Adjustment Quantity (${isAdjustingStock?.unit})`}
            type="number"
            value={adjustQty}
            onChange={(e) => setAdjustQty(e.target.value)}
            placeholder="e.g. 500"
          />

          <Button variant="accent" onClick={handleAdjustStockSubmit} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Submit Stock Movement Ledger
          </Button>
        </div>
      </Modal>
    </div>
  );
}
