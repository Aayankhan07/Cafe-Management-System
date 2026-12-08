import { Router, Response } from 'express';
import * as bcrypt from 'bcryptjs';
import { prisma } from '../../shared/db';
import {
  authenticate,
  generateToken,
  findStaffByPin,
  isPinTaken,
  getRolePermissions,
  requireAnyPermission,
  requireStaff,
  assertBranchAccess,
  resolveBranchId,
  getBranchCompanyId,
  DEFAULT_ROLE_PERMISSIONS,
  AuthenticatedRequest,
} from '../../shared/auth';
import { rateLimitGuard, recordFailure, recordSuccess, isValidPin, secretLookup } from '../../shared/security';
import { writeAuditLog } from '../../shared/audit-logger';
import { eventBus } from '../../shared/event-bus';
import { sendError, bad, conflict, forbidden, notFound, requireString, requireInt, requireEnum, optionalString } from '../../shared/http';

export const staffRouter = Router();

const STAFF_ROLES = Object.keys(DEFAULT_ROLE_PERMISSIONS);
const PRIVILEGED_ROLES = ['admin', 'manager'];

// Never return hashes.
const publicStaffSelect = {
  id: true,
  branch_id: true,
  branch: { select: { name: true } },
  name: true,
  role: true,
  email: true,
  employment_status: true,
  hired_at: true,
} as const;

// 1. Verify PIN (for locking/unlocking POS screens)
staffRouter.post('/verify-pin', rateLimitGuard('pin'), async (req, res) => {
  const { pin } = req.body;
  if (!pin) {
    return res.status(400).json({ error: { code: 'PIN_REQUIRED', message: 'Staff PIN is required.' } });
  }

  try {
    const matchedStaff = await findStaffByPin(String(pin));
    if (!matchedStaff) {
      recordFailure(req, 'pin');
      return res.status(401).json({ error: { code: 'INVALID_PIN', message: 'Incorrect staff PIN.' } });
    }
    recordSuccess(req, 'pin');

    const permissions = await getRolePermissions(matchedStaff.role);
    const staffBranch = await prisma.branch.findUnique({
      where: { id: matchedStaff.branch_id },
      include: { terminals: true, region: true },
    });

    const token = generateToken({ id: matchedStaff.id, email: matchedStaff.email || '', role: matchedStaff.role });
    const taxRate = parseFloat(staffBranch?.region.tax_jurisdiction_default || '0.08');

    res.json({
      token,
      staff: {
        id: matchedStaff.id,
        name: matchedStaff.name,
        role: matchedStaff.role,
        branch_id: matchedStaff.branch_id,
        branch_name: staffBranch?.name || '',
        branch_tax_rate: Number.isFinite(taxRate) ? taxRate : 0.08,
        terminals: (staffBranch?.terminals || []).map((t) => ({ id: t.id, name: t.name, type: t.type, branch_id: t.branch_id })),
        permissions,
      },
    });
  } catch (err) {
    sendError(res, err, 'Failed to verify staff PIN.');
  }
});

// 2. Admin Dashboard Email/Password Login
staffRouter.post('/login', rateLimitGuard('login'), async (req, res) => {
  const { email, password } = req.body;
  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return res.status(400).json({ error: { code: 'CREDENTIALS_REQUIRED', message: 'Email and password are required.' } });
  }

  try {
    const staff = await prisma.staff.findUnique({ where: { email: email.trim().toLowerCase() } }) ?? (await prisma.staff.findUnique({ where: { email } }));
    const isMatch = !!staff?.password_hash && staff.employment_status === 'active' && (await bcrypt.compare(password, staff.password_hash));
    if (!staff || !isMatch) {
      recordFailure(req, 'login');
      return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' } });
    }
    recordSuccess(req, 'login');

    const token = generateToken({ id: staff.id, email: staff.email || '', role: staff.role });
    const permissions = await getRolePermissions(staff.role);

    res.json({
      token,
      staff: { id: staff.id, name: staff.name, role: staff.role, branch_id: staff.branch_id, permissions },
    });
  } catch (err) {
    sendError(res, err, 'Dashboard login failed.');
  }
});

