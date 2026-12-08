import { Router, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db';
import {
  authenticate,
  requireManagerApproval,
  requirePermission,
  requireAnyPermission,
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
  conflict,
  notFound,
  unprocessable,
  requireString,
  requireInt,
  requireEnum,
  clampLimit,
  optionalString,
} from '../../shared/http';
import { deductStockForOrderItem, reverseStockForOrderItem, publishAlerts, StockAlert } from '../inventory/stock.service';

export const orderRouter = Router();

type Db = Prisma.TransactionClient | typeof prisma;

export const ORDER_TYPES = ['dine_in', 'takeaway', 'delivery', 'kiosk', 'online'] as const;
const TERMINAL_ORDER_STATES = ['COMPLETED', 'VOIDED', 'ABANDONED', 'REFUNDED'];
const ACTIVE_ORDER_STATES = ['PLACED', 'IN_PREPARATION', 'READY', 'SERVED'];
const COUPON_PREFIX = 'Coupon: ';

// Helper to calculate order totals (prices always come from the server-side snapshot)
export async function calculateOrderTotals(orderId: string, branchId: string, db: Db = prisma) {
  const items = await db.orderItem.findMany({
    where: { order_id: orderId },
  });

  const discounts = await db.discount.findMany({
    where: {
      OR: [{ order_id: orderId }, { order_item_id: { in: items.map((i) => i.id) } }],
    },
  });

  let subtotal = 0;
  let itemDiscountsTotal = 0;
  let runningSubtotal = 0;

  for (const item of items) {
    if (item.item_status === 'voided') continue;

    let mods: any[] = [];
    try {
      const parsed = JSON.parse(item.modifiers_snapshot);
      if (Array.isArray(parsed)) mods = parsed;
    } catch {}

    const modsDelta = mods.reduce((sum: number, mod: any) => sum + (Number.isInteger(mod?.price_delta_minor) ? mod.price_delta_minor : 0), 0);
    const lineTotal = Math.max(0, (item.unit_price_minor + modsDelta) * item.quantity);
    subtotal += lineTotal;

    let itemDiscountSum = 0;
    for (const d of discounts.filter((d) => d.order_item_id === item.id)) {
      if (d.type === 'percentage') itemDiscountSum += Math.round(lineTotal * (Math.max(0, d.value) / 100));
      else if (d.type === 'amount') itemDiscountSum += Math.max(0, d.value);
      else if (d.type === 'comp') itemDiscountSum += lineTotal;
    }
    itemDiscountSum = Math.min(itemDiscountSum, lineTotal);
    itemDiscountsTotal += itemDiscountSum;
    runningSubtotal += lineTotal - itemDiscountSum;
  }

  let orderDiscountSum = 0;
  for (const d of discounts.filter((d) => d.order_id === orderId)) {
    if (d.type === 'percentage') orderDiscountSum += Math.round(runningSubtotal * (Math.max(0, d.value) / 100));
    else if (d.type === 'amount') orderDiscountSum += Math.max(0, d.value);
    else if (d.type === 'comp') orderDiscountSum += runningSubtotal;
  }
  orderDiscountSum = Math.min(orderDiscountSum, runningSubtotal);
  const netSubtotal = runningSubtotal - orderDiscountSum;
  const discount = itemDiscountsTotal + orderDiscountSum;

  const branch = await db.branch.findUnique({
    where: { id: branchId },
    include: { region: true },
  });

  const parsedRate = parseFloat(branch?.region.tax_jurisdiction_default || '0.08');
  const taxRate = Number.isFinite(parsedRate) && parsedRate >= 0 && parsedRate < 1 ? parsedRate : 0.08;
  const tax = Math.round(netSubtotal * taxRate);
  const total = netSubtotal + tax;

  return { subtotal, discount, tax, total };
}

// Net money held for an order: captured payments minus refund reversals (stored as negative amounts).
export function capturedTotal(payments: { status: string; amount_minor: number }[]) {
  return payments.filter((p) => p.status === 'captured' || p.status === 'refunded').reduce((sum, p) => sum + p.amount_minor, 0);
}

// Moves an order to COMPLETED once it is paid and served (or ready, for pre-pay channels).
export async function reconcileOrderCompletion(orderId: string, db: Db = prisma) {
  const order = await db.order.findUnique({
    where: { id: orderId },
    include: { payments: true, items: true },
  });

  if (!order) return;
  if (TERMINAL_ORDER_STATES.includes(order.status) || order.status === 'DRAFT') return;

  const isPaid = capturedTotal(order.payments) >= order.total_minor;
  const activeItems = order.items.filter((item) => item.item_status !== 'voided');
  const allServed = activeItems.length > 0 && activeItems.every((item) => item.item_status === 'served');
  const isPrePayChannel = ['takeaway', 'delivery', 'kiosk', 'online'].includes(order.order_type);

  if (isPaid && (allServed || (isPrePayChannel && order.status === 'READY') || order.status === 'SERVED')) {
    await db.order.update({
      where: { id: orderId },
      data: { status: 'COMPLETED', completed_at: new Date() },
    });

    eventBus.publish('order.completed', { orderId, branchId: order.branch_id });
  }
}

async function loadOrderForStaff(req: AuthenticatedRequest, id: string, include?: Prisma.OrderInclude) {
  const order = await prisma.order.findUnique({ where: { id }, include });
  if (!order) throw notFound('ORDER_NOT_FOUND', 'Order not found.');
  await assertBranchAccess(req.staff!, order.branch_id);
  return order as any;
}

// Resolves requested modifiers against the menu item's real modifiers. Prices always come from the DB.
async function resolveModifiers(menuItemId: string, requested: unknown) {
  const list = requested === undefined || requested === null ? [] : requested;
  if (!Array.isArray(list) || list.length > 20) throw bad('VALIDATION_ERROR', 'modifiers must be an array.');

  const available = await prisma.modifier.findMany({ where: { menu_item_id: menuItemId }, include: { group: true } });
  const chosen: typeof available = [];
  for (const raw of list) {
    const id = typeof raw?.id === 'string' ? raw.id : typeof raw?.modifier_id === 'string' ? raw.modifier_id : null;
    const name = typeof raw?.name === 'string' ? raw.name.trim().toLowerCase() : typeof raw === 'string' ? raw.trim().toLowerCase() : null;
    const match = available.find((m) => (id && m.id === id) || (!id && name && m.name.toLowerCase() === name));
    if (!match) {
      throw unprocessable('INVALID_MODIFIER', `Modifier "${raw?.name ?? raw?.id ?? raw}" is not available for this item.`);
    }
    if (!chosen.some((c) => c.id === match.id)) chosen.push(match);
  }

  const groups = new Map<string, { group: (typeof available)[number]['group']; count: number }>();
  for (const m of available) groups.set(m.group_id, { group: m.group, count: 0 });
  for (const m of chosen) groups.get(m.group_id)!.count++;
  for (const { group, count } of groups.values()) {
    if (count > group.max_select) throw unprocessable('INVALID_MODIFIER', `Choose at most ${group.max_select} option(s) for ${group.name}.`);
    if (count < group.min_select) throw unprocessable('MODIFIER_REQUIRED', `Choose at least ${group.min_select} option(s) for ${group.name}.`);
  }

  return chosen.map((m) => ({ id: m.id, name: m.name, group: m.group.name, price_delta_minor: m.price_delta_minor }));
}

async function resolveTerminalId(branchId: string, requested: unknown): Promise<string> {
  if (typeof requested === 'string' && requested) {
    const terminal = await prisma.terminal.findUnique({ where: { id: requested } });
    if (!terminal || terminal.branch_id !== branchId) throw bad('INVALID_TERMINAL', 'Terminal does not belong to your branch.');
    return terminal.id;
  }
  const fallback = await prisma.terminal.findFirst({ where: { branch_id: branchId, type: 'pos' } });
  if (!fallback) throw bad('TERMINAL_REQUIRED', 'terminal_id is required.');
  return fallback.id;
}

async function assertCustomerUsable(customerId: string, companyId: string) {
  const customer = await prisma.customer.findUnique({ where: { id: customerId } });
  if (!customer || customer.company_id !== companyId || customer.anonymized_at) {
    throw notFound('CUSTOMER_NOT_FOUND', 'Customer not found.');
  }
  return customer;
}

// 1. Create a Draft Order
orderRouter.post('/', authenticate, requireStaff, requirePermission('order:create'), async (req: AuthenticatedRequest, res: Response) => {
  const staff = req.staff!;
  try {
    const order_type = requireEnum(req.body.order_type, 'order_type', ORDER_TYPES);
    const terminalId = await resolveTerminalId(staff.branch_id, req.body.terminal_id);

    let tableId: string | null = null;
    if (req.body.table_id) {
      const table = await prisma.table.findUnique({ where: { id: String(req.body.table_id) } });
      if (!table || table.branch_id !== staff.branch_id) throw bad('INVALID_TABLE', 'Table not found at your branch.');
      tableId = table.id;
    }

    let customerId: string | null = null;
    if (req.body.customer_id) {
      customerId = (await assertCustomerUsable(String(req.body.customer_id), staff.company_id)).id;
    }

    const clientId = optionalString(req.body.client_generated_id, 'client_generated_id', { max: 64 });
    if (clientId) {
      const existing = await prisma.order.findUnique({ where: { client_generated_id: clientId } });
      if (existing) {
        await assertBranchAccess(staff, existing.branch_id);
        return res.json({ order: existing, cached: true });
      }
    }

    const order = await prisma.order.create({
      data: {
        branch_id: staff.branch_id,
        table_id: tableId,
        order_type,
        status: 'DRAFT',
        customer_id: customerId,
        terminal_id: terminalId,
        client_generated_id: clientId ?? null,
      },
    });

    if (tableId) {
      await prisma.table.update({ where: { id: tableId }, data: { status: 'seated' } });
    }

    res.json({ order });
  } catch (err) {
    sendError(res, err, 'Failed to create order.');
  }
});

// 2. Add Items to a Draft Order
orderRouter.post('/:id/items', authenticate, requireStaff, requirePermission('order:create'), async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  try {
    const menu_item_id = requireString(req.body.menu_item_id, 'menu_item_id');
    const quantity = requireInt(req.body.quantity, 'quantity', { min: 1, max: 99 });

    const order = await loadOrderForStaff(req, id);
    if (order.status !== 'DRAFT') {
      return res.status(400).json({ error: { code: 'INVALID_STATE', message: 'Can only modify DRAFT orders.' } });
    }

    const menuItem = await prisma.menuItem.findUnique({ where: { id: menu_item_id } });
    if (!menuItem || !menuItem.is_active || menuItem.company_id !== req.staff!.company_id) {
      return res.status(404).json({ error: { code: 'MENU_ITEM_NOT_FOUND', message: 'Active Menu item not found.' } });
    }

    const override = await prisma.menuItemBranchOverride.findUnique({
      where: { menu_item_id_branch_id: { menu_item_id, branch_id: order.branch_id } },
    });

    if (override?.is_86d || override?.is_available === false) {
      return res.status(422).json({
        error: { code: 'MENU_ITEM_86D', message: `Menu item "${menuItem.name}" is currently 86'd (out of stock) at this branch.` },
      });
    }

    const modifiers = await resolveModifiers(menuItem.id, req.body.modifiers);
    const price = override?.price_override_minor ?? menuItem.base_price_minor;

    const orderItem = await prisma.orderItem.create({
      data: {
        order_id: id,
        menu_item_id,
        recipe_version_snapshot: menuItem.recipe_version,
        quantity,
        unit_price_minor: price,
        modifiers_snapshot: JSON.stringify(modifiers),
        station: menuItem.station,
        item_status: 'new',
      },
    });

    res.json({ orderItem });
  } catch (err) {
    sendError(res, err, 'Failed to add item to order.');
  }
});

