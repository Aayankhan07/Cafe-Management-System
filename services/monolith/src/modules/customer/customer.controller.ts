import { Router, Response, Request } from 'express';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db';
import { authenticate, requirePermission, requireStaff, AuthenticatedRequest } from '../../shared/auth';
import { writeAuditLog } from '../../shared/audit-logger';
import { hashContact, rateLimitGuard, recordFailure, recordSuccess } from '../../shared/security';
import { sendError, bad, conflict, notFound, requireString, optionalString, clampLimit } from '../../shared/http';

export const customerRouter = Router();
export const loyaltyRouter = Router();

type Db = Prisma.TransactionClient | typeof prisma;

// Tier from lifetime accrued points.
export function tierFor(lifetimePoints: number): 'bronze' | 'silver' | 'gold' {
  if (lifetimePoints >= 2000) return 'gold';
  if (lifetimePoints >= 500) return 'silver';
  return 'bronze';
}

export async function recomputeTier(db: Db, loyaltyAccountId: string) {
  const agg = await db.loyaltyLedger.aggregate({
    _sum: { delta_points: true },
    where: { loyalty_account_id: loyaltyAccountId, reason: { in: ['order_accrual', 'order_refund'] } },
  });
  const tier = tierFor(agg._sum.delta_points ?? 0);
  await db.loyaltyAccount.update({ where: { id: loyaltyAccountId }, data: { tier } });
  return tier;
}

function normalizeContact(raw: unknown): string {
  const contact = requireString(raw, 'contact (phone or email)', { max: 200 });
  const isEmail = contact.includes('@');
  const digits = contact.replace(/[^0-9]/g, '');
  if (!isEmail && digits.length < 7) throw bad('VALIDATION_ERROR', 'Enter a phone number with at least 7 digits, or an email.');
  return contact;
}

const customerInclude = { loyalty_account: true } as const;

// Search: exact phone/email match, or name contains. Anonymized customers are never returned.
customerRouter.get('/', authenticate, requireStaff, requirePermission('customer:read'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const query = typeof req.query.query === 'string' ? req.query.query.trim() : '';
    const limit = clampLimit(req.query.limit, 20, 50);
    const where: Prisma.CustomerWhereInput = { company_id: req.staff!.company_id, anonymized_at: null };
    if (query) {
      where.OR = [{ name: { contains: query } }, { contact_hashed: hashContact(query) }];
    }
    const customers = await prisma.customer.findMany({ where, take: limit, orderBy: { name: 'asc' }, include: customerInclude });
    res.json({ customers });
  } catch (err) {
    sendError(res, err, 'Failed to fetch customers.');
  }
});

customerRouter.get('/:id', authenticate, requireStaff, requirePermission('customer:read'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const customer = await prisma.customer.findUnique({
      where: { id: req.params.id },
      include: {
        loyalty_account: { include: { ledgers: { take: 20, orderBy: { created_at: 'desc' } } } },
        orders: { take: 10, orderBy: { created_at: 'desc' }, select: { id: true, created_at: true, status: true, total_minor: true, branch_id: true } },
      },
    });
    if (!customer || customer.company_id !== req.staff!.company_id || customer.anonymized_at) throw notFound('CUSTOMER_NOT_FOUND', 'Customer not found.');
    res.json({ customer });
  } catch (err) {
    sendError(res, err, 'Failed to fetch customer.');
  }
});

// Register a customer + loyalty account. The contact is stored only as a keyed hash.
customerRouter.post('/', authenticate, requireStaff, requirePermission('customer:create'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const name = requireString(req.body.name, 'name', { max: 100 });
    const contact = normalizeContact(req.body.contact);
    const allergens_notes = optionalString(req.body.allergens_notes, 'allergens_notes', { max: 500 }) ?? null;
    const contact_hashed = hashContact(contact);

    const dup = await prisma.customer.findFirst({ where: { company_id: req.staff!.company_id, contact_hashed, anonymized_at: null } });
    if (dup) throw conflict('CUSTOMER_EXISTS', 'A customer with this phone/email already exists.', { customer_id: dup.id });

    const customer = await prisma.customer.create({
      data: { company_id: req.staff!.company_id, name, contact_hashed, allergens_notes, loyalty_account: { create: { points_balance: 0, tier: 'bronze' } } },
      include: customerInclude,
    });
    await writeAuditLog({ actorId: req.staff!.id, action: 'customer.create', entityType: 'Customer', entityId: customer.id });
    res.json({ customer });
  } catch (err) {
    sendError(res, err, 'Failed to create customer.');
  }
});