async function loadTerminalForStaff(req: AuthenticatedRequest, terminalId: unknown) {
  const id = requireString(terminalId, 'terminal_id', { max: 64 });
  const terminal = await prisma.terminal.findUnique({ where: { id } });
  if (!terminal) throw notFound('TERMINAL_NOT_FOUND', 'Terminal not found.');
  await assertBranchAccess(req.staff!, terminal.branch_id);
  return terminal;
}

// 3. Staff Clock In
staffRouter.post('/clock-in', authenticate, requireStaff, async (req: AuthenticatedRequest, res: Response) => {
  const staffId = req.staff!.id;
  try {
    const terminal = await loadTerminalForStaff(req, req.body.terminal_id);

    const activeShift = await prisma.shift.findFirst({ where: { staff_id: staffId, clock_out_at: null } });
    if (activeShift) {
      return res.status(400).json({ error: { code: 'ALREADY_CLOCKED_IN', message: 'You are already clocked in.' } });
    }

    const openTill = await prisma.tillSession.findFirst({ where: { terminal_id: terminal.id, closed_at: null } });
    const shift = await prisma.shift.create({
      data: { staff_id: staffId, terminal_id: terminal.id, clock_in_at: new Date(), till_session_id: openTill?.id ?? null },
    });

    eventBus.publish('staff.clocked_in', { shiftId: shift.id, staffId, terminalId: terminal.id, branchId: terminal.branch_id });
    await writeAuditLog({ actorId: staffId, action: 'staff.clock_in', entityType: 'Shift', entityId: shift.id });

    res.json({ shift });
  } catch (err) {
    sendError(res, err, 'Failed to clock in.');
  }
});

// 4. Staff Clock Out
staffRouter.post('/clock-out', authenticate, requireStaff, async (req: AuthenticatedRequest, res: Response) => {
  const staffId = req.staff!.id;
  try {
    const activeShift = await prisma.shift.findFirst({ where: { staff_id: staffId, clock_out_at: null } });
    if (!activeShift) {
      return res.status(400).json({ error: { code: 'NOT_CLOCKED_IN', message: 'No active shift found to clock out.' } });
    }

    const shift = await prisma.shift.update({ where: { id: activeShift.id }, data: { clock_out_at: new Date() } });
    eventBus.publish('staff.clocked_out', { shiftId: shift.id, staffId, branchId: req.staff!.branch_id });
    await writeAuditLog({ actorId: staffId, action: 'staff.clock_out', entityType: 'Shift', entityId: shift.id });

    res.json({ shift });
  } catch (err) {
    sendError(res, err, 'Failed to clock out.');
  }
});

// 4b. Current shift of the logged-in staff member
staffRouter.get('/shift/active', authenticate, requireStaff, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const shift = await prisma.shift.findFirst({ where: { staff_id: req.staff!.id, clock_out_at: null } });
    res.json({ shift });
  } catch (err) {
    sendError(res, err, 'Failed to fetch active shift.');
  }
});

// Expected drawer cash = opening float + cash applied to orders on this terminal during the session
// (applied amounts exclude change given back) - cash refunds taken during the session.
export async function computeExpectedCash(session: { terminal_id: string; opened_at: Date; closed_at: Date | null; opening_float_minor: number }) {
  const cashRows = await prisma.payment.findMany({
    where: {
      method: 'cash',
      status: { in: ['captured', 'refunded'] },
      created_at: { gte: session.opened_at, ...(session.closed_at ? { lte: session.closed_at } : {}) },
      order: { terminal_id: session.terminal_id },
    },
    select: { amount_minor: true },
  });
  return session.opening_float_minor + cashRows.reduce((sum, p) => sum + p.amount_minor, 0);
}

