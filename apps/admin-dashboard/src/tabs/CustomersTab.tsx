import React, { useState, useEffect } from 'react';
import { Button, Input, Card, Badge, Modal } from '@cafeos/design-system';
import { TabProps, money, readJson } from './types';

type BadgeType = 'success' | 'error' | 'warning' | 'info';

const tierBadge = (tier: string): BadgeType => (tier === 'gold' ? 'success' : tier === 'silver' ? 'info' : 'warning');

const orderBadge = (status: string): BadgeType =>
  status === 'COMPLETED' ? 'success' : status === 'VOIDED' || status === 'REFUNDED' ? 'error' : 'warning';

const btnStyle: React.CSSProperties = { padding: '6px 12px', borderRadius: '8px', fontSize: '13px' };

export default function CustomersTab({ apiBase, token, branches, permissions }: TabProps) {
  const canCreate = permissions.includes('customer:create');
  const canManage = permissions.includes('customer:manage');

  const [query, setQuery] = useState('');
  const [customers, setCustomers] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  // Create
  const [isAdding, setIsAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newContact, setNewContact] = useState('');
  const [newAllergens, setNewAllergens] = useState('');

  // View
  const [viewing, setViewing] = useState<any>(null);

  // Edit
  const [editing, setEditing] = useState<any>(null);
  const [editName, setEditName] = useState('');
  const [editContact, setEditContact] = useState('');
  const [editAllergens, setEditAllergens] = useState('');

  const authHeaders = { 'Authorization': `Bearer ${token}` };
  const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

  const fetchCustomers = async (q: string = query) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('query', q.trim());
      const res = await fetch(`${apiBase}/customers${params.toString() ? `?${params.toString()}` : ''}`, { headers: authHeaders });
      const data = await readJson(res);
      if (!res.ok) {
        alert(data.error?.message || 'Failed to load customers.');
        return;
      }
      setCustomers(data.customers || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCustomers('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleCreate = async () => {
    if (!newName.trim() || !newContact.trim()) return alert('Enter a name and a phone number or email.');
    try {
      const res = await fetch(`${apiBase}/customers`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ name: newName.trim(), contact: newContact.trim(), allergens_notes: newAllergens.trim() || undefined })
      });
      const data = await readJson(res);
      if (!res.ok) {
        alert(data.error?.message || 'Failed to create customer.');
        return;
      }
      alert('Customer registered with a loyalty account.');
      setIsAdding(false);
      setNewName('');
      setNewContact('');
      setNewAllergens('');
      fetchCustomers();
    } catch (err) {
      console.error(err);
    }
  };

  const handleView = async (c: any) => {
    try {
      const res = await fetch(`${apiBase}/customers/${c.id}`, { headers: authHeaders });
      const data = await readJson(res);
      if (!res.ok) {
        alert(data.error?.message || 'Failed to load customer.');
        return;
      }
      setViewing(data.customer);
    } catch (err) {
      console.error(err);
    }
  };

  const openEdit = (c: any) => {
    setEditing(c);
    setEditName(c.name);
    setEditContact('');
    setEditAllergens(c.allergens_notes || '');
  };

  const handleUpdate = async () => {
    if (!editing) return;
    if (!editName.trim()) return alert('Name is required.');
    const body: any = { name: editName.trim(), allergens_notes: editAllergens.trim() };
    if (editContact.trim()) body.contact = editContact.trim();
    try {
      const res = await fetch(`${apiBase}/customers/${editing.id}`, {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify(body)
      });
      const data = await readJson(res);
      if (!res.ok) {
        alert(data.error?.message || 'Failed to update customer.');
        return;
      }
      alert('Customer updated.');
      setEditing(null);
      fetchCustomers();
    } catch (err) {
      console.error(err);
    }
  };

  const handleAnonymize = async (c: any) => {
    if (
      !confirm(
        `Anonymize "${c.name}"?\n\nThis permanently erases their name, phone/email and allergen notes (right-to-erasure). ` +
          'Order and payment history is kept for financial records but can no longer be linked to this person. This cannot be undone.'
      )
    )
      return;
    try {
      const res = await fetch(`${apiBase}/customers/${c.id}/anonymize`, { method: 'POST', headers: authHeaders });
      const data = await readJson(res);
      if (!res.ok) {
        alert(data.error?.message || 'Failed to anonymize customer.');
        return;
      }
      alert('Customer data erased.');
      fetchCustomers();
    } catch (err) {
      console.error(err);
    }
  };

  const branchName = (id: string) => branches.find((b) => b.id === id)?.name || 'Branch';

  return (
    <Card style={{ padding: '24px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <h3 style={{ fontSize: '18px', fontWeight: 700 }}>Customer Loyalty Directory</h3>
        <div style={{ display: 'flex', gap: '12px' }}>
          {canCreate && (
            <Button onClick={() => setIsAdding(true)} variant="accent" style={{ padding: '6px 12px', fontSize: '13px' }}>New Customer</Button>
          )}
          <Button onClick={() => fetchCustomers()} style={{ padding: '6px 12px', fontSize: '13px' }}>Refresh</Button>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          fetchCustomers();
        }}
        style={{ display: 'flex', gap: '12px', alignItems: 'center', marginBottom: '16px' }}
      >
        <div style={{ flex: 1 }}>
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name, or exact phone / email" />
        </div>
        <Button type="submit" variant="accent" style={{ padding: '6px 12px', fontSize: '13px' }}>Search</Button>
        {query && (
          <Button
            type="button"
            onClick={() => {
              setQuery('');
              fetchCustomers('');
            }}
            style={{ padding: '6px 12px', fontSize: '13px' }}
          >
            Clear
          </Button>
        )}
      </form>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
          <thead>
            <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
              <th>Name</th>
              <th>Tier</th>
              <th>Points Balance</th>
              <th>Allergens</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {customers.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>
                  {loading ? 'Loading customers...' : query ? 'No customers match this search.' : 'No customers registered.'}
                </td>
              </tr>
            ) : (
              customers.map((c) => {
                const tier = c.loyalty_account?.tier || 'bronze';
                return (
                  <tr key={c.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                    <td style={{ fontWeight: 600 }}>{c.name}</td>
                    <td>
                      <Badge type={tierBadge(tier)} label={tier} style={{ fontSize: '11px', padding: '3px 8px', textTransform: 'capitalize' }} />
                    </td>
                    <td style={{ fontWeight: 600, color: 'var(--accent-primary)' }}>{c.loyalty_account?.points_balance ?? 0}</td>
                    <td style={{ fontSize: '13px', maxWidth: '260px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: c.allergens_notes ? 'var(--status-error)' : 'var(--text-secondary)' }}>
                      {c.allergens_notes || 'None noted'}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <Button onClick={() => handleView(c)} style={btnStyle}>View</Button>
                        {canManage && (
                          <>
                            <Button onClick={() => openEdit(c)} variant="neutral" style={btnStyle}>Edit</Button>
                            <Button onClick={() => handleAnonymize(c)} variant="destructive" style={btnStyle}>Anonymize</Button>
                          </>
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

      {/* New Customer Modal */}
      <Modal isOpen={isAdding} onClose={() => setIsAdding(false)} title="Register New Customer">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}>
          <Input label="Full Name" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Jane Doe" />
          <Input label="Phone or Email" value={newContact} onChange={(e) => setNewContact(e.target.value)} placeholder="e.g. +1 555 0100 or jane@example.com" />
          <Input label="Allergens / Dietary Notes (optional)" value={newAllergens} onChange={(e) => setNewAllergens(e.target.value)} placeholder="e.g. Nut allergy" />
          <Button variant="accent" onClick={handleCreate} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Create Customer
          </Button>
        </div>
      </Modal>

      {/* Edit Customer Modal */}
      <Modal isOpen={!!editing} onClose={() => setEditing(null)} title={`Edit ${editing?.name || 'Customer'}`}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}>
          <Input label="Full Name" value={editName} onChange={(e) => setEditName(e.target.value)} />
          <Input label="New Phone or Email (leave blank to keep current)" value={editContact} onChange={(e) => setEditContact(e.target.value)} placeholder="Unchanged" />
          <Input label="Allergens / Dietary Notes" value={editAllergens} onChange={(e) => setEditAllergens(e.target.value)} placeholder="None" />
          <Button variant="accent" onClick={handleUpdate} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Save Changes
          </Button>
        </div>
      </Modal>

      {/* View Customer Modal */}
      <Modal isOpen={!!viewing} onClose={() => setViewing(null)} title={viewing?.name || 'Customer'}>
        {viewing && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', padding: '8px 0', maxHeight: '70vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', gap: '16px', alignItems: 'center', flexWrap: 'wrap' }}>
              <Badge
                type={tierBadge(viewing.loyalty_account?.tier || 'bronze')}
                label={`${viewing.loyalty_account?.tier || 'bronze'} tier`}
                style={{ textTransform: 'capitalize' }}
              />
              <span style={{ fontWeight: 700, color: 'var(--accent-primary)' }}>{viewing.loyalty_account?.points_balance ?? 0} points</span>
            </div>
            <div style={{ fontSize: '14px', color: viewing.allergens_notes ? 'var(--status-error)' : 'var(--text-secondary)' }}>
              <span style={{ fontWeight: 600 }}>Allergens: </span>{viewing.allergens_notes || 'None noted'}
            </div>

            <div>
              <h4 style={{ fontSize: '15px', fontWeight: 700, margin: '0 0 8px 0', color: 'var(--text-primary)' }}>Loyalty Ledger</h4>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                    <th>Date</th>
                    <th>Reason</th>
                    <th>Points</th>
                  </tr>
                </thead>
                <tbody>
                  {(viewing.loyalty_account?.ledgers || []).length === 0 ? (
                    <tr>
                      <td colSpan={3} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>No loyalty activity yet.</td>
                    </tr>
                  ) : (
                    viewing.loyalty_account.ledgers.map((l: any) => (
                      <tr key={l.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                        <td style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>{new Date(l.created_at).toLocaleString()}</td>
                        <td style={{ textTransform: 'capitalize' }}>{String(l.reason).replace(/_/g, ' ')}</td>
                        <td style={{ fontWeight: 600, color: l.delta_points >= 0 ? 'var(--status-success)' : 'var(--status-error)' }}>
                          {l.delta_points > 0 ? `+${l.delta_points}` : l.delta_points}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div>
              <h4 style={{ fontSize: '15px', fontWeight: 700, margin: '0 0 8px 0', color: 'var(--text-primary)' }}>Recent Orders</h4>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                    <th>Order ID</th>
                    <th>Date</th>
                    <th>Location</th>
                    <th>Total</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(viewing.orders || []).length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>No orders linked to this customer.</td>
                    </tr>
                  ) : (
                    viewing.orders.map((o: any) => (
                      <tr key={o.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                        <td style={{ fontSize: '14px', fontFamily: 'monospace' }}>{o.id.slice(0, 8)}...</td>
                        <td style={{ fontSize: '13px' }}>{new Date(o.created_at).toLocaleString()}</td>
                        <td>{branchName(o.branch_id)}</td>
                        <td style={{ fontWeight: 600 }}>{money(o.total_minor)}</td>
                        <td>
                          <Badge type={orderBadge(o.status)} label={o.status} style={{ fontSize: '11px', padding: '3px 8px' }} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>
    </Card>
  );
}
