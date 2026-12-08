import { Router, Response } from 'express';
import { prisma } from '../../shared/db';
import { authenticate, requirePermission, requireStaff, AuthenticatedRequest } from '../../shared/auth';
import { writeAuditLog } from '../../shared/audit-logger';
import { sendError, conflict, notFound, requireString, optionalString, bad } from '../../shared/http';

export const branchRouter = Router();

// Default stock items every new branch starts with (zero balance) so recipes resolve immediately.
const DEFAULT_INGREDIENTS = [
  { name: 'Espresso Roast Beans', unit: 'g', reorder_point: 3000, reorder_qty: 10000 },
  { name: 'Drip Coffee Beans', unit: 'g', reorder_point: 2000, reorder_qty: 5000 },
  { name: 'Whole Milk', unit: 'ml', reorder_point: 5000, reorder_qty: 10000 },
  { name: 'Oat Milk', unit: 'ml', reorder_point: 3000, reorder_qty: 8000 },
  { name: 'Uji Matcha Powder', unit: 'g', reorder_point: 200, reorder_qty: 500 },
  { name: 'Frozen Chocolate Croissants', unit: 'pcs', reorder_point: 10, reorder_qty: 30 },
  { name: 'Frozen Blueberry Muffins', unit: 'pcs', reorder_point: 10, reorder_qty: 30 },
  { name: 'Turkey Breast Slices', unit: 'pcs', reorder_point: 15, reorder_qty: 50 },
  { name: 'Panini Bread Loaves', unit: 'pcs', reorder_point: 10, reorder_qty: 30 },
];

function validTimezone(tz: string | undefined): string | undefined {
  if (!tz) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    throw bad('VALIDATION_ERROR', 'timezone is not a valid IANA timezone (e.g. America/New_York).');
  }
}

async function loadBranch(req: AuthenticatedRequest, id: string) {
  const branch = await prisma.branch.findUnique({ where: { id } });
  if (!branch || branch.company_id !== req.staff!.company_id) throw notFound('BRANCH_NOT_FOUND', 'Branch not found.');
  return branch;
}

// 1. Get company branches (any authenticated principal, incl. KDS devices for the location picker)
branchRouter.get('/', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branches = await prisma.branch.findMany({ where: { company_id: req.staff!.company_id }, orderBy: { name: 'asc' } });
    res.json({ branches });
  } catch (err) {
    sendError(res, err, 'Failed to fetch branches.');
  }
});

// 2. Create Branch (owner only)
branchRouter.post('/', authenticate, requireStaff, requirePermission('staff:manage'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const name = requireString(req.body.name, 'Name', { max: 120 });
    const address = requireString(req.body.address, 'Address', { max: 300 });
    const timezone = validTimezone(optionalString(req.body.timezone, 'timezone', { max: 64 })) ?? 'America/New_York';
    const currency = (optionalString(req.body.currency, 'currency', { max: 3 }) ?? 'USD').toUpperCase();
    const locale = optionalString(req.body.locale, 'locale', { max: 16 }) ?? 'en-US';

    const ownBranch = await prisma.branch.findUnique({ where: { id: req.staff!.branch_id } });
    if (!ownBranch) throw notFound('BRANCH_NOT_FOUND', 'Your home branch was not found.');

    const newBranch = await prisma.$transaction(async (tx) => {
      const branch = await tx.branch.create({
        data: { company_id: ownBranch.company_id, region_id: ownBranch.region_id, name, address, timezone, currency, locale },
      });
      // Carry over standard costs from the creator's branch where known.
      const costs = await tx.ingredient.findMany({ where: { branch_id: ownBranch.id }, select: { name: true, unit_cost_minor: true } });
      await tx.ingredient.createMany({
        data: DEFAULT_INGREDIENTS.map((ing) => ({
          ...ing,
          branch_id: branch.id,
          unit_cost_minor: costs.find((c) => c.name === ing.name)?.unit_cost_minor ?? 0,
        })),
      });
      await writeAuditLog({ actorId: req.staff!.id, action: 'branch.create', entityType: 'Branch', entityId: branch.id, after: branch }, tx);
      return branch;
    });

    res.json({ branch: newBranch });
  } catch (err) {
    sendError(res, err, 'Failed to create branch.');
  }
});