async function loadTillSessionForStaff(req: AuthenticatedRequest, sessionId: string) {
  const session = await prisma.tillSession.findUnique({ where: { id: sessionId }, include: { terminal: true } });
  if (!session) throw notFound('SESSION_NOT_FOUND', 'Till session not found.');
  await assertBranchAccess(req.staff!, session.terminal.branch_id);
  return session;
}

// 5. Open Till Drawer Session
staffRouter.post('/till/open', authenticate, requireStaff, async (req: AuthenticatedRequest, res: Response) => {
  const staffId = req.staff!.id;
  try {
    const terminal = await loadTerminalForStaff(req, req.body.terminal_id);
    if (terminal.type !== 'pos') throw bad('INVALID_TERMINAL', 'Tills can only be opened on POS terminals.');
    const opening_float_minor = requireInt(req.body.opening_float_minor, 'opening_float_minor', { min: 0, max: 10_000_000 });

    const activeSession = await prisma.tillSession.findFirst({ where: { terminal_id: terminal.id, closed_at: null } });
    if (activeSession) {
      return res.status(400).json({ error: { code: 'TILL_ALREADY_OPEN', message: 'This terminal till drawer is already open.' } });
    }

    const session = await prisma.tillSession.create({
      data: { terminal_id: terminal.id, opened_by: staffId, opening_float_minor },
    });

    const activeShift = await prisma.shift.findFirst({ where: { staff_id: staffId, clock_out_at: null } });
    if (activeShift) {
      await prisma.shift.update({ where: { id: activeShift.id }, data: { till_session_id: session.id } });
    }

    await writeAuditLog({ actorId: staffId, action: 'till.open', entityType: 'TillSession', entityId: session.id, after: session });
    res.json({ session });
  } catch (err) {
    sendError(res, err, 'Failed to open till session.');
  }
});

// 6. Close Till Drawer Session (with Count and Reconciliation Variance)
staffRouter.post('/till/close', authenticate, requireStaff, async (req: AuthenticatedRequest, res: Response) => {
  const staff = req.staff!;
  try {
    const sessionId = requireString(req.body.session_id, 'session_id', { max: 64 });
    const closing_count_minor = requireInt(req.body.closing_count_minor, 'closing_count_minor', { min: 0, max: 10_000_000 });
    const session = await loadTillSessionForStaff(req, sessionId);

    if (session.closed_at) {
      return res.status(400).json({ error: { code: 'SESSION_NOT_ACTIVE', message: 'Till session is not active or already closed.' } });
    }
    if (session.opened_by !== staff.id && !PRIVILEGED_ROLES.includes(staff.role)) {
      throw forbidden('Only the staff member who opened this till, or a manager, can close it.');
    }

    const expectedMinor = await computeExpectedCash(session);
    const varianceMinor = closing_count_minor - expectedMinor;

    const closedSession = await prisma.tillSession.update({
      where: { id: session.id },
      data: { closing_count_minor, expected_minor: expectedMinor, variance_minor: varianceMinor, closed_at: new Date() },
    });

    eventBus.publish('staff.shift_closed', { sessionId: session.id, staffId: staff.id, branchId: session.terminal.branch_id, varianceMinor });
    await writeAuditLog({
      actorId: staff.id,
      action: 'till.close',
      entityType: 'TillSession',
      entityId: session.id,
      before: { ...session, terminal: undefined },
      after: closedSession,
    });

    res.json({ session: closedSession });
  } catch (err) {
    sendError(res, err, 'Failed to close till session.');
  }
});

// 7. Get Active Till Session for a Terminal
staffRouter.get('/till/active/:terminalId', authenticate, requireStaff, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const terminal = await loadTerminalForStaff(req, req.params.terminalId);
    const session = await prisma.tillSession.findFirst({ where: { terminal_id: terminal.id, closed_at: null } });
    res.json({ session });
  } catch (err) {
    sendError(res, err, 'Failed to fetch active till session.');
  }
});

