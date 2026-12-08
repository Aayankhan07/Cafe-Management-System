import { Request, Response, NextFunction } from 'express';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { prisma } from './db';
import { config } from './config';
import { secretLookup, safeEqual, isValidPin, isRateLimited, recordFailure, recordSuccess } from './security';
import { ApiError, forbidden } from './http';

export interface Principal {
  kind: 'staff' | 'device';
  id: string; // staff id, or terminal id for devices
  name: string;
  role: string; // staff role, or "kds_device"
  branch_id: string;
  company_id: string;
  permissions: string[];
}

export interface AuthenticatedRequest extends Request {
  staff?: Principal;
  manager?: {
    id: string;
    name: string;
  };
}

// ---------------------------------------------------------------------------
// Roles & permissions
// ---------------------------------------------------------------------------

// Default permissions per role. On boot these are merged into the Role table
// (missing permissions are added, nothing is removed) so older databases pick
// up new permissions without a reseed.
export const DEFAULT_ROLE_PERMISSIONS: Record<string, string[]> = {
  cashier: ['order:create', 'order:read', 'payment:capture', 'customer:read', 'customer:create', 'reservation:manage'],
  barista: ['order:read', 'kds:bump'],
  kitchen: ['order:read', 'kds:bump'],
  supervisor: ['order:create', 'order:read', 'payment:capture', 'customer:read', 'customer:create', 'reservation:manage', 'kds:bump'],
  manager: [
    'order:create', 'order:read', 'order:void', 'payment:capture', 'payment:refund', 'inventory:adjust',
    'inventory:transfer', 'reporting:view_financial', 'staff:manage_branch', 'promo:manage', 'customer:read',
    'customer:create', 'customer:manage', 'table:manage', 'reservation:manage', 'menu:override', 'kds:bump',
  ],
  admin: [
    'order:create', 'order:read', 'order:void', 'payment:capture', 'payment:refund', 'inventory:adjust',
    'inventory:transfer', 'reporting:view_financial', 'menu:edit', 'staff:manage', 'staff:manage_branch',
    'promo:manage', 'customer:read', 'customer:create', 'customer:manage', 'table:manage', 'reservation:manage',
    'menu:override', 'kds:bump',
  ],
};

const DEVICE_PERMISSIONS = ['order:read', 'kds:bump', 'branch:list'];

export async function ensureDefaultRoles() {
  for (const [name, defaults] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
    const existing = await prisma.role.findUnique({ where: { name } });
    if (!existing) {
      await prisma.role.create({ data: { name, permissions: JSON.stringify(defaults) } });
      continue;
    }
    let current: string[] = [];
    try {
      current = JSON.parse(existing.permissions);
    } catch {}
    const merged = Array.from(new Set([...current, ...defaults]));
    if (merged.length !== current.length) {
      await prisma.role.update({ where: { id: existing.id }, data: { permissions: JSON.stringify(merged) } });
    }
  }
  rolePermissionCache.clear();
}

const rolePermissionCache = new Map<string, { perms: string[]; at: number }>();
const ROLE_CACHE_MS = 30_000;

export async function getRolePermissions(role: string): Promise<string[]> {
  const cached = rolePermissionCache.get(role);
  if (cached && Date.now() - cached.at < ROLE_CACHE_MS) return cached.perms;
  const record = await prisma.role.findUnique({ where: { name: role } });
  let perms: string[] = [];
  if (record) {
    try {
      perms = JSON.parse(record.permissions);
    } catch {}
  }
  rolePermissionCache.set(role, { perms, at: Date.now() });
  return perms;
}

// branch -> company cache (branches rarely move between companies)
const branchCompanyCache = new Map<string, string>();
export async function getBranchCompanyId(branchId: string): Promise<string | null> {
  const cached = branchCompanyCache.get(branchId);
  if (cached) return cached;
  const branch = await prisma.branch.findUnique({ where: { id: branchId }, select: { company_id: true } });
  if (!branch) return null;
  branchCompanyCache.set(branchId, branch.company_id);
  return branch.company_id;
}

