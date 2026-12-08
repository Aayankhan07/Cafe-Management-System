import React, { useState, useEffect } from 'react';
import { Button, Input, Card, Badge, Modal } from '@cafeos/design-system';
import { TabProps, localDateString, readJson, selectStyle, labelStyle } from './types';

type BadgeType = 'success' | 'error' | 'warning' | 'info';

const tableBadge = (status: string): BadgeType =>
  status === 'free' ? 'success' : status === 'dirty' ? 'warning' : 'info';

const reservationBadge = (status: string): BadgeType =>
  status === 'seated' ? 'success' : status === 'pending' ? 'warning' : status === 'cancelled' || status === 'no_show' ? 'error' : 'info';

const btnStyle: React.CSSProperties = { padding: '6px 12px', borderRadius: '8px', fontSize: '13px' };

export default function TablesTab({ apiBase, token, selectedBranchId, permissions }: TabProps) {
  const canManageTables = permissions.includes('table:manage');
  const canSetStatus = canManageTables || permissions.includes('order:create');
  const canManageReservations = permissions.includes('reservation:manage');

  // Tables
  const [tables, setTables] = useState<any[]>([]);
  const [loadingTables, setLoadingTables] = useState(false);
  const [tableModalOpen, setTableModalOpen] = useState(false);
  const [editingTable, setEditingTable] = useState<any>(null);
  const [tableLabel, setTableLabel] = useState('');
  const [tableSeats, setTableSeats] = useState('4');
  const [tableSection, setTableSection] = useState('main');

  // Reservations
  const [resDate, setResDate] = useState(localDateString());
  const [reservations, setReservations] = useState<any[]>([]);
  const [loadingRes, setLoadingRes] = useState(false);
  const [isAddingRes, setIsAddingRes] = useState(false);
  const [resName, setResName] = useState('');
  const [resContact, setResContact] = useState('');
  const [resParty, setResParty] = useState('2');
  const [resFormDate, setResFormDate] = useState(localDateString());
  const [resTime, setResTime] = useState('19:00');
  const [resTableId, setResTableId] = useState('');

  const authHeaders = { 'Authorization': `Bearer ${token}` };
  const jsonHeaders = { ...authHeaders, 'Content-Type': 'application/json' };

  const fetchTables = async () => {
    if (!selectedBranchId) return;
    setLoadingTables(true);
    try {
      const res = await fetch(`${apiBase}/tables?branchId=${encodeURIComponent(selectedBranchId)}`, { headers: authHeaders });
      const data = await readJson(res);
      if (!res.ok) {
        alert(data.error?.message || 'Failed to load tables.');
        return;
      }
      setTables(data.tables || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingTables(false);
    }
  };

  const fetchReservations = async () => {
    if (!selectedBranchId || !canManageReservations) return;
    setLoadingRes(true);
    try {
      const params = new URLSearchParams({ branchId: selectedBranchId });
      if (resDate) params.set('date', resDate);
      const res = await fetch(`${apiBase}/reservations?${params.toString()}`, { headers: authHeaders });
      const data = await readJson(res);
      if (!res.ok) {
        alert(data.error?.message || 'Failed to load reservations.');
        return;
      }
      setReservations(data.reservations || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingRes(false);
    }
  };

  useEffect(() => {
    fetchTables();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBranchId, token]);

  useEffect(() => {
    fetchReservations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBranchId, resDate, token]);

  // ---- Table actions ----

  const openNewTable = () => {
    setEditingTable(null);
    setTableLabel('');
    setTableSeats('4');
    setTableSection('main');
    setTableModalOpen(true);
  };

  const openEditTable = (t: any) => {
    setEditingTable(t);
    setTableLabel(t.label);
    setTableSeats(String(t.seats));
    setTableSection(t.section_id || 'main');
    setTableModalOpen(true);
  };

  const handleSaveTable = async () => {
    const seats = parseInt(tableSeats, 10);
    if (!tableLabel.trim()) return alert('Enter a table label.');
    if (!Number.isInteger(seats) || seats < 1) return alert('Seats must be a whole number of at least 1.');
    const body: any = { label: tableLabel.trim(), seats, section_id: tableSection.trim() || 'main' };
    if (!editingTable) body.branch_id = selectedBranchId;
    try {
      const res = await fetch(editingTable ? `${apiBase}/tables/${editingTable.id}` : `${apiBase}/tables`, {
        method: editingTable ? 'PUT' : 'POST',
        headers: jsonHeaders,
        body: JSON.stringify(body)
      });
      const data = await readJson(res);
      if (!res.ok) {
        alert(data.error?.message || 'Failed to save table.');
        return;
      }
      alert(editingTable ? 'Table updated.' : 'Table created.');
      setTableModalOpen(false);
      fetchTables();
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteTable = async (t: any) => {
    if (!confirm(`Delete table "${t.label}"? This cannot be undone.`)) return;
    try {
      const res = await fetch(`${apiBase}/tables/${t.id}`, { method: 'DELETE', headers: authHeaders });
      const data = await readJson(res);
      if (!res.ok) {
        alert(data.error?.message || 'Failed to delete table.');
        return;
      }
      alert('Table deleted.');
      fetchTables();
    } catch (err) {
      console.error(err);
    }
  };

  const handleTableStatus = async (t: any, status: string) => {
    try {
      const res = await fetch(`${apiBase}/tables/${t.id}/status`, {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify({ status })
      });
      const data = await readJson(res);
      if (!res.ok) {
        alert(data.error?.message || 'Failed to update table status.');
        return;
      }
      fetchTables();
    } catch (err) {
      console.error(err);
    }
  };

  // ---- Reservation actions ----

  const openNewReservation = () => {
    setResName('');
    setResContact('');
    setResParty('2');
    setResFormDate(resDate || localDateString());
    setResTime('19:00');
    setResTableId('');
    setIsAddingRes(true);
  };

  const handleCreateReservation = async () => {
    const party = parseInt(resParty, 10);
    if (!resName.trim() || !resContact.trim()) return alert('Enter the customer name and a phone number or email.');
    if (!Number.isInteger(party) || party < 1) return alert('Party size must be at least 1.');
    if (!resFormDate || !resTime) return alert('Pick a date and time.');
    const slot = new Date(`${resFormDate}T${resTime}`);
    if (isNaN(slot.getTime())) return alert('Invalid date/time.');
    const body: any = {
      branch_id: selectedBranchId,
      party_size: party,
      time_slot: slot.toISOString(),
      customer_name: resName.trim(),
      customer_contact: resContact.trim()
    };
    if (resTableId) body.table_id = resTableId;
    try {
      const res = await fetch(`${apiBase}/reservations`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify(body)
      });
      const data = await readJson(res);
      if (!res.ok) {
        alert(data.error?.message || 'Failed to create reservation.');
        return;
      }
      alert('Reservation booked.');
      setIsAddingRes(false);
      if (resFormDate !== resDate) setResDate(resFormDate);
      else fetchReservations();
    } catch (err) {
      console.error(err);
    }
  };

  const handleReservationStatus = async (r: any, status: string) => {
    if ((status === 'cancelled' || status === 'no_show') && !confirm(`Mark this reservation as ${status.replace('_', '-')}?`)) return;
    try {
      const res = await fetch(`${apiBase}/reservations/${r.id}/status`, {
        method: 'PUT',
        headers: jsonHeaders,
        body: JSON.stringify({ status })
      });
      const data = await readJson(res);
      if (!res.ok) {
        alert(data.error?.message || 'Failed to update reservation.');
        return;
      }
      fetchReservations();
      if (status === 'seated' && r.table_id) fetchTables();
    } catch (err) {
      console.error(err);
    }
  };

  const partySize = parseInt(resParty, 10) || 0;
  const eligibleTables = tables.filter((t) => t.seats >= partySize);
  const tableColumns = canManageTables || canSetStatus ? 5 : 4;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Floor tables */}
      <Card style={{ padding: '24px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h3 style={{ fontSize: '18px', fontWeight: 700 }}>Floor Tables</h3>
          <div style={{ display: 'flex', gap: '12px' }}>
            {canManageTables && (
              <Button onClick={openNewTable} variant="accent" style={{ padding: '6px 12px', fontSize: '13px' }}>Add Table</Button>
            )}
            <Button onClick={fetchTables} style={{ padding: '6px 12px', fontSize: '13px' }}>Refresh</Button>
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                <th>Table</th>
                <th>Section</th>
                <th>Seats</th>
                <th>Status</th>
                {tableColumns === 5 && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {tables.length === 0 ? (
                <tr>
                  <td colSpan={tableColumns} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>
                    {loadingTables ? 'Loading tables...' : 'No tables configured for this branch.'}
                  </td>
                </tr>
              ) : (
                tables.map((t) => (
                  <tr key={t.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                    <td style={{ fontWeight: 600 }}>{t.label}</td>
                    <td style={{ textTransform: 'capitalize' }}>{t.section_id}</td>
                    <td>{t.seats}</td>
                    <td>
                      <Badge type={tableBadge(t.status)} label={t.status} style={{ fontSize: '11px', padding: '3px 8px' }} />
                    </td>
                    {tableColumns === 5 && (
                      <td>
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                          {canSetStatus && t.status === 'dirty' && (
                            <Button onClick={() => handleTableStatus(t, 'free')} variant="accent" style={btnStyle}>Mark Free</Button>
                          )}
                          {canSetStatus && (t.status === 'billed' || t.status === 'seated' || t.status === 'ordered') && (
                            <Button onClick={() => handleTableStatus(t, 'dirty')} style={btnStyle}>Mark Dirty</Button>
                          )}
                          {canSetStatus && t.status === 'free' && (
                            <Button onClick={() => handleTableStatus(t, 'reserved')} style={btnStyle}>Hold</Button>
                          )}
                          {canSetStatus && t.status === 'reserved' && (
                            <Button onClick={() => handleTableStatus(t, 'free')} style={btnStyle}>Release</Button>
                          )}
                          {canManageTables && (
                            <>
                              <Button onClick={() => openEditTable(t)} variant="neutral" style={btnStyle}>Edit</Button>
                              <Button onClick={() => handleDeleteTable(t)} variant="destructive" style={btnStyle}>Delete</Button>
                            </>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Reservations */}
      {canManageReservations && (
        <Card style={{ padding: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <h3 style={{ fontSize: '18px', fontWeight: 700 }}>Reservations Book</h3>
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
              <div style={{ width: '180px' }}>
                <Input type="date" value={resDate} onChange={(e) => setResDate(e.target.value)} />
              </div>
              <Button onClick={openNewReservation} variant="accent" style={{ padding: '6px 12px', fontSize: '13px' }}>New Reservation</Button>
              <Button onClick={fetchReservations} style={{ padding: '6px 12px', fontSize: '13px' }}>Refresh</Button>
            </div>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--shadow-dark)', color: 'var(--text-secondary)', height: '40px' }}>
                  <th>Time</th>
                  <th>Guest</th>
                  <th>Party</th>
                  <th>Table</th>
                  <th>Status</th>
                  <th>Allergens</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {reservations.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>
                      {loadingRes ? 'Loading reservations...' : 'No reservations for this date.'}
                    </td>
                  </tr>
                ) : (
                  reservations.map((r) => {
                    const open = r.status === 'pending' || r.status === 'confirmed';
                    return (
                      <tr key={r.id} style={{ borderBottom: '1px solid var(--shadow-dark)', height: '48px', color: 'var(--text-primary)' }}>
                        <td style={{ fontWeight: 600 }}>
                          {new Date(r.time_slot).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </td>
                        <td style={{ fontWeight: 600 }}>{r.customer?.name || 'Guest'}</td>
                        <td>{r.party_size}</td>
                        <td>{r.table?.label || 'Unassigned'}</td>
                        <td>
                          <Badge type={reservationBadge(r.status)} label={r.status.replace('_', '-')} style={{ fontSize: '11px', padding: '3px 8px' }} />
                        </td>
                        <td style={{ fontSize: '13px', maxWidth: '220px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: r.customer?.allergens_notes ? 'var(--status-error)' : 'var(--text-secondary)' }}>
                          {r.customer?.allergens_notes || 'None noted'}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            {r.status === 'pending' && (
                              <Button onClick={() => handleReservationStatus(r, 'confirmed')} variant="accent" style={btnStyle}>Confirm</Button>
                            )}
                            {open && (
                              <>
                                <Button onClick={() => handleReservationStatus(r, 'seated')} variant="accent" style={btnStyle}>Seat</Button>
                                <Button onClick={() => handleReservationStatus(r, 'no_show')} style={btnStyle}>No-show</Button>
                                <Button onClick={() => handleReservationStatus(r, 'cancelled')} variant="destructive" style={btnStyle}>Cancel</Button>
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
        </Card>
      )}

      {/* Add / Edit Table Modal */}
      <Modal
        isOpen={tableModalOpen}
        onClose={() => setTableModalOpen(false)}
        title={editingTable ? `Edit Table ${editingTable.label}` : 'Add New Table'}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}>
          <Input label="Table Label" value={tableLabel} onChange={(e) => setTableLabel(e.target.value)} placeholder="e.g. T12" />
          <Input label="Seats" type="number" min={1} max={50} value={tableSeats} onChange={(e) => setTableSeats(e.target.value)} placeholder="e.g. 4" />
          <Input label="Section" value={tableSection} onChange={(e) => setTableSection(e.target.value)} placeholder="e.g. main, patio" />
          <Button variant="accent" onClick={handleSaveTable} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            {editingTable ? 'Save Table' : 'Create Table'}
          </Button>
        </div>
      </Modal>

      {/* New Reservation Modal */}
      <Modal isOpen={isAddingRes} onClose={() => setIsAddingRes(false)} title="New Reservation">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '8px 0' }}>
          <Input label="Customer Name" value={resName} onChange={(e) => setResName(e.target.value)} placeholder="e.g. Jane Doe" />
          <Input label="Phone or Email" value={resContact} onChange={(e) => setResContact(e.target.value)} placeholder="e.g. +1 555 0100" />
          <Input label="Party Size" type="number" min={1} max={50} value={resParty} onChange={(e) => setResParty(e.target.value)} />
          <div style={{ display: 'flex', gap: '12px' }}>
            <Input label="Date" type="date" value={resFormDate} onChange={(e) => setResFormDate(e.target.value)} />
            <Input label="Time" type="time" value={resTime} onChange={(e) => setResTime(e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>Table (optional)</label>
            <select value={resTableId} onChange={(e) => setResTableId(e.target.value)} style={selectStyle}>
              <option value="">Assign later</option>
              {eligibleTables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label} ({t.seats} seats, {t.section_id})
                </option>
              ))}
            </select>
          </div>
          <Button variant="accent" onClick={handleCreateReservation} style={{ height: '48px', fontWeight: 700, marginTop: '8px' }}>
            Book Reservation
          </Button>
        </div>
      </Modal>
    </div>
  );
}
