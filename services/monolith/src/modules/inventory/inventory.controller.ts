import { Router, Response } from 'express';
import { prisma } from '../../shared/db';
import { authenticate, requirePermission, requireManagerApproval, AuthenticatedRequest } from '../../shared/auth';
import { writeAuditLog } from '../../shared/audit-logger';
import { eventBus } from '../../shared/event-bus';

export const inventoryRouter = Router();

// Helper to calculate current stock for an ingredient
export async function getIngredientStock(ingredientId: string): Promise<number> {
  const agg = await prisma.stockMovement.aggregate({
    _sum: { delta_qty: true },
    where: { ingredient_id: ingredientId },
  });
  return agg._sum.delta_qty ?? 0;
}

// Subscribe to KDS order item status changes to deduct stock when prep starts
eventBus.subscribe('order.item.status_changed', async (payload: {
  orderId: string;
  branchId: string;
  itemId: string;
  menuItemId: string;
  quantity: number;
  recipeVersionSnapshot: number;
  modifiersSnapshot: string;
  status: string;
  staffId: string;
}) => {
  // We only deduct inventory when the item enters 'in_progress' (IN_PREPARATION)
  if (payload.status !== 'in_progress') return;

  console.log(`[Inventory] Processing stock deduction for OrderItem ${payload.itemId} (${payload.quantity}x menu item ${payload.menuItemId})`);

  try {
    // Check if we have already deducted for this order item to ensure idempotency
    const existingDeductions = await prisma.stockMovement.findFirst({
      where: {
        reference_id: payload.itemId,
        reason: 'sale',
      },
    });

    if (existingDeductions) {
      console.log(`[Inventory] Stock already deducted for OrderItem ${payload.itemId}. Skipping.`);
      return;
    }

    // Resolve recipe BOM
    const recipeLines = await prisma.recipe.findMany({
      where: {
        menu_item_id: payload.menuItemId,
        version: payload.recipeVersionSnapshot,
      },
      include: { ingredient: true },
    });

    let modifiers: any[] = [];
    try {
      modifiers = JSON.parse(payload.modifiersSnapshot);
    } catch {}

    const hasAlternativeMilk = modifiers.some(m => m.name.includes('Milk') && !m.name.includes('Whole'));
    const isOatMilkSelected = modifiers.some(m => m.name.includes('Oat Milk'));
    const isAlmondMilkSelected = modifiers.some(m => m.name.includes('Almond Milk'));

    // Deduct stock per ingredient in recipe
    for (const line of recipeLines) {
      let targetIngredient = line.ingredient;
      if (line.ingredient.branch_id !== payload.branchId) {
        const branchMatch = await prisma.ingredient.findFirst({
          where: {
            name: line.ingredient.name,
            branch_id: payload.branchId,
          },
        });
        if (branchMatch) {
          targetIngredient = branchMatch;
        }
      }

      let finalQty = line.qty;

      // Domain logic override: if customer chose Oat/Almond Milk, replace Whole Milk deduction
      if (targetIngredient.name === 'Whole Milk' && hasAlternativeMilk) {
        // Skip whole milk deduction
        continue;
      }

      // Calculate absolute stock deduction quantity
      const totalDeduction = finalQty * payload.quantity;

      // Append ledger StockMovement entry (negative delta)
      const movement = await prisma.stockMovement.create({
        data: {
          branch_id: payload.branchId,
          ingredient_id: targetIngredient.id,
          delta_qty: -totalDeduction,
          reason: 'sale',
          reference_id: payload.itemId,
          created_by: payload.staffId,
        },
      });

      // Recalculate current stock to check alerts
      const currentStock = await getIngredientStock(targetIngredient.id);

      // Low Stock Alert
      if (currentStock < targetIngredient.reorder_point) {
        eventBus.publish('inventory.low_stock', {
          branchId: payload.branchId,
          ingredientId: targetIngredient.id,
          name: targetIngredient.name,
          currentStock,
          reorderPoint: targetIngredient.reorder_point,
        });
      }

      // Negative Stock Oversell Risk Alert
      if (currentStock < 0) {
        eventBus.publish('inventory.oversell_risk', {
          branchId: payload.branchId,
          ingredientId: targetIngredient.id,
          name: targetIngredient.name,
          currentStock,
        });
      }
    }

    // If alternative milk was chosen, deduct the alternative milk ingredient directly
    if (hasAlternativeMilk) {
      let altMilkName = isOatMilkSelected ? 'Oat Milk' : 'Almond Milk';
      const altMilkIng = await prisma.ingredient.findFirst({
        where: { name: altMilkName, branch_id: payload.branchId },
      });

      if (altMilkIng) {
        // Deduct 200ml per latte/cappuccino
        const milkDeduction = 200 * payload.quantity;
        await prisma.stockMovement.create({
          data: {
            branch_id: payload.branchId,
            ingredient_id: altMilkIng.id,
            delta_qty: -milkDeduction,
            reason: 'sale',
            reference_id: payload.itemId,
            created_by: payload.staffId,
          },
        });

        const currentStock = await getIngredientStock(altMilkIng.id);
        if (currentStock < altMilkIng.reorder_point) {
          eventBus.publish('inventory.low_stock', {
            branchId: payload.branchId,
            ingredientId: altMilkIng.id,
            name: altMilkIng.name,
            currentStock,
            reorderPoint: altMilkIng.reorder_point,
          });
        }
      }
    }
  } catch (err) {
    console.error(`[Inventory] Failed stock deduction for item ${payload.itemId}:`, err);
  }
});