// ---------------------------------------------------------------------------
// Tokens (HMAC-SHA256 signed, JWT-compatible format)
// ---------------------------------------------------------------------------

export function generateToken(payload: { id: string; email: string; role: string }): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + config.tokenTtlMs })).toString('base64url');
  const signature = crypto.createHmac('sha256', config.jwtSecret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

export function verifyToken(token: string): any {
  try {
    const [header, body, signature] = token.split('.');
    if (!header || !body || !signature) return null;

    const expectedSignature = crypto.createHmac('sha256', config.jwtSecret).update(`${header}.${body}`).digest('base64url');
    if (!safeEqual(signature, expectedSignature)) return null;

    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;

    return payload;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// PIN lookup (one indexed query + one bcrypt compare)
// ---------------------------------------------------------------------------

export async function findStaffByPin(pin: string, where: { roles?: string[] } = {}) {
  if (!isValidPin(pin)) return null;
  const lookup = secretLookup(pin);
  const staff = await prisma.staff.findUnique({ where: { pin_lookup: lookup } });
  if (staff) {
    if (staff.employment_status !== 'active') return null;
    if (where.roles && !where.roles.includes(staff.role)) return null;
    return (await bcrypt.compare(pin, staff.pin_hash)) ? staff : null;
  }

  // Legacy rows created before pin_lookup existed: check only those, then backfill.
  const legacy = await prisma.staff.findMany({
    where: { pin_lookup: null, employment_status: 'active', ...(where.roles ? { role: { in: where.roles } } : {}) },
  });
  for (const s of legacy) {
    if (await bcrypt.compare(pin, s.pin_hash)) {
      try {
        await prisma.staff.update({ where: { id: s.id }, data: { pin_lookup: lookup } });
      } catch {
        // another staff already owns this PIN lookup; leave unset
      }
      return s;
    }
  }
  return null;
}

export async function isPinTaken(pin: string, exceptStaffId?: string): Promise<boolean> {
  const existing = await prisma.staff.findUnique({ where: { pin_lookup: secretLookup(pin) } });
  if (existing && existing.id !== exceptStaffId) return true;
  // Legacy rows without a lookup still need a full check.
  const legacy = await prisma.staff.findMany({ where: { pin_lookup: null, employment_status: 'active' } });
  for (const s of legacy) {
    if (s.id !== exceptStaffId && (await bcrypt.compare(pin, s.pin_hash))) return true;
  }
  return false;
}

async function principalForStaffId(staffId: string): Promise<Principal | null> {
  const staff = await prisma.staff.findUnique({ where: { id: staffId }, include: { branch: { select: { company_id: true } } } });
  if (!staff || staff.employment_status !== 'active') return null;
  return {
    kind: 'staff',
    id: staff.id,
    name: staff.name,
    role: staff.role,
    branch_id: staff.branch_id,
    company_id: staff.branch.company_id,
    permissions: await getRolePermissions(staff.role),
  };
}

export async function principalForDeviceKey(deviceKey: string): Promise<Principal | null> {
  if (typeof deviceKey !== 'string' || deviceKey.length < 8) return null;
  const terminal = await prisma.terminal.findUnique({
    where: { device_key_lookup: secretLookup(`device:${deviceKey}`) },
    include: { branch: { select: { company_id: true } } },
  });
  if (!terminal) return null;
  return {
    kind: 'device',
    id: terminal.id,
    name: terminal.name,
    role: 'kds_device',
    branch_id: terminal.branch_id,
    company_id: terminal.branch.company_id,
    permissions: DEVICE_PERMISSIONS,
  };
}

export async function principalForToken(token: string): Promise<Principal | null> {
  const payload = verifyToken(token);
  if (!payload?.id) return null;
  return principalForStaffId(payload.id);
}

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

// Accepts `Authorization: Bearer <token>` (staff) or `x-device-key` (KDS devices).
// Staff PINs are no longer accepted as a per-request credential.
export async function authenticate(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers['authorization'];
    const deviceKey = req.headers['x-device-key'];
    let principal: Principal | null = null;

    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      principal = await principalForToken(authHeader.substring(7));
      if (!principal) {
        return res.status(401).json({ error: { code: 'INVALID_TOKEN', message: 'Invalid or expired authentication token.' } });
      }
    } else if (typeof deviceKey === 'string') {
      if (isRateLimited(req, 'device')) {
        return res.status(429).json({ error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many failed attempts.' } });
      }
      principal = await principalForDeviceKey(deviceKey);
      if (!principal) {
        recordFailure(req, 'device');
        return res.status(401).json({ error: { code: 'INVALID_DEVICE_KEY', message: 'Unknown device key.' } });
      }
    }

    if (!principal) {
      return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Authentication required.' } });
    }

    req.staff = principal;
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Internal authentication server error.' } });
  }
}

export function requirePermission(permission: string) {
  return requireAnyPermission(permission);
}

export function requireAnyPermission(...permissions: string[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.staff) {
      return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Authentication required.' } });
    }
    if (!permissions.some((p) => req.staff!.permissions.includes(p))) {
      return res.status(403).json({
        error: { code: 'FORBIDDEN', message: `Permission "${permissions.join('" or "')}" is required for this action.` },
      });
    }
    next();
  };
}

export function requireStaff(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (req.staff?.kind !== 'staff') {
    return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'A staff login is required for this action.' } });
  }
  next();
}

