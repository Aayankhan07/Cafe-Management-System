import React, { useState, useEffect } from 'react';
import {
  Button,
  Input,
  Card,
  Badge,
  Modal
} from '@cafeos/design-system';
import { SalesReportTab, TablesTab, CustomersTab } from './tabs';

const API_BASE: string = import.meta.env.VITE_API_BASE ?? 'http://localhost:4000/api';

// Shared inline style for compact selects inside table rows / modal line editors
// (same look as the Draft PO line selects).
const compactSelectStyle: React.CSSProperties = {
  height: '38px',
  borderRadius: '8px',
  padding: '0 8px',
  border: 'none',
  backgroundColor: 'var(--bg-base)',
  color: 'var(--text-primary)',
  fontSize: '13px',
  outline: 'none'
};

// Same look as the full-width selects in the existing modals.
const modalSelectStyle: React.CSSProperties = {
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
};

const modalLabelStyle: React.CSSProperties = { fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px', display: 'block' };

const MENU_STATIONS = ['espresso', 'kitchen'];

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
  unit_cost_minor?: number;
}

interface HourlyReport {
  hourly: { hour: number; revenue_minor: number }[];
  order_types: Record<string, number>;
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
  // Dev builds prefill the seeded admin account; production builds start empty.
  const [email, setEmail] = useState(import.meta.env.DEV ? 'admin@cafeos.com' : '');
  const [password, setPassword] = useState(import.meta.env.DEV ? 'admin123' : '');
  const [token, setToken] = useState<string | null>(null);
  const [authError, setAuthError] = useState('');
  const [staffProfile, setStaffProfile] = useState<any>(null);

  // Active View
  const [activeTab, setActiveTab] = useState<'analytics' | 'inventory' | 'cogs' | 'audit' | 'menu' | 'branches' | 'staff' | 'coupons' | 'purchase_orders' | 'sales_report' | 'tables' | 'customers'>('analytics');

  // View States
  const [kpis, setKpis] = useState<KPIS | null>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [cogsReport, setCogsReport] = useState<COGSItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');

  const [coupons, setCoupons] = useState<any[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  
  // Coupon modals and forms
  const [isAddingCoupon, setIsAddingCoupon] = useState(false);
  const [newCouponCode, setNewCouponCode] = useState('');
  const [newCouponType, setNewCouponType] = useState<'percentage' | 'amount'>('percentage');
  const [newCouponValue, setNewCouponValue] = useState('10');
  const [newCouponLimit, setNewCouponLimit] = useState('100');

  // Supplier PO modals and forms
  const [isAddingSupplier, setIsAddingSupplier] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState('');
  const [newSupplierContact, setNewSupplierContact] = useState('');

  const [isAddingPO, setIsAddingPO] = useState(false);
  const [newPOSupplierId, setNewPOSupplierId] = useState('');
  const [newPOLines, setNewPOLines] = useState<any[]>([{ ingredient_id: '', qty_ordered: '100', unit_cost_minor: '1000' }]);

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

  // Employee management states
  const [staffList, setStaffList] = useState<any[]>([]);
  const [isAddingStaff, setIsAddingStaff] = useState(false);
  const [isEditingStaff, setIsEditingStaff] = useState<any | null>(null);

  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffRole, setNewStaffRole] = useState('cashier');
  const [newStaffPin, setNewStaffPin] = useState('');
  const [newStaffEmail, setNewStaffEmail] = useState('');
  const [newStaffPassword, setNewStaffPassword] = useState('');
  const [newStaffBranchId, setNewStaffBranchId] = useState('');

  const [editStaffName, setEditStaffName] = useState('');
  const [editStaffRole, setEditStaffRole] = useState('cashier');
  const [editStaffPin, setEditStaffPin] = useState('');
  const [editStaffEmail, setEditStaffEmail] = useState('');
  const [editStaffPassword, setEditStaffPassword] = useState('');
  const [editStaffBranchId, setEditStaffBranchId] = useState('');

  // Analytics: server-side hourly sales + order type mix
  const [hourlyReport, setHourlyReport] = useState<HourlyReport | null>(null);

  // Menu: new category
  const [newCategoryName, setNewCategoryName] = useState('');

  // Menu: edit item modal
  const [editingMenuItem, setEditingMenuItem] = useState<any | null>(null);
  const [editItemName, setEditItemName] = useState('');
  const [editItemPrice, setEditItemPrice] = useState('');
  const [editItemCategoryId, setEditItemCategoryId] = useState('');
  const [editItemStation, setEditItemStation] = useState('kitchen');
  const [editItemModifiers, setEditItemModifiers] = useState<any[]>([]);
  const [modifierGroups, setModifierGroups] = useState<any[]>([]);
  const [newModGroupId, setNewModGroupId] = useState('');
  const [newModName, setNewModName] = useState('');
  const [newModPrice, setNewModPrice] = useState('0.00');
  const [editRecipeLines, setEditRecipeLines] = useState<{ ingredient_id: string; qty: string; label?: string }[]>([]);

  // Menu: branch override drafts (local price in dollars, keyed by item id)
  const [overridePriceDrafts, setOverridePriceDrafts] = useState<Record<string, string>>({});

  // Inventory: edit ingredient settings + transfer
  const [editingIngredient, setEditingIngredient] = useState<Ingredient | null>(null);
  const [editIngUnitCost, setEditIngUnitCost] = useState('');
  const [editIngReorderPoint, setEditIngReorderPoint] = useState('');
  const [transferringIngredient, setTransferringIngredient] = useState<Ingredient | null>(null);
  const [transferToBranchId, setTransferToBranchId] = useState('');
  const [transferQty, setTransferQty] = useState('');

  // Purchase orders: partial receive modal
  const [receivingPO, setReceivingPO] = useState<any | null>(null);
  const [receiveQtys, setReceiveQtys] = useState<Record<string, string>>({});

