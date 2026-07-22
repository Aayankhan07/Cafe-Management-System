import { Router, Response } from 'express';
import * as bcrypt from 'bcryptjs';
import { prisma } from '../../shared/db';
import { authenticate, generateToken, AuthenticatedRequest } from '../../shared/auth';
import { writeAuditLog } from '../../shared/audit-logger';
import { eventBus } from '../../shared/event-bus';

export const staffRouter = Router();

// 1. Verify PIN (for locking/unlocking POS screens)
staffRouter.post('/verify-pin', async (req, res) => {
  const { pin } = req.body;
  if (!pin) {
    return res.status(400).json({
      error: { code: 'PIN_REQUIRED', message: 'Staff PIN is required.' },
    });
  }

  try {
    const staffList = await prisma.staff.findMany({
      where: { employment_status: 'active' },
    });

    let matchedStaff = null;
    for (const staff of staffList) {
      if (await bcrypt.compare(pin, staff.pin_hash)) {
        matchedStaff = staff;
        break;
      }
    }

    if (!matchedStaff) {
      return res.status(401).json({
        error: { code: 'INVALID_PIN', message: 'Incorrect staff PIN.' },
      });
    }

    const roleRecord = await prisma.role.findFirst({
      where: { name: matchedStaff.role },
    });
    const permissions = roleRecord ? JSON.parse(roleRecord.permissions) : [];

    const staffBranch = await prisma.branch.findUnique({
      where: { id: matchedStaff.branch_id },
      include: { terminals: true, region: true },
    });

    const token = generateToken({
      id: matchedStaff.id,
      email: matchedStaff.email || '',
      role: matchedStaff.role,
    });

    res.json({
      token,
      staff: {
        id: matchedStaff.id,
        name: matchedStaff.name,
        role: matchedStaff.role,
        branch_id: matchedStaff.branch_id,
        branch_name: staffBranch?.name || '',
        branch_tax_rate: parseFloat(staffBranch?.region.tax_jurisdiction_default || '0.08'),
        terminals: staffBranch?.terminals || [],
        permissions,
      },
    });
  } catch (err) {
    console.error('Verify PIN error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to verify staff PIN.' },
    });
  }
});

// 2. Admin Dashboard Email/Password Login
staffRouter.post('/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({
      error: { code: 'CREDENTIALS_REQUIRED', message: 'Email and password are required.' },
    });
  }

  try {
    const staff = await prisma.staff.findUnique({
      where: { email },
    });

    if (!staff || !staff.password_hash || staff.employment_status !== 'active') {
      return res.status(401).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' },
      });
    }

    const isMatch = await bcrypt.compare(password, staff.password_hash);
    if (!isMatch) {
      return res.status(401).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' },
      });
    }

    // Generate token
    const token = generateToken({
      id: staff.id,
      email: staff.email || '',
      role: staff.role,
    });

    const roleRecord = await prisma.role.findFirst({
      where: { name: staff.role },
    });
    const permissions = roleRecord ? JSON.parse(roleRecord.permissions) : [];

    res.json({
      token,
      staff: {
        id: staff.id,
        name: staff.name,
        role: staff.role,
        branch_id: staff.branch_id,
        permissions,
      },
    });
  } catch (err) {
    console.error('Dashboard login error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Dashboard login failed.' },
    });
  }
});

// 3. Staff Clock In
staffRouter.post('/clock-in', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const staffId = req.staff!.id;
  const terminalId = req.body.terminal_id;

  if (!terminalId) {
    return res.status(400).json({
      error: { code: 'TERMINAL_REQUIRED', message: 'Terminal ID is required for clock-in.' },
    });
  }

  try {
    // Check if already clocked in
    const activeShift = await prisma.shift.findFirst({
      where: {
        staff_id: staffId,
        clock_out_at: null,
      },
    });

    if (activeShift) {
      return res.status(400).json({
        error: { code: 'ALREADY_CLOCKED_IN', message: 'You are already clocked in.' },
      });
    }

    const shift = await prisma.shift.create({
      data: {
        staff_id: staffId,
        terminal_id: terminalId,
        clock_in_at: new Date(),
      },
    });

    eventBus.publish('staff.clocked_in', { shiftId: shift.id, staffId, terminalId });

    await writeAuditLog({
      actorId: staffId,
      action: 'staff.clock_in',
      entityType: 'Shift',
      entityId: shift.id,
    });

    res.json({ shift });
  } catch (err) {
    console.error('Clock-in error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to clock in.' },
    });
  }
});