// Second-factor approval: a manager/admin PIN from the same branch (admins: any branch of the company).
export async function requireManagerApproval(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const managerPin = req.headers['x-manager-pin'];
    if (typeof managerPin !== 'string' || !managerPin) {
      return res.status(400).json({
        error: { code: 'MANAGER_APPROVAL_REQUIRED', message: 'This operation requires manager approval PIN.' },
      });
    }
    const wait = isRateLimited(req, 'manager-pin');
    if (wait > 0) {
      res.setHeader('Retry-After', String(wait));
      return res.status(429).json({ error: { code: 'TOO_MANY_ATTEMPTS', message: `Too many failed attempts. Try again in ${wait} seconds.` } });
    }

    const manager = await findStaffByPin(managerPin, { roles: ['manager', 'admin'] });
    let allowed = false;
    if (manager && req.staff) {
      if (manager.role === 'admin') {
        allowed = (await getBranchCompanyId(manager.branch_id)) === req.staff.company_id;
      } else {
        allowed = manager.branch_id === req.staff.branch_id;
      }
    }

    if (!manager || !allowed) {
      recordFailure(req, 'manager-pin');
      return res.status(403).json({ error: { code: 'INVALID_MANAGER_PIN', message: 'Invalid manager PIN. Approval denied.' } });
    }
    recordSuccess(req, 'manager-pin');

    req.manager = { id: manager.id, name: manager.name };
    next();
  } catch (err) {
    console.error('Manager approval error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Error verifying manager approval.' } });
  }
}

// ---------------------------------------------------------------------------
// Branch scoping
// ---------------------------------------------------------------------------

// Admins and KDS devices may work across every branch of their company; everyone else only their own branch.
export function hasCrossBranchScope(p: Principal): boolean {
  return p.role === 'admin' || p.kind === 'device';
}

export async function canAccessBranch(p: Principal, branchId: string | null | undefined): Promise<boolean> {
  if (!branchId) return false;
  if (branchId === p.branch_id) return true;
  if (!hasCrossBranchScope(p)) return false;
  return (await getBranchCompanyId(branchId)) === p.company_id;
}

export async function assertBranchAccess(p: Principal, branchId: string | null | undefined) {
  if (!(await canAccessBranch(p, branchId))) {
    throw new ApiError(404, 'NOT_FOUND', 'Record not found in your branch.');
  }
}

// Resolve which branch a request targets: a requested branch is honoured only for cross-branch principals.
export async function resolveBranchId(p: Principal, requested: unknown): Promise<string> {
  if (typeof requested === 'string' && requested && requested !== p.branch_id) {
    if (!hasCrossBranchScope(p)) throw forbidden('You can only access your own branch.');
    if ((await getBranchCompanyId(requested)) !== p.company_id) throw forbidden('Branch is not part of your company.');
    return requested;
  }
  return p.branch_id;
}

export { recordFailure, recordSuccess };
