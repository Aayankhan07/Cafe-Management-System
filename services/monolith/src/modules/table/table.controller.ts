import { Router, Response } from 'express';
import { prisma } from '../../shared/db';
import {
  authenticate,
  requirePermission,
  requireAnyPermission,
  requireStaff,
  assertBranchAccess,
  resolveBranchId,
  AuthenticatedRequest,
} from '../../shared/auth';
import { writeAuditLog } from '../../shared/audit-logger';
import { hashContact } from '../../shared/security';
import { startOfBranchDay } from '../reporting/reporting.controller';

import { sendError, bad, conflict, notFound, requireString, requireInt, requireEnum, optionalString } from '../../shared/http';

export const tableRouter = Router();
export const reservationRouter = Router();

export const TABLE_STATUSES = ['free', 'seated', 'ordered', 'billed', 'dirty', 'reserved'] as const;
export const RESERVATION_STATUSES = ['pending', 'confirmed', 'seated', 'cancelled', 'no_show'] as const;

async function loadTable(req: AuthenticatedRequest, id: string) {
  const table = await prisma.table.findUnique({ where: { id } });
  if (!table) throw notFound('TABLE_NOT_FOUND', 'Table not found.');
  await assertBranchAccess(req.staff!, table.branch_id);
  return table;
}

// ---------------- Tables ----------------

tableRouter.get('/', authenticate, requireStaff, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branchId = await resolveBranchId(req.staff!, req.query.branchId);
    const tables = await prisma.table.findMany({ where: { branch_id: branchId }, orderBy: { label: 'asc' } });
    res.json({ tables });
  } catch (err) {
    sendError(res, err, 'Failed to fetch tables.');
  }
});

tableRouter.post('/', authenticate, requireStaff, requirePermission('table:manage'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branchId = await resolveBranchId(req.staff!, req.body.branch_id);
    const label = requireString(req.body.label, 'label', { max: 40 });
    const seats = requireInt(req.body.seats, 'seats', { min: 1, max: 50 });
    const section_id = optionalString(req.body.section_id, 'section_id', { max: 40 }) ?? 'main';
    const dup = await prisma.table.findFirst({ where: { branch_id: branchId, label } });
    if (dup) throw conflict('TABLE_EXISTS', 'A table with this label already exists.');
    const table = await prisma.table.create({ data: { branch_id: branchId, label, seats, section_id, status: 'free' } });
    await writeAuditLog({ actorId: req.staff!.id, action: 'table.create', entityType: 'Table', entityId: table.id, after: table });
    res.json({ table });
  } catch (err) {
    sendError(res, err, 'Failed to create table.');
  }
});

tableRouter.put('/:id', authenticate, requireStaff, requirePermission('table:manage'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await loadTable(req, req.params.id);
    const data: any = {};
    if (req.body.label !== undefined) data.label = requireString(req.body.label, 'label', { max: 40 });
    if (req.body.seats !== undefined) data.seats = requireInt(req.body.seats, 'seats', { min: 1, max: 50 });
    if (req.body.section_id !== undefined) data.section_id = optionalString(req.body.section_id, 'section_id', { max: 40 }) ?? 'main';
    const table = await prisma.table.update({ where: { id: existing.id }, data });
    res.json({ table });
  } catch (err) {
    sendError(res, err, 'Failed to update table.');
  }
});

// Status changes (e.g. mark a dirty table free after cleaning). Front-of-house staff may do this.
tableRouter.put('/:id/status', authenticate, requireStaff, requireAnyPermission('table:manage', 'order:create'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await loadTable(req, req.params.id);
    const status = requireEnum(req.body.status, 'status', TABLE_STATUSES);
    const table = await prisma.table.update({ where: { id: existing.id }, data: { status } });
    res.json({ table });
  } catch (err) {
    sendError(res, err, 'Failed to update table status.');
  }
});

tableRouter.delete('/:id', authenticate, requireStaff, requirePermission('table:manage'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await loadTable(req, req.params.id);
    const [orders, reservations] = await Promise.all([
      prisma.order.count({ where: { table_id: existing.id } }),
      prisma.reservation.count({ where: { table_id: existing.id } }),
    ]);
    if (orders > 0 || reservations > 0) throw conflict('TABLE_IN_USE', 'This table has order or reservation history and cannot be deleted.');
    await prisma.table.delete({ where: { id: existing.id } });
    await writeAuditLog({ actorId: req.staff!.id, action: 'table.delete', entityType: 'Table', entityId: existing.id, before: existing });
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, 'Failed to delete table.');
  }
});

// ---------------- Reservations ----------------

