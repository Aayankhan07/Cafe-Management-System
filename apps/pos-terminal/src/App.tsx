import React, { useState, useEffect } from 'react';
import {
  Button,
  Input,
  Card,
  Toggle,
  Badge,
  Keypad,
  Modal
} from '@cafeos/design-system';

const API_BASE = 'http://localhost:4000/api';
const WS_BASE = 'ws://localhost:4000';

interface Staff {
  id: string;
  name: string;
  role: string;
  branch_id: string;
  branch_name?: string;
  terminals?: any[];
  permissions: string[];
}

interface MenuItem {
  id: string;
  name: string;
  base_price_minor: number;
  station: string;
  modifiers: any[];
}

interface Category {
  id: string;
  name: string;
  items: MenuItem[];
}

interface CartItem {
  menu_item: MenuItem;
  quantity: number;
  selectedSize: string;
  selectedMilk: string;
  price_minor: number;
}

export default function App() {
  // Authentication & Session
  const [pin, setPin] = useState('');
  const [currentStaff, setCurrentStaff] = useState<Staff | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authError, setAuthError] = useState('');
  const [activeTerminalId, setActiveTerminalId] = useState<string>('pos-terminal-01');
  const [tillSession, setTillSession] = useState<any>(null);
  const [openingFloat, setOpeningFloat] = useState('200'); // Default $200 float

  // Menu & Data
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(null);
  const [tables, setTables] = useState<any[]>([]);
  const [selectedTable, setSelectedTable] = useState<any | null>(null);
  const [orderType, setOrderType] = useState<'dine_in' | 'takeaway'>('takeaway');

  // Cart & Modifiers Modal
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isModifyingItem, setIsModifyingItem] = useState<MenuItem | null>(null);
  const [modSize, setModSize] = useState('Small');
  const [modMilk, setModMilk] = useState('Whole Milk');

  // Checkout Modal
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isOrderTypeModalOpen, setIsOrderTypeModalOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'loyalty'>('cash');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentsApplied, setPaymentsApplied] = useState<any[]>([]);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [branchTaxRate, setBranchTaxRate] = useState<number>(0.08); // dynamic store tax rate
  const [orderTotalMinor, setOrderTotalMinor] = useState<number>(0); // actual finalized backend total
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [historyOrders, setHistoryOrders] = useState<any[]>([]);

  // Live Sync & Alerts
  const [alerts, setAlerts] = useState<string[]>([]);
  const [wsConnected, setWsConnected] = useState(false);

  // Fetch Menu, Tables, etc.
  useEffect(() => {
    if (currentStaff && authToken) {
      fetchData();
      fetchActiveTill(authToken);
      connectWebSocket();
    }
  }, [currentStaff, authToken, activeTerminalId]);

  useEffect(() => {
    if (currentStaff && authToken && tillSession) {
      fetchHistoryOrders();
    }
  }, [currentStaff, authToken, tillSession]);

  const fetchActiveTill = async (tokenStr: string) => {
    try {
      const res = await fetch(`${API_BASE}/staff/till/active/${activeTerminalId}`, {
        headers: { 'Authorization': `Bearer ${tokenStr}` },
      });
      const data = await res.json();
      if (res.ok && data.session) {
        setTillSession(data.session);
      }
    } catch (err) {
      console.error('Error fetching active till session:', err);
    }
  };

  const fetchHistoryOrders = async () => {
    if (!tillSession || !authToken) return;
    try {
      const res = await fetch(`${API_BASE}/staff/till/history/${tillSession.id}`, {
        headers: { 'Authorization': `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (res.ok) {
        setHistoryOrders(data.orders || []);
      }
    } catch (err) {
      console.error('Error fetching history:', err);
    }
  };

  const handleOpenHistory = () => {
    fetchHistoryOrders();
    setIsHistoryOpen(true);
  };

  const fetchData = async () => {
    try {
      const menuRes = await fetch(`${API_BASE}/menu`);
      const menuData = await menuRes.json();
      setCategories(menuData.categories || []);
      if (menuData.categories?.length > 0) {
        setSelectedCategory(menuData.categories[0]);
      }

      const tableRes = await fetch(`${API_BASE}/tables`);
      const tableData = await tableRes.json();
      setTables(tableData.tables || []);
    } catch (err) {
      console.error('Error fetching data:', err);
    }
  };

  const connectWebSocket = () => {
    const ws = new WebSocket(WS_BASE);

    ws.onopen = () => {
      setWsConnected(true);
      console.log('[WS] Connected to backend');
    };

    ws.onmessage = (event) => {
      const payload = JSON.parse(event.data);
      if (payload.type === 'inventory.low_stock') {
        const text = `LOW STOCK: ${payload.data.name} is running low (${payload.data.currentStock} remaining)`;
        setAlerts((prev) => [text, ...prev].slice(0, 3));
      } else if (payload.type === 'inventory.oversell_risk') {
        const text = `OVERSELL RISK: ${payload.data.name} stock went negative (${payload.data.currentStock}!)`;
        setAlerts((prev) => [text, ...prev].slice(0, 3));
      }
    };

    ws.onclose = () => {
      setWsConnected(false);
      // Retry connection after 5 seconds
      setTimeout(connectWebSocket, 5000);
    };
  };

  // Auth Handler
  const handlePinSubmit = async () => {
    try {
      const res = await fetch(`${API_BASE}/staff/verify-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin }),
      });
      const data = await res.json();
      if (res.ok) {
        const posTerminal = (data.staff.terminals || []).find((t: any) => t.type === 'pos');
        const termId = posTerminal ? posTerminal.id : 'pos-terminal-01';
        setActiveTerminalId(termId);

        setCurrentStaff(data.staff);
        setBranchTaxRate(data.staff.branch_tax_rate ?? 0.08);
        setAuthToken(data.token);
        setPin('');
        setAuthError('');
      } else {
        setAuthError(data.error?.message || 'Incorrect PIN');
        setPin('');
      }
    } catch (err) {
      setAuthError('Connection error.');
    }
  };

  // Till Session helpers
  const handleOpenTill = async () => {
    try {
      const res = await fetch(`${API_BASE}/staff/till/open`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify({
          terminal_id: activeTerminalId,
          opening_float_minor: parseInt(openingFloat) * 100
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setTillSession(data.session);
      } else {
        if (data.error?.code === 'TILL_ALREADY_OPEN') {
          fetchActiveTill(authToken!);
        } else {
          alert(data.error?.message || 'Failed to open till drawer.');
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleCloseTill = async () => {
    if (!tillSession) return;
    
    let expectedText = "";
    let defaultVal = "250";
    try {
      const res = await fetch(`${API_BASE}/staff/till/expected/${tillSession.id}`, {
        headers: { 'Authorization': `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (res.ok && data.expected_minor !== undefined) {
        const amt = data.expected_minor / 100;
        expectedText = `\n\n(System Expected Cash: $${amt.toFixed(2)})`;
        defaultVal = amt.toString();
      }
    } catch (err) {
      console.error("Error fetching expected cash:", err);
    }

    const amountStr = prompt(`Enter closing cash drawer count ($):${expectedText}`, defaultVal);
    if (!amountStr) return;
    const countMinor = parseFloat(amountStr) * 100;

    try {
      const res = await fetch(`${API_BASE}/staff/till/close`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify({
          session_id: tillSession.id,
          closing_count_minor: countMinor
        }),
      });
      const data = await res.json();
      if (res.ok) {
        alert(`Till closed successfully! Expected: $${data.session.expected_minor / 100}, Counted: $${data.session.closing_count_minor / 100}, Variance: $${data.session.variance_minor / 100}`);
        setTillSession(null);
      } else {
        alert(data.error?.message);
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Cart operations
  const addToCartClick = (item: MenuItem) => {
    // If it has sizes or milk custom modifiers, open customizer modal
    if (item.modifiers.length > 0) {
      setIsModifyingItem(item);
      setModSize('Small');
      setModMilk('Whole Milk');
    } else {
      setCart((prev) => {
        const matchIndex = prev.findIndex((i) => i.menu_item.id === item.id);
        if (matchIndex > -1) {
          const updated = [...prev];
          updated[matchIndex].quantity += 1;
          return updated;
        }
        return [...prev, { menu_item: item, quantity: 1, selectedSize: 'Standard', selectedMilk: 'N/A', price_minor: item.base_price_minor }];
      });
    }
  };

  const handleApplyModifiers = () => {
    if (!isModifyingItem) return;

    let price = isModifyingItem.base_price_minor;
    const selectedMods = [];

    // Calculate modifier price deltas
    if (modSize === 'Medium') { price += 50; selectedMods.push({ name: 'Medium', price_delta_minor: 50 }); }
    if (modSize === 'Large') { price += 100; selectedMods.push({ name: 'Large', price_delta_minor: 100 }); }
    if (modSize === 'Small') { selectedMods.push({ name: 'Small', price_delta_minor: 0 }); }

    if (modMilk === 'Oat Milk') { price += 75; selectedMods.push({ name: 'Oat Milk', price_delta_minor: 75 }); }
    if (modMilk === 'Almond Milk') { price += 75; selectedMods.push({ name: 'Almond Milk', price_delta_minor: 75 }); }

    setCart((prev) => [
      ...prev,
      {
        menu_item: isModifyingItem,
        quantity: 1,
        selectedSize: modSize,
        selectedMilk: modMilk,
        price_minor: price,
      },
    ]);

    setIsModifyingItem(null);
  };

  const updateCartQty = (index: number, delta: number) => {
    setCart((prev) => {
      const updated = [...prev];
      updated[index].quantity += delta;
      if (updated[index].quantity <= 0) {
        updated.splice(index, 1);
      }
      return updated;
    });
  };

  // Calculations
  const cartSubtotal = cart.reduce((sum, item) => sum + item.price_minor * item.quantity, 0);
  const cartTax = Math.round(cartSubtotal * branchTaxRate);
  const cartTotal = cartSubtotal + cartTax;

  // Checkout process
  const handleStartCheckout = () => {
    if (cart.length === 0) return;
    setIsOrderTypeModalOpen(true);
  };

  const handleCreateOrderAndCheckout = async (type: 'dine_in' | 'takeaway') => {
    setIsOrderTypeModalOpen(false);

    try {
      // 1. Create Draft Order
      const orderRes = await fetch(`${API_BASE}/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify({
          table_id: null,
          order_type: type,
          terminal_id: activeTerminalId,
        }),
      });
      const orderData = await orderRes.json();
      if (!orderRes.ok) throw new Error(orderData.error?.message);

      const orderId = orderData.order.id;
      setActiveOrderId(orderId);

      // 2. Add all items to order
      for (const item of cart) {
        const modifiersList = [];
        if (item.selectedSize !== 'Standard' && item.selectedSize !== 'N/A') modifiersList.push({ name: item.selectedSize, price_delta_minor: item.selectedSize === 'Large' ? 100 : item.selectedSize === 'Medium' ? 50 : 0 });
        if (item.selectedMilk !== 'Whole Milk' && item.selectedMilk !== 'N/A') modifiersList.push({ name: item.selectedMilk, price_delta_minor: 75 });

        const addRes = await fetch(`${API_BASE}/orders/${orderId}/items`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${authToken}`
          },
          body: JSON.stringify({
            menu_item_id: item.menu_item.id,
            quantity: item.quantity,
            modifiers: modifiersList,
          }),
        });
        const addData = await addRes.json();
        if (!addRes.ok) throw new Error(addData.error?.message);
      }

      // 3. Place order (finalizes price/tax)
      const placeRes = await fetch(`${API_BASE}/orders/${orderId}/place`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
      });
      const placeData = await placeRes.json();
      if (!placeRes.ok) throw new Error(placeData.error?.message);

      // Open checkout modal
      setPaymentsApplied([]);
      setOrderTotalMinor(placeData.order.total_minor);
      setPaymentAmount((placeData.order.total_minor / 100).toString());
      setIsCheckoutOpen(true);
    } catch (err: any) {
      alert(`Checkout failed: ${err.message}`);
    }
  };

  const handleApplyPayment = async () => {
    if (!activeOrderId) return;
    const payAmtCents = Math.round(parseFloat(paymentAmount) * 100);

    try {
      const res = await fetch(`${API_BASE}/payments/${activeOrderId}/payments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`,
          'Idempotency-Key': `idemp_${activeOrderId}_${Date.now()}`
        },
        body: JSON.stringify({
          method: paymentMethod,
          amount_minor: payAmtCents,
        }),
      });

      const data = await res.json();
      if (res.ok) {
        setPaymentsApplied((prev) => [...prev, data.payment]);

        // Recalculate remaining
        const totalPaid = [...paymentsApplied, data.payment].reduce((sum, p) => sum + p.amount_minor, 0);
        const remainingCents = orderTotalMinor - totalPaid;

        if (remainingCents <= 0) {
          // Check order completion status
          alert('Payment Successful! Order Completed.');
          setIsCheckoutOpen(false);
          setCart([]);
          setSelectedTable(null);
          setActiveOrderId(null);
          setOrderTotalMinor(0);
          fetchHistoryOrders();
        } else {
          setPaymentAmount((remainingCents / 100).toString());
        }
      } else {
        alert(data.error?.message || 'Payment failed.');
      }
    } catch (err) {
      console.error(err);
    }
  };

  const totalPaymentsAppliedSum = paymentsApplied.reduce((sum, p) => sum + p.amount_minor, 0);
  const remainingCheckoutBalance = orderTotalMinor - totalPaymentsAppliedSum;

  // Lock terminal
  const lockScreen = () => {
    setCurrentStaff(null);
    setAuthToken(null);
  };

  if (!currentStaff) {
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
        <h1 style={{ fontSize: '38px', fontWeight: 800, color: 'var(--accent-primary)', fontFamily: 'var(--font-display)', letterSpacing: '-0.5px' }}>CaféOS</h1>
        <Card className="glass-surface" elevation="lg" style={{ padding: '36px', width: '350px', display: 'flex', flexDirection: 'column', gap: '24px', border: '1px solid rgba(255, 255, 255, 0.4)' }}>
          <h2 style={{ textAlign: 'center', color: 'var(--text-primary)', fontWeight: 700, fontSize: '18px', letterSpacing: '0.5px' }}>Enter Staff PIN</h2>
          <div style={{ display: 'flex', gap: '16px', justifyContent: 'center', margin: '8px 0', height: '24px', alignItems: 'center' }}>
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                style={{
                  width: '16px',
                  height: '16px',
                  borderRadius: '50%',
                  backgroundColor: pin.length > idx ? 'var(--accent-primary)' : 'var(--shadow-dark-strong)',
                  boxShadow: pin.length > idx ? '0 0 10px var(--accent-primary)' : 'none',
                  transition: 'all 0.15s ease'
                }}
              />
            ))}
          </div>
          {authError && <div style={{ color: 'var(--status-error)', fontSize: '13px', textAlign: 'center', fontWeight: 600 }}>{authError}</div>}
          <Keypad
            onKeyPress={(char) => setPin((prev) => (prev.length < 4 ? prev + char : prev))}
            onClear={() => setPin('')}
            onBackspace={() => setPin((prev) => prev.slice(0, -1))}
            onSubmit={handlePinSubmit}
          />
        </Card>
        <span style={{ fontSize: '13px', color: 'var(--text-secondary)', fontWeight: 500 }}>Dev PINs: Cashier [1234] | Manager [5678] | Admin [9999]</span>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', backgroundColor: 'var(--bg-base)' }}>
      {/* 1. Header */}
      <header style={{
        height: '72px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '0 24px',
        borderBottom: '1px solid var(--shadow-dark)',
        backgroundColor: '#FFFFFF',
        boxShadow: '0 2px 12px rgba(0,0,0,0.03)',
        zIndex: 100
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <span style={{ fontSize: '24px', fontWeight: 800, color: 'var(--accent-primary)', fontFamily: 'var(--font-display)', letterSpacing: '-0.5px' }}>CaféOS POS</span>
          <Badge type={wsConnected ? 'success' : 'error'} label={wsConnected ? 'Live Connection' : 'Sync Offline'} />
        </div>

        {/* Live warnings banner */}
        {alerts.length > 0 && (
          <div style={{ display: 'flex', gap: '8px', overflow: 'hidden', maxWidth: '40vw' }}>
            <Badge type="warning" label={alerts[0]} />
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '15px' }}>{currentStaff.name} ({currentStaff.role}) @ {currentStaff.branch_name || 'Downtown'}</span>
          {tillSession && (
            <Button variant="neutral" onClick={handleOpenHistory} style={{ padding: '10px 18px', borderRadius: '12px', fontSize: '13px' }}>View History</Button>
          )}
          {tillSession ? (
            <Button variant="destructive" onClick={handleCloseTill} style={{ padding: '10px 18px', borderRadius: '12px', fontSize: '13px' }}>Close Shift (${(tillSession.opening_float_minor / 100)})</Button>
          ) : (
            <Button variant="accent" onClick={handleOpenTill} style={{ padding: '10px 18px', borderRadius: '12px', fontSize: '13px' }}>Open Shift</Button>
          )}
          <Button variant="neutral" onClick={lockScreen} style={{ padding: '10px 18px', borderRadius: '12px', fontSize: '13px' }}>Lock Screen</Button>
        </div>
      </header>

      {/* 2. Main Workstation Panel */}
      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        {/* Left column: Menu Grid */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: '16px', overflowY: 'auto', gap: '16px' }}>
          {/* Table list selection removed */}

          {/* Categories bar */}
          <div style={{ display: 'flex', gap: '12px', overflowX: 'auto', paddingBottom: '8px' }}>
            {categories.map((cat) => (
              <Button
                key={cat.id}
                onClick={() => setSelectedCategory(cat)}
                variant={selectedCategory?.id === cat.id ? 'accent' : 'neutral'}
                style={{ padding: '12px 24px', borderRadius: '16px', flexShrink: 0, textTransform: 'capitalize' }}
              >
                {cat.name}
              </Button>
            ))}
          </div>

          {/* Menu Items Grid */}
          <div className="animate-fade-in" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '20px', padding: '8px 0' }}>
            {selectedCategory?.items.map((item) => {
              const initials = item.name.split(' ').map((w: any) => w[0]).join('').slice(0, 2).toUpperCase();
              return (
                <Card
                  key={item.id}
                  interactive
                  onClick={() => addToCartClick(item)}
                  style={{
                    height: '150px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    padding: '20px',
                    position: 'relative',
                    overflow: 'hidden'
                  }}
                >
                  {/* Decorative faint initial stamp in the background */}
                  <div style={{
                    position: 'absolute',
                    right: '-10px',
                    bottom: '-15px',
                    fontSize: '96px',
                    fontWeight: 900,
                    color: 'var(--shadow-dark-strong)',
                    opacity: 0.18,
                    pointerEvents: 'none',
                    fontFamily: 'var(--font-display)',
                  }}>
                    {initials}
                  </div>

                  <div style={{ fontWeight: 700, fontSize: '16px', color: 'var(--text-primary)', zIndex: 1, lineHeight: '1.2' }}>{item.name}</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', zIndex: 1 }}>
                    <Badge label={item.station} type="info" style={{ fontSize: '11px', padding: '3px 8px', textTransform: 'capitalize' }} />
                    <div style={{ fontSize: '18px', fontWeight: 800, color: 'var(--accent-primary)', fontFamily: 'var(--font-display)' }}>
                      ${(item.base_price_minor / 100).toFixed(2)}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        </div>

        {/* Right column: Cart Drawer */}
        <div style={{
          width: '420px',
          borderLeft: '1px solid var(--shadow-dark)',
          backgroundColor: '#FFFFFF',
          display: 'flex',
          flexDirection: 'column',
          boxShadow: '-4px 0 20px rgba(0,0,0,0.02)'
        }}>
          <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--shadow-dark)' }}>
            <h2 style={{ fontSize: '18px', fontWeight: 800, color: 'var(--text-primary)', fontFamily: 'var(--font-display)', letterSpacing: '0.5px' }}>
              Current Ticket
            </h2>
          </div>

          {/* Cart list scroll area */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {cart.length === 0 ? (
              <div style={{ textAlign: 'center', color: 'var(--text-secondary)', marginTop: '40px', fontSize: '15px' }}>Cart is empty</div>
            ) : (
              cart.map((item, index) => (
                <Card key={index} style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px', border: '1px solid rgba(0,0,0,0.03)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                    <div style={{ color: 'var(--text-primary)', fontSize: '15px' }}>{item.menu_item.name}</div>
                    <div style={{ color: 'var(--accent-primary)', fontSize: '15px' }}>${((item.price_minor * item.quantity) / 100).toFixed(2)}</div>
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>
                    Size: {item.selectedSize} | Milk: {item.selectedMilk}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      backgroundColor: 'var(--bg-base)',
                      borderRadius: '12px',
                      padding: '4px 10px',
                      boxShadow: 'var(--elevation-pressed)',
                      gap: '12px',
                      height: '32px'
                    }}>
                      <button
                        onClick={() => updateCartQty(index, -1)}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: 'var(--text-secondary)',
                          fontSize: '18px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          padding: '0 4px',
                          outline: 'none',
                          display: 'flex',
                          alignItems: 'center'
                        }}
                      >
                        –
                      </button>
                      <span style={{ fontSize: '14px', fontWeight: 800, color: 'var(--text-primary)', minWidth: '16px', textAlign: 'center' }}>
                        {item.quantity}
                      </span>
                      <button
                        onClick={() => updateCartQty(index, 1)}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: 'var(--text-secondary)',
                          fontSize: '18px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          padding: '0 4px',
                          outline: 'none',
                          display: 'flex',
                          alignItems: 'center'
                        }}
                      >
                        +
                      </button>
                    </div>
                  </div>
                </Card>
              ))
            )}
          </div>

          {/* Bill summary totals */}
          <div style={{
            padding: '24px',
            borderTop: '1px solid var(--shadow-dark)',
            backgroundColor: '#F9FAFB',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)', fontSize: '14px', fontWeight: 500 }}>
              <span>Subtotal</span>
              <span>${(cartSubtotal / 100).toFixed(2)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)', fontSize: '14px', fontWeight: 500 }}>
              <span>Tax ({(branchTaxRate * 100).toFixed(0)}%)</span>
              <span>${(cartTax / 100).toFixed(2)}</span>
            </div>
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              color: 'var(--text-primary)',
              fontWeight: 800,
              fontSize: '20px',
              borderTop: '1px dashed var(--shadow-dark)',
              paddingTop: '12px',
              fontFamily: 'var(--font-display)'
            }}>
              <span>Total</span>
              <span>${(cartTotal / 100).toFixed(2)}</span>
            </div>

            <Button
              variant="accent"
              fullWidth
              disabled={cart.length === 0 || !tillSession}
              onClick={handleStartCheckout}
              style={{
                height: '56px',
                fontSize: '18px',
                fontWeight: 700,
                borderRadius: '16px',
                marginTop: '8px',
                background: 'var(--accent-primary-gradient)',
                border: 'none',
                color: '#FFFFFF'
              }}
            >
              {tillSession ? 'Charge / Checkout' : 'Till Session Closed'}
            </Button>
          </div>
        </div>
      </div>

      {/* 3. Modifiers Customizer Modal */}
      <Modal
        isOpen={!!isModifyingItem}
        onClose={() => setIsModifyingItem(null)}
        title={`Customize ${isModifyingItem?.name}`}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', padding: '8px 0' }}>
          <div>
            <div style={{ fontWeight: 600, marginBottom: '8px', color: 'var(--text-primary)' }}>Select Size</div>
            <div style={{ display: 'flex', gap: '12px' }}>
              {['Small', 'Medium', 'Large'].map((sz) => (
                <Button
                  key={sz}
                  onClick={() => setModSize(sz)}
                  variant={modSize === sz ? 'accent' : 'neutral'}
                  style={{ flex: 1 }}
                >
                  {sz} {sz === 'Medium' ? '(+$0.50)' : sz === 'Large' ? '(+$1.00)' : ''}
                </Button>
              ))}
            </div>
          </div>

          <div>
            <div style={{ fontWeight: 600, marginBottom: '8px', color: 'var(--text-primary)' }}>Select Milk Option</div>
            <div style={{ display: 'flex', gap: '12px', flexDirection: 'column' }}>
              {['Whole Milk', 'Oat Milk', 'Almond Milk'].map((mlk) => (
                <Button
                  key={mlk}
                  onClick={() => setModMilk(mlk)}
                  variant={modMilk === mlk ? 'accent' : 'neutral'}
                  style={{ textAlign: 'left', justifyContent: 'flex-start' }}
                >
                  {mlk} {mlk !== 'Whole Milk' ? '(+$0.75)' : ''}
                </Button>
              ))}
            </div>
          </div>

          <Button variant="accent" onClick={handleApplyModifiers} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Add to Bill
          </Button>
        </div>
      </Modal>

      {/* 4. Checkout / Payment Modal */}
      <Modal
        isOpen={isCheckoutOpen}
        onClose={() => setIsCheckoutOpen(false)}
        title="Order Checkout - Split Payments"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', padding: '8px 0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '18px', fontWeight: 700, borderBottom: '1px solid var(--shadow-dark)', paddingBottom: '8px' }}>
            <span>Order Total:</span>
            <span>${(orderTotalMinor / 100).toFixed(2)}</span>
          </div>

          {paymentsApplied.length > 0 && (
            <div>
              <div style={{ fontWeight: 600, marginBottom: '8px', fontSize: '14px', color: 'var(--text-secondary)' }}>Payments Applied:</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {paymentsApplied.map((p, idx) => (
                  <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 12px', background: 'var(--bg-base)', borderRadius: '8px' }}>
                    <span style={{ textTransform: 'capitalize' }}>{p.method}</span>
                    <span>${(p.amount_minor / 100).toFixed(2)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '16px', fontWeight: 600 }}>
            <span>Remaining Balance:</span>
            <span style={{ color: 'var(--accent-primary)' }}>${(remainingCheckoutBalance / 100).toFixed(2)}</span>
          </div>

          <div>
            <div style={{ fontWeight: 600, marginBottom: '8px', color: 'var(--text-primary)' }}>Payment Method</div>
            <div style={{ display: 'flex', gap: '12px' }}>
              {['cash', 'card', 'loyalty'].map((m) => (
                <Button
                  key={m}
                  onClick={() => setPaymentMethod(m as any)}
                  variant={paymentMethod === m ? 'accent' : 'neutral'}
                  style={{ flex: 1, textTransform: 'capitalize' }}
                >
                  {m}
                </Button>
              ))}
            </div>
          </div>

          <Input
            label="Payment Amount ($)"
            type="number"
            value={paymentAmount}
            onChange={(e) => setPaymentAmount(e.target.value)}
          />

          <Button variant="accent" onClick={handleApplyPayment} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Submit Payment
          </Button>
        </div>
      </Modal>

      {/* Checkout Order Type Prompt Modal */}
      <Modal
        isOpen={isOrderTypeModalOpen}
        onClose={() => setIsOrderTypeModalOpen(false)}
        title="Dine-In or Takeout?"
      >
        <div style={{ display: 'flex', gap: '20px', padding: '16px 0' }}>
          <Button
            variant="accent"
            onClick={() => handleCreateOrderAndCheckout('takeaway')}
            style={{ flex: 1, height: '72px', fontSize: '18px', fontWeight: 700, borderRadius: '16px' }}
          >
            Takeout
          </Button>
          <Button
            variant="accent"
            onClick={() => handleCreateOrderAndCheckout('dine_in')}
            style={{ flex: 1, height: '72px', fontSize: '18px', fontWeight: 700, borderRadius: '16px' }}
          >
            Dine-In
          </Button>
        </div>
      </Modal>

      {/* 5. Shift History Modal */}
      <Modal
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        title={`Shift Checkout History - ${currentStaff.name}`}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0', minWidth: '420px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 16px', backgroundColor: 'var(--bg-base)', borderRadius: '12px', fontWeight: 700, fontSize: '15px' }}>
            <span>Total Sales This Shift:</span>
            <span style={{ color: 'var(--accent-primary)', fontWeight: 800 }}>
              ${(historyOrders.reduce((sum, o) => sum + o.total_minor, 0) / 100).toFixed(2)}
            </span>
          </div>

          <div style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text-secondary)' }}>Completed Checkouts ({historyOrders.length}):</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '300px', overflowY: 'auto' }}>
            {historyOrders.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)', fontSize: '14px' }}>No checkout history found for this shift.</div>
            ) : (
              historyOrders.map((order) => (
                <div key={order.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px', border: '1px solid var(--shadow-dark)', borderRadius: '12px' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    <span style={{ fontWeight: 700, fontSize: '14px' }}>Order #{order.id.slice(0, 8).toUpperCase()}</span>
                    <span style={{ fontSize: '12px', color: 'var(--text-secondary)', textTransform: 'capitalize' }}>
                      {order.order_type.replace('_', ' ')} • {new Date(order.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
                    <span style={{ fontWeight: 800, color: 'var(--text-primary)' }}>${(order.total_minor / 100).toFixed(2)}</span>
                    <span style={{ fontSize: '11px', color: 'var(--accent-primary)', fontWeight: 600, textTransform: 'uppercase' }}>
                      {order.payments.map((p: any) => p.method).join(', ')}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