// 3. Place Order (DRAFT -> PLACED)
orderRouter.post('/:id/place', authenticate, requireStaff, requirePermission('order:create'), async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const staff = req.staff!;

  try {
    const order = await loadOrderForStaff(req, id, { items: true });

    if (order.status !== 'DRAFT') {
      return res.status(400).json({ error: { code: 'INVALID_STATE', message: 'Order must be in DRAFT to place.' } });
    }
    if (order.items.length === 0) {
      return res.status(400).json({ error: { code: 'EMPTY_ORDER', message: 'Cannot place an order with no items.' } });
    }

    const placedOrder = await prisma.$transaction(async (tx) => {
      const { subtotal, discount, tax, total } = await calculateOrderTotals(id, order.branch_id, tx);
      const updated = await tx.order.update({
        where: { id },
        data: { status: 'PLACED', subtotal_minor: subtotal, discount_minor: discount, tax_minor: tax, total_minor: total },
        include: { items: true },
      });
      if (updated.table_id) {
        await tx.table.update({ where: { id: updated.table_id }, data: { status: 'ordered' } });
      }
      return updated;
    });

    eventBus.publish('order.placed', { order: placedOrder, branchId: placedOrder.branch_id, staffId: staff.id });

    res.json({ order: placedOrder });
  } catch (err) {
    sendError(res, err, 'Failed to place order.');
  }
});