// 4. Staff Clock Out
staffRouter.post('/clock-out', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const staffId = req.staff!.id;

  try {
    const activeShift = await prisma.shift.findFirst({
      where: {
        staff_id: staffId,
        clock_out_at: null,
      },
    });

    if (!activeShift) {
      return res.status(400).json({
        error: { code: 'NOT_CLOCKED_IN', message: 'No active shift found to clock out.' },
      });
    }

    const shift = await prisma.shift.update({
      where: { id: activeShift.id },
      data: { clock_out_at: new Date() },
    });

    eventBus.publish('staff.clocked_out', { shiftId: shift.id, staffId });

    await writeAuditLog({
      actorId: staffId,
      action: 'staff.clock_out',
      entityType: 'Shift',
      entityId: shift.id,
    });

    res.json({ shift });
  } catch (err) {
    console.error('Clock-out error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to clock out.' },
    });
  }
});

// 5. Open Till Drawer Session
staffRouter.post('/till/open', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const staffId = req.staff!.id;
  const { terminal_id, opening_float_minor } = req.body;

  if (!terminal_id || opening_float_minor === undefined) {
    return res.status(400).json({
      error: { code: 'BAD_REQUEST', message: 'terminal_id and opening_float_minor are required.' },
    });
  }

  try {
    // Check if terminal already has active session
    const activeSession = await prisma.tillSession.findFirst({
      where: {
        terminal_id,
        closed_at: null,
      },
    });

    if (activeSession) {
      return res.status(400).json({
        error: { code: 'TILL_ALREADY_OPEN', message: 'This terminal till drawer is already open.' },
      });
    }

    const session = await prisma.tillSession.create({
      data: {
        terminal_id,
        opened_by: staffId,
        opening_float_minor,
      },
    });

    // Link current staff shift to this till session
    const activeShift = await prisma.shift.findFirst({
      where: { staff_id: staffId, clock_out_at: null },
    });
    if (activeShift) {
      await prisma.shift.update({
        where: { id: activeShift.id },
        data: { till_session_id: session.id },
      });
    }

    await writeAuditLog({
      actorId: staffId,
      action: 'till.open',
      entityType: 'TillSession',
      entityId: session.id,
      after: session,
    });

    res.json({ session });
  } catch (err) {
    console.error('Open till error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to open till session.' },
    });
  }
});

// 6. Close Till Drawer Session (with Count and Reconciliation Variance)
staffRouter.post('/till/close', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const staffId = req.staff!.id;
  const { session_id, closing_count_minor } = req.body;

  if (!session_id || closing_count_minor === undefined) {
    return res.status(400).json({
      error: { code: 'BAD_REQUEST', message: 'session_id and closing_count_minor are required.' },
    });
  }

  try {
    const session = await prisma.tillSession.findUnique({
      where: { id: session_id },
    });

    if (!session || session.closed_at) {
      return res.status(400).json({
        error: { code: 'SESSION_NOT_ACTIVE', message: 'Till session is not active or already closed.' },
      });
    }

    // Calculate expected: opening float + sum(cash payments during session)
    // Find cash payments for orders paid during session
    const cashPayments = await prisma.payment.findMany({
      where: {
        order: {
          terminal_id: session.terminal_id,
          created_at: { gte: session.opened_at },
        },
        method: 'cash',
        status: 'captured',
      },
    });

    const cashReceived = cashPayments.reduce((sum, p) => sum + p.amount_minor, 0);
    const expectedMinor = session.opening_float_minor + cashReceived;
    const varianceMinor = closing_count_minor - expectedMinor;

    const closedSession = await prisma.tillSession.update({
      where: { id: session_id },
      data: {
        closing_count_minor,
        expected_minor: expectedMinor,
        variance_minor: varianceMinor,
        closed_at: new Date(),
      },
    });

    eventBus.publish('staff.shift_closed', { sessionId: session_id, staffId, varianceMinor });

    await writeAuditLog({
      actorId: staffId,
      action: 'till.close',
      entityType: 'TillSession',
      entityId: session.id,
      before: session,
      after: closedSession,
    });

    res.json({ session: closedSession });
  } catch (err) {
    console.error('Close till error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to close till session.' },
    });
  }
});

// 7. Get Active Till Session for a Terminal
staffRouter.get('/till/active/:terminalId', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { terminalId } = req.params;
  try {
    const session = await prisma.tillSession.findFirst({
      where: {
        terminal_id: terminalId,
        closed_at: null,
      },
    });
    res.json({ session });
  } catch (err) {
    console.error('Fetch active till error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to fetch active till session.' },
    });
  }
});

// 7. Get Expected Cash in Till Session
staffRouter.get('/till/expected/:sessionId', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { sessionId } = req.params;
  try {
    const session = await prisma.tillSession.findUnique({
      where: { id: sessionId },
    });

    if (!session) {
      return res.status(404).json({
        error: { code: 'SESSION_NOT_FOUND', message: 'Till session not found.' },
      });
    }

    const cashPayments = await prisma.payment.findMany({
      where: {
        order: {
          terminal_id: session.terminal_id,
          created_at: { gte: session.opened_at },
        },
        method: 'cash',
        status: 'captured',
      },
    });

    const cashReceived = cashPayments.reduce((sum, p) => sum + p.amount_minor, 0);
    const expectedMinor = session.opening_float_minor + cashReceived;

    res.json({ expected_minor: expectedMinor });
  } catch (err) {
    console.error('Fetch expected cash error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to fetch expected cash.' },
    });
  }
});

