import { Router, Response } from 'express';
import { prisma } from '../../shared/db';
import {
  authenticate,
  requirePermission,
  requireStaff,
  assertBranchAccess,
  resolveBranchId,
  AuthenticatedRequest,
} from '../../shared/auth';
import { writeAuditLog } from '../../shared/audit-logger';
import { eventBus } from '../../shared/event-bus';
import {
  sendError,
  bad,
  notFound,
  conflict,
  requireString,
  requireNumber,
  requireEnum,
  clampLimit,
  optionalString,
} from '../../shared/http';
import {
  getIngredientStock,
  getStockMap,
  deductStockForOrderItem,
  publishAlerts,
  stockAlertsFor,
} from './stock.service';

export const inventoryRouter = Router();

export { getIngredientStock };

// Kept for in-process consumers (and tests) that publish the event directly.
// The HTTP status route already deducts inside its transaction; the marker row
// in deductStockForOrderItem makes this a no-op when that already happened.
eventBus.subscribe('order.item.status_changed', async (payload: any) => {
  if (payload?.status !== 'in_progress') return;
  try {
    const alerts = await prisma.$transaction((tx) =>
      deductStockForOrderItem(tx, {
        orderItemId: payload.itemId,
        branchId: payload.branchId,
        menuItemId: payload.menuItemId,
        quantity: payload.quantity,
        recipeVersion: payload.recipeVersionSnapshot,
        modifiersSnapshot: payload.modifiersSnapshot ?? '[]',
        actorId: payload.staffId,
      }),
    );
    publishAlerts(alerts);
  } catch (err) {
    console.error(`[Inventory] Failed stock deduction for item ${payload?.itemId}:`, err);
  }
});

async function loadIngredientForStaff(req: AuthenticatedRequest, id: string) {
  const ingredient = await prisma.ingredient.findUnique({ where: { id } });
  if (!ingredient) throw notFound('INGREDIENT_NOT_FOUND', 'Ingredient not found at this branch.');
  await assertBranchAccess(req.staff!, ingredient.branch_id);
  return ingredient;
}

// 1. List Ingredients and Stocks
inventoryRouter.get('/ingredients', authenticate, requireStaff, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branchId = await resolveBranchId(req.staff!, req.query.branchId);
    const ingredients = await prisma.ingredient.findMany({ where: { branch_id: branchId }, orderBy: { name: 'asc' } });
    const stock = await getStockMap(ingredients.map((i) => i.id));
    res.json({ ingredients: ingredients.map((ing) => ({ ...ing, current_stock_qty: stock.get(ing.id) ?? 0 })) });
  } catch (err) {
    sendError(res, err, 'Failed to list ingredients.');
  }
});

// 2. Adjust Stock manually (receiving, spoilage waste, audit count check)
inventoryRouter.post('/adjust', authenticate, requireStaff, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  const staff = req.staff!;
  try {
    const ingredient_id = requireString(req.body.ingredient_id, 'ingredient_id');
    const reason = requireEnum(req.body.reason, 'reason', ['waste', 'transfer_in', 'transfer_out', 'adjustment', 'receiving'] as const);
    const parsedQty = requireNumber(req.body.delta_qty, 'delta_qty', { min: -1_000_000, max: 1_000_000 });
    if (parsedQty === 0) throw bad('VALIDATION_ERROR', 'delta_qty must not be zero.');
    const ingredient = await loadIngredientForStaff(req, ingredient_id);

    let finalDelta = parsedQty;
    if (reason === 'waste' || reason === 'transfer_out') finalDelta = -Math.abs(parsedQty);
    else if (reason === 'receiving' || reason === 'transfer_in') finalDelta = Math.abs(parsedQty);

    const movement = await prisma.stockMovement.create({
      data: {
        branch_id: ingredient.branch_id,
        ingredient_id,
        delta_qty: finalDelta,
        reason,
        reference_id: optionalString(req.body.reference_id, 'reference_id', { max: 100 }) ?? null,
        created_by: staff.id,
      },
    });

    await writeAuditLog({ actorId: staff.id, action: `inventory.adjust.${reason}`, entityType: 'Ingredient', entityId: ingredient_id, after: movement });

    const currentStock = await getIngredientStock(ingredient_id);
    publishAlerts(stockAlertsFor(ingredient, ingredient.branch_id, currentStock));

    res.json({ movement, current_stock: currentStock });
  } catch (err) {
    sendError(res, err, 'Failed to adjust stock.');
  }
});