// 3b. Abandon a draft that was never placed (e.g. checkout failed midway)
orderRouter.post('/:id/abandon', authenticate, requireStaff, requirePermission('order:create'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const order = await loadOrderForStaff(req, req.params.id);
    if (order.status !== 'DRAFT') {
      return res.status(400).json({ error: { code: 'INVALID_STATE', message: 'Only DRAFT orders can be abandoned.' } });
    }
    const updated = await prisma.order.update({ where: { id: order.id }, data: { status: 'ABANDONED' } });
    if (order.table_id) {
      await prisma.table.update({ where: { id: order.table_id }, data: { status: 'free' } });
    }
    res.json({ order: updated });
  } catch (err) {
    sendError(res, err, 'Failed to abandon order.');
  }
});

// 4. Update Order Item KDS Status (driving the state transitions)
orderRouter.post('/:id/items/:itemId/status', authenticate, requireAnyPermission('kds:bump', 'order:create'), async (req: AuthenticatedRequest, res: Response) => {
  const { id, itemId } = req.params;
  const validStatuses = ['acknowledged', 'in_progress', 'ready', 'served', 'voided'] as const;

  try {
    const status = requireEnum(req.body.status, 'status', validStatuses);
    const order = await loadOrderForStaff(req, id, { items: true });

    if (['VOIDED', 'ABANDONED', 'COMPLETED', 'REFUNDED', 'DRAFT'].includes(order.status)) {
      return res.status(400).json({
        error: { code: 'INVALID_ORDER_STATE', message: 'Cannot transition items of a draft, completed, voided, or abandoned order.' },
      });
    }

    const item = order.items.find((i: any) => i.id === itemId);
    if (!item) {
      return res.status(404).json({ error: { code: 'ITEM_NOT_FOUND', message: 'Order item not found.' } });
    }

    if (item.item_status === 'served' || item.item_status === 'voided') {
      return res.status(422).json({
        error: { code: 'INVALID_STATE_TRANSITION', message: `Cannot transition order item from terminal state "${item.item_status}".` },
      });
    }

    const statusOrder = ['new', 'acknowledged', 'in_progress', 'ready', 'served'];
    if (status !== 'voided' && statusOrder.indexOf(status) <= statusOrder.indexOf(item.item_status)) {
      return res.status(422).json({
        error: { code: 'INVALID_STATE_TRANSITION', message: `Cannot transition order item backward from "${item.item_status}" to "${status}".` },
      });
    }

    // Voiding a single item that already started prep is a void: it needs a manager.
    if (status === 'voided' && !req.staff!.permissions.includes('order:void')) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Voiding an item requires the order:void permission.' } });
    }

    // Entering prep (directly or by skipping states) deducts stock in the same transaction.
    const entersPrep = ['in_progress', 'ready', 'served'].includes(status) && ['new', 'acknowledged'].includes(item.item_status);

    let alerts: StockAlert[] = [];
    const result = await prisma.$transaction(async (tx) => {
      if (entersPrep) {
        alerts = await deductStockForOrderItem(tx, {
          orderItemId: item.id,
          branchId: order.branch_id,
          menuItemId: item.menu_item_id,
          quantity: item.quantity,
          recipeVersion: item.recipe_version_snapshot,
          modifiersSnapshot: item.modifiers_snapshot,
          actorId: req.staff!.id,
        });
      }

      const updatedItem = await tx.orderItem.update({ where: { id: itemId }, data: { item_status: status } });

      const allItems = await tx.orderItem.findMany({ where: { order_id: order.id } });
      const activeItems = allItems.filter((i) => i.item_status !== 'voided');

      let nextOrderStatus = order.status;
      if (activeItems.length === 0) {
        nextOrderStatus = 'VOIDED';
      } else if (activeItems.every((i) => i.item_status === 'served')) {
        nextOrderStatus = 'SERVED';
        if (order.table_id) await tx.table.update({ where: { id: order.table_id }, data: { status: 'dirty' } });
      } else if (activeItems.every((i) => i.item_status === 'ready' || i.item_status === 'served')) {
        nextOrderStatus = 'READY';
      } else if (activeItems.some((i) => ['in_progress', 'acknowledged', 'ready', 'served'].includes(i.item_status))) {
        if (order.status === 'PLACED') nextOrderStatus = 'IN_PREPARATION';
      }

      if (status === 'voided') {
        // Item total changed: recompute order totals.
        const totals = await calculateOrderTotals(order.id, order.branch_id, tx);
        await tx.order.update({
          where: { id: order.id },
          data: { subtotal_minor: totals.subtotal, discount_minor: totals.discount, tax_minor: totals.tax, total_minor: totals.total },
        });
        await reverseStockForOrderItem(tx, item.id, req.staff!.id);
      }

      if (nextOrderStatus !== order.status) {
        await tx.order.update({ where: { id: order.id }, data: { status: nextOrderStatus } });
      }

      await reconcileOrderCompletion(order.id, tx);
      return { updatedItem, nextOrderStatus };
    });

    eventBus.publish('order.item.status_changed', {
      orderId: order.id,
      branchId: order.branch_id,
      itemId: item.id,
      menuItemId: item.menu_item_id,
      quantity: item.quantity,
      recipeVersionSnapshot: item.recipe_version_snapshot,
      modifiersSnapshot: item.modifiers_snapshot,
      status,
      staffId: req.staff!.id,
    });
    publishAlerts(alerts);

    res.json({ item: result.updatedItem, order_status: result.nextOrderStatus });
  } catch (err) {
    sendError(res, err, 'Failed to update item status.');
  }
});

