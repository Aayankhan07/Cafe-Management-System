import { Request, Response, NextFunction } from 'express';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { prisma } from './db';

const JWT_SECRET = process.env.JWT_SECRET || 'cafeos-secret-key-2026';

export interface AuthenticatedRequest extends Request {
  staff?: {
    id: string;
    name: string;
    role: string;
    branch_id: string;
    permissions: string[];
  };
  manager?: {
    id: string;
    name: string;
  };
}

// Generate signed session token (HMAC-SHA256)
export function generateToken(payload: { id: string; email: string; role: string }): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 3600000 * 12 })).toString('base64url');
  const signature = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

// Verify signed session token
export function verifyToken(token: string): any {
  try {
    const [header, body, signature] = token.split('.');
    if (!header || !body || !signature) return null;
    
    const expectedSignature = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${body}`).digest('base64url');
    if (signature !== expectedSignature) return null;

    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp < Date.now()) return null; // Expired

    return payload;
  } catch {
    return null;
  }
}

// Global Authentication Middleware
export async function authenticate(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    let staffId: string | null = null;
    let pinHeader = req.headers['x-staff-pin'] as string;
    let authHeader = req.headers['authorization'] as string;

    if (pinHeader) {
      // Validate staff by PIN
      const staffList = await prisma.staff.findMany({
        where: { employment_status: 'active' },
      });
      
      let matchedStaff = null;
      for (const staff of staffList) {
        if (await bcrypt.compare(pinHeader, staff.pin_hash)) {
          matchedStaff = staff;
          break;
        }
      }

      if (!matchedStaff) {
        return res.status(401).json({
          error: {
            code: 'INVALID_PIN',
            message: 'Invalid staff PIN provided.',
          },
        });
      }
      staffId = matchedStaff.id;
    } else if (authHeader && authHeader.startsWith('Bearer ')) {
      // Validate staff by Token (Admin Dashboard)
      const token = authHeader.substring(7);
      const payload = verifyToken(token);
      if (!payload) {
        return res.status(401).json({
          error: {
            code: 'INVALID_TOKEN',
            message: 'Invalid or expired authentication token.',
          },
        });
      }
      staffId = payload.id;
    }

    if (!staffId) {
      return res.status(401).json({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Authentication required. Please provide a PIN or Token.',
        },
      });
    }

    // Load full staff profile and permissions
    const staff = await prisma.staff.findUnique({
      where: { id: staffId },
    });

    if (!staff || staff.employment_status !== 'active') {
      return res.status(401).json({
        error: {
          code: 'STAFF_NOT_FOUND',
          message: 'Staff profile is inactive or not found.',
        },
      });
    }

    // Fetch Role permissions
    const roleRecord = await prisma.role.findFirst({
      where: { name: staff.role },
    });

    const permissions: string[] = roleRecord ? JSON.parse(roleRecord.permissions) : [];

    req.staff = {
      id: staff.id,
      name: staff.name,
      role: staff.role,
      branch_id: staff.branch_id,
      permissions,
    };

    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Internal authentication server error.',
      },
    });
  }
}

// Role-Based Access Control (RBAC) middleware generator
export function requirePermission(permission: string) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.staff) {
      return res.status(401).json({
        error: { code: 'UNAUTHENTICATED', message: 'Authentication required.' },
      });
    }

    if (!req.staff.permissions.includes(permission)) {
      return res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: `Permission "${permission}" is required for this action.`,
        },
      });
    }

    next();
  };
}

// Require Second-Factor Manager Approval Middleware
export async function requireManagerApproval(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const managerPin = req.headers['x-manager-pin'] as string;
    if (!managerPin) {
      return res.status(400).json({
        error: {
          code: 'MANAGER_APPROVAL_REQUIRED',
          message: 'This operation requires manager approval PIN.',
        },
      });
    }

    const staffList = await prisma.staff.findMany({
      where: {
        employment_status: 'active',
        role: { in: ['manager', 'admin'] },
      },
    });

    let matchedManager = null;
    for (const staff of staffList) {
      if (await bcrypt.compare(managerPin, staff.pin_hash)) {
        matchedManager = staff;
        break;
      }
    }

    if (!matchedManager) {
      return res.status(403).json({
        error: {
          code: 'INVALID_MANAGER_PIN',
          message: 'Invalid manager PIN. Approval denied.',
        },
      });
    }

    req.manager = {
      id: matchedManager.id,
      name: matchedManager.name,
    };

    next();
  } catch (err) {
    console.error('Manager approval error:', err);
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error verifying manager approval.',
      },
    });
  }
}