// 2b. Transfer stock between branches (paired transfer_out / transfer_in ledger rows)
inventoryRouter.post('/transfers', authenticate, requireStaff, requirePermission('inventory:transfer'), async (req: AuthenticatedRequest, res: Response) => {
  const staff = req.staff!;
  try {
    const ingredientId = requireString(req.body.ingredient_id, 'ingredient_id');
    const toBranchId = requireString(req.body.to_branch_id, 'to_branch_id');
    const qty = requireNumber(req.body.qty, 'qty', { positive: true, max: 1_000_000 });
    const source = await loadIngredientForStaff(req, ingredientId);

    if (source.branch_id === toBranchId) throw bad('SAME_BRANCH', 'Choose a different destination branch.');
    // Managers may send stock out of their own branch to any branch of the company.
    const dest = await prisma.branch.findUnique({ where: { id: toBranchId } });
    if (!dest || dest.company_id !== staff.company_id) throw notFound('BRANCH_NOT_FOUND', 'Destination branch not found.');

    const available = await getIngredientStock(source.id);
    if (available < qty) throw conflict('INSUFFICIENT_STOCK', `Only ${available} ${source.unit} of ${source.name} available.`, { available_qty: available, requested_qty: qty });

    const result = await prisma.$transaction(async (tx) => {
      let target = await tx.ingredient.findFirst({ where: { branch_id: toBranchId, name: source.name } });
      if (!target) {
        target = await tx.ingredient.create({
          data: {
            branch_id: toBranchId,
            name: source.name,
            unit: source.unit,
            reorder_point: source.reorder_point,
            reorder_qty: source.reorder_qty,
            unit_cost_minor: source.unit_cost_minor,
          },
        });
      }
      const out = await tx.stockMovement.create({
        data: { branch_id: source.branch_id, ingredient_id: source.id, delta_qty: -qty, reason: 'transfer_out', reference_id: target.id, created_by: staff.id },
      });
      const inn = await tx.stockMovement.create({
        data: { branch_id: toBranchId, ingredient_id: target.id, delta_qty: qty, reason: 'transfer_in', reference_id: out.id, created_by: staff.id },
      });
      await writeAuditLog(
        { actorId: staff.id, action: 'inventory.transfer', entityType: 'Ingredient', entityId: source.id, after: { out, in: inn } },
        tx,
      );
      return { out, inn, target };
    });

    eventBus.publish('inventory.transfer_completed', {
      fromBranchId: source.branch_id,
      toBranchId,
      ingredientName: source.name,
      qty,
    });
    publishAlerts(stockAlertsFor(source, source.branch_id, available - qty));

    res.json({ transfer_out: result.out, transfer_in: result.inn });
  } catch (err) {
    sendError(res, err, 'Failed to transfer stock.');
  }
});

// 3. List Stock Movements ledger (Paginated)
inventoryRouter.get('/movements', authenticate, requireStaff, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branchId = await resolveBranchId(req.staff!, req.query.branchId);
    const limit = clampLimit(req.query.limit, 10, 100);
    const cursor = typeof req.query.cursor === 'string' && req.query.cursor ? req.query.cursor : undefined;

    const movements = await prisma.stockMovement.findMany({
      where: { branch_id: branchId },
      take: limit,
      skip: cursor ? 1 : 0,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { created_at: 'desc' },
      include: { ingredient: true },
    });

    res.json({ movements, next_cursor: movements.length === limit ? movements[movements.length - 1].id : null });
  } catch (err) {
    sendError(res, err, 'Failed to list stock movements.');
  }
});