// 5. Void Order - Requires Manager PIN. Paid orders must be refunded instead.
orderRouter.post('/:id/void', authenticate, requireStaff, requireManagerApproval, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;

  try {
    const reason = requireString(req.body.reason, 'reason', { max: 500 });
    const order = await loadOrderForStaff(req, id, { items: true, payments: true, discounts: true });

    if (TERMINAL_ORDER_STATES.includes(order.status)) {
      return res.status(400).json({ error: { code: 'INVALID_STATE', message: 'Order is already closed or completed.' } });
    }
    if (capturedTotal(order.payments) > 0) {
      throw conflict('REFUND_REQUIRED', 'This order has captured payments. Refund them before voiding.');
    }

    const voidedOrder = await prisma.$transaction(async (tx) => {
      const updated = await tx.order.update({ where: { id }, data: { status: 'VOIDED' } });
      await tx.orderItem.updateMany({ where: { order_id: id }, data: { item_status: 'voided' } });

      for (const item of order.items) {
        await reverseStockForOrderItem(tx, item.id, req.staff!.id);
      }

      // Give back coupon usage
      for (const d of order.discounts.filter((d: any) => d.reason.startsWith(COUPON_PREFIX))) {
        const code = d.reason.substring(COUPON_PREFIX.length);
        await tx.coupon.updateMany({ where: { code, used_count: { gt: 0 } }, data: { used_count: { decrement: 1 } } });
      }

      if (order.table_id) {
        await tx.table.update({ where: { id: order.table_id }, data: { status: 'free' } });
      }

      await writeAuditLog(
        {
          actorId: req.staff!.id,
          action: 'order.void',
          entityType: 'Order',
          entityId: id,
          before: { status: order.status, total_minor: order.total_minor },
          after: { status: 'VOIDED' },
          reason: `Approved by Manager ${req.manager!.name}. Reason: ${reason}`,
        },
        tx,
      );
      return updated;
    });

    eventBus.publish('order.voided', { orderId: id, branchId: order.branch_id, reason, approvedBy: req.manager!.id });

    res.json({ order: voidedOrder });
  } catch (err) {
    sendError(res, err, 'Failed to void order.');
  }
});

