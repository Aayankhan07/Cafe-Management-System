import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState, useEffect } from 'react';
import { Button, Input, Card, Badge, Modal } from '@cafeos/design-system';
const API_BASE = 'http://localhost:4000/api';
export default function App() {
    // Authentication
    const [email, setEmail] = useState('admin@cafeos.dev');
    const [password, setPassword] = useState('CafeOS-2026-Secure!');
    const [token, setToken] = useState(null);
    const [authError, setAuthError] = useState('');
    const [staffProfile, setStaffProfile] = useState(null);
    // Active View
    const [activeTab, setActiveTab] = useState('analytics');
    // View States
    const [kpis, setKpis] = useState(null);
    const [orders, setOrders] = useState([]);
    const [ingredients, setIngredients] = useState([]);
    const [cogsReport, setCogsReport] = useState([]);
    const [auditLogs, setAuditLogs] = useState([]);
    // Stock Adjustment Modal
    const [isAdjustingStock, setIsAdjustingStock] = useState(null);
    const [adjustQty, setAdjustQty] = useState('');
    const [adjustReason, setAdjustReason] = useState('receiving');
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
        }
        else if (activeTab === 'inventory') {
            fetchIngredients();
        }
        else if (activeTab === 'cogs') {
            fetchCOGS();
        }
        else if (activeTab === 'audit') {
            fetchAuditLogs();
        }
    };
    // API Calls
    const handleLogin = async (e) => {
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
            }
            else {
                setAuthError(data.error?.message || 'Login failed.');
            }
        }
        catch (err) {
            setAuthError('Connection error to server.');
        }
    };
    const fetchKPIs = async () => {
        try {
            const res = await fetch(`${API_BASE}/reports/kpis`, {
                headers: { 'Authorization': `Bearer ${token}` },
            });
            const data = await res.json();
            if (res.ok)
                setKpis(data.kpis);
        }
        catch (err) {
            console.error(err);
        }
    };
    const fetchOrders = async () => {
        try {
            const res = await fetch(`${API_BASE}/orders?limit=20`, {
                headers: { 'Authorization': `Bearer ${token}` },
            });
            const data = await res.json();
            if (res.ok)
                setOrders(data.orders || []);
        }
        catch (err) {
            console.error(err);
        }
    };
    const fetchIngredients = async () => {
        try {
            const res = await fetch(`${API_BASE}/inventory/ingredients`, {
                headers: { 'Authorization': `Bearer ${token}` },
            });
            const data = await res.json();
            if (res.ok)
                setIngredients(data.ingredients || []);
        }
        catch (err) {
            console.error(err);
        }
    };
    const fetchCOGS = async () => {
        try {
            const res = await fetch(`${API_BASE}/reports/cogs`, {
                headers: { 'Authorization': `Bearer ${token}` },
            });
            const data = await res.json();
            if (res.ok)
                setCogsReport(data.cogs_report || []);
        }
        catch (err) {
            console.error(err);
        }
    };
    const fetchAuditLogs = async () => {
        try {
            const res = await fetch(`${API_BASE}/reports/audit-logs?limit=30`, {
                headers: { 'Authorization': `Bearer ${token}` },
            });
            const data = await res.json();
            if (res.ok)
                setAuditLogs(data.audit_logs || []);
        }
        catch (err) {
            console.error(err);
        }
    };
    const handleAdjustStockSubmit = async () => {
        if (!isAdjustingStock)
            return;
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
            }
            else {
                alert(data.error?.message || 'Adjustment failed.');
            }
        }
        catch (err) {
            console.error(err);
        }
    };
    const handleLogout = () => {
        setToken(null);
        setStaffProfile(null);
    };
    // 1. Unauthenticated Login Screen
    if (!token) {
        return (_jsxs("div", { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', gap: '24px', backgroundColor: 'var(--bg-base)' }, children: [_jsx("h1", { style: { fontSize: '32px', fontWeight: 700, color: 'var(--accent-primary)' }, children: "\u2615 Caf\u00E9OS HQ" }), _jsx(Card, { elevation: "lg", style: { padding: '32px', width: '380px' }, children: _jsxs("form", { onSubmit: handleLogin, style: { display: 'flex', flexDirection: 'column', gap: '20px' }, children: [_jsx("h2", { style: { textAlign: 'center', color: 'var(--text-primary)', marginBottom: '8px' }, children: "Manager Dashboard Access" }), _jsx(Input, { label: "Email Account", type: "email", value: email, onChange: (e) => setEmail(e.target.value), required: true }), _jsx(Input, { label: "Password", type: "password", value: password, onChange: (e) => setPassword(e.target.value), required: true }), authError && (_jsx("div", { style: { color: 'var(--status-error)', fontSize: '13px', textAlign: 'center' }, children: authError })), _jsx(Button, { variant: "accent", type: "submit", style: { height: '48px', fontWeight: 700, fontSize: '16px', borderRadius: '12px' }, children: "Verify & Enter Dashboard" })] }) })] }));
    }
    // 2. Dashboard Layout
    return (_jsxs("div", { style: { display: 'flex', height: '100vh', backgroundColor: 'var(--bg-base)' }, children: [_jsxs("div", { style: { width: '260px', backgroundColor: 'var(--surface-raised)', borderRight: '1px solid var(--shadow-dark)', display: 'flex', flexDirection: 'column', padding: '24px 16px', justifyContent: 'space-between', boxShadow: 'var(--elevation-raised-sm)', zIndex: 10 }, children: [_jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: '32px' }, children: [_jsx("h2", { style: { fontSize: '22px', fontWeight: 700, color: 'var(--accent-primary)', paddingLeft: '8px' }, children: "Caf\u00E9OS Admin" }), _jsxs("nav", { style: { display: 'flex', flexDirection: 'column', gap: '16px' }, children: [_jsx(Button, { onClick: () => setActiveTab('analytics'), variant: activeTab === 'analytics' ? 'accent' : 'neutral', style: { justifyContent: 'flex-start', padding: '12px 16px', borderRadius: '12px', fontSize: '15px' }, children: "\uD83D\uDCC8 Financial KPIs" }), _jsx(Button, { onClick: () => setActiveTab('inventory'), variant: activeTab === 'inventory' ? 'accent' : 'neutral', style: { justifyContent: 'flex-start', padding: '12px 16px', borderRadius: '12px', fontSize: '15px' }, children: "\uD83D\uDCE6 Branch Stock" }), _jsx(Button, { onClick: () => setActiveTab('cogs'), variant: activeTab === 'cogs' ? 'accent' : 'neutral', style: { justifyContent: 'flex-start', padding: '12px 16px', borderRadius: '12px', fontSize: '15px' }, children: "\uD83D\uDCCA COGS & Margins" }), _jsx(Button, { onClick: () => setActiveTab('audit'), variant: activeTab === 'audit' ? 'accent' : 'neutral', style: { justifyContent: 'flex-start', padding: '12px 16px', borderRadius: '12px', fontSize: '15px' }, children: "\uD83D\uDEE1\uFE0F Audit Logs" })] })] }), _jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: '12px', borderTop: '1px solid var(--shadow-dark)', paddingTop: '16px' }, children: [_jsxs("span", { style: { fontSize: '14px', fontWeight: 600, color: 'var(--text-primary)', paddingLeft: '8px' }, children: ["\uD83D\uDC64 ", staffProfile?.name] }), _jsx(Button, { onClick: handleLogout, style: { padding: '8px 16px', fontSize: '13px' }, children: "Logout Account" })] })] }), _jsxs("div", { style: { flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }, children: [_jsx("header", { style: { height: '72px', borderBottom: '1px solid var(--shadow-dark)', display: 'flex', alignItems: 'center', padding: '0 24px', backgroundColor: 'var(--surface-raised)' }, children: _jsx("h1", { style: { fontSize: '22px', fontWeight: 700, color: 'var(--text-primary)', textTransform: 'capitalize' }, children: activeTab === 'cogs' ? 'Cost of Goods Sold (COGS)' : activeTab + ' panel' }) }), _jsxs("div", { style: { flex: 1, overflowY: 'auto', padding: '24px' }, children: [activeTab === 'analytics' && (_jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: '24px' }, children: [_jsxs("div", { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '24px' }, children: [_jsxs(Card, { style: { padding: '24px', display: 'flex', flexDirection: 'column', gap: '8px' }, children: [_jsx("div", { style: { fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }, children: "Today's Sales Revenue" }), _jsxs("div", { style: { fontSize: '32px', fontWeight: 700, color: 'var(--accent-primary)' }, children: ["$", kpis ? (kpis.today_sales_minor / 100).toFixed(2) : '0.00'] })] }), _jsxs(Card, { style: { padding: '24px', display: 'flex', flexDirection: 'column', gap: '8px' }, children: [_jsx("div", { style: { fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }, children: "Transactions Completed" }), _jsx("div", { style: { fontSize: '32px', fontWeight: 700, color: 'var(--text-primary)' }, children: kpis?.orders_count || 0 })] }), _jsxs(Card, { style: { padding: '24px', display: 'flex', flexDirection: 'column', gap: '8px' }, children: [_jsx("div", { style: { fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }, children: "Average Ticket Size" }), _jsxs("div", { style: { fontSize: '32px', fontWeight: 700, color: 'var(--text-primary)' }, children: ["$", kpis ? (kpis.average_ticket_minor / 100).toFixed(2) : '0.00'] })] }), _jsxs(Card, { style: { padding: '24px', display: 'flex', flexDirection: 'column', gap: '8px' }, children: [_jsx("div", { style: { fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }, children: "Order Void Rate" }), _jsxs("div", { style: { fontSize: '32px', fontWeight: 700, color: kpis && kpis.void_rate_percentage > 5 ? 'var(--status-error)' : 'var(--text-primary)' }, children: [kpis?.void_rate_percentage || 0, "%"] })] })] }), _jsxs(Card, { style: { padding: '24px' }, children: [_jsx("h3", { style: { fontSize: '18px', fontWeight: 700, marginBottom: '16px' }, children: "Today's Sales Transactions" }), _jsx("div", { style: { overflowX: 'auto' }, children: _jsxs("table", { style: { width: '100%', borderCollapse: 'collapse', textAlign: 'left' }, children: [_jsx("thead", { children: _jsxs("tr", { style: { borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }, children: [_jsx("th", { children: "Order ID" }), _jsx("th", { children: "Type" }), _jsx("th", { children: "Created At" }), _jsx("th", { children: "Total Amount" }), _jsx("th", { children: "Status" })] }) }), _jsx("tbody", { children: orders.map((ord) => (_jsxs("tr", { style: { borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }, children: [_jsxs("td", { style: { fontSize: '14px', fontFamily: 'monospace' }, children: [ord.id.slice(0, 8), "..."] }), _jsx("td", { style: { textTransform: 'capitalize' }, children: ord.order_type.replace('_', ' ') }), _jsx("td", { children: new Date(ord.created_at).toLocaleTimeString() }), _jsxs("td", { style: { fontWeight: 600 }, children: ["$", (ord.total_minor / 100).toFixed(2)] }), _jsx("td", { children: _jsx(Badge, { type: ord.status === 'COMPLETED' ? 'success' : ord.status === 'VOIDED' ? 'error' : 'warning', label: ord.status, style: { fontSize: '11px', padding: '3px 8px' } }) })] }, ord.id))) })] }) })] })] })), activeTab === 'inventory' && (_jsxs(Card, { style: { padding: '24px' }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }, children: [_jsx("h3", { style: { fontSize: '18px', fontWeight: 700 }, children: "Stock Balance Ledger" }), _jsx(Button, { onClick: fetchIngredients, style: { padding: '6px 12px', fontSize: '13px' }, children: "\uD83D\uDD04 Refresh" })] }), _jsx("div", { style: { overflowX: 'auto' }, children: _jsxs("table", { style: { width: '100%', borderCollapse: 'collapse', textAlign: 'left' }, children: [_jsx("thead", { children: _jsxs("tr", { style: { borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }, children: [_jsx("th", { children: "Ingredient Name" }), _jsx("th", { children: "Current Balance" }), _jsx("th", { children: "Unit" }), _jsx("th", { children: "Reorder Point" }), _jsx("th", { children: "Status Check" }), _jsx("th", { children: "Actions" })] }) }), _jsx("tbody", { children: ingredients.map((ing) => {
                                                        const isLow = ing.current_stock_qty < ing.reorder_point;
                                                        return (_jsxs("tr", { style: { borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }, children: [_jsx("td", { style: { fontWeight: 600 }, children: ing.name }), _jsx("td", { style: { fontWeight: 700, color: ing.current_stock_qty < 0 ? 'var(--status-error)' : isLow ? 'var(--status-warning)' : 'inherit' }, children: ing.current_stock_qty }), _jsx("td", { children: ing.unit }), _jsx("td", { children: ing.reorder_point }), _jsx("td", { children: ing.current_stock_qty < 0 ? (_jsx(Badge, { type: "error", label: "Oversold Risk" })) : isLow ? (_jsx(Badge, { type: "warning", label: "Low Stock" })) : (_jsx(Badge, { type: "success", label: "Healthy" })) }), _jsx("td", { children: _jsx(Button, { onClick: () => setIsAdjustingStock(ing), style: { padding: '6px 12px', borderRadius: '8px', fontSize: '13px' }, children: "\u2699\uFE0F Adjust Stock" }) })] }, ing.id));
                                                    }) })] }) })] })), activeTab === 'cogs' && (_jsxs(Card, { style: { padding: '24px' }, children: [_jsx("h3", { style: { fontSize: '18px', fontWeight: 700, marginBottom: '16px' }, children: "Recipe Cost Analysis & Gross Margins" }), _jsx("div", { style: { overflowX: 'auto' }, children: _jsxs("table", { style: { width: '100%', borderCollapse: 'collapse', textAlign: 'left' }, children: [_jsx("thead", { children: _jsxs("tr", { style: { borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }, children: [_jsx("th", { children: "Menu Item" }), _jsx("th", { children: "Qty Sold" }), _jsx("th", { children: "Revenue" }), _jsx("th", { children: "Recipe Cost (COGS)" }), _jsx("th", { children: "Gross Margin" }), _jsx("th", { children: "Margin %" })] }) }), _jsx("tbody", { children: cogsReport.map((item) => (_jsxs("tr", { style: { borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }, children: [_jsx("td", { style: { fontWeight: 600 }, children: item.name }), _jsx("td", { children: item.quantity_sold }), _jsxs("td", { children: ["$", (item.revenue_minor / 100).toFixed(2)] }), _jsxs("td", { children: ["$", (item.total_cogs_minor / 100).toFixed(2)] }), _jsxs("td", { style: { fontWeight: 600, color: item.gross_margin_minor >= 0 ? 'var(--status-success)' : 'var(--status-error)' }, children: ["$", (item.gross_margin_minor / 100).toFixed(2)] }), _jsx("td", { children: _jsx(Badge, { type: item.margin_percentage > 50 ? 'success' : item.margin_percentage > 25 ? 'info' : 'warning', label: `${item.margin_percentage}%` }) })] }, item.id))) })] }) })] })), activeTab === 'audit' && (_jsxs(Card, { style: { padding: '24px' }, children: [_jsx("h3", { style: { fontSize: '18px', fontWeight: 700, marginBottom: '16px' }, children: "Immutable Event Audit Trail" }), _jsx("div", { style: { overflowX: 'auto' }, children: _jsxs("table", { style: { width: '100%', borderCollapse: 'collapse', textAlign: 'left' }, children: [_jsx("thead", { children: _jsxs("tr", { style: { borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }, children: [_jsx("th", { children: "Timestamp" }), _jsx("th", { children: "Action" }), _jsx("th", { children: "Target Entity" }), _jsx("th", { children: "Entity ID" }), _jsx("th", { children: "Notes / Approval Chain" })] }) }), _jsx("tbody", { children: auditLogs.map((log) => (_jsxs("tr", { style: { borderBottom: '1px solid var(--shadow-dark)', height: '56px', color: 'var(--text-primary)' }, children: [_jsx("td", { style: { fontSize: '13px', color: 'var(--text-secondary)' }, children: new Date(log.created_at).toLocaleString() }), _jsx("td", { children: _jsx(Badge, { type: "info", label: log.action, style: { fontSize: '11px', padding: '3px 8px' } }) }), _jsx("td", { children: log.entity_type }), _jsxs("td", { style: { fontSize: '12px', fontFamily: 'monospace' }, children: [log.entity_id.slice(0, 8), "..."] }), _jsx("td", { style: { fontSize: '14px', maxWidth: '300px', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }, children: log.reason || 'System Automations' })] }, log.id))) })] }) })] }))] })] }), _jsx(Modal, { isOpen: !!isAdjustingStock, onClose: () => setIsAdjustingStock(null), title: `Adjust Stock for ${isAdjustingStock?.name}`, children: _jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: '20px', padding: '8px 0' }, children: [_jsxs("div", { children: [_jsx("div", { style: { fontWeight: 600, marginBottom: '8px', color: 'var(--text-primary)' }, children: "Adjustment Operation" }), _jsx("div", { style: { display: 'flex', gap: '12px' }, children: ['receiving', 'waste', 'adjustment'].map((r) => (_jsx(Button, { onClick: () => setAdjustReason(r), variant: adjustReason === r ? 'accent' : 'neutral', style: { flex: 1, textTransform: 'capitalize' }, children: r }, r))) })] }), _jsx(Input, { label: `Adjustment Quantity (${isAdjustingStock?.unit})`, type: "number", value: adjustQty, onChange: (e) => setAdjustQty(e.target.value), placeholder: "e.g. 500" }), _jsx(Button, { variant: "accent", onClick: handleAdjustStockSubmit, style: { height: '48px', fontWeight: 700, marginTop: '8px' }, children: "Submit Stock Movement Ledger" })] }) })] }));
}
//# sourceMappingURL=App.js.map