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
  const [activeTab, setActiveTab] = useState<'analytics' | 'inventory' | 'cogs' | 'audit' | 'menu' | 'branches'>('analytics');

  // View States
  const [kpis, setKpis] = useState<KPIS | null>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [cogsReport, setCogsReport] = useState<COGSItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');

  // Stock Adjustment Modal
  const [isAdjustingStock, setIsAdjustingStock] = useState<Ingredient | null>(null);
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustReason, setAdjustReason] = useState<'receiving' | 'waste' | 'adjustment'>('receiving');

  // Add Ingredient Modal
  const [isAddingIngredient, setIsAddingIngredient] = useState(false);
  const [newIngName, setNewIngName] = useState('');
  const [newIngUnit, setNewIngUnit] = useState('g');
  const [newIngReorderPoint, setNewIngReorderPoint] = useState('100');
  const [newIngReorderQty, setNewIngReorderQty] = useState('500');

  // Menu Management States
  const [categories, setCategories] = useState<any[]>([]);
  const [isAddingMenuItem, setIsAddingMenuItem] = useState(false);
  const [newItemName, setNewItemName] = useState('');
  const [newItemCategoryId, setNewItemCategoryId] = useState('');
  const [newItemPrice, setNewItemPrice] = useState('4.50');
  const [newItemStation, setNewItemStation] = useState('kitchen');

  // Branch Management CRUD States
  const [isAddingBranch, setIsAddingBranch] = useState(false);
  const [isEditingBranch, setIsEditingBranch] = useState<any | null>(null);

  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchAddress, setNewBranchAddress] = useState('');
  const [newBranchTimezone, setNewBranchTimezone] = useState('America/New_York');
  const [newBranchCurrency, setNewBranchCurrency] = useState('USD');
  const [newBranchLocale, setNewBranchLocale] = useState('en-US');

  const [editBranchName, setEditBranchName] = useState('');
  const [editBranchAddress, setEditBranchAddress] = useState('');
  const [editBranchTimezone, setEditBranchTimezone] = useState('America/New_York');
  const [editBranchCurrency, setEditBranchCurrency] = useState('USD');
  const [editBranchLocale, setEditBranchLocale] = useState('en-US');

  // Trigger loads when token, tab, or selected branch changes
  useEffect(() => {
    if (token) {
      loadData();
    }
  }, [token, activeTab, selectedBranchId]);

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
    } else if (activeTab === 'menu') {
      fetchMenu();
    } else if (activeTab === 'branches') {
      fetchBranches(token || '');
    }
  };

  const fetchMenu = async () => {
    try {
      const res = await fetch(`${API_BASE}/menu?include_archived=true`);
      const data = await res.json();
      if (res.ok) {
        setCategories(data.categories || []);
        if (data.categories?.length > 0 && !newItemCategoryId) {
          setNewItemCategoryId(data.categories[0].id);
        }
      }
    } catch (err) {
      console.error('Error fetching menu:', err);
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
        setSelectedBranchId(data.staff.branch_id);
        setAuthError('');
        fetchBranches(data.token);
      } else {
        setAuthError(data.error?.message || 'Login failed.');
      }
    } catch (err) {
      setAuthError('Connection error to server.');
    }
  };

  const fetchBranches = async (authToken: string) => {
    try {
      const res = await fetch(`${API_BASE}/branches`, {
        headers: { 'Authorization': `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (res.ok) {
        setBranches(data.branches || []);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleAddBranchSubmit = async () => {
    if (!newBranchName || !newBranchAddress) {
      alert('Name and Address are required.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/branches`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          name: newBranchName,
          address: newBranchAddress,
          timezone: newBranchTimezone,
          currency: newBranchCurrency,
          locale: newBranchLocale,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        alert('Branch created successfully!');
        setIsAddingBranch(false);
        setNewBranchName('');
        setNewBranchAddress('');
        fetchBranches(token || '');
      } else {
        alert(data.error?.message || 'Failed to create branch.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const handleEditBranchSubmit = async () => {
    if (!isEditingBranch) return;
    try {
      const res = await fetch(`${API_BASE}/branches/${isEditingBranch.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          name: editBranchName,
          address: editBranchAddress,
          timezone: editBranchTimezone,
          currency: editBranchCurrency,
          locale: editBranchLocale,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        alert('Branch updated successfully!');
        setIsEditingBranch(null);
        fetchBranches(token || '');
      } else {
        alert(data.error?.message || 'Failed to update branch.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const handleDeleteBranch = async (id: string) => {
    if (!confirm('Are you sure you want to delete this branch?')) return;
    try {
      const res = await fetch(`${API_BASE}/branches/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) {
        alert('Branch deleted successfully.');
        fetchBranches(token || '');
      } else {
        alert(data.error?.message || 'Deletion failed.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const fetchKPIs = async () => {
    try {
      const res = await fetch(`${API_BASE}/reports/kpis?branchId=${selectedBranchId}`, {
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
      const res = await fetch(`${API_BASE}/orders?limit=20&branchId=${selectedBranchId}`, {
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
      const res = await fetch(`${API_BASE}/inventory/ingredients?branchId=${selectedBranchId}`, {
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
      const res = await fetch(`${API_BASE}/reports/cogs?branchId=${selectedBranchId}`, {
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
      const res = await fetch(`${API_BASE}/reports/audit-logs?limit=30&branchId=${selectedBranchId}`, {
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

  const handleAddIngredientSubmit = async () => {
    if (!newIngName) {
      alert('Ingredient name is required.');
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/inventory/ingredients`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: newIngName,
          unit: newIngUnit,
          reorder_point: parseFloat(newIngReorderPoint),
          reorder_qty: parseFloat(newIngReorderQty),
          branch_id: selectedBranchId,
        }),
      });

      const data = await res.json();
      if (res.ok) {
        alert('Ingredient added successfully!');
        setIsAddingIngredient(false);
        setNewIngName('');
        setNewIngUnit('g');
        setNewIngReorderPoint('100');
        setNewIngReorderQty('500');
        fetchIngredients();
      } else {
        alert(data.error?.message || 'Failed to add ingredient.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const handleAddMenuItemSubmit = async () => {
    if (!newItemName) {
      alert('Menu item name is required.');
      return;
    }

    try {
      const priceMinor = Math.round(parseFloat(newItemPrice) * 100);
      const res = await fetch(`${API_BASE}/menu/items`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          category_id: newItemCategoryId,
          name: newItemName,
          base_price_minor: priceMinor,
          station: newItemStation,
        }),
      });

      const data = await res.json();
      if (res.ok) {
        alert('Menu item created successfully!');
        setIsAddingMenuItem(false);
        setNewItemName('');
        setNewItemPrice('4.50');
        setNewItemStation('kitchen');
        fetchMenu();
      } else {
        alert(data.error?.message || 'Failed to create menu item.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const handleArchiveMenuItem = async (itemId: string) => {
    if (!confirm('Are you sure you want to archive this menu item? It will be hidden from the POS screen.')) return;

    try {
      const res = await fetch(`${API_BASE}/menu/items/${itemId}`, {
        method: 'DELETE',
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });

      if (res.ok) {
        alert('Menu item archived successfully.');
        fetchMenu();
      } else {
        const data = await res.json();
        alert(data.error?.message || 'Failed to archive menu item.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const handleRestoreMenuItem = async (itemId: string) => {
    try {
      const res = await fetch(`${API_BASE}/menu/items/${itemId}/restore`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });

      if (res.ok) {
        alert('Menu item restored successfully.');
        fetchMenu();
      } else {
        const data = await res.json();
        alert(data.error?.message || 'Failed to restore menu item.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const handleLogout = () => {
    setToken(null);
    setStaffProfile(null);
  };

  // 1. Unauthenticated Login Screen
  if (!token) {
    return (
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        height: '100vh',
        gap: '24px',
        background: 'linear-gradient(135deg, var(--bg-base) 0%, var(--shadow-dark) 100%)'
      }}>
        <h1 style={{ fontSize: '38px', fontWeight: 800, color: 'var(--accent-primary)', fontFamily: 'var(--font-display)', letterSpacing: '-0.5px' }}>CaféOS HQ</h1>
        <Card className="glass-surface" elevation="lg" style={{ padding: '36px', width: '380px', border: '1px solid rgba(255, 255, 255, 0.4)' }}>
          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <h2 style={{ textAlign: 'center', color: 'var(--text-primary)', fontWeight: 700, fontSize: '18px', marginBottom: '8px' }}>Manager Dashboard Access</h2>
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
              <div style={{ color: 'var(--status-error)', fontSize: '13px', textAlign: 'center', fontWeight: 600 }}>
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
              style={{
                justifyContent: 'flex-start',
                padding: '12px 16px',
                borderRadius: '12px',
                fontSize: '15px',
                borderLeft: activeTab === 'analytics' ? '4px solid #FFFFFF' : '4px solid transparent',
                transition: 'all 0.2s ease'
              }}
            >
              Financial KPIs
            </Button>
            <Button
              onClick={() => setActiveTab('inventory')}
              variant={activeTab === 'inventory' ? 'accent' : 'neutral'}
              style={{
                justifyContent: 'flex-start',
                padding: '12px 16px',
                borderRadius: '12px',
                fontSize: '15px',
                borderLeft: activeTab === 'inventory' ? '4px solid #FFFFFF' : '4px solid transparent',
                transition: 'all 0.2s ease'
              }}
            >
              Branch Stock
            </Button>
            <Button
              onClick={() => setActiveTab('cogs')}
              variant={activeTab === 'cogs' ? 'accent' : 'neutral'}
              style={{
                justifyContent: 'flex-start',
                padding: '12px 16px',
                borderRadius: '12px',
                fontSize: '15px',
                borderLeft: activeTab === 'cogs' ? '4px solid #FFFFFF' : '4px solid transparent',
                transition: 'all 0.2s ease'
              }}
            >
              COGS & Margins
            </Button>
            <Button
              onClick={() => setActiveTab('audit')}
              variant={activeTab === 'audit' ? 'accent' : 'neutral'}
              style={{
                justifyContent: 'flex-start',
                padding: '12px 16px',
                borderRadius: '12px',
                fontSize: '15px',
                borderLeft: activeTab === 'audit' ? '4px solid #FFFFFF' : '4px solid transparent',
                transition: 'all 0.2s ease'
              }}
            >
              Audit Logs
            </Button>
            <Button
              onClick={() => setActiveTab('menu')}
              variant={activeTab === 'menu' ? 'accent' : 'neutral'}
              style={{
                justifyContent: 'flex-start',
                padding: '12px 16px',
                borderRadius: '12px',
                fontSize: '15px',
                borderLeft: activeTab === 'menu' ? '4px solid #FFFFFF' : '4px solid transparent',
                transition: 'all 0.2s ease'
              }}
            >
              Menu Options
            </Button>
            <Button
              onClick={() => setActiveTab('branches')}
              variant={activeTab === 'branches' ? 'accent' : 'neutral'}
              style={{
                justifyContent: 'flex-start',
                padding: '12px 16px',
                borderRadius: '12px',
                fontSize: '15px',
                borderLeft: activeTab === 'branches' ? '4px solid #FFFFFF' : '4px solid transparent',
                transition: 'all 0.2s ease'
              }}
            >
              Locations
            </Button>
          </nav>
        </div>

        {/* User Info footer */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', borderTop: '1px solid var(--shadow-dark)', paddingTop: '16px' }}>
          <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', paddingLeft: '8px' }}>{staffProfile?.name}</span>
          <Button onClick={handleLogout} style={{ padding: '8px 16px', fontSize: '13px' }}>Logout Account</Button>
        </div>
      </div>

      {/* Main Body view */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {/* Sub-header */}
        <header style={{
          height: '72px',
          borderBottom: '1px solid var(--shadow-dark)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '0 24px',
          backgroundColor: 'var(--surface-raised)'
        }}>
          <h1 style={{ fontSize: '22px', fontWeight: 700, color: 'var(--text-primary)', textTransform: 'capitalize' }}>
            {activeTab === 'cogs' ? 'Cost of Goods Sold (COGS)' : activeTab === 'menu' ? 'Menu Options Management' : activeTab + ' panel'}
          </h1>

          {/* Branch Selector for Admin */}
          {staffProfile?.role === 'admin' && branches.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }}>Active Location:</span>
              <select
                value={selectedBranchId}
                onChange={(e) => setSelectedBranchId(e.target.value)}
                style={{
                  padding: '8px 16px',
                  borderRadius: '12px',
                  backgroundColor: 'var(--bg-base)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--shadow-dark)',
                  fontSize: '14px',
                  fontWeight: 600,
                  outline: 'none',
                  cursor: 'pointer'
                }}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </header>

        {/* View Scroll Area */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '24px' }}>
          {/* TAB 1: FINANCIAL KEY STATS */}
          {activeTab === 'analytics' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '24px' }}>
                <Card style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '8px', borderTop: '4px solid var(--accent-primary)' }}>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }}>Today's Sales Revenue</div>
                  <div style={{ fontSize: '32px', fontWeight: 700, color: 'var(--accent-primary)' }}>
                    ${kpis ? (kpis.today_sales_minor / 100).toFixed(2) : '0.00'}
                  </div>
                </Card>
                <Card style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '8px', borderTop: '4px solid var(--accent-info)' }}>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }}>Transactions Completed</div>
                  <div style={{ fontSize: '32px', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {kpis?.orders_count || 0}
                  </div>
                </Card>
                <Card style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '8px', borderTop: '4px solid var(--accent-secondary)' }}>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }}>Average Ticket Size</div>
                  <div style={{ fontSize: '32px', fontWeight: 700, color: 'var(--text-primary)' }}>
                    ${kpis ? (kpis.average_ticket_minor / 100).toFixed(2) : '0.00'}
                  </div>
                </Card>
                <Card style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '8px', borderTop: '4px solid var(--status-warning)' }}>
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
                <div style={{ display: 'flex', gap: '12px' }}>
                  <Button onClick={() => setIsAddingIngredient(true)} variant="accent" style={{ padding: '6px 12px', fontSize: '13px' }}>Add Ingredient</Button>
                  <Button onClick={fetchIngredients} style={{ padding: '6px 12px', fontSize: '13px' }}>Refresh</Button>
                </div>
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
                              Adjust Stock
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

          {/* TAB 5: MENU MANAGEMENT */}
          {activeTab === 'menu' && (
            <Card style={{ padding: '24px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                <h3 style={{ fontSize: '18px', fontWeight: 700 }}>Menu Options Management</h3>
                <div style={{ display: 'flex', gap: '12px' }}>
                  <Button onClick={() => setIsAddingMenuItem(true)} variant="accent" style={{ padding: '6px 12px', fontSize: '13px' }}>Add Menu Item</Button>
                  <Button onClick={fetchMenu} style={{ padding: '6px 12px', fontSize: '13px' }}>Refresh</Button>
                </div>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                      <th>Category</th>
                      <th>Item Name</th>
                      <th>Base Price ($)</th>
                      <th>Station</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categories.flatMap((cat) =>
                      cat.items.map((item: any) => (
                        <tr key={item.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)', opacity: item.is_active ? 1 : 0.6 }}>
                          <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{cat.name}</td>
                          <td style={{ fontWeight: 600 }}>
                            {item.name} {!item.is_active && <Badge type="warning" label="Archived" style={{ fontSize: '10px', marginLeft: '8px' }} />}
                          </td>
                          <td>${(item.base_price_minor / 100).toFixed(2)}</td>
                          <td style={{ textTransform: 'capitalize' }}>{item.station}</td>
                          <td>
                            {item.is_active ? (
                              <Button
                                onClick={() => handleArchiveMenuItem(item.id)}
                                variant="destructive"
                                style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                              >
                                Archive Item
                              </Button>
                            ) : (
                              <Button
                                onClick={() => handleRestoreMenuItem(item.id)}
                                variant="accent"
                                style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                              >
                                Restore Item
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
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
      {/* Add Ingredient Modal */}
      <Modal
        isOpen={isAddingIngredient}
        onClose={() => setIsAddingIngredient(false)}
        title="Add New Ingredient"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}>
          <Input
            label="Ingredient Name"
            type="text"
            value={newIngName}
            onChange={(e) => setNewIngName(e.target.value)}
            placeholder="e.g. Decaf Beans"
          />

          <div>
            <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px', display: 'block' }}>Unit</label>
            <select
              value={newIngUnit}
              onChange={(e) => setNewIngUnit(e.target.value)}
              style={{
                width: '100%',
                height: '44px',
                borderRadius: '12px',
                padding: '0 12px',
                border: 'none',
                backgroundColor: 'var(--bg-base)',
                color: 'var(--text-primary)',
                boxShadow: 'inset var(--shadow-dark)',
                fontSize: '14px',
                outline: 'none'
              }}
            >
              {['g', 'ml', 'pcs', 'oz', 'kg'].map(u => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
          </div>

          <Input
            label="Reorder Point (Threshold)"
            type="number"
            value={newIngReorderPoint}
            onChange={(e) => setNewIngReorderPoint(e.target.value)}
            placeholder="e.g. 100"
          />

          <Input
            label="Reorder Quantity"
            type="number"
            value={newIngReorderQty}
            onChange={(e) => setNewIngReorderQty(e.target.value)}
            placeholder="e.g. 500"
          />

          <Button variant="accent" onClick={handleAddIngredientSubmit} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Create Ingredient
          </Button>
        </div>
      </Modal>
      {/* Add Menu Item Modal */}
      <Modal
        isOpen={isAddingMenuItem}
        onClose={() => setIsAddingMenuItem(false)}
        title="Add New Menu Item"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}>
          <Input
            label="Item Name"
            type="text"
            value={newItemName}
            onChange={(e) => setNewItemName(e.target.value)}
            placeholder="e.g. Decaf Latte"
          />

          <div>
            <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px', display: 'block' }}>Category</label>
            <select
              value={newItemCategoryId}
              onChange={(e) => setNewItemCategoryId(e.target.value)}
              style={{
                width: '100%',
                height: '44px',
                borderRadius: '12px',
                padding: '0 12px',
                border: 'none',
                backgroundColor: 'var(--bg-base)',
                color: 'var(--text-primary)',
                boxShadow: 'inset var(--shadow-dark)',
                fontSize: '14px',
                outline: 'none'
              }}
            >
              {categories.map(cat => (
                <option key={cat.id} value={cat.id}>{cat.name}</option>
              ))}
            </select>
          </div>

          <Input
            label="Base Price ($)"
            type="number"
            value={newItemPrice}
            onChange={(e) => setNewItemPrice(e.target.value)}
            placeholder="e.g. 4.50"
            step="0.01"
          />

          <div>
            <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px', display: 'block' }}>Preparation Station</label>
            <select
              value={newItemStation}
              onChange={(e) => setNewItemStation(e.target.value)}
              style={{
                width: '100%',
                height: '44px',
                borderRadius: '12px',
                padding: '0 12px',
                border: 'none',
                backgroundColor: 'var(--bg-base)',
                color: 'var(--text-primary)',
                boxShadow: 'inset var(--shadow-dark)',
                fontSize: '14px',
                outline: 'none'
              }}
            >
              {['espresso', 'kitchen', 'bar'].map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>

          <Button variant="accent" onClick={handleAddMenuItemSubmit} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Create Menu Item
          </Button>
        </div>
      </Modal>
    </div>
  );
}