// 4. Create New Ingredient
inventoryRouter.post('/ingredients', authenticate, requireStaff, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  const staff = req.staff!;
  try {
    const targetBranchId = await resolveBranchId(staff, req.body.branch_id);
    const name = requireString(req.body.name, 'name', { max: 100 });
    const unit = requireString(req.body.unit, 'unit', { max: 20 });
    const reorder_point = requireNumber(req.body.reorder_point, 'reorder_point', { min: 0 });
    const reorder_qty = requireNumber(req.body.reorder_qty, 'reorder_qty', { min: 0 });
    const unit_cost_minor = req.body.unit_cost_minor === undefined || req.body.unit_cost_minor === '' ? 0 : requireNumber(req.body.unit_cost_minor, 'unit_cost_minor', { min: 0 });

    const existing = await prisma.ingredient.findFirst({ where: { name, branch_id: targetBranchId } });
    if (existing) {
      return res.status(400).json({ error: { code: 'INGREDIENT_EXISTS', message: 'An ingredient with this name already exists at this branch.' } });
    }

    const ingredient = await prisma.ingredient.create({
      data: { branch_id: targetBranchId, name, unit, reorder_point, reorder_qty, unit_cost_minor },
    });

    await writeAuditLog({ actorId: staff.id, action: 'inventory.ingredient.create', entityType: 'Ingredient', entityId: ingredient.id, after: ingredient });
    res.json({ ingredient });
  } catch (err) {
    sendError(res, err, 'Failed to create ingredient.');
  }
});

// 4b. Update ingredient settings (reorder levels, standard unit cost)
inventoryRouter.put('/ingredients/:id', authenticate, requireStaff, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const ingredient = await loadIngredientForStaff(req, req.params.id);
    const data: any = {};
    if (req.body.reorder_point !== undefined) data.reorder_point = requireNumber(req.body.reorder_point, 'reorder_point', { min: 0 });
    if (req.body.reorder_qty !== undefined) data.reorder_qty = requireNumber(req.body.reorder_qty, 'reorder_qty', { min: 0 });
    if (req.body.unit_cost_minor !== undefined) data.unit_cost_minor = requireNumber(req.body.unit_cost_minor, 'unit_cost_minor', { min: 0 });
    const updated = await prisma.ingredient.update({ where: { id: ingredient.id }, data });
    await writeAuditLog({ actorId: req.staff!.id, action: 'inventory.ingredient.update', entityType: 'Ingredient', entityId: ingredient.id, before: ingredient, after: updated });
    res.json({ ingredient: updated });
  } catch (err) {
    sendError(res, err, 'Failed to update ingredient.');
  }
});

// 5. Supplier - List suppliers
inventoryRouter.get('/suppliers', authenticate, requireStaff, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branchId = await resolveBranchId(req.staff!, req.query.branchId);
    const suppliers = await prisma.supplier.findMany({ where: { branch_id: branchId }, orderBy: { name: 'asc' } });
    res.json({ suppliers });
  } catch (err) {
    sendError(res, err, 'Failed to list suppliers.');
  }
});

// 6. Supplier - Create supplier
inventoryRouter.post('/suppliers', authenticate, requireStaff, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const targetBranchId = await resolveBranchId(req.staff!, req.body.branch_id);
    const name = requireString(req.body.name, 'name', { max: 120 });
    const contact_info = optionalString(req.body.contact_info, 'contact_info', { max: 300 }) ?? '';
    const supplier = await prisma.supplier.create({ data: { name, contact_info, branch_id: targetBranchId } });
    await writeAuditLog({ actorId: req.staff!.id, action: 'supplier.create', entityType: 'Supplier', entityId: supplier.id, after: supplier });
    res.json({ supplier });
  } catch (err) {
    sendError(res, err, 'Failed to create supplier.');
  }
});

async function loadSupplierForStaff(req: AuthenticatedRequest, id: string) {
  const supplier = await prisma.supplier.findUnique({ where: { id } });
  if (!supplier) throw notFound('SUPPLIER_NOT_FOUND', 'Supplier not found.');
  await assertBranchAccess(req.staff!, supplier.branch_id);
  return supplier;
}

