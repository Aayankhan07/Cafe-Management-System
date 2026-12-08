import { Prisma, Ingredient } from '@prisma/client';
import { prisma } from '../../shared/db';
import { eventBus } from '../../shared/event-bus';

type Db = Prisma.TransactionClient | typeof prisma;

export interface StockAlert {
  event: 'inventory.low_stock' | 'inventory.oversell_risk';
  payload: Record<string, unknown>;
}

export async function getIngredientStock(ingredientId: string, db: Db = prisma): Promise<number> {
  const agg = await db.stockMovement.aggregate({
    _sum: { delta_qty: true },
    where: { ingredient_id: ingredientId },
  });
  return agg._sum.delta_qty ?? 0;
}

// One grouped query instead of one aggregate per ingredient.
export async function getStockMap(ingredientIds: string[], db: Db = prisma): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (ingredientIds.length === 0) return map;
  const rows = await db.stockMovement.groupBy({
    by: ['ingredient_id'],
    _sum: { delta_qty: true },
    where: { ingredient_id: { in: ingredientIds } },
  });
  for (const r of rows) map.set(r.ingredient_id, r._sum.delta_qty ?? 0);
  return map;
}

// Recipes reference one branch's ingredient rows; other branches keep their own
// ingredient ledger with the same name. Resolve the branch-local row.
export async function resolveBranchIngredient(db: Db, ingredient: Ingredient, branchId: string): Promise<Ingredient | null> {
  if (ingredient.branch_id === branchId) return ingredient;
  return db.ingredient.findFirst({ where: { name: ingredient.name, branch_id: branchId } });
}

export function stockAlertsFor(ingredient: Ingredient, branchId: string, currentStock: number): StockAlert[] {
  const alerts: StockAlert[] = [];
  if (currentStock < ingredient.reorder_point) {
    alerts.push({
      event: 'inventory.low_stock',
      payload: { branchId, ingredientId: ingredient.id, name: ingredient.name, currentStock, reorderPoint: ingredient.reorder_point },
    });
  }
  if (currentStock < 0) {
    alerts.push({
      event: 'inventory.oversell_risk',
      payload: { branchId, ingredientId: ingredient.id, name: ingredient.name, currentStock },
    });
  }
  return alerts;
}

export function publishAlerts(alerts: StockAlert[]) {
  for (const a of alerts) eventBus.publish(a.event, a.payload);
}

function parseModifierNames(snapshot: string): string[] {
  try {
    const parsed = JSON.parse(snapshot);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((m: any) => (typeof m?.name === 'string' ? m.name : '')).filter(Boolean);
  } catch {
    return [];
  }
}

export interface DeductionInput {
  orderItemId: string;
  branchId: string;
  menuItemId: string;
  quantity: number;
  recipeVersion: number;
  modifiersSnapshot: string;
  actorId: string;
}

// Deducts recipe ingredients for one order item. Safe to call more than once:
// a marker row (primary key = order item id) makes the second call a no-op,
// even when two calls race, because the insert fails atomically.
export async function deductStockForOrderItem(db: Db, input: DeductionInput): Promise<StockAlert[]> {
  try {
    await db.orderItemStockDeduction.create({ data: { order_item_id: input.orderItemId } });
  } catch (err: any) {
    if (err?.code === 'P2002') return []; // already deducted
    throw err;
  }

  const recipeLines = await db.recipe.findMany({
    where: { menu_item_id: input.menuItemId, version: input.recipeVersion },
    include: { ingredient: true },
  });

  // An alternative milk modifier (e.g. "Oat Milk") replaces the recipe's Whole Milk line, same quantity.
  const altMilkName = parseModifierNames(input.modifiersSnapshot).find(
    (n) => /milk$/i.test(n.trim()) && n.trim().toLowerCase() !== 'whole milk',
  );

  const alerts: StockAlert[] = [];
  for (const line of recipeLines) {
    let target = await resolveBranchIngredient(db, line.ingredient, input.branchId);
    if (!target) {
      console.warn(`[Inventory] No "${line.ingredient.name}" ingredient at branch ${input.branchId}; skipping deduction.`);
      continue;
    }

    if (altMilkName && target.name === 'Whole Milk') {
      const alt = await db.ingredient.findFirst({ where: { name: altMilkName, branch_id: input.branchId } });
      if (!alt) {
        console.warn(`[Inventory] Alternative milk "${altMilkName}" not stocked at branch ${input.branchId}; nothing deducted for milk.`);
        continue;
      }
      target = alt;
    }

    await db.stockMovement.create({
      data: {
        branch_id: input.branchId,
        ingredient_id: target.id,
        delta_qty: -(line.qty * input.quantity),
        reason: 'sale',
        reference_id: input.orderItemId,
        created_by: input.actorId,
      },
    });

    alerts.push(...stockAlertsFor(target, input.branchId, await getIngredientStock(target.id, db)));
  }
  return alerts;
}

// Puts back what a sale deduction took for an order item (used when an order is voided).
export async function reverseStockForOrderItem(db: Db, orderItemId: string, actorId: string): Promise<void> {
  const alreadyReversed = await db.stockMovement.findFirst({ where: { reference_id: orderItemId, reason: 'void_reversal' } });
  if (alreadyReversed) return;
  const sales = await db.stockMovement.findMany({ where: { reference_id: orderItemId, reason: 'sale' } });
  for (const s of sales) {
    await db.stockMovement.create({
      data: {
        branch_id: s.branch_id,
        ingredient_id: s.ingredient_id,
        delta_qty: -s.delta_qty,
        reason: 'void_reversal',
        reference_id: orderItemId,
        created_by: actorId,
      },
    });
  }
}