  const permissions: string[] = staffProfile?.permissions || [];
  const hasPermission = (perm: string) => permissions.includes(perm);
  const canEditMenu = hasPermission('menu:edit');
  const canOverrideMenu = hasPermission('menu:override');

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
      fetchHourlyReport();
    } else if (activeTab === 'inventory') {
      fetchIngredients();
      if (branches.length === 0) fetchBranches(token || '');
    } else if (activeTab === 'cogs') {
      fetchCOGS();
    } else if (activeTab === 'audit') {
      fetchAuditLogs();
    } else if (activeTab === 'menu') {
      fetchMenu();
      if (canEditMenu) fetchIngredients();
    } else if (activeTab === 'branches') {
      fetchBranches(token || '');
    } else if (activeTab === 'staff') {
      fetchStaffList();
    } else if (activeTab === 'coupons') {
      fetchCoupons();
    } else if (activeTab === 'purchase_orders') {
      fetchPurchaseOrders();
      fetchSuppliers();
      fetchIngredients();
    }
  };

  const getHourlySalesData = () => {
    const hours = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]; // 8 AM to 7 PM
    // Revenue per hour comes from GET /reports/hourly (all of today's orders, branch timezone)
    const hourlyRevenue = hours.map(hr => {
      const total = hourlyReport?.hourly.find(h => h.hour === hr)?.revenue_minor || 0;
      return { hour: hr, revenue: total / 100 };
    });
    return hourlyRevenue;
  };

  const getOrderTypeData = () => {
    const takeaway = hourlyReport?.order_types?.takeaway || 0;
    const dineIn = hourlyReport?.order_types?.dine_in || 0;
    const total = takeaway + dineIn || 1;
    return {
      takeaway,
      dineIn,
      takeawayPercent: Math.round((takeaway / total) * 100),
      dineInPercent: Math.round((dineIn / total) * 100),
    };
  };

  const renderHourlySalesChart = () => {
    const data = getHourlySalesData();
    const maxVal = Math.max(...data.map(x => x.revenue), 10);
    return (
      <svg viewBox="0 0 500 150" style={{ width: '100%', height: '100%' }}>
        <line x1="40" y1="20" x2="480" y2="20" stroke="var(--shadow-dark)" strokeDasharray="3,3" />
        <line x1="40" y1="70" x2="480" y2="70" stroke="var(--shadow-dark)" strokeDasharray="3,3" />
        <line x1="40" y1="120" x2="480" y2="120" stroke="var(--shadow-dark)" />
        
        {data.map((d, idx) => {
          const barHeight = (d.revenue / maxVal) * 90;
          const x = 50 + idx * 35;
          const y = 120 - barHeight;
          return (
            <g key={idx}>
              <rect
                x={x}
                y={y}
                width="22"
                height={Math.max(barHeight, 2)}
                rx="4"
                fill="url(#barGradient)"
                style={{ transition: 'all 0.3s ease', cursor: 'pointer' }}
              >
                <title>{`Hour: ${d.hour}:00, Sales: $${d.revenue.toFixed(2)}`}</title>
              </rect>
              <text x={x + 11} y="138" fontSize="9" textAnchor="middle" fill="var(--text-secondary)" fontWeight="600">
                {d.hour >= 12 ? (d.hour === 12 ? '12p' : `${d.hour - 12}p`) : `${d.hour}a`}
              </text>
            </g>
          );
        })}
        <defs>
          <linearGradient id="barGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent-primary)" />
            <stop offset="100%" stopColor="rgba(209, 87, 65, 0.3)" />
          </linearGradient>
        </defs>
      </svg>
    );
  };

  const renderDonutChart = (typeData: { takeawayPercent: number, dineInPercent: number }) => {
    const dineInDash = (typeData.dineInPercent / 100) * 188.4;
    const takeawayDash = (typeData.takeawayPercent / 100) * 188.4;
    return (
      <svg viewBox="0 0 160 160" style={{ width: '120px', height: '120px' }}>
        <circle cx="80" cy="80" r="30" fill="transparent" stroke="var(--shadow-dark)" strokeWidth="12" />
        
        {/* Dine-In Segment */}
        {typeData.dineInPercent > 0 && (
          <circle
            cx="80"
            cy="80"
            r="30"
            fill="transparent"
            stroke="var(--accent-primary)"
            strokeWidth="12"
            strokeDasharray={`${dineInDash} 188.4`}
            strokeDashoffset="0"
            transform="rotate(-90 80 80)"
            style={{ transition: 'all 0.4s ease' }}
          />
        )}
        
        {/* Takeaway Segment */}
        {typeData.takeawayPercent > 0 && (
          <circle
            cx="80"
            cy="80"
            r="30"
            fill="transparent"
            stroke="var(--accent-info)"
            strokeWidth="12"
            strokeDasharray={`${takeawayDash} 188.4`}
            strokeDashoffset={`-${dineInDash}`}
            transform="rotate(-90 80 80)"
            style={{ transition: 'all 0.4s ease' }}
          />
        )}
      </svg>
    );
  };

  const fetchCoupons = async () => {
    try {
      const res = await fetch(`${API_BASE}/orders/coupons/list`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) {
        setCoupons(data.coupons || []);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchSuppliers = async () => {
    try {
      const res = await fetch(`${API_BASE}/inventory/suppliers?branchId=${selectedBranchId}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) {
        setSuppliers(data.suppliers || []);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchPurchaseOrders = async () => {
    try {
      const res = await fetch(`${API_BASE}/inventory/purchase-orders?branchId=${selectedBranchId}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) {
        setPurchaseOrders(data.purchase_orders || []);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleCreateCouponSubmit = async () => {
    if (!newCouponCode || !newCouponValue) return;
    const ruleVal = newCouponType === 'amount' 
      ? Math.round(parseFloat(newCouponValue) * 100) 
      : parseInt(newCouponValue);

    try {
      const res = await fetch(`${API_BASE}/orders/coupons/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          code: newCouponCode,
          rules: { type: newCouponType, value: ruleVal },
          usage_limit: parseInt(newCouponLimit) || 100,
        })
      });
      if (res.ok) {
        alert('Coupon created successfully!');
        setIsAddingCoupon(false);
        setNewCouponCode('');
        setNewCouponValue('10');
        fetchCoupons();
      } else {
        const data = await res.json();
        alert(data.error?.message || 'Failed to create coupon.');
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteCoupon = async (couponId: string) => {
    if (!confirm('Are you sure you want to expire/delete this coupon?')) return;
    try {
      const res = await fetch(`${API_BASE}/orders/coupons/delete/${couponId}`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        alert('Coupon expired.');
        fetchCoupons();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleAddSupplierSubmit = async () => {
    if (!newSupplierName) return;
    try {
      const res = await fetch(`${API_BASE}/inventory/suppliers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          name: newSupplierName,
          contact_info: newSupplierContact,
          branch_id: selectedBranchId,
        })
      });
      if (res.ok) {
        alert('Supplier registered.');
        setNewSupplierName('');
        setNewSupplierContact('');
        fetchSuppliers();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleCreatePOSubmit = async () => {
    if (!newPOSupplierId) {
      alert('Please select a supplier.');
      return;
    }
    const filteredLines = newPOLines.filter(l => l.ingredient_id);
    if (filteredLines.length === 0) {
      alert('Please add at least one ingredient.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/inventory/purchase-orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          supplier_id: newPOSupplierId,
          branch_id: selectedBranchId,
          lines: filteredLines,
        })
      });
      if (res.ok) {
        alert('Purchase Order draft saved!');
        setIsAddingPO(false);
        setNewPOSupplierId('');
        setNewPOLines([{ ingredient_id: '', qty_ordered: '100', unit_cost_minor: '1000' }]);
        fetchPurchaseOrders();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleSubmitPO = async (poId: string) => {
    try {
      const res = await fetch(`${API_BASE}/inventory/purchase-orders/${poId}/submit`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        alert('PO submitted to Supplier!');
        fetchPurchaseOrders();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const openReceivePO = (po: any) => {
    const qtys: Record<string, string> = {};
    for (const line of po.lines || []) {
      qtys[line.id] = String(Math.max(0, (line.qty_ordered || 0) - (line.qty_received || 0)));
    }
    setReceiveQtys(qtys);
    setReceivingPO(po);
  };

  const handleReceivePOSubmit = async () => {
    if (!receivingPO) return;
    const lines = (receivingPO.lines || []).map((line: any) => ({
      line_id: line.id,
      qty_received: parseFloat(receiveQtys[line.id] || '0') || 0,
    }));
    if (lines.some((l: any) => l.qty_received < 0)) {
      alert('Quantities cannot be negative.');
      return;
    }
    if (!lines.some((l: any) => l.qty_received > 0)) {
      alert('Enter a quantity for at least one line.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/inventory/purchase-orders/${receivingPO.id}/receive`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ lines })
      });
      const data = await res.json();
      if (res.ok) {
        alert(data.purchase_order?.status === 'partially_received'
          ? 'Partial delivery received. Stocks updated.'
          : 'PO received! Stocks automatically updated.');
        setReceivingPO(null);
        fetchPurchaseOrders();
      } else {
        alert(data.error?.message || 'Failed to receive PO.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const handleCancelPO = async (poId: string) => {
    if (!confirm('Are you sure you want to cancel this purchase order?')) return;
    try {
      const res = await fetch(`${API_BASE}/inventory/purchase-orders/${poId}/cancel`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) {
        alert('Purchase order cancelled.');
        fetchPurchaseOrders();
      } else {
        alert(data.error?.message || 'Failed to cancel PO.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  // Recipe cost = sum(qty x ingredient standard unit cost in cents), returned in dollars.
  const calculateItemCost = (recipes: any[]) => {
    if (!recipes || recipes.length === 0) return 0;
    let costCents = 0;
    for (const line of recipes) {
      costCents += (line.qty || 0) * (line.ingredient?.unit_cost_minor || 0);
    }
    return Math.round(costCents) / 100;
  };

  const fetchMenu = async () => {
    try {
      const res = await fetch(`${API_BASE}/menu?include_archived=true&include_unavailable=true&branchId=${selectedBranchId}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) {
        setCategories(data.categories || []);
        const drafts: Record<string, string> = {};
        for (const cat of data.categories || []) {
          for (const item of cat.items || []) {
            drafts[item.id] = item.price_override_minor != null ? (item.price_override_minor / 100).toFixed(2) : '';
          }
        }
        setOverridePriceDrafts(drafts);
        if (data.categories?.length > 0 && !newItemCategoryId) {
          setNewItemCategoryId(data.categories[0].id);
        }
      }
    } catch (err) {
      console.error('Error fetching menu:', err);
    }
  };

  const fetchModifierGroups = async () => {
    try {
      const res = await fetch(`${API_BASE}/menu/modifier-groups`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) {
        setModifierGroups(data.groups || []);
        if (data.groups?.length > 0 && !newModGroupId) setNewModGroupId(data.groups[0].id);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleAddCategorySubmit = async () => {
    if (!newCategoryName.trim()) {
      alert('Category name is required.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/menu/categories`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ name: newCategoryName.trim() }),
      });
      const data = await res.json();
      if (res.ok) {
        alert('Category created successfully!');
        setNewCategoryName('');
        if (data.category?.id) setNewItemCategoryId(data.category.id);
        fetchMenu();
      } else {
        alert(data.error?.message || 'Failed to create category.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const openEditMenuItem = (item: any) => {
    setEditingMenuItem(item);
    setEditItemName(item.name);
    setEditItemPrice(((item.company_price_minor ?? item.base_price_minor) / 100).toFixed(2));
    setEditItemCategoryId(item.category_id);
    setEditItemStation(MENU_STATIONS.includes(item.station) ? item.station : 'kitchen');
    setEditItemModifiers(item.modifiers || []);
    setNewModName('');
    setNewModPrice('0.00');
    setEditRecipeLines((item.recipes || []).map((r: any) => ({
      ingredient_id: r.ingredient_id || r.ingredient?.id || '',
      qty: String(r.qty),
      label: r.ingredient ? `${r.ingredient.name} (${r.ingredient.unit})` : undefined,
    })));
    fetchModifierGroups();
  };

  const handleEditMenuItemSubmit = async () => {
    if (!editingMenuItem) return;
    if (!editItemName.trim()) {
      alert('Menu item name is required.');
      return;
    }
    const priceMinor = Math.round(parseFloat(editItemPrice) * 100);
    if (isNaN(priceMinor) || priceMinor < 0) {
      alert('Please enter a valid price.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/menu/items/${editingMenuItem.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: editItemName.trim(),
          base_price_minor: priceMinor,
          category_id: editItemCategoryId,
          station: editItemStation,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        alert('Menu item updated!');
        fetchMenu();
      } else {
        alert(data.error?.message || 'Failed to update menu item.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const handleAddModifierSubmit = async () => {
    if (!editingMenuItem) return;
    if (!newModGroupId || !newModName.trim()) {
      alert('Modifier group and name are required.');
      return;
    }
    const priceMinor = Math.round((parseFloat(newModPrice) || 0) * 100);
    try {
      const res = await fetch(`${API_BASE}/menu/items/${editingMenuItem.id}/modifiers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ group_id: newModGroupId, name: newModName.trim(), price_delta_minor: priceMinor }),
      });
      const data = await res.json();
      if (res.ok) {
        setEditItemModifiers([...editItemModifiers, data.modifier]);
        setNewModName('');
        setNewModPrice('0.00');
        fetchMenu();
      } else {
        alert(data.error?.message || 'Failed to add modifier.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const handleDeleteModifier = async (modifierId: string) => {
    if (!confirm('Are you sure you want to remove this modifier?')) return;
    try {
      const res = await fetch(`${API_BASE}/menu/modifiers/${modifierId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) {
        setEditItemModifiers(editItemModifiers.filter((m) => m.id !== modifierId));
        fetchMenu();
      } else {
        alert(data.error?.message || 'Failed to remove modifier.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const handleSaveRecipe = async () => {
    if (!editingMenuItem) return;
    const lines = editRecipeLines
      .filter((l) => l.ingredient_id)
      .map((l) => ({ ingredient_id: l.ingredient_id, qty: parseFloat(l.qty) }));
    if (lines.some((l) => isNaN(l.qty) || l.qty <= 0)) {
      alert('Each recipe line needs a quantity greater than zero.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/menu/items/${editingMenuItem.id}/recipe`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ lines }),
      });
      const data = await res.json();
      if (res.ok) {
        alert('Recipe saved (new version created).');
        fetchMenu();
      } else {
        alert(data.error?.message || 'Failed to save recipe.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const saveBranchOverride = async (itemId: string, body: { price_override_minor?: number | null; is_86d?: boolean }) => {
    try {
      const res = await fetch(`${API_BASE}/menu/items/${itemId}/override`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ branch_id: selectedBranchId, ...body }),
      });
      const data = await res.json();
      if (res.ok) {
        fetchMenu();
        return true;
      }
      alert(data.error?.message || 'Failed to update branch override.');
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
    return false;
  };

  const handleSaveOverridePrice = async (itemId: string) => {
    const raw = (overridePriceDrafts[itemId] || '').trim();
    let priceMinor: number | null = null;
    if (raw !== '') {
      priceMinor = Math.round(parseFloat(raw) * 100);
      if (isNaN(priceMinor) || priceMinor < 0) {
        alert('Please enter a valid local price (leave blank to use the company price).');
        return;
      }
    }
    if (await saveBranchOverride(itemId, { price_override_minor: priceMinor })) {
      alert(priceMinor === null ? 'Local price cleared. Company price applies.' : 'Local price saved.');
    }
  };

  const handleToggle86 = (item: any) => {
    saveBranchOverride(item.id, { is_86d: !item.is_86d });
  };

  const openEditIngredient = (ing: Ingredient) => {
    setEditingIngredient(ing);
    setEditIngUnitCost(String(ing.unit_cost_minor ?? 0));
    setEditIngReorderPoint(String(ing.reorder_point));
  };

  const handleEditIngredientSubmit = async () => {
    if (!editingIngredient) return;
    const unitCost = parseFloat(editIngUnitCost);
    const reorderPoint = parseFloat(editIngReorderPoint);
    if (isNaN(unitCost) || unitCost < 0 || isNaN(reorderPoint) || reorderPoint < 0) {
      alert('Please enter valid non-negative numbers.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/inventory/ingredients/${editingIngredient.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ unit_cost_minor: unitCost, reorder_point: reorderPoint }),
      });
      const data = await res.json();
      if (res.ok) {
        alert('Ingredient updated successfully.');
        setEditingIngredient(null);
        fetchIngredients();
      } else {
        alert(data.error?.message || 'Failed to update ingredient.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const openTransferIngredient = (ing: Ingredient) => {
    const firstOther = branches.find((b) => b.id !== selectedBranchId);
    setTransferToBranchId(firstOther?.id || '');
    setTransferQty('');
    setTransferringIngredient(ing);
  };

  const handleTransferSubmit = async () => {
    if (!transferringIngredient) return;
    const qty = parseFloat(transferQty);
    if (!transferToBranchId) {
      alert('Please select a destination location.');
      return;
    }
    if (isNaN(qty) || qty <= 0) {
      alert('Please enter a quantity greater than zero.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/inventory/transfers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ ingredient_id: transferringIngredient.id, to_branch_id: transferToBranchId, qty }),
      });
      const data = await res.json();
      if (res.ok) {
        alert('Stock transferred successfully.');
        setTransferringIngredient(null);
        fetchIngredients();
      } else {
        alert(data.error?.message || 'Transfer failed.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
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

  const fetchStaffList = async () => {
    try {
      const url = staffProfile?.role === 'admin' && selectedBranchId
        ? `${API_BASE}/staff?branchId=${selectedBranchId}`
        : `${API_BASE}/staff`;
      const res = await fetch(url, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok) {
        setStaffList(data.staff || []);
      }
    } catch (err) {
      console.error('Error fetching staff list:', err);
    }
  };

  const handleAddStaffSubmit = async () => {
    if (!newStaffName || !newStaffRole || !newStaffPin) {
      alert('Name, Role, and PIN are required.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/staff`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          name: newStaffName,
          role: newStaffRole,
          pin: newStaffPin,
          email: newStaffEmail || null,
          password: newStaffPassword || null,
          branchId: staffProfile?.role === 'admin' ? (newStaffBranchId || selectedBranchId) : staffProfile?.branch_id,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        alert('Employee hired successfully!');
        setIsAddingStaff(false);
        setNewStaffName('');
        setNewStaffPin('');
        setNewStaffEmail('');
        setNewStaffPassword('');
        fetchStaffList();
      } else {
        alert(data.error?.message || 'Failed to hire employee.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const handleEditStaffSubmit = async () => {
    if (!isEditingStaff) return;
    try {
      const res = await fetch(`${API_BASE}/staff/${isEditingStaff.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          name: editStaffName,
          role: editStaffRole,
          pin: editStaffPin || undefined,
          email: editStaffEmail || null,
          password: editStaffPassword || undefined,
          branchId: staffProfile?.role === 'admin' ? editStaffBranchId : undefined,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        alert('Employee details updated!');
        setIsEditingStaff(null);
        fetchStaffList();
      } else {
        alert(data.error?.message || 'Failed to update employee.');
      }
    } catch (err) {
      console.error(err);
      alert('Connection error.');
    }
  };

  const handleDeleteStaff = async (id: string) => {
    if (!confirm('Are you sure you want to terminate this employee?')) return;
    try {
      const res = await fetch(`${API_BASE}/staff/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) {
        alert('Employee terminated.');
        fetchStaffList();
      } else {
        alert(data.error?.message || 'Failed to terminate employee.');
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

  const fetchHourlyReport = async () => {
    try {
      const res = await fetch(`${API_BASE}/reports/hourly?branchId=${selectedBranchId}`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) setHourlyReport({ hourly: data.hourly || [], order_types: data.order_types || {} });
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
            {(staffProfile?.role === 'admin' || canOverrideMenu) && (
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
            )}
            {staffProfile?.role === 'admin' && (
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
            )}
            {staffProfile?.role === 'admin' && (
              <Button
                onClick={() => setActiveTab('coupons')}
                variant={activeTab === 'coupons' ? 'accent' : 'neutral'}
                style={{
                  justifyContent: 'flex-start',
                  padding: '12px 16px',
                  borderRadius: '12px',
                  fontSize: '15px',
                  borderLeft: activeTab === 'coupons' ? '4px solid #FFFFFF' : '4px solid transparent',
                  transition: 'all 0.2s ease'
                }}
              >
                Promo Coupons
              </Button>
            )}
            <Button
              onClick={() => setActiveTab('purchase_orders')}
              variant={activeTab === 'purchase_orders' ? 'accent' : 'neutral'}
              style={{
                justifyContent: 'flex-start',
                padding: '12px 16px',
                borderRadius: '12px',
                fontSize: '15px',
                borderLeft: activeTab === 'purchase_orders' ? '4px solid #FFFFFF' : '4px solid transparent',
                transition: 'all 0.2s ease'
              }}
            >
              Purchase Orders
            </Button>
            <Button
              onClick={() => setActiveTab('staff')}
              variant={activeTab === 'staff' ? 'accent' : 'neutral'}
              style={{
                justifyContent: 'flex-start',
                padding: '12px 16px',
                borderRadius: '12px',
                fontSize: '15px',
                borderLeft: activeTab === 'staff' ? '4px solid #FFFFFF' : '4px solid transparent',
                transition: 'all 0.2s ease'
              }}
            >
              Employees
            </Button>
            {(staffProfile?.permissions || []).includes('reporting:view_financial') && (
              <Button
                onClick={() => setActiveTab('sales_report')}
                variant={activeTab === 'sales_report' ? 'accent' : 'neutral'}
                style={{
                  justifyContent: 'flex-start',
                  padding: '12px 16px',
                  borderRadius: '12px',
                  fontSize: '15px',
                  borderLeft: activeTab === 'sales_report' ? '4px solid #FFFFFF' : '4px solid transparent',
                  transition: 'all 0.2s ease'
                }}
              >
                Sales Report
              </Button>
            )}
            {((staffProfile?.permissions || []).includes('table:manage') || (staffProfile?.permissions || []).includes('reservation:manage')) && (
              <Button
                onClick={() => setActiveTab('tables')}
                variant={activeTab === 'tables' ? 'accent' : 'neutral'}
                style={{
                  justifyContent: 'flex-start',
                  padding: '12px 16px',
                  borderRadius: '12px',
                  fontSize: '15px',
                  borderLeft: activeTab === 'tables' ? '4px solid #FFFFFF' : '4px solid transparent',
                  transition: 'all 0.2s ease'
                }}
              >
                Tables & Reservations
              </Button>
            )}
            {(staffProfile?.permissions || []).includes('customer:read') && (
              <Button
                onClick={() => setActiveTab('customers')}
                variant={activeTab === 'customers' ? 'accent' : 'neutral'}
                style={{
                  justifyContent: 'flex-start',
                  padding: '12px 16px',
                  borderRadius: '12px',
                  fontSize: '15px',
                  borderLeft: activeTab === 'customers' ? '4px solid #FFFFFF' : '4px solid transparent',
                  transition: 'all 0.2s ease'
                }}
              >
                Customers
              </Button>
            )}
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
            {activeTab === 'cogs' ? 'Cost of Goods Sold (COGS)' : activeTab === 'menu' ? 'Menu Options Management' : activeTab === 'sales_report' ? 'Sales Report (Z-Report)' : activeTab === 'tables' ? 'Tables & Reservations' : activeTab === 'customers' ? 'Customers & Loyalty' : activeTab + ' panel'}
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
          {activeTab === 'sales_report' && token && <SalesReportTab apiBase={API_BASE} token={token!} selectedBranchId={selectedBranchId} branches={branches} permissions={staffProfile?.permissions || []} />}
          {activeTab === 'tables' && token && <TablesTab apiBase={API_BASE} token={token!} selectedBranchId={selectedBranchId} branches={branches} permissions={staffProfile?.permissions || []} />}
          {activeTab === 'customers' && token && <CustomersTab apiBase={API_BASE} token={token!} selectedBranchId={selectedBranchId} branches={branches} permissions={staffProfile?.permissions || []} />}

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

              {/* VISUAL CHARTS SECTION */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(350px, 1fr))', gap: '24px' }}>
                {/* Chart 1: Sales Trend */}
                <Card style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  <h4 style={{ fontSize: '15px', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>Sales Performance Trend (Hourly)</h4>
                  <div style={{ height: '160px', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
                    {renderHourlySalesChart()}
                  </div>
                </Card>
                
                {/* Chart 2: Order Type Split */}
                <Card style={{ padding: '24px', display: 'flex', flexDirection: 'row', gap: '24px', alignItems: 'center' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', flex: 1 }}>
                    <h4 style={{ fontSize: '15px', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>Order Ticket Type Mix</h4>
                    <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>Proportion of takeaways vs dine-in guests</span>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '12px' }}>
                      {(() => {
                        const data = getOrderTypeData();
                        return (
                          <>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 600 }}>
                              <div style={{ width: '12px', height: '12px', borderRadius: '3px', backgroundColor: 'var(--accent-primary)' }} />
                              <span>Dine-In ({data.dineInPercent}%)</span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 600 }}>
                              <div style={{ width: '12px', height: '12px', borderRadius: '3px', backgroundColor: 'var(--accent-info)' }} />
                              <span>Takeaway ({data.takeawayPercent}%)</span>
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  </div>
                  <div style={{ display: 'flex', flex: 1, justifyContent: 'center' }}>
                    {renderDonutChart(getOrderTypeData())}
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
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <Button
                                onClick={() => setIsAdjustingStock(ing)}
                                style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                              >
                                Adjust Stock
                              </Button>
                              {hasPermission('inventory:adjust') && (
                                <Button
                                  onClick={() => openEditIngredient(ing)}
                                  variant="neutral"
                                  style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                                >
                                  Edit
                                </Button>
                              )}
                              {hasPermission('inventory:transfer') && branches.length > 1 && (
                                <Button
                                  onClick={() => openTransferIngredient(ing)}
                                  variant="neutral"
                                  style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                                >
                                  Transfer
                                </Button>
                              )}
                            </div>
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
                <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                  {canEditMenu && (
                    <>
                      <div style={{ width: '180px' }}>
                        <Input
                          value={newCategoryName}
                          onChange={(e) => setNewCategoryName(e.target.value)}
                          placeholder="New category name"
                          style={{ height: '34px', fontSize: '13px' }}
                        />
                      </div>
                      <Button onClick={handleAddCategorySubmit} style={{ padding: '6px 12px', fontSize: '13px' }}>New Category</Button>
                      <Button onClick={() => setIsAddingMenuItem(true)} variant="accent" style={{ padding: '6px 12px', fontSize: '13px' }}>Add Menu Item</Button>
                    </>
                  )}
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
                      <th>Ingredient Cost ($)</th>
                      <th>Margin (%)</th>
                      <th>Station</th>
                      {canOverrideMenu && <th>Branch Price / 86'd</th>}
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {categories.flatMap((cat) =>
                      cat.items.map((item: any) => {
                        const itemCost = calculateItemCost(item.recipes || []);
                        // Company-wide price (GET /menu applies the branch override to base_price_minor).
                        const price = (item.company_price_minor ?? item.base_price_minor) / 100;
                        const marginPercent = price > 0 ? Math.round(((price - itemCost) / price) * 100) : 0;
                        return (
                          <tr key={item.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)', opacity: item.is_active ? 1 : 0.6 }}>
                            <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{cat.name}</td>
                            <td style={{ fontWeight: 600 }}>
                              {item.name} {!item.is_active && <Badge type="warning" label="Archived" style={{ fontSize: '10px', marginLeft: '8px' }} />}
                              {item.recipes && item.recipes.length > 0 && (
                                <div style={{ fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 500, marginTop: '2px' }}>
                                  Recipe: {item.recipes.map((r: any) => `${r.ingredient?.name || 'Ingredient'} (${r.qty}${r.ingredient?.unit || ''})`).join(', ')}
                                </div>
                              )}
                            </td>
                            <td>${price.toFixed(2)}</td>
                            <td style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>
                              {itemCost > 0 ? `$${itemCost.toFixed(2)}` : 'No Recipe'}
                            </td>
                            <td>
                              {itemCost > 0 ? (
                                <Badge
                                  type={marginPercent >= 70 ? 'success' : marginPercent >= 50 ? 'warning' : 'error'}
                                  label={`${marginPercent}%`}
                                  style={{ fontSize: '12px', padding: '4px 10px', fontWeight: 'bold' }}
                                />
                              ) : (
                                <span style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>-</span>
                              )}
                            </td>
                            <td style={{ textTransform: 'capitalize' }}>{item.station}</td>
                            {canOverrideMenu && (
                              <td>
                                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                                  <div style={{ width: '84px' }}>
                                    <Input
                                      type="number"
                                      step="0.01"
                                      value={overridePriceDrafts[item.id] ?? ''}
                                      onChange={(e) => setOverridePriceDrafts({ ...overridePriceDrafts, [item.id]: e.target.value })}
                                      placeholder={price.toFixed(2)}
                                      title="Local price for this location (blank = company price)"
                                      style={{ height: '32px', fontSize: '13px' }}
                                    />
                                  </div>
                                  <Button
                                    onClick={() => handleSaveOverridePrice(item.id)}
                                    variant="neutral"
                                    style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                                  >
                                    Set
                                  </Button>
                                  <Button
                                    onClick={() => handleToggle86(item)}
                                    variant={item.is_86d ? 'destructive' : 'neutral'}
                                    title={item.is_86d ? 'Unavailable at this location. Click to make available.' : 'Mark as unavailable (86) at this location.'}
                                    style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                                  >
                                    {item.is_86d ? "86'd" : '86'}
                                  </Button>
                                </div>
                              </td>
                            )}
                            <td>
                              <div style={{ display: 'flex', gap: '8px' }}>
                                {canEditMenu && (
                                  <Button
                                    onClick={() => openEditMenuItem(item)}
                                    variant="neutral"
                                    style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                                  >
                                    Edit
                                  </Button>
                                )}
                                {canEditMenu && (item.is_active ? (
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
                                ))}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* TAB 6: BRANCHES MANAGEMENT */}
          {activeTab === 'branches' && staffProfile?.role === 'admin' && (
            <Card style={{ padding: '24px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                <h3 style={{ fontSize: '18px', fontWeight: 700 }}>Locations (Branches) Management</h3>
                <div style={{ display: 'flex', gap: '12px' }}>
                  <Button onClick={() => setIsAddingBranch(true)} variant="accent" style={{ padding: '6px 12px', fontSize: '13px' }}>Add Location</Button>
                  <Button onClick={() => fetchBranches(token || '')} style={{ padding: '6px 12px', fontSize: '13px' }}>Refresh</Button>
                </div>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                      <th>Branch Name</th>
                      <th>Address</th>
                      <th>Timezone</th>
                      <th>Currency</th>
                      <th>Locale</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {branches.map((b) => (
                      <tr key={b.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                        <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{b.name}</td>
                        <td>{b.address}</td>
                        <td>{b.timezone}</td>
                        <td>{b.currency}</td>
                        <td>{b.locale}</td>
                        <td>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <Button
                              onClick={() => {
                                setIsEditingBranch(b);
                                setEditBranchName(b.name);
                                setEditBranchAddress(b.address);
                                setEditBranchTimezone(b.timezone);
                                setEditBranchCurrency(b.currency);
                                setEditBranchLocale(b.locale);
                              }}
                              variant="neutral"
                              style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                            >
                              Edit
                            </Button>
                            <Button
                              onClick={() => handleDeleteBranch(b.id)}
                              variant="destructive"
                              style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                            >
                              Delete
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* TAB 7: EMPLOYEES MANAGEMENT */}
          {activeTab === 'staff' && (
            <Card style={{ padding: '24px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                <h3 style={{ fontSize: '18px', fontWeight: 700 }}>
                  Employees Management ({staffProfile?.role === 'admin' ? 'Global' : staffProfile?.branch_name || 'Home Branch'})
                </h3>
                <div style={{ display: 'flex', gap: '12px' }}>
                  <Button onClick={() => setIsAddingStaff(true)} variant="accent" style={{ padding: '6px 12px', fontSize: '13px' }}>Add Employee</Button>
                  <Button onClick={fetchStaffList} style={{ padding: '6px 12px', fontSize: '13px' }}>Refresh</Button>
                </div>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                      <th>Name</th>
                      <th>Role</th>
                      <th>Email Login</th>
                      {staffProfile?.role === 'admin' && <th>Assigned Location</th>}
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {staffList.map((s) => (
                      <tr key={s.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                        <td style={{ fontWeight: 600 }}>{s.name}</td>
                        <td style={{ textTransform: 'capitalize', fontWeight: 600, color: 'var(--accent-primary)' }}>{s.role}</td>
                        <td>{s.email || 'PIN Only'}</td>
                        {staffProfile?.role === 'admin' && <td>{s.branch?.name || 'HQ / None'}</td>}
                        <td>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <Button
                              onClick={() => {
                                setIsEditingStaff(s);
                                setEditStaffName(s.name);
                                setEditStaffRole(s.role);
                                setEditStaffEmail(s.email || '');
                                setEditStaffPin('');
                                setEditStaffPassword('');
                                setEditStaffBranchId(s.branch_id);
                              }}
                              variant="neutral"
                              style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                            >
                              Edit
                            </Button>
                            <Button
                              onClick={() => handleDeleteStaff(s.id)}
                              variant="destructive"
                              style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                            >
                              Terminate
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* TAB 8: PROMO COUPONS */}
          {activeTab === 'coupons' && (
            <Card style={{ padding: '24px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                <h3 style={{ fontSize: '18px', fontWeight: 700 }}>Promo Coupon Campaign Manager</h3>
                <div style={{ display: 'flex', gap: '12px' }}>
                  <Button onClick={() => setIsAddingCoupon(true)} variant="accent" style={{ padding: '6px 12px', fontSize: '13px' }}>Create Promo Code</Button>
                  <Button onClick={fetchCoupons} style={{ padding: '6px 12px', fontSize: '13px' }}>Refresh</Button>
                </div>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                      <th>Promo Code</th>
                      <th>Type</th>
                      <th>Value</th>
                      <th>Usage Limit</th>
                      <th>Redemptions</th>
                      <th>Valid Range</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {coupons.length === 0 ? (
                      <tr>
                        <td colSpan={7} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>No active promo codes.</td>
                      </tr>
                    ) : (
                      coupons.map((c) => {
                        let rulesObj: any = {};
                        try { rulesObj = JSON.parse(c.rules); } catch {}
                        return (
                          <tr key={c.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                            <td style={{ fontWeight: 700, letterSpacing: '0.5px', fontFamily: 'var(--font-display)' }}>{c.code}</td>
                            <td style={{ textTransform: 'capitalize', fontWeight: 600 }}>{rulesObj.type || 'percentage'}</td>
                            <td style={{ fontWeight: 600 }}>{rulesObj.type === 'amount' ? `$${(rulesObj.value / 100).toFixed(2)}` : `${rulesObj.value}%`}</td>
                            <td>{c.usage_limit}</td>
                            <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{c.used_count}</td>
                            <td style={{ fontSize: '13px' }}>{new Date(c.valid_from).toLocaleDateString()} - {new Date(c.valid_to).toLocaleDateString()}</td>
                            <td>
                              <Button
                                onClick={() => handleDeleteCoupon(c.id)}
                                variant="destructive"
                                style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                              >
                                Expire
                              </Button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {/* TAB 9: PURCHASE ORDERS */}
          {activeTab === 'purchase_orders' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
              <Card style={{ padding: '24px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                  <h3 style={{ fontSize: '18px', fontWeight: 700 }}>Purchase Order Logistics</h3>
                  <div style={{ display: 'flex', gap: '12px' }}>
                    <Button onClick={() => setIsAddingSupplier(true)} style={{ padding: '6px 12px', fontSize: '13px' }}>Manage Suppliers</Button>
                    <Button onClick={() => setIsAddingPO(true)} variant="accent" style={{ padding: '6px 12px', fontSize: '13px' }}>Draft PO</Button>
                    <Button onClick={fetchPurchaseOrders} style={{ padding: '6px 12px', fontSize: '13px' }}>Refresh</Button>
                  </div>
                </div>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                    <thead>
                      <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                        <th>PO Code</th>
                        <th>Supplier</th>
                        <th>Status</th>
                        <th>Items Summary</th>
                        <th>Intake Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {purchaseOrders.length === 0 ? (
                        <tr>
                          <td colSpan={6} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>No purchase orders logged.</td>
                        </tr>
                      ) : (
                        purchaseOrders.map((po) => {
                          const itemsSummary = po.lines.map((l: any) => `${l.ingredient?.name || 'Item'} (${l.qty_ordered}${l.ingredient?.unit || ''})`).join(', ');
                          return (
                            <tr key={po.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                              <td style={{ fontSize: '14px', fontFamily: 'monospace' }}>{po.id.slice(0, 8).toUpperCase()}</td>
                              <td style={{ fontWeight: 600 }}>{po.supplier?.name || 'Supplier'}</td>
                              <td>
                                <Badge
                                  type={po.status === 'received' ? 'success' : po.status === 'ordered' || po.status === 'partially_received' ? 'warning' : po.status === 'cancelled' ? 'error' : 'info'}
                                  label={po.status}
                                  style={{ fontSize: '11px', padding: '3px 8px' }}
                                />
                              </td>
                              <td style={{ fontSize: '13px', maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{itemsSummary}</td>
                              <td style={{ fontSize: '13px' }}>
                                {(() => {
                                  if (po.status === 'received') return '100% Received';
                                  if (po.status === 'cancelled') return 'Cancelled';
                                  const ordered = po.lines.reduce((sum: number, l: any) => sum + (l.qty_ordered || 0), 0);
                                  const received = po.lines.reduce((sum: number, l: any) => sum + Math.min(l.qty_received || 0, l.qty_ordered || 0), 0);
                                  const pct = ordered > 0 ? Math.round((received / ordered) * 100) : 0;
                                  return pct > 0 ? `${pct}% Received` : '0% Pending Intake';
                                })()}
                              </td>
                              <td>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                  {po.status === 'draft' && (
                                    <Button
                                      onClick={() => handleSubmitPO(po.id)}
                                      variant="accent"
                                      style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                                    >
                                      Submit Order
                                    </Button>
                                  )}
                                  {(po.status === 'ordered' || po.status === 'partially_received') && (
                                    <Button
                                      onClick={() => openReceivePO(po)}
                                      variant="accent"
                                      style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px', background: 'linear-gradient(135deg, #589A74, #3E6E52)', border: 'none' }}
                                    >
                                      Receive Intake
                                    </Button>
                                  )}
                                  {(po.status === 'draft' || po.status === 'ordered') && (
                                    <Button
                                      onClick={() => handleCancelPO(po.id)}
                                      variant="destructive"
                                      style={{ padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }}
                                    >
                                      Cancel
                                    </Button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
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
              {MENU_STATIONS.map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>

          <Button variant="accent" onClick={handleAddMenuItemSubmit} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Create Menu Item
          </Button>
        </div>
      </Modal>

      {/* Create Promo Code Modal */}
      <Modal
        isOpen={isAddingCoupon}
        onClose={() => setIsAddingCoupon(false)}
        title="Create New Promo Code"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}>
          <Input
            label="Promo Code (Caps/Digits)"
            value={newCouponCode}
            onChange={(e) => setNewCouponCode(e.target.value)}
            placeholder="e.g. COFFEE10"
          />
          <div>
            <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px', display: 'block' }}>Discount Type</label>
            <div style={{ display: 'flex', gap: '12px' }}>
              {['percentage', 'amount'].map((t) => (
                <Button
                  key={t}
                  onClick={() => setNewCouponType(t as any)}
                  variant={newCouponType === t ? 'accent' : 'neutral'}
                  style={{ flex: 1, textTransform: 'capitalize' }}
                >
                  {t}
                </Button>
              ))}
            </div>
          </div>
          <Input
            label={newCouponType === 'amount' ? 'Discount Amount ($)' : 'Discount Percentage (%)'}
            type="number"
            value={newCouponValue}
            onChange={(e) => setNewCouponValue(e.target.value)}
            placeholder="e.g. 10"
          />
          <Input
            label="Campaign Usage Limit"
            type="number"
            value={newCouponLimit}
            onChange={(e) => setNewCouponLimit(e.target.value)}
            placeholder="e.g. 100"
          />
          <Button variant="accent" onClick={handleCreateCouponSubmit} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Publish Campaign
          </Button>
        </div>
      </Modal>

      {/* Manage Suppliers Modal */}
      <Modal
        isOpen={isAddingSupplier}
        onClose={() => setIsAddingSupplier(false)}
        title="Supplier Directory"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0', minWidth: '400px' }}>
          <Card style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h4 style={{ fontSize: '14px', fontWeight: 700, margin: 0 }}>Register New Supplier</h4>
            <Input
              label="Supplier / Vendor Name"
              value={newSupplierName}
              onChange={(e) => setNewSupplierName(e.target.value)}
              placeholder="e.g. Arabica Wholesale Corp"
            />
            <Input
              label="Contact Info / Email / Phone"
              value={newSupplierContact}
              onChange={(e) => setNewSupplierContact(e.target.value)}
              placeholder="e.g. sales@arabica.com"
            />
            <Button variant="accent" onClick={handleAddSupplierSubmit} style={{ height: '40px', fontWeight: 700 }}>
              Add Supplier
            </Button>
          </Card>

          <div style={{ fontWeight: 600, fontSize: '13px', color: 'var(--text-secondary)' }}>Registered Suppliers:</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '180px', overflowY: 'auto' }}>
            {suppliers.length === 0 ? (
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)', textAlign: 'center' }}>No registered suppliers.</div>
            ) : (
              suppliers.map((s) => (
                <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 14px', backgroundColor: 'var(--bg-base)', borderRadius: '10px' }}>
                  <span style={{ fontWeight: 700, fontSize: '14px' }}>{s.name}</span>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{s.contact_info}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      {/* Draft Purchase Order Modal */}
      <Modal
        isOpen={isAddingPO}
        onClose={() => setIsAddingPO(false)}
        title="Draft Supply Purchase Order"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0', minWidth: '420px' }}>
          <div>
            <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px', display: 'block' }}>Select Vendor</label>
            <select
              value={newPOSupplierId}
              onChange={(e) => setNewPOSupplierId(e.target.value)}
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
              <option value="">-- Choose Supplier --</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 600, fontSize: '13px', color: 'var(--text-secondary)' }}>
            <span>Order Lines Items:</span>
            <Button onClick={() => setNewPOLines([...newPOLines, { ingredient_id: '', qty_ordered: '100', unit_cost_minor: '1000' }])} style={{ padding: '4px 10px', fontSize: '11px', borderRadius: '8px' }}>+ Add Row</Button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxHeight: '180px', overflowY: 'auto' }}>
            {newPOLines.map((line, idx) => (
              <div key={idx} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <select
                  value={line.ingredient_id}
                  onChange={(e) => {
                    const updated = [...newPOLines];
                    updated[idx].ingredient_id = e.target.value;
                    setNewPOLines(updated);
                  }}
                  style={{
                    flex: 2,
                    height: '38px',
                    borderRadius: '8px',
                    padding: '0 8px',
                    border: 'none',
                    backgroundColor: 'var(--bg-base)',
                    color: 'var(--text-primary)',
                    fontSize: '13px',
                    outline: 'none'
                  }}
                >
                  <option value="">-- Select Item --</option>
                  {ingredients.map((ing) => (
                    <option key={ing.id} value={ing.id}>{ing.name} ({ing.unit})</option>
                  ))}
                </select>

                <Input
                  type="number"
                  value={line.qty_ordered}
                  onChange={(e) => {
                    const updated = [...newPOLines];
                    updated[idx].qty_ordered = e.target.value;
                    setNewPOLines(updated);
                  }}
                  placeholder="Qty"
                  style={{ flex: 1, height: '38px' }}
                />

                <Input
                  type="number"
                  value={line.unit_cost_minor}
                  onChange={(e) => {
                    const updated = [...newPOLines];
                    updated[idx].unit_cost_minor = e.target.value;
                    setNewPOLines(updated);
                  }}
                  placeholder="Cost Cents"
                  style={{ flex: 1.2, height: '38px' }}
                />
              </div>
            ))}
          </div>

          <Button variant="accent" onClick={handleCreatePOSubmit} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Save Draft PO
          </Button>
        </div>
      </Modal>

      {/* Add Location Modal */}
      <Modal
        isOpen={isAddingBranch}
        onClose={() => setIsAddingBranch(false)}
        title="Add Store Location"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}>
          <Input
            label="Location Name"
            value={newBranchName}
            onChange={(e) => setNewBranchName(e.target.value)}
            placeholder="e.g. Back Bay Café"
          />
          <Input
            label="Address"
            value={newBranchAddress}
            onChange={(e) => setNewBranchAddress(e.target.value)}
            placeholder="e.g. 456 Boylston St"
          />
          <Input
            label="Timezone"
            value={newBranchTimezone}
            onChange={(e) => setNewBranchTimezone(e.target.value)}
            placeholder="e.g. America/New_York"
          />
          <Input
            label="Currency"
            value={newBranchCurrency}
            onChange={(e) => setNewBranchCurrency(e.target.value)}
            placeholder="e.g. USD"
          />
          <Input
            label="Locale"
            value={newBranchLocale}
            onChange={(e) => setNewBranchLocale(e.target.value)}
            placeholder="e.g. en-US"
          />
          <Button variant="accent" onClick={handleAddBranchSubmit} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Create Location
          </Button>
        </div>
      </Modal>

      {/* Edit Location Modal */}
      <Modal
        isOpen={!!isEditingBranch}
        onClose={() => setIsEditingBranch(null)}
        title="Edit Store Location"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}>
          <Input
            label="Location Name"
            value={editBranchName}
            onChange={(e) => setEditBranchName(e.target.value)}
            placeholder="e.g. Uptown Coffee Hub"
          />
          <Input
            label="Address"
            value={editBranchAddress}
            onChange={(e) => setEditBranchAddress(e.target.value)}
            placeholder="e.g. 123 Main St"
          />
          <Input
            label="Timezone"
            value={editBranchTimezone}
            onChange={(e) => setEditBranchTimezone(e.target.value)}
            placeholder="e.g. America/New_York"
          />
          <Input
            label="Currency"
            value={editBranchCurrency}
            onChange={(e) => setEditBranchCurrency(e.target.value)}
            placeholder="e.g. USD"
          />
          <Input
            label="Locale"
            value={editBranchLocale}
            onChange={(e) => setEditBranchLocale(e.target.value)}
            placeholder="e.g. en-US"
          />
          <Button variant="accent" onClick={handleEditBranchSubmit} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Save Changes
          </Button>
        </div>
      </Modal>

      {/* Add Employee Modal */}
      <Modal
        isOpen={isAddingStaff}
        onClose={() => setIsAddingStaff(false)}
        title="Hire Employee"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}>
          <Input
            label="Employee Name"
            value={newStaffName}
            onChange={(e) => setNewStaffName(e.target.value)}
            placeholder="e.g. David Barista"
          />

          <div>
            <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px', display: 'block' }}>Role</label>
            <select
              value={newStaffRole}
              onChange={(e) => setNewStaffRole(e.target.value)}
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
              {(staffProfile?.role === 'admin'
                ? ['cashier', 'barista', 'kitchen', 'supervisor', 'manager', 'admin']
                : ['cashier', 'barista', 'kitchen', 'supervisor']
              ).map(r => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>

          <Input
            label="4-Digit PIN (for registers)"
            type="password"
            maxLength={4}
            value={newStaffPin}
            onChange={(e) => setNewStaffPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder="e.g. 1234"
          />

          <Input
            label="Email Address (Optional, for Dashboard login)"
            type="email"
            value={newStaffEmail}
            onChange={(e) => setNewStaffEmail(e.target.value)}
            placeholder="e.g. david@cafeos.com"
          />

          <Input
            label="Dashboard Password (Optional)"
            type="password"
            value={newStaffPassword}
            onChange={(e) => setNewStaffPassword(e.target.value)}
            placeholder="e.g. securepwd123"
          />

          {staffProfile?.role === 'admin' && branches.length > 0 && (
            <div>
              <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px', display: 'block' }}>Assigned Location</label>
              <select
                value={newStaffBranchId || selectedBranchId}
                onChange={(e) => setNewStaffBranchId(e.target.value)}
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
                {branches.map(b => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
          )}

          <Button variant="accent" onClick={handleAddStaffSubmit} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Hire Employee
          </Button>
        </div>
      </Modal>

      {/* Edit Employee Modal */}
      <Modal
        isOpen={!!isEditingStaff}
        onClose={() => setIsEditingStaff(null)}
        title="Edit Employee Details"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}>
          <Input
            label="Employee Name"
            value={editStaffName}
            onChange={(e) => setEditStaffName(e.target.value)}
            placeholder="e.g. David Barista"
          />

          <div>
            <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px', display: 'block' }}>Role</label>
            <select
              value={editStaffRole}
              onChange={(e) => setEditStaffRole(e.target.value)}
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
              {(staffProfile?.role === 'admin'
                ? ['cashier', 'barista', 'kitchen', 'supervisor', 'manager', 'admin']
                : ['cashier', 'barista', 'kitchen', 'supervisor']
              ).map(r => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>

          <Input
            label="Update Register PIN (Leave blank to keep current)"
            type="password"
            maxLength={4}
            value={editStaffPin}
            onChange={(e) => setEditStaffPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder="New 4-digit PIN"
          />

          <Input
            label="Email Address"
            type="email"
            value={editStaffEmail}
            onChange={(e) => setEditStaffEmail(e.target.value)}
            placeholder="david@cafeos.com"
          />

          <Input
            label="Update Dashboard Password (Leave blank to keep current)"
            type="password"
            value={editStaffPassword}
            onChange={(e) => setEditStaffPassword(e.target.value)}
            placeholder="New dashboard password"
          />

          {staffProfile?.role === 'admin' && branches.length > 0 && (
            <div>
              <label style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px', display: 'block' }}>Assigned Location</label>
              <select
                value={editStaffBranchId}
                onChange={(e) => setEditStaffBranchId(e.target.value)}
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
                {branches.map(b => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
          )}

          <Button variant="accent" onClick={handleEditStaffSubmit} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Save Changes
          </Button>
        </div>
      </Modal>

      {/* Edit Menu Item Modal (details, modifiers, recipe) */}
      <Modal
        isOpen={!!editingMenuItem}
        onClose={() => setEditingMenuItem(null)}
        title={`Edit ${editingMenuItem?.name || 'Menu Item'}`}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0', minWidth: '440px' }}>
          <Card style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h4 style={{ fontSize: '14px', fontWeight: 700, margin: 0 }}>Item Details</h4>
            <Input
              label="Item Name"
              type="text"
              value={editItemName}
              onChange={(e) => setEditItemName(e.target.value)}
              placeholder="e.g. Decaf Latte"
            />
            <Input
              label="Base Price ($)"
              type="number"
              value={editItemPrice}
              onChange={(e) => setEditItemPrice(e.target.value)}
              placeholder="e.g. 4.50"
              step="0.01"
            />
            <div>
              <label style={modalLabelStyle}>Category</label>
              <select value={editItemCategoryId} onChange={(e) => setEditItemCategoryId(e.target.value)} style={modalSelectStyle}>
                {categories.map(cat => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={modalLabelStyle}>Preparation Station</label>
              <select value={editItemStation} onChange={(e) => setEditItemStation(e.target.value)} style={modalSelectStyle}>
                {MENU_STATIONS.map(s => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <Button variant="accent" onClick={handleEditMenuItemSubmit} style={{ height: '40px', fontWeight: 700 }}>
              Save Item Details
            </Button>
          </Card>

          <Card style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <h4 style={{ fontSize: '14px', fontWeight: 700, margin: 0 }}>Modifiers</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '160px', overflowY: 'auto' }}>
              {editItemModifiers.length === 0 ? (
                <div style={{ fontSize: '13px', color: 'var(--text-secondary)', textAlign: 'center' }}>No modifiers for this item.</div>
              ) : (
                editItemModifiers.map((m) => (
                  <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 14px', backgroundColor: 'var(--bg-base)', borderRadius: '10px' }}>
                    <span style={{ fontWeight: 700, fontSize: '14px' }}>
                      {m.name}{' '}
                      <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>
                        {m.group?.name || 'Group'} · +${((m.price_delta_minor || 0) / 100).toFixed(2)}
                      </span>
                    </span>
                    <Button
                      onClick={() => handleDeleteModifier(m.id)}
                      variant="destructive"
                      style={{ padding: '4px 10px', fontSize: '11px', borderRadius: '8px' }}
                    >
                      Remove
                    </Button>
                  </div>
                ))
              )}
            </div>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <select value={newModGroupId} onChange={(e) => setNewModGroupId(e.target.value)} style={{ ...compactSelectStyle, flex: 1.4 }}>
                <option value="">-- Group --</option>
                {modifierGroups.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
              <div style={{ flex: 1.6 }}>
                <Input
                  value={newModName}
                  onChange={(e) => setNewModName(e.target.value)}
                  placeholder="Name"
                  style={{ height: '38px' }}
                />
              </div>
              <div style={{ flex: 1 }}>
                <Input
                  type="number"
                  step="0.01"
                  value={newModPrice}
                  onChange={(e) => setNewModPrice(e.target.value)}
                  placeholder="+$"
                  style={{ height: '38px' }}
                />
              </div>
              <Button onClick={handleAddModifierSubmit} style={{ padding: '4px 10px', fontSize: '11px', borderRadius: '8px' }}>+ Add</Button>
            </div>
          </Card>

          <Card style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 600, fontSize: '13px', color: 'var(--text-secondary)' }}>
              <h4 style={{ fontSize: '14px', fontWeight: 700, margin: 0, color: 'var(--text-primary)' }}>Recipe</h4>
              <Button onClick={() => setEditRecipeLines([...editRecipeLines, { ingredient_id: '', qty: '' }])} style={{ padding: '4px 10px', fontSize: '11px', borderRadius: '8px' }}>+ Add Row</Button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxHeight: '180px', overflowY: 'auto' }}>
              {editRecipeLines.length === 0 && (
                <div style={{ fontSize: '13px', color: 'var(--text-secondary)', textAlign: 'center' }}>No recipe lines.</div>
              )}
              {editRecipeLines.map((line, idx) => {
                const inBranch = ingredients.some((ing) => ing.id === line.ingredient_id);
                return (
                  <div key={idx} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <select
                      value={line.ingredient_id}
                      onChange={(e) => {
                        const updated = [...editRecipeLines];
                        updated[idx] = { ...updated[idx], ingredient_id: e.target.value };
                        setEditRecipeLines(updated);
                      }}
                      style={{ ...compactSelectStyle, flex: 2 }}
                    >
                      <option value="">-- Select Ingredient --</option>
                      {line.ingredient_id && !inBranch && (
                        <option value={line.ingredient_id}>{line.label || 'Current ingredient'}</option>
                      )}
                      {ingredients.map((ing) => (
                        <option key={ing.id} value={ing.id}>{ing.name} ({ing.unit})</option>
                      ))}
                    </select>
                    <div style={{ flex: 1 }}>
                      <Input
                        type="number"
                        value={line.qty}
                        onChange={(e) => {
                          const updated = [...editRecipeLines];
                          updated[idx] = { ...updated[idx], qty: e.target.value };
                          setEditRecipeLines(updated);
                        }}
                        placeholder="Qty"
                        style={{ height: '38px' }}
                      />
                    </div>
                    <Button
                      onClick={() => setEditRecipeLines(editRecipeLines.filter((_, i) => i !== idx))}
                      variant="destructive"
                      style={{ padding: '4px 10px', fontSize: '11px', borderRadius: '8px' }}
                    >
                      Remove
                    </Button>
                  </div>
                );
              })}
            </div>
            <Button variant="accent" onClick={handleSaveRecipe} style={{ height: '40px', fontWeight: 700 }}>
              Save Recipe
            </Button>
          </Card>
        </div>
      </Modal>

      {/* Edit Ingredient Settings Modal */}
      <Modal
        isOpen={!!editingIngredient}
        onClose={() => setEditingIngredient(null)}
        title={`Edit ${editingIngredient?.name || 'Ingredient'}`}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}>
          <Input
            label={`Standard Unit Cost (cents per ${editingIngredient?.unit || 'unit'})`}
            type="number"
            step="0.01"
            value={editIngUnitCost}
            onChange={(e) => setEditIngUnitCost(e.target.value)}
            placeholder="e.g. 2"
          />
          <Input
            label="Reorder Point (Threshold)"
            type="number"
            value={editIngReorderPoint}
            onChange={(e) => setEditIngReorderPoint(e.target.value)}
            placeholder="e.g. 100"
          />
          <Button variant="accent" onClick={handleEditIngredientSubmit} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Save Changes
          </Button>
        </div>
      </Modal>

      {/* Transfer Stock Modal */}
      <Modal
        isOpen={!!transferringIngredient}
        onClose={() => setTransferringIngredient(null)}
        title={`Transfer ${transferringIngredient?.name || 'Stock'}`}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}>
          <div style={{ fontSize: '13px', color: 'var(--text-secondary)', fontWeight: 600 }}>
            Available: {transferringIngredient?.current_stock_qty} {transferringIngredient?.unit}
          </div>
          <div>
            <label style={modalLabelStyle}>Destination Location</label>
            <select value={transferToBranchId} onChange={(e) => setTransferToBranchId(e.target.value)} style={modalSelectStyle}>
              <option value="">-- Choose Location --</option>
              {branches.filter((b) => b.id !== selectedBranchId).map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </div>
          <Input
            label={`Quantity (${transferringIngredient?.unit || ''})`}
            type="number"
            value={transferQty}
            onChange={(e) => setTransferQty(e.target.value)}
            placeholder="e.g. 500"
          />
          <Button variant="accent" onClick={handleTransferSubmit} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Transfer Stock
          </Button>
        </div>
      </Modal>

      {/* Receive Purchase Order Modal */}
      <Modal
        isOpen={!!receivingPO}
        onClose={() => setReceivingPO(null)}
        title={`Receive PO ${receivingPO ? receivingPO.id.slice(0, 8).toUpperCase() : ''}`}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0', minWidth: '420px' }}>
          <div style={{ display: 'flex', gap: '8px', fontWeight: 600, fontSize: '13px', color: 'var(--text-secondary)' }}>
            <span style={{ flex: 2 }}>Item</span>
            <span style={{ flex: 1 }}>Outstanding</span>
            <span style={{ flex: 1 }}>Receive Now</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxHeight: '240px', overflowY: 'auto' }}>
            {(receivingPO?.lines || []).map((line: any) => {
              const outstanding = Math.max(0, (line.qty_ordered || 0) - (line.qty_received || 0));
              return (
                <div key={line.id} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <span style={{ flex: 2, fontWeight: 700, fontSize: '14px' }}>{line.ingredient?.name || 'Item'}</span>
                  <span style={{ flex: 1, fontSize: '13px' }}>{outstanding}{line.ingredient?.unit || ''}</span>
                  <div style={{ flex: 1 }}>
                    <Input
                      type="number"
                      value={receiveQtys[line.id] ?? ''}
                      onChange={(e) => setReceiveQtys({ ...receiveQtys, [line.id]: e.target.value })}
                      disabled={outstanding <= 0}
                      placeholder="Qty"
                      style={{ height: '38px' }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <Button variant="accent" onClick={handleReceivePOSubmit} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Confirm Intake
          </Button>
        </div>
      </Modal>
    </div>
  );
}