// 1. List Ingredients and Stocks (Deductions derived on read)
inventoryRouter.get('/ingredients', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  let branchId = req.staff!.branch_id;
  if (req.staff!.role === 'admin' && req.query.branchId) {
    branchId = req.query.branchId as string;
  }

  try {
    const ingredients = await prisma.ingredient.findMany({
      where: { branch_id: branchId },
    });

    const result = [];
    for (const ing of ingredients) {
      const stock = await getIngredientStock(ing.id);
      result.push({
        ...ing,
        current_stock_qty: stock,
      });
    }

    res.json({ ingredients: result });
  } catch (err) {
    console.error('List ingredients error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to list ingredients.' },
    });
  }
});

// 2. Adjust Stock manually (e.g. receiving, spoilage waste, audit count check)
inventoryRouter.post('/adjust', authenticate, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  const staff = req.staff!;
  const { ingredient_id, delta_qty, reason, reference_id } = req.body;

  if (!ingredient_id || delta_qty === undefined || !reason) {
    return res.status(400).json({
      error: { code: 'BAD_REQUEST', message: 'ingredient_id, delta_qty, and reason are required.' },
    });
  }

  const validReasons = ['waste', 'transfer_in', 'transfer_out', 'adjustment', 'receiving'];
  if (!validReasons.includes(reason)) {
    return res.status(400).json({
      error: { code: 'INVALID_REASON', message: `Reason must be one of: ${validReasons.join(', ')}` },
    });
  }

  try {
    const ingredient = await prisma.ingredient.findUnique({
      where: { id: ingredient_id },
    });

    if (!ingredient || (staff.role !== 'admin' && ingredient.branch_id !== staff.branch_id)) {
      return res.status(404).json({
        error: { code: 'INGREDIENT_NOT_FOUND', message: 'Ingredient not found at this branch.' },
      });
    }

    // Enforce correct sign adjustment controls
    const parsedQty = parseFloat(delta_qty);
    let finalDelta = parsedQty;
    if (reason === 'waste' || reason === 'transfer_out') {
      finalDelta = -Math.abs(parsedQty);
    } else if (reason === 'receiving' || reason === 'transfer_in') {
      finalDelta = Math.abs(parsedQty);
    }

    // Create stock movement ledger entry
    const movement = await prisma.stockMovement.create({
      data: {
        branch_id: ingredient.branch_id,
        ingredient_id,
        delta_qty: finalDelta,
        reason,
        reference_id: reference_id || null,
        created_by: staff.id,
      },
    });

    await writeAuditLog({
      actorId: staff.id,
      action: `inventory.adjust.${reason}`,
      entityType: 'Ingredient',
      entityId: ingredient_id,
      after: movement,
    });

    // Check alerts
    const currentStock = await getIngredientStock(ingredient_id);
    if (currentStock < ingredient.reorder_point) {
      eventBus.publish('inventory.low_stock', {
        branchId: ingredient.branch_id,
        ingredientId: ingredient_id,
        name: ingredient.name,
        currentStock,
        reorderPoint: ingredient.reorder_point,
      });
    }

    res.json({ movement, current_stock: currentStock });
  } catch (err) {
    console.error('Adjust stock error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to adjust stock.' },
    });
  }
});

// 3. List Stock Movements ledger (Paginated)
inventoryRouter.get('/movements', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  let branchId = req.staff!.branch_id;
  if (req.staff!.role === 'admin' && req.query.branchId) {
    branchId = req.query.branchId as string;
  }
  const limit = parseInt(req.query.limit as string) || 10;
  const cursor = req.query.cursor as string;

  try {
    const movements = await prisma.stockMovement.findMany({
      where: { branch_id: branchId },
      take: limit,
      skip: cursor ? 1 : 0,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { created_at: 'desc' },
      include: { ingredient: true },
    });

    const nextCursor = movements.length === limit ? movements[movements.length - 1].id : null;

    res.json({
      movements,
      next_cursor: nextCursor,
    });
  } catch (err) {
    console.error('List movements error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to list stock movements.' },
    });
  }
});

// 4. Create New Ingredient
inventoryRouter.post('/ingredients', authenticate, requirePermission('inventory:adjust'), async (req: AuthenticatedRequest, res: Response) => {
  const staff = req.staff!;
  const { name, unit, reorder_point, reorder_qty } = req.body;
  let targetBranchId = staff.branch_id;
  if (staff.role === 'admin' && req.body.branch_id) {
    targetBranchId = req.body.branch_id;
  }

  if (!name || !unit || reorder_point === undefined || reorder_qty === undefined) {
    return res.status(400).json({
      error: { code: 'BAD_REQUEST', message: 'name, unit, reorder_point, and reorder_qty are required.' },
    });
  }

  try {
    const existing = await prisma.ingredient.findFirst({
      where: {
        name,
        branch_id: targetBranchId,
      },
    });

    if (existing) {
      return res.status(400).json({
        error: { code: 'INGREDIENT_EXISTS', message: 'An ingredient with this name already exists at this branch.' },
      });
    }

    const ingredient = await prisma.ingredient.create({
      data: {
        branch_id: targetBranchId,
        name,
        unit,
        reorder_point: parseFloat(reorder_point),
        reorder_qty: parseFloat(reorder_qty),
      },
    });

    await writeAuditLog({
      actorId: staff.id,
      action: 'inventory.ingredient.create',
      entityType: 'Ingredient',
      entityId: ingredient.id,
      after: ingredient,
    });

    res.json({ ingredient });
  } catch (err) {
    console.error('Create ingredient error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to create ingredient.' },
    });
  }
});

// 5. Supplier - List suppliers
inventoryRouter.get('/suppliers', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  let branchId = req.query.branchId as string;
  if (!branchId && req.staff) {
    branchId = req.staff.branch_id;
  }
  try {
    const suppliers = await prisma.supplier.findMany({
      where: branchId ? { branch_id: branchId } : {},
      orderBy: { name: 'asc' },
    });
    res.json({ suppliers });
  } catch (err) {
    console.error('List suppliers error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to list suppliers.' } });
  }
});

// 6. Supplier - Create supplier
inventoryRouter.post('/suppliers', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { name, contact_info, branch_id } = req.body;
  const targetBranchId = branch_id || req.staff!.branch_id;
  if (!name) {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'name is required.' } });
  }
  try {
    const supplier = await prisma.supplier.create({
      data: {
        name,
        contact_info: contact_info || '',
        branch_id: targetBranchId,
      },
    });
    res.json({ supplier });
  } catch (err) {
    console.error('Create supplier error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to create supplier.' } });
  }
});

// 7. Purchase Order - List purchase orders
inventoryRouter.get('/purchase-orders', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  let branchId = req.query.branchId as string;
  if (!branchId && req.staff) {
    branchId = req.staff.branch_id;
  }
  try {
    const pos = await prisma.purchaseOrder.findMany({
      where: branchId ? { branch_id: branchId } : {},
      include: {
        supplier: true,
        lines: {
          include: {
            ingredient: true,
          },
        },
      },
      orderBy: { id: 'desc' },
    });
    res.json({ purchase_orders: pos });
  } catch (err) {
    console.error('List PO error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to list purchase orders.' } });
  }
});

// 8. Purchase Order - Create draft PO
inventoryRouter.post('/purchase-orders', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { supplier_id, branch_id, lines } = req.body;
  const targetBranchId = branch_id || req.staff!.branch_id;
  if (!supplier_id || !lines || !Array.isArray(lines)) {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'supplier_id and lines array are required.' } });
  }
  try {
    const po = await prisma.purchaseOrder.create({
      data: {
        branch_id: targetBranchId,
        supplier_id,
        status: 'draft',
        lines: {
          create: lines.map(line => ({
            ingredient_id: line.ingredient_id,
            qty_ordered: parseFloat(line.qty_ordered),
            qty_received: 0,
            unit_cost_minor: parseInt(line.unit_cost_minor),
          })),
        },
      },
      include: {
        lines: true,
      },
    });
    res.json({ purchase_order: po });
  } catch (err) {
    console.error('Create PO error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to create purchase order.' } });
  }
});

// 9. Purchase Order - Submit PO
inventoryRouter.post('/purchase-orders/:id/submit', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const po = await prisma.purchaseOrder.update({
      where: { id: req.params.id },
      data: { status: 'ordered' },
    });
    res.json({ purchase_order: po });
  } catch (err) {
    console.error('Submit PO error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to submit purchase order.' } });
  }
});

// 10. Purchase Order - Receive PO and add stock movements
inventoryRouter.post('/purchase-orders/:id/receive', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const poId = req.params.id;
  try {
    const po = await prisma.purchaseOrder.findUnique({
      where: { id: poId },
      include: { lines: true },
    });

    if (!po || po.status !== 'ordered') {
      return res.status(400).json({
        error: { code: 'INVALID_STATUS', message: 'Purchase order is not in ordered state.' },
      });
    }

    const updatedPo = await prisma.$transaction(async (tx) => {
      const updated = await tx.purchaseOrder.update({
        where: { id: poId },
        data: { status: 'received' },
      });

      for (const line of po.lines) {
        await tx.purchaseOrderLine.update({
          where: { id: line.id },
          data: { qty_received: line.qty_ordered },
        });

        await tx.stockMovement.create({
          data: {
            branch_id: po.branch_id,
            ingredient_id: line.ingredient_id,
            delta_qty: line.qty_ordered,
            reason: 'receiving',
            reference_id: line.id,
            created_by: req.staff!.id,
          },
        });
      }
      return updated;
    });

    res.json({ purchase_order: updatedPo });
  } catch (err) {
    console.error('Receive PO error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to receive purchase order.' } });
  }
});