// 3. Update Branch
branchRouter.put('/:id', authenticate, requireStaff, requirePermission('staff:manage'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await loadBranch(req, req.params.id);
    const data: any = {};
    if (req.body.name !== undefined) data.name = requireString(req.body.name, 'Name', { max: 120 });
    if (req.body.address !== undefined) data.address = requireString(req.body.address, 'Address', { max: 300 });
    if (req.body.timezone !== undefined) data.timezone = validTimezone(optionalString(req.body.timezone, 'timezone', { max: 64 }));
    if (req.body.currency !== undefined) data.currency = (optionalString(req.body.currency, 'currency', { max: 3 }) ?? existing.currency).toUpperCase();
    if (req.body.locale !== undefined) data.locale = optionalString(req.body.locale, 'locale', { max: 16 }) ?? existing.locale;

    const updatedBranch = await prisma.branch.update({ where: { id: existing.id }, data });
    await writeAuditLog({ actorId: req.staff!.id, action: 'branch.update', entityType: 'Branch', entityId: existing.id, before: existing, after: updatedBranch });
    res.json({ branch: updatedBranch });
  } catch (err) {
    sendError(res, err, 'Failed to update branch.');
  }
});

// 4. Delete Branch. Allowed only when it has no order history and no staff; its
// setup data (ingredients, stock ledger, suppliers, terminals, tables...) is removed with it.
branchRouter.delete('/:id', authenticate, requireStaff, requirePermission('staff:manage'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branch = await loadBranch(req, req.params.id);
    if (branch.id === req.staff!.branch_id) throw conflict('OWN_BRANCH', 'You cannot delete your own home branch.');

    const [ordersCount, staffCount, recipeRefs] = await Promise.all([
      prisma.order.count({ where: { branch_id: branch.id } }),
      prisma.staff.count({ where: { branch_id: branch.id } }),
      prisma.recipe.count({ where: { ingredient: { branch_id: branch.id } } }),
    ]);
    if (ordersCount > 0) {
      return res.status(409).json({
        error: { code: 'ACTIVE_ORDERS_EXIST', message: 'Cannot delete branch because it has transactional order history.' },
      });
    }
    if (staffCount > 0) throw conflict('STAFF_EXIST', 'Move or remove this branch\'s employees before deleting it.');
    if (recipeRefs > 0) throw conflict('INGREDIENTS_IN_RECIPES', 'Menu recipes use this branch\'s ingredients. Update those recipes first.');

    await prisma.$transaction(async (tx) => {
      const terminals = await tx.terminal.findMany({ where: { branch_id: branch.id }, select: { id: true } });
      const terminalIds = terminals.map((t) => t.id);
      await tx.shift.deleteMany({ where: { terminal_id: { in: terminalIds } } });
      await tx.tillSession.deleteMany({ where: { terminal_id: { in: terminalIds } } });
      await tx.terminal.deleteMany({ where: { branch_id: branch.id } });
      await tx.reservation.deleteMany({ where: { branch_id: branch.id } });
      await tx.table.deleteMany({ where: { branch_id: branch.id } });
      await tx.menuItemBranchOverride.deleteMany({ where: { branch_id: branch.id } });
      await tx.purchaseOrderLine.deleteMany({ where: { purchase_order: { branch_id: branch.id } } });
      await tx.purchaseOrder.deleteMany({ where: { branch_id: branch.id } });
      await tx.supplier.deleteMany({ where: { branch_id: branch.id } });
      await tx.stockMovement.deleteMany({ where: { branch_id: branch.id } });
      await tx.ingredient.deleteMany({ where: { branch_id: branch.id } });
      await tx.branch.delete({ where: { id: branch.id } });
      await writeAuditLog({ actorId: req.staff!.id, action: 'branch.delete', entityType: 'Branch', entityId: branch.id, before: branch }, tx);
    });

    res.json({ success: true });
  } catch (err) {
    sendError(res, err, 'Failed to delete branch.');
  }
});