// 7b. Get Checkout History for Till Drawer Session
staffRouter.get('/till/history/:sessionId', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { sessionId } = req.params;
  try {
    const session = await prisma.tillSession.findUnique({
      where: { id: sessionId },
    });

    if (!session) {
      return res.status(404).json({
        error: { code: 'SESSION_NOT_FOUND', message: 'Till session not found.' },
      });
    }

    // Find all completed orders on this terminal during this session
    const orders = await prisma.order.findMany({
      where: {
        terminal_id: session.terminal_id,
        created_at: { gte: session.opened_at },
        status: 'COMPLETED',
      },
      include: {
        payments: true,
      },
      orderBy: { created_at: 'desc' },
    });

    res.json({ orders });
  } catch (err) {
    console.error('Fetch expected checkout history error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to fetch till session history.' },
    });
  }
});

// 8. List Employees (Branch scoped for Manager, Global/Scoped for Owner)
staffRouter.get('/', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    let whereClause: any = { employment_status: 'active' };
    if (req.staff!.role !== 'admin') {
      whereClause.branch_id = req.staff!.branch_id;
    } else if (req.query.branchId) {
      whereClause.branch_id = req.query.branchId as string;
    }

    const staffList = await prisma.staff.findMany({
      where: whereClause,
      orderBy: { name: 'asc' },
      select: {
        id: true,
        branch_id: true,
        branch: { select: { name: true } },
        name: true,
        role: true,
        email: true,
        employment_status: true,
      }
    });
    res.json({ staff: staffList });
  } catch (err) {
    console.error('List staff error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to retrieve staff list.' } });
  }
});

// 9. Hire Employee (Manager locked to their own branch, Owner global assignment)
staffRouter.post('/', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { name, role, pin, email, password, branchId } = req.body;
  if (!name || !role || !pin) {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Name, role, and PIN are required.' } });
  }
  try {
    let assignedBranchId = branchId;
    if (req.staff!.role !== 'admin') {
      assignedBranchId = req.staff!.branch_id;
      if (['admin', 'manager'].includes(role)) {
        return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Managers cannot create admin or manager accounts.' } });
      }
    }

    const pinHash = await bcrypt.hash(pin, 10);
    const passwordHash = password ? await bcrypt.hash(password, 10) : null;

    const newStaff = await prisma.staff.create({
      data: {
        name,
        role,
        pin_hash: pinHash,
        email: email || null,
        password_hash: passwordHash,
        branch_id: assignedBranchId,
        employment_status: 'active',
      },
    });

    res.json({ staff: newStaff });
  } catch (err) {
    console.error('Create staff error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to register employee.' } });
  }
});

// 10. Update Employee details (Branch locked for Manager)
staffRouter.put('/:id', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { name, role, pin, email, password, branchId } = req.body;
  try {
    const existing = await prisma.staff.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Employee not found.' } });
    }

    if (req.staff!.role !== 'admin') {
      if (existing.branch_id !== req.staff!.branch_id) {
        return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Cannot modify employee from another branch.' } });
      }
      if (role && ['admin', 'manager'].includes(role)) {
        return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Cannot promote employee to admin or manager.' } });
      }
    }

    let dataToUpdate: any = {};
    if (name !== undefined) dataToUpdate.name = name;
    if (role !== undefined) dataToUpdate.role = role;
    if (email !== undefined) dataToUpdate.email = email || null;
    if (branchId !== undefined && req.staff!.role === 'admin') dataToUpdate.branch_id = branchId;

    if (pin) {
      dataToUpdate.pin_hash = await bcrypt.hash(pin, 10);
    }
    if (password) {
      dataToUpdate.password_hash = await bcrypt.hash(password, 10);
    }

    const updated = await prisma.staff.update({
      where: { id },
      data: dataToUpdate,
    });

    res.json({ staff: updated });
  } catch (err) {
    console.error('Update staff error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to update employee.' } });
  }
});

// 11. Soft Delete / Terminate Employee
staffRouter.delete('/:id', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  try {
    const existing = await prisma.staff.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Employee not found.' } });
    }

    if (req.staff!.role !== 'admin' && existing.branch_id !== req.staff!.branch_id) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Cannot terminate employee from another branch.' } });
    }

    await prisma.staff.update({
      where: { id },
      data: { employment_status: 'inactive' },
    });

    res.json({ success: true });
  } catch (err) {
    console.error('Delete staff error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to terminate employee.' } });
  }
});