// 6b. Supplier - Update
inventoryRouter.put('/suppliers/:id', authenticate, requireStaff, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const supplier = await loadSupplierForStaff(req, req.params.id);
    const data: any = {};
    if (req.body.name !== undefined) data.name = requireString(req.body.name, 'name', { max: 120 });
    if (req.body.contact_info !== undefined) data.contact_info = optionalString(req.body.contact_info, 'contact_info', { max: 300 }) ?? '';
    const updated = await prisma.supplier.update({ where: { id: supplier.id }, data });
    res.json({ supplier: updated });
  } catch (err) {
    sendError(res, err, 'Failed to update supplier.');
  }
});

// 6c. Supplier - Delete (only when no purchase orders reference it)
inventoryRouter.delete('/suppliers/:id', authenticate, requireStaff, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const supplier = await loadSupplierForStaff(req, req.params.id);
    const poCount = await prisma.purchaseOrder.count({ where: { supplier_id: supplier.id } });
    if (poCount > 0) throw conflict('SUPPLIER_IN_USE', 'Supplier has purchase orders and cannot be deleted.');
    await prisma.supplier.delete({ where: { id: supplier.id } });
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, 'Failed to delete supplier.');
  }
});

// 7. Purchase Order - List purchase orders
inventoryRouter.get('/purchase-orders', authenticate, requireStaff, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branchId = await resolveBranchId(req.staff!, req.query.branchId);
    const pos = await prisma.purchaseOrder.findMany({
      where: { branch_id: branchId },
      include: { supplier: true, lines: { include: { ingredient: true } } },
      orderBy: { id: 'desc' },
    });
    res.json({ purchase_orders: pos });
  } catch (err) {
    sendError(res, err, 'Failed to list purchase orders.');
  }
});

// 8. Purchase Order - Create draft PO
inventoryRouter.post('/purchase-orders', authenticate, requireStaff, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const targetBranchId = await resolveBranchId(req.staff!, req.body.branch_id);
    const supplier = await loadSupplierForStaff(req, requireString(req.body.supplier_id, 'supplier_id'));
    if (supplier.branch_id !== targetBranchId) throw bad('VALIDATION_ERROR', 'Supplier belongs to a different branch.');
    const lines = req.body.lines;
    if (!Array.isArray(lines) || lines.length === 0 || lines.length > 100) throw bad('VALIDATION_ERROR', 'lines must be a non-empty array.');

    const parsedLines = [];
    for (const line of lines) {
      const ingredient = await prisma.ingredient.findUnique({ where: { id: String(line?.ingredient_id ?? '') } });
      if (!ingredient || ingredient.branch_id !== targetBranchId) throw bad('VALIDATION_ERROR', 'Each line needs an ingredient from this branch.');
      parsedLines.push({
        ingredient_id: ingredient.id,
        qty_ordered: requireNumber(line.qty_ordered, 'qty_ordered', { positive: true, max: 1_000_000 }),
        qty_received: 0,
        unit_cost_minor: Math.round(requireNumber(line.unit_cost_minor, 'unit_cost_minor', { min: 0, max: 100_000_000 })),
      });
    }

    const expectedAt = req.body.expected_at ? new Date(req.body.expected_at) : null;
    if (expectedAt && isNaN(expectedAt.getTime())) throw bad('VALIDATION_ERROR', 'expected_at must be a date.');

    const po = await prisma.purchaseOrder.create({
      data: { branch_id: targetBranchId, supplier_id: supplier.id, status: 'draft', expected_at: expectedAt, lines: { create: parsedLines } },
      include: { lines: true },
    });
    await writeAuditLog({ actorId: req.staff!.id, action: 'purchase_order.create', entityType: 'PurchaseOrder', entityId: po.id, after: po });
    res.json({ purchase_order: po });
  } catch (err) {
    sendError(res, err, 'Failed to create purchase order.');
  }
});

async function loadPoForStaff(req: AuthenticatedRequest, id: string) {
  const po = await prisma.purchaseOrder.findUnique({ where: { id }, include: { lines: true } });
  if (!po) throw notFound('PO_NOT_FOUND', 'Purchase order not found.');
  await assertBranchAccess(req.staff!, po.branch_id);
  return po;
}

// 9. Purchase Order - Submit PO
inventoryRouter.post('/purchase-orders/:id/submit', authenticate, requireStaff, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const po = await loadPoForStaff(req, req.params.id);
    if (po.status !== 'draft') throw bad('INVALID_STATUS', 'Only draft purchase orders can be submitted.');
    const updated = await prisma.purchaseOrder.update({ where: { id: po.id }, data: { status: 'ordered' } });
    await writeAuditLog({ actorId: req.staff!.id, action: 'purchase_order.submit', entityType: 'PurchaseOrder', entityId: po.id });
    res.json({ purchase_order: updated });
  } catch (err) {
    sendError(res, err, 'Failed to submit purchase order.');
  }
});

// 9b. Purchase Order - Cancel (draft or ordered, nothing received yet)
inventoryRouter.post('/purchase-orders/:id/cancel', authenticate, requireStaff, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const po = await loadPoForStaff(req, req.params.id);
    if (!['draft', 'ordered'].includes(po.status)) throw bad('INVALID_STATUS', 'Only draft or ordered purchase orders can be cancelled.');
    const updated = await prisma.purchaseOrder.update({ where: { id: po.id }, data: { status: 'cancelled' } });
    await writeAuditLog({ actorId: req.staff!.id, action: 'purchase_order.cancel', entityType: 'PurchaseOrder', entityId: po.id });
    res.json({ purchase_order: updated });
  } catch (err) {
    sendError(res, err, 'Failed to cancel purchase order.');
  }
});

// 10. Purchase Order - Receive PO (full, or partial with body.lines = [{ line_id, qty_received }])
inventoryRouter.post('/purchase-orders/:id/receive', authenticate, requireStaff, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const po = await loadPoForStaff(req, req.params.id);
    if (!['ordered', 'partially_received'].includes(po.status)) {
      return res.status(400).json({ error: { code: 'INVALID_STATUS', message: 'Purchase order is not in ordered state.' } });
    }

    // Quantities received in this delivery, per line. Default: everything still outstanding.
    const requested = new Map<string, number>();
    if (Array.isArray(req.body?.lines)) {
      for (const l of req.body.lines) {
        requested.set(String(l?.line_id), requireNumber(l?.qty_received, 'qty_received', { min: 0, max: 1_000_000 }));
      }
    }

    if (requested.size > 0 && ![...requested.values()].some((q) => q > 0)) {
      throw bad('VALIDATION_ERROR', 'Enter a quantity greater than zero for at least one line.');
    }

    const updatedPo = await prisma.$transaction(async (tx) => {
      let allComplete = true;
      for (const line of po.lines) {
        const outstanding = Math.max(0, line.qty_ordered - line.qty_received);
        const receiveNow = requested.size > 0 ? Math.min(requested.get(line.id) ?? 0, outstanding) : outstanding;
        if (line.qty_received + receiveNow < line.qty_ordered) allComplete = false;
        if (receiveNow <= 0) continue;

        await tx.purchaseOrderLine.update({ where: { id: line.id }, data: { qty_received: line.qty_received + receiveNow } });
        await tx.stockMovement.create({
          data: { branch_id: po.branch_id, ingredient_id: line.ingredient_id, delta_qty: receiveNow, reason: 'receiving', reference_id: line.id, created_by: req.staff!.id },
        });
      }
      return tx.purchaseOrder.update({
        where: { id: po.id },
        data: { status: allComplete ? 'received' : 'partially_received' },
        include: { lines: true },
      });
    });

    await writeAuditLog({ actorId: req.staff!.id, action: 'purchase_order.receive', entityType: 'PurchaseOrder', entityId: po.id, after: updatedPo });
    res.json({ purchase_order: updatedPo });
  } catch (err) {
    sendError(res, err, 'Failed to receive purchase order.');
  }
});