// 5b. Attach a customer (for loyalty) to an open order
orderRouter.post('/:id/customer', authenticate, requireStaff, requirePermission('order:create'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const order = await loadOrderForStaff(req, req.params.id);
    if (TERMINAL_ORDER_STATES.includes(order.status)) {
      return res.status(400).json({ error: { code: 'INVALID_STATE', message: 'Cannot change the customer of a closed order.' } });
    }
    let customerId: string | null = null;
    if (req.body.customer_id) {
      customerId = (await assertCustomerUsable(String(req.body.customer_id), req.staff!.company_id)).id;
    }
    const updated = await prisma.order.update({
      where: { id: order.id },
      data: { customer_id: customerId },
      include: { customer: { include: { loyalty_account: true } } },
    });
    res.json({ order: updated });
  } catch (err) {
    sendError(res, err, 'Failed to attach customer.');
  }
});

// 6. Get Single Order Details
orderRouter.get('/:id', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const order = await loadOrderForStaff(req, req.params.id, {
      items: { include: { menu_item: true } },
      payments: true,
      discounts: true,
    });
    res.json({ order });
  } catch (err) {
    sendError(res, err, 'Failed to get order details.');
  }
});

// 7. List Orders (Cursor-based pagination). ?status=active returns only open kitchen orders.
orderRouter.get('/', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const limit = clampLimit(req.query.limit, 10, 100);
    const cursor = typeof req.query.cursor === 'string' && req.query.cursor ? req.query.cursor : undefined;
    const branchId = await resolveBranchId(req.staff!, req.query.branchId);

    const where: Prisma.OrderWhereInput = { branch_id: branchId };
    if (req.query.status === 'active') {
      where.status = { in: ACTIVE_ORDER_STATES };
    } else if (typeof req.query.status === 'string' && req.query.status) {
      where.status = { in: req.query.status.split(',').map((s) => s.trim().toUpperCase()) };
    }

    const orders = await prisma.order.findMany({
      where,
      take: limit,
      skip: cursor ? 1 : 0,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { created_at: req.query.status === 'active' ? 'asc' : 'desc' },
      include: {
        payments: true,
        items: { include: { menu_item: true } },
      },
    });

    const nextCursor = orders.length === limit ? orders[orders.length - 1].id : null;
    res.json({ orders, next_cursor: nextCursor });
  } catch (err) {
    sendError(res, err, 'Failed to list orders.');
  }
});

// 8. Apply Coupon to an order (DRAFT, or PLACED with nothing paid yet)
orderRouter.post('/:id/coupons', authenticate, requireStaff, requirePermission('order:create'), async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  try {
    const code = requireString(req.body.code, 'code', { max: 32 }).toUpperCase();
    const order = await loadOrderForStaff(req, id, { payments: true, discounts: true });

    const editable = order.status === 'DRAFT' || (order.status === 'PLACED' && capturedTotal(order.payments) === 0);
    if (!editable) {
      return res.status(400).json({
        error: { code: 'INVALID_STATE', message: 'Coupons can only be applied before any payment is taken.' },
      });
    }

    const updatedOrder = await prisma.$transaction(async (tx) => {
      const coupon = await tx.coupon.findUnique({ where: { code } });
      if (!coupon) throw notFound('COUPON_NOT_FOUND', 'Coupon code not found.');

      const now = new Date();
      if (coupon.valid_from && now < coupon.valid_from) throw bad('COUPON_NOT_ACTIVE', 'Coupon is not active yet.');
      if (coupon.valid_to && now > coupon.valid_to) throw bad('COUPON_EXPIRED', 'Coupon has expired.');

      let rules: any = {};
      try {
        rules = JSON.parse(coupon.rules);
      } catch {}
      const discountType = ['percentage', 'amount', 'comp'].includes(rules.type) ? rules.type : 'percentage';
      const discountValue = Number.isInteger(rules.value) && rules.value >= 0 ? rules.value : 0;

      const existing = order.discounts.find((d: any) => d.reason.startsWith(COUPON_PREFIX));
      const alreadyThisCoupon = existing && existing.reason === `${COUPON_PREFIX}${code}`;

      if (!alreadyThisCoupon) {
        // Reserve a use atomically; fails when the limit is reached.
        const reserved = await tx.coupon.updateMany({
          where: { id: coupon.id, used_count: { lt: coupon.usage_limit } },
          data: { used_count: { increment: 1 } },
        });
        if (reserved.count === 0) throw bad('COUPON_LIMIT_REACHED', 'Coupon usage limit has been reached.');

        // One active coupon per order: release the previous one.
        if (existing) {
          const oldCode = existing.reason.substring(COUPON_PREFIX.length);
          await tx.coupon.updateMany({ where: { code: oldCode, used_count: { gt: 0 } }, data: { used_count: { decrement: 1 } } });
          await tx.discount.delete({ where: { id: existing.id } });
        }

        await tx.discount.create({
          data: { order_id: id, type: discountType, value: discountValue, approved_by: req.staff!.id, reason: `${COUPON_PREFIX}${code}` },
        });
      }

      if (order.status === 'PLACED') {
        const totals = await calculateOrderTotals(id, order.branch_id, tx);
        return tx.order.update({
          where: { id },
          data: { subtotal_minor: totals.subtotal, discount_minor: totals.discount, tax_minor: totals.tax, total_minor: totals.total },
        });
      }
      return tx.order.findUnique({ where: { id } });
    });

    res.json({ message: 'Coupon applied successfully.', order: updatedOrder });
  } catch (err) {
    sendError(res, err, 'Failed to apply coupon.');
  }
});