customerRouter.put('/:id', authenticate, requireStaff, requirePermission('customer:manage'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await prisma.customer.findUnique({ where: { id: req.params.id } });
    if (!existing || existing.company_id !== req.staff!.company_id || existing.anonymized_at) throw notFound('CUSTOMER_NOT_FOUND', 'Customer not found.');
    const data: any = {};
    if (req.body.name !== undefined) data.name = requireString(req.body.name, 'name', { max: 100 });
    if (req.body.allergens_notes !== undefined) data.allergens_notes = optionalString(req.body.allergens_notes, 'allergens_notes', { max: 500 }) ?? null;
    if (req.body.contact) {
      data.contact_hashed = hashContact(normalizeContact(req.body.contact));
      const dup = await prisma.customer.findFirst({ where: { company_id: existing.company_id, contact_hashed: data.contact_hashed, anonymized_at: null, NOT: { id: existing.id } } });
      if (dup) throw conflict('CUSTOMER_EXISTS', 'Another customer already uses this phone/email.');
    }
    const customer = await prisma.customer.update({ where: { id: existing.id }, data, include: customerInclude });
    await writeAuditLog({ actorId: req.staff!.id, action: 'customer.update', entityType: 'Customer', entityId: customer.id });
    res.json({ customer });
  } catch (err) {
    sendError(res, err, 'Failed to update customer.');
  }
});

// Right-to-erasure: strip identifying fields, keep order/payment history for financial audit.
customerRouter.post('/:id/anonymize', authenticate, requireStaff, requirePermission('customer:manage'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await prisma.customer.findUnique({ where: { id: req.params.id } });
    if (!existing || existing.company_id !== req.staff!.company_id || existing.anonymized_at) throw notFound('CUSTOMER_NOT_FOUND', 'Customer not found.');
    await prisma.customer.update({
      where: { id: existing.id },
      data: {
        name: 'Anonymized customer',
        contact_hashed: `erased:${crypto.randomBytes(16).toString('hex')}`,
        allergens_notes: null,
        anonymized_at: new Date(),
      },
    });
    // Audit entry keeps the id link only, never the erased values.
    await writeAuditLog({ actorId: req.staff!.id, action: 'customer.anonymize', entityType: 'Customer', entityId: existing.id });
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, 'Failed to anonymize customer.');
  }
});

// ---- Public self-service loyalty lookup (portal) ----
// Exact phone/email match only (no name search), rate-limited, minimal fields.
loyaltyRouter.get('/lookup', rateLimitGuard('loyalty'), async (req: Request, res: Response) => {
  const raw = typeof req.query.contact === 'string' ? req.query.contact : typeof req.query.query === 'string' ? req.query.query : '';
  if (!raw.trim()) {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Enter the phone number or email on your loyalty account.' } });
  }
  try {
    const customer = await prisma.customer.findFirst({
      where: { contact_hashed: hashContact(raw), anonymized_at: null },
      select: {
        name: true,
        loyalty_account: { select: { points_balance: true, tier: true } },
        orders: {
          take: 5,
          orderBy: { created_at: 'desc' },
          select: { created_at: true, status: true, total_minor: true, items: { select: { menu_item: { select: { name: true } } } } },
        },
      },
    });

    if (!customer) {
      recordFailure(req, 'loyalty');
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Customer loyalty account not found.' } });
    }
    recordSuccess(req, 'loyalty');
    // First name only.
    res.json({ customer: { ...customer, name: customer.name.split(' ')[0] } });
  } catch (err) {
    sendError(res, err, 'Failed to lookup loyalty account.');
  }
});