// 7a. Get Expected Cash in Till Session
staffRouter.get('/till/expected/:sessionId', authenticate, requireStaff, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const session = await loadTillSessionForStaff(req, req.params.sessionId);
    res.json({ expected_minor: await computeExpectedCash(session) });
  } catch (err) {
    sendError(res, err, 'Failed to fetch expected cash.');
  }
});

// 7b. Get Checkout History for Till Drawer Session (completed and refunded orders)
staffRouter.get('/till/history/:sessionId', authenticate, requireStaff, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const session = await loadTillSessionForStaff(req, req.params.sessionId);
    const orders = await prisma.order.findMany({
      where: {
        terminal_id: session.terminal_id,
        created_at: { gte: session.opened_at, ...(session.closed_at ? { lte: session.closed_at } : {}) },
        status: { in: ['COMPLETED', 'REFUNDED'] },
      },
      include: { payments: true },
      orderBy: { created_at: 'desc' },
    });
    res.json({ orders });
  } catch (err) {
    sendError(res, err, 'Failed to fetch till session history.');
  }
});

// ---------------------------------------------------------------------------
// Employee management. Admins (staff:manage) work company-wide; managers (staff:manage_branch)
// only in their own branch, and never on manager/admin accounts.
// ---------------------------------------------------------------------------

const canManageStaff = requireAnyPermission('staff:manage', 'staff:manage_branch');
const isOwner = (req: AuthenticatedRequest) => req.staff!.permissions.includes('staff:manage');

// 8. List Employees
staffRouter.get('/', authenticate, requireStaff, canManageStaff, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const where: any = { employment_status: 'active' };
    if (isOwner(req)) {
      if (req.query.branchId) where.branch_id = await resolveBranchId(req.staff!, req.query.branchId);
      else where.branch = { company_id: req.staff!.company_id };
    } else {
      where.branch_id = req.staff!.branch_id;
    }
    const staffList = await prisma.staff.findMany({ where, orderBy: { name: 'asc' }, select: publicStaffSelect });
    res.json({ staff: staffList });
  } catch (err) {
    sendError(res, err, 'Failed to retrieve staff list.');
  }
});

async function validatePin(pin: unknown, exceptStaffId?: string): Promise<string> {
  if (!isValidPin(pin)) throw bad('VALIDATION_ERROR', 'PIN must be exactly 4 digits.');
  if (await isPinTaken(pin, exceptStaffId)) throw conflict('PIN_IN_USE', 'This PIN is already used by another employee. Choose a different PIN.');
  return pin;
}

async function validateEmail(email: unknown, exceptStaffId?: string): Promise<string | null> {
  const value = optionalString(email, 'email', { max: 200 });
  if (!value) return null;
  const normalized = value.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw bad('VALIDATION_ERROR', 'email is not valid.');
  const existing = await prisma.staff.findUnique({ where: { email: normalized } });
  if (existing && existing.id !== exceptStaffId) throw conflict('EMAIL_IN_USE', 'This email is already used by another employee.');
  return normalized;
}

function validatePassword(password: unknown): string | null {
  if (password === undefined || password === null || password === '') return null;
  if (typeof password !== 'string' || password.length < 8) throw bad('VALIDATION_ERROR', 'Password must be at least 8 characters.');
  return password;
}

// 9. Hire Employee
staffRouter.post('/', authenticate, requireStaff, canManageStaff, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const name = requireString(req.body.name, 'name', { max: 100 });
    const role = requireEnum(req.body.role, 'role', STAFF_ROLES);

    let assignedBranchId = req.staff!.branch_id;
    if (isOwner(req)) {
      if (req.body.branchId) {
        if ((await getBranchCompanyId(String(req.body.branchId))) !== req.staff!.company_id) throw bad('VALIDATION_ERROR', 'Unknown branch.');
        assignedBranchId = String(req.body.branchId);
      }
    } else if (PRIVILEGED_ROLES.includes(role)) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Managers cannot create admin or manager accounts.' } });
    }

    const pin = await validatePin(req.body.pin);
    const email = await validateEmail(req.body.email);
    const password = validatePassword(req.body.password);

    const newStaff = await prisma.staff.create({
      data: {
        name,
        role,
        pin_hash: await bcrypt.hash(pin, 10),
        pin_lookup: secretLookup(pin),
        email,
        password_hash: password ? await bcrypt.hash(password, 10) : null,
        branch_id: assignedBranchId,
        employment_status: 'active',
      },
      select: publicStaffSelect,
    });

    await writeAuditLog({ actorId: req.staff!.id, action: 'staff.hire', entityType: 'Staff', entityId: newStaff.id, after: newStaff });
    res.json({ staff: newStaff });
  } catch (err) {
    sendError(res, err, 'Failed to register employee.');
  }
});

