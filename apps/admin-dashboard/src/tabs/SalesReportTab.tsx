import React, { useState, useEffect } from 'react';
import { Button, Input, Card, Badge } from '@cafeos/design-system';
import { TabProps, money, localDateString, readJson } from './types';

export default function SalesReportTab({ apiBase, token, selectedBranchId, branches, permissions }: TabProps) {
  const today = localDateString();
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const canView = permissions.includes('reporting:view_financial');
  const branch = branches.find((b) => b.id === selectedBranchId);

  const fetchSummary = async () => {
    if (!selectedBranchId || !canView) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({ branchId: selectedBranchId });
      // Both dates on "today": let the server use today in the branch timezone.
      const isToday = fromDate === today && toDate === today;
      if (!isToday) {
        if (fromDate) params.set('from', new Date(`${fromDate}T00:00:00`).toISOString());
        if (toDate) params.set('to', new Date(`${toDate}T23:59:59.999`).toISOString());
      }
      const res = await fetch(`${apiBase}/reports/sales-summary?${params.toString()}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await readJson(res);
      if (!res.ok) {
        alert(data.error?.message || 'Failed to load sales summary.');
        return;
      }
      setSummary(data.summary);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSummary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBranchId, fromDate, toDate, token]);

  if (!canView) {
    return (
      <Card style={{ padding: '24px' }}>
        <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>
          You do not have permission to view financial reports.
        </div>
      </Card>
    );
  }

  const paymentMethods: [string, any][] = summary ? Object.entries(summary.payment_methods || {}) : [];
  const categories: [string, any][] = summary
    ? Object.entries(summary.categories || {}).sort((a: any, b: any) => b[1].revenue_minor - a[1].revenue_minor)
    : [];
  const statusCounts: [string, any][] = summary ? Object.entries(summary.status_counts || {}) : [];

  const kpiCards = [
    { label: 'Completed Orders', value: String(summary?.orders_count ?? 0), color: 'var(--text-primary)', border: 'var(--accent-info)' },
    { label: 'Gross Subtotal', value: money(summary?.subtotal_sum_minor), color: 'var(--text-primary)', border: 'var(--accent-secondary)' },
    { label: 'Discounts Given', value: money(summary?.discount_sum_minor), color: 'var(--text-primary)', border: 'var(--status-warning)' },
    { label: 'Tax Collected', value: money(summary?.tax_sum_minor), color: 'var(--text-primary)', border: 'var(--accent-info)' },
    { label: 'Net Sales Total', value: money(summary?.total_sum_minor), color: 'var(--accent-primary)', border: 'var(--accent-primary)' },
    {
      label: 'Refunds Issued',
      value: money(summary?.refunds_sum_minor),
      color: summary && summary.refunds_sum_minor > 0 ? 'var(--status-error)' : 'var(--text-primary)',
      border: 'var(--status-error)'
    }
  ];

  const statusBadgeType = (s: string): 'success' | 'error' | 'warning' | 'info' =>
    s === 'COMPLETED' ? 'success' : s === 'VOIDED' || s === 'REFUNDED' ? 'error' : s === 'ABANDONED' || s === 'DRAFT' ? 'warning' : 'info';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <Card style={{ padding: '24px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h3 style={{ fontSize: '18px', fontWeight: 700 }}>Z-Report Sales Summary ({branch?.name || 'Branch'})</h3>
          <div style={{ display: 'flex', gap: '12px' }}>
            <Button onClick={() => window.print()} variant="accent" style={{ padding: '6px 12px', fontSize: '13px' }}>Print</Button>
            <Button onClick={fetchSummary} style={{ padding: '6px 12px', fontSize: '13px' }}>Refresh</Button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '16px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div style={{ width: '200px' }}>
            <Input label="From" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} />
          </div>
          <div style={{ width: '200px' }}>
            <Input label="To" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} />
          </div>
          <Button
            onClick={() => { setFromDate(today); setToDate(today); }}
            variant={fromDate === today && toDate === today ? 'accent' : 'neutral'}
            style={{ padding: '6px 12px', fontSize: '13px' }}
          >
            Today
          </Button>
        </div>
        <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '12px' }}>
          {loading
            ? 'Loading report...'
            : summary
              ? `Period: ${new Date(summary.from).toLocaleString()} - ${new Date(summary.to).toLocaleString()}${branch?.timezone ? ` (branch timezone ${branch.timezone})` : ''}`
              : 'No report loaded.'}
        </div>
      </Card>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '24px' }}>
        {kpiCards.map((k) => (
          <Card key={k.label} style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '8px', borderTop: `4px solid ${k.border}` }}>
            <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-secondary)' }}>{k.label}</div>
            <div style={{ fontSize: '32px', fontWeight: 700, color: k.color }}>{k.value}</div>
          </Card>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(350px, 1fr))', gap: '24px' }}>
        <Card style={{ padding: '24px' }}>
          <h3 style={{ fontSize: '18px', fontWeight: 700, marginBottom: '16px' }}>Payment Methods</h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                  <th>Method</th>
                  <th>Payments</th>
                  <th>Net Amount</th>
                </tr>
              </thead>
              <tbody>
                {paymentMethods.length === 0 ? (
                  <tr>
                    <td colSpan={3} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>
                      {loading ? 'Loading...' : 'No payments in this period.'}
                    </td>
                  </tr>
                ) : (
                  paymentMethods.map(([method, row]) => (
                    <tr key={method} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                      <td style={{ fontWeight: 600, textTransform: 'capitalize' }}>{method}</td>
                      <td>{row.count}</td>
                      <td style={{ fontWeight: 600 }}>{money(row.sum_minor)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card style={{ padding: '24px' }}>
          <h3 style={{ fontSize: '18px', fontWeight: 700, marginBottom: '16px' }}>Order Status Counts</h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                  <th>Status</th>
                  <th>Orders</th>
                </tr>
              </thead>
              <tbody>
                {statusCounts.length === 0 ? (
                  <tr>
                    <td colSpan={2} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>
                      {loading ? 'Loading...' : 'No orders in this period.'}
                    </td>
                  </tr>
                ) : (
                  statusCounts.map(([status, count]) => (
                    <tr key={status} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                      <td>
                        <Badge type={statusBadgeType(status)} label={status} style={{ fontSize: '11px', padding: '3px 8px' }} />
                      </td>
                      <td style={{ fontWeight: 600 }}>{count}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <Card style={{ padding: '24px' }}>
        <h3 style={{ fontSize: '18px', fontWeight: 700, marginBottom: '16px' }}>Sales by Category</h3>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                <th>Category</th>
                <th>Qty Sold</th>
                <th>Revenue</th>
              </tr>
            </thead>
            <tbody>
              {categories.length === 0 ? (
                <tr>
                  <td colSpan={3} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>
                    {loading ? 'Loading...' : 'No completed sales in this period.'}
                  </td>
                </tr>
              ) : (
                categories.map(([name, row]) => (
                  <tr key={name} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                    <td style={{ fontWeight: 600 }}>{name}</td>
                    <td>{row.count}</td>
                    <td style={{ fontWeight: 600 }}>{money(row.revenue_minor)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