// 9. Coupon CRUD - List all coupons
orderRouter.get('/coupons/list', authenticate, requirePermission('promo:manage'), async (req, res) => {
  try {
    const coupons = await prisma.coupon.findMany({ orderBy: { code: 'asc' } });
    res.json({ coupons });
  } catch (err) {
    sendError(res, err, 'Failed to list coupons.');
  }
});

function parseCouponRules(rules: unknown) {
  let r: any = rules;
  if (typeof rules === 'string') {
    try {
      r = JSON.parse(rules);
    } catch {
      throw bad('VALIDATION_ERROR', 'rules must be valid JSON.');
    }
  }
  const type = requireEnum(r?.type, 'rules.type', ['percentage', 'amount', 'comp'] as const);
  let value = 0;
  if (type === 'percentage') value = requireInt(r.value, 'rules.value', { min: 1, max: 100 });
  if (type === 'amount') value = requireInt(r.value, 'rules.value', { min: 1, max: 1_000_000 });
  return { type, value };
}

// 10. Coupon CRUD - Create a coupon
orderRouter.post('/coupons/create', authenticate, requireStaff, requirePermission('promo:manage'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const code = requireString(req.body.code, 'code', { max: 32 }).toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(code)) throw bad('VALIDATION_ERROR', 'Coupon code must be 3-32 letters, numbers, dashes or underscores.');
    const rules = parseCouponRules(req.body.rules);
    const validFrom = new Date(req.body.valid_from || Date.now());
    const validTo = new Date(req.body.valid_to || Date.now() + 30 * 24 * 60 * 60 * 1000);
    if (isNaN(validFrom.getTime()) || isNaN(validTo.getTime()) || validTo <= validFrom) {
      throw bad('VALIDATION_ERROR', 'valid_to must be a date after valid_from.');
    }
    const usageLimit = req.body.usage_limit === undefined || req.body.usage_limit === '' ? 100 : requireInt(req.body.usage_limit, 'usage_limit', { min: 1, max: 1_000_000 });

    const existing = await prisma.coupon.findUnique({ where: { code } });
    if (existing) throw conflict('COUPON_EXISTS', 'A coupon with this code already exists.');

    const coupon = await prisma.coupon.create({
      data: { code, rules: JSON.stringify(rules), valid_from: validFrom, valid_to: validTo, usage_limit: usageLimit },
    });
    await writeAuditLog({ actorId: req.staff!.id, action: 'coupon.create', entityType: 'Coupon', entityId: coupon.id, after: coupon });
    res.json({ coupon });
  } catch (err) {
    sendError(res, err, 'Failed to create coupon.');
  }
});

// 11. Coupon CRUD - Delete/Expire a coupon
orderRouter.post('/coupons/delete/:id', authenticate, requireStaff, requirePermission('promo:manage'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const coupon = await prisma.coupon.delete({ where: { id: req.params.id } });
    await writeAuditLog({ actorId: req.staff!.id, action: 'coupon.delete', entityType: 'Coupon', entityId: coupon.id, before: coupon });
    res.json({ message: 'Coupon deleted successfully.' });
  } catch (err) {
    sendError(res, err, 'Failed to delete coupon.');
  }
});