async function loadManageableStaff(req: AuthenticatedRequest, id: string) {
  const existing = await prisma.staff.findUnique({ where: { id }, include: { branch: { select: { company_id: true } } } });
  if (!existing || existing.branch.company_id !== req.staff!.company_id) throw notFound('NOT_FOUND', 'Employee not found.');
  if (!isOwner(req)) {
    if (existing.branch_id !== req.staff!.branch_id) throw forbidden('Cannot modify employee from another branch.');
    if (PRIVILEGED_ROLES.includes(existing.role)) throw forbidden('Only the owner can change manager or admin accounts.');
  }
  return existing;
}

// 10. Update Employee details
staffRouter.put('/:id', authenticate, requireStaff, canManageStaff, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  try {
    const existing = await loadManageableStaff(req, id);
    const { name, role, pin, email, password, branchId } = req.body;

    const data: any = {};
    if (name !== undefined) data.name = requireString(name, 'name', { max: 100 });
    if (role !== undefined) {
      data.role = requireEnum(role, 'role', STAFF_ROLES);
      if (!isOwner(req) && PRIVILEGED_ROLES.includes(data.role)) {
        throw forbidden('Cannot promote employee to admin or manager.');
      }
      if (id === req.staff!.id && data.role !== existing.role) throw forbidden('You cannot change your own role.');
    }
    if (email !== undefined) data.email = await validateEmail(email, id);
    if (branchId !== undefined && branchId !== '' && isOwner(req)) {
      if ((await getBranchCompanyId(String(branchId))) !== req.staff!.company_id) throw bad('VALIDATION_ERROR', 'Unknown branch.');
      data.branch_id = String(branchId);
    }
    if (pin) {
      const validPin = await validatePin(pin, id);
      data.pin_hash = await bcrypt.hash(validPin, 10);
      data.pin_lookup = secretLookup(validPin);
    }
    const newPassword = validatePassword(password);
    if (newPassword) data.password_hash = await bcrypt.hash(newPassword, 10);

    const updated = await prisma.staff.update({ where: { id }, data, select: publicStaffSelect });

    await writeAuditLog({
      actorId: req.staff!.id,
      action: 'staff.update',
      entityType: 'Staff',
      entityId: id,
      before: { name: existing.name, role: existing.role, email: existing.email, branch_id: existing.branch_id },
      after: { ...updated, pin_changed: !!pin, password_changed: !!newPassword },
    });
    res.json({ staff: updated });
  } catch (err) {
    sendError(res, err, 'Failed to update employee.');
  }
});

// 11. Soft Delete / Terminate Employee
staffRouter.delete('/:id', authenticate, requireStaff, canManageStaff, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  try {
    if (id === req.staff!.id) throw forbidden('You cannot terminate your own account.');
    const existing = await loadManageableStaff(req, id);

    // Free the PIN so it can be reused; inactive staff cannot log in anyway.
    await prisma.staff.update({ where: { id }, data: { employment_status: 'inactive', pin_lookup: null } });
    await writeAuditLog({ actorId: req.staff!.id, action: 'staff.terminate', entityType: 'Staff', entityId: id, before: { role: existing.role, name: existing.name } });

    res.json({ success: true });
  } catch (err) {
    sendError(res, err, 'Failed to terminate employee.');
  }
});