// ?date=YYYY-MM-DD limits to one (UTC) day; default: upcoming from now - 2h.
reservationRouter.get('/', authenticate, requireStaff, requirePermission('reservation:manage'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branchId = await resolveBranchId(req.staff!, req.query.branchId);
    let timeFilter: any = { gte: new Date(Date.now() - 2 * 3600 * 1000) };
    if (typeof req.query.date === 'string' && req.query.date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) throw bad('VALIDATION_ERROR', 'date must be YYYY-MM-DD.');
      // The day is interpreted in the branch's timezone.
      const branch = await prisma.branch.findUnique({ where: { id: branchId }, select: { timezone: true } });
      let tz = branch?.timezone || 'UTC';
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
      } catch {
        tz = 'UTC';
      }
      const noon = new Date(`${req.query.date}T12:00:00.000Z`);
      if (isNaN(noon.getTime())) throw bad('VALIDATION_ERROR', 'date must be YYYY-MM-DD.');
      const start = startOfBranchDay(tz, noon);
      const nextNoon = new Date(noon.getTime() + 24 * 3600 * 1000);
      timeFilter = { gte: start, lt: startOfBranchDay(tz, nextNoon) };
    }
    const reservations = await prisma.reservation.findMany({
      where: { branch_id: branchId, time_slot: timeFilter },
      orderBy: { time_slot: 'asc' },
      include: { table: true, customer: { select: { id: true, name: true, allergens_notes: true } } },
      take: 200,
    });
    res.json({ reservations });
  } catch (err) {
    sendError(res, err, 'Failed to fetch reservations.');
  }
});

reservationRouter.post('/', authenticate, requireStaff, requirePermission('reservation:manage'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const p = req.staff!;
    const branchId = await resolveBranchId(p, req.body.branch_id);
    const party_size = requireInt(req.body.party_size, 'party_size', { min: 1, max: 50 });
    const time_slot = new Date(requireString(req.body.time_slot, 'time_slot'));
    if (isNaN(time_slot.getTime())) throw bad('VALIDATION_ERROR', 'time_slot must be a date/time.');

    let tableId: string | null = null;
    if (req.body.table_id) {
      const table = await loadTable(req, String(req.body.table_id));
      if (table.branch_id !== branchId) throw bad('VALIDATION_ERROR', 'Table belongs to another branch.');
      if (table.seats < party_size) throw bad('VALIDATION_ERROR', `Table ${table.label} only seats ${table.seats}.`);
      // Same table within +/- 90 minutes is a clash.
      const clash = await prisma.reservation.findFirst({
        where: {
          table_id: table.id,
          status: { in: ['pending', 'confirmed', 'seated'] },
          time_slot: { gte: new Date(time_slot.getTime() - 90 * 60000), lte: new Date(time_slot.getTime() + 90 * 60000) },
        },
      });
      if (clash) throw conflict('TABLE_BOOKED', `Table ${table.label} is already booked around that time.`);
      tableId = table.id;
    }

    // Existing customer, or create one from name + contact.
    let customerId: string;
    if (req.body.customer_id) {
      const c = await prisma.customer.findUnique({ where: { id: String(req.body.customer_id) } });
      if (!c || c.company_id !== p.company_id || c.anonymized_at) throw notFound('CUSTOMER_NOT_FOUND', 'Customer not found.');
      customerId = c.id;
    } else {
      const name = requireString(req.body.customer_name, 'customer_name', { max: 100 });
      const contact = requireString(req.body.customer_contact, 'customer_contact', { max: 200 });
      const contact_hashed = hashContact(contact);
      const existing = await prisma.customer.findFirst({ where: { company_id: p.company_id, contact_hashed, anonymized_at: null } });
      customerId =
        existing?.id ??
        (
          await prisma.customer.create({
            data: { company_id: p.company_id, name, contact_hashed, loyalty_account: { create: { points_balance: 0, tier: 'bronze' } } },
          })
        ).id;
    }

    const reservation = await prisma.reservation.create({
      data: { branch_id: branchId, table_id: tableId, customer_id: customerId, party_size, time_slot, status: 'confirmed' },
      include: { table: true, customer: { select: { id: true, name: true, allergens_notes: true } } },
    });
    await writeAuditLog({ actorId: p.id, action: 'reservation.create', entityType: 'Reservation', entityId: reservation.id });
    res.json({ reservation });
  } catch (err) {
    sendError(res, err, 'Failed to create reservation.');
  }
});

reservationRouter.put('/:id/status', authenticate, requireStaff, requirePermission('reservation:manage'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await prisma.reservation.findUnique({ where: { id: req.params.id } });
    if (!existing) throw notFound('RESERVATION_NOT_FOUND', 'Reservation not found.');
    await assertBranchAccess(req.staff!, existing.branch_id);
    const status = requireEnum(req.body.status, 'status', RESERVATION_STATUSES);

    const reservation = await prisma.$transaction(async (tx) => {
      const updated = await tx.reservation.update({
        where: { id: existing.id },
        data: { status },
        include: { table: true, customer: { select: { id: true, name: true, allergens_notes: true } } },
      });
      if (existing.table_id && status === 'seated') {
        await tx.table.update({ where: { id: existing.table_id }, data: { status: 'seated' } });
      }
      return updated;
    });
    res.json({ reservation });
  } catch (err) {
    sendError(res, err, 'Failed to update reservation.');
  }
});
