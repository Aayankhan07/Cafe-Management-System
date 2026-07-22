import { Router, Response } from 'express';
import { prisma } from '../../shared/db';
import { authenticate, requireManagerApproval, AuthenticatedRequest } from '../../shared/auth';
import { writeAuditLog } from '../../shared/audit-logger';
import { eventBus } from '../../shared/event-bus';

export const orderRouter = Router();

// Helper to calculate order totals
export async function calculateOrderTotals(orderId: string, branchId: string) {
  const items = await prisma.orderItem.findMany({
    where: { order_id: orderId },
    include: { menu_item: true },
  });

  const discounts = await prisma.discount.findMany({
    where: {
      OR: [
        { order_id: orderId },
        { order_item_id: { in: items.map(i => i.id) } }
      ]
    }
  });

  let subtotal = 0;
  let itemDiscountsTotal = 0;
  let runningSubtotal = 0;

  for (const item of items) {
    if (item.item_status === 'voided') continue;

    let itemPrice = item.unit_price_minor;
    
    // Parse modifiers and add price deltas
    let mods = [];
    try {
      mods = JSON.parse(item.modifiers_snapshot);
    } catch {}

    const modsDelta = mods.reduce((sum: number, mod: any) => sum + (mod.price_delta_minor || 0), 0);
    const lineTotal = (itemPrice + modsDelta) * item.quantity;
    subtotal += lineTotal;

    // Apply item-level discounts
    const itemDiscounts = discounts.filter(d => d.order_item_id === item.id);
    let itemDiscountSum = 0;
    for (const d of itemDiscounts) {
      if (d.type === 'percentage') {
        itemDiscountSum += Math.round(lineTotal * (d.value / 100));
      } else if (d.type === 'amount') {
        itemDiscountSum += d.value;
      } else if (d.type === 'comp') {
        itemDiscountSum += lineTotal;
      }
    }
    itemDiscountSum = Math.min(itemDiscountSum, lineTotal);
    itemDiscountsTotal += itemDiscountSum;
    runningSubtotal += (lineTotal - itemDiscountSum);
  }

  // Apply order-level discounts
  const orderDiscounts = discounts.filter(d => d.order_id === orderId);
  let orderDiscountSum = 0;
  for (const d of orderDiscounts) {
    if (d.type === 'percentage') {
      orderDiscountSum += Math.round(runningSubtotal * (d.value / 100));
    } else if (d.type === 'amount') {
      orderDiscountSum += d.value;
    } else if (d.type === 'comp') {
      orderDiscountSum += runningSubtotal;
    }
  }
  orderDiscountSum = Math.min(orderDiscountSum, runningSubtotal);
  const netSubtotal = runningSubtotal - orderDiscountSum;
  const discount = itemDiscountsTotal + orderDiscountSum;

  // Calculate tax: Fetch tax rate from Region via Branch
  const branch = await prisma.branch.findUnique({
    where: { id: branchId },
    include: { region: true },
  });
  
  const taxRate = parseFloat(branch?.region.tax_jurisdiction_default || '0.08');
  const tax = Math.round(netSubtotal * taxRate);
  const total = netSubtotal + tax;

  return { subtotal, discount, tax, total };
}

// Helper to check if order can transition to COMPLETED
export async function reconcileOrderCompletion(orderId: string) {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { payments: true, items: true },
  });

  if (!order) return;

  // Already terminal state
  if (['COMPLETED', 'VOIDED', 'ABANDONED'].includes(order.status)) return;

  // 1. Payment check: Total captured payments >= order total
  const capturedSum = order.payments
    .filter(p => p.status === 'captured')
    .reduce((sum, p) => sum + p.amount_minor, 0);

  const isPaid = capturedSum >= order.total_minor;

  // 2. Serving check: All non-voided items are served
  const activeItems = order.items.filter(item => item.item_status !== 'voided');
  const allServed = activeItems.length > 0 && activeItems.every(item => item.item_status === 'served');

  // Transition to COMPLETED if paid and either all served or pre-paid takeaway/delivery
  const isPrePayChannel = ['takeaway', 'delivery', 'kiosk', 'online'].includes(order.order_type);

  if (isPaid && (allServed || (isPrePayChannel && order.status === 'READY') || order.status === 'SERVED')) {
    await prisma.order.update({
      where: { id: orderId },
      data: {
        status: 'COMPLETED',
        completed_at: new Date(),
      },
    });

    eventBus.publish('order.completed', { orderId });
    console.log(`[Order] Order ${orderId} transitioned to COMPLETED.`);
  }
}

// 1. Create a Draft Order
orderRouter.post('/', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const staff = req.staff!;
  const { table_id, order_type, customer_id } = req.body;

  if (!order_type) {
    return res.status(400).json({
      error: { code: 'ORDER_TYPE_REQUIRED', message: 'Order type is required.' },
    });
  }

  try {
    const order = await prisma.order.create({
      data: {
        branch_id: staff.branch_id,
        table_id: table_id || null,
        order_type,
        status: 'DRAFT',
        customer_id: customer_id || null,
        terminal_id: req.body.terminal_id || '',
      },
    });

    res.json({ order });
  } catch (err) {
    console.error('Create order error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to create order.' },
    });
  }
});

// 2. Add Items to a Draft Order
orderRouter.post('/:id/items', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { menu_item_id, quantity, modifiers } = req.body; // modifiers: array of modifier objects

  if (!menu_item_id || !quantity) {
    return res.status(400).json({
      error: { code: 'BAD_REQUEST', message: 'menu_item_id and quantity are required.' },
    });
  }

  try {
    const order = await prisma.order.findUnique({ where: { id } });
    if (!order || order.status !== 'DRAFT') {
      return res.status(400).json({
        error: { code: 'INVALID_STATE', message: 'Can only modify DRAFT orders.' },
      });
    }

    const menuItem = await prisma.menuItem.findUnique({ where: { id: menu_item_id } });
    if (!menuItem || !menuItem.is_active) {
      return res.status(404).json({
        error: { code: 'MENU_ITEM_NOT_FOUND', message: 'Active Menu item not found.' },
      });
    }

    // Check branch overrides (86d list)
    const override = await prisma.menuItemBranchOverride.findUnique({
      where: {
        menu_item_id_branch_id: {
          menu_item_id,
          branch_id: order.branch_id,
        },
      },
    });

    if (override?.is_86d || override?.is_available === false) {
      return res.status(422).json({
        error: {
          code: 'MENU_ITEM_86D',
          message: `Menu item "${menuItem.name}" is currently 86'd (out of stock) at this branch.`,
        },
      });
    }

    // Determine unit price (look for override or use base)
    const price = override?.price_override_minor ?? menuItem.base_price_minor;

    const orderItem = await prisma.orderItem.create({
      data: {
        order_id: id,
        menu_item_id,
        recipe_version_snapshot: menuItem.recipe_version,
        quantity,
        unit_price_minor: price,
        modifiers_snapshot: JSON.stringify(modifiers || []),
        station: menuItem.station,
        item_status: 'new',
      },
    });

    res.json({ orderItem });
  } catch (err) {
    console.error('Add item error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to add item to order.' },
    });
  }
});

// 3. Place Order (DRAFT -> PLACED)
orderRouter.post('/:id/place', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const staff = req.staff!;

  try {
    const order = await prisma.order.findUnique({
      where: { id },
      include: { items: true },
    });

    if (!order || order.status !== 'DRAFT') {
      return res.status(400).json({
        error: { code: 'INVALID_STATE', message: 'Order must be in DRAFT to place.' },
      });
    }

    if (order.items.length === 0) {
      return res.status(400).json({
        error: { code: 'EMPTY_ORDER', message: 'Cannot place an order with no items.' },
      });
    }

    // Calculate totals
    const { subtotal, discount, tax, total } = await calculateOrderTotals(id, order.branch_id);

    const placedOrder = await prisma.order.update({
      where: { id },
      data: {
        status: 'PLACED',
        subtotal_minor: subtotal,
        discount_minor: discount,
        tax_minor: tax,
        total_minor: total,
      },
      include: { items: true },
    });

    eventBus.publish('order.placed', { order: placedOrder, staffId: staff.id });

    // If table assigned, mark table as ordered
    if (placedOrder.table_id) {
      await prisma.table.update({
        where: { id: placedOrder.table_id },
        data: { status: 'ordered' },
      });
    }

    res.json({ order: placedOrder });
  } catch (err) {
    console.error('Place order error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to place order.' },
    });
  }
});

// 4. Update Order Item KDS Status (driving the state transitions)
orderRouter.post('/:id/items/:itemId/status', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { id, itemId } = req.params;
  const { status } = req.body; // 'acknowledged' | 'in_progress' | 'ready' | 'served' | 'voided'

  const validStatuses = ['acknowledged', 'in_progress', 'ready', 'served', 'voided'];
  if (!status || !validStatuses.includes(status)) {
    return res.status(400).json({
      error: { code: 'INVALID_STATUS', message: `Status must be one of: ${validStatuses.join(', ')}` },
    });
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id },
      include: { items: true },
    });

    if (!order || ['VOIDED', 'ABANDONED', 'COMPLETED'].includes(order.status)) {
      return res.status(400).json({
        error: { code: 'INVALID_ORDER_STATE', message: 'Cannot transition items of a completed, voided, or abandoned order.' },
      });
    }

    const item = order.items.find(i => i.id === itemId);
    if (!item) {
      return res.status(404).json({
        error: { code: 'ITEM_NOT_FOUND', message: 'Order item not found.' },
      });
    }

    // Enforce strict monotonic state machine transitions
    const statusOrder = ['new', 'acknowledged', 'in_progress', 'ready', 'served'];
    const currentIdx = statusOrder.indexOf(item.item_status);
    const targetIdx = statusOrder.indexOf(status);

    if (item.item_status === 'served' || item.item_status === 'voided') {
      return res.status(422).json({
        error: {
          code: 'INVALID_STATE_TRANSITION',
          message: `Cannot transition order item from terminal state "${item.item_status}".`,
        },
      });
    }

    if (status === 'voided') {
      // voided is allowed from any non-served state
    } else {
      if (targetIdx <= currentIdx) {
        return res.status(422).json({
          error: {
            code: 'INVALID_STATE_TRANSITION',
            message: `Cannot transition order item backward from "${item.item_status}" to "${status}".`,
          },
        });
      }
    }

    // If KDS bumps item past 'in_progress' directly to 'ready' or 'served',
    // we must programmatically trigger the 'in_progress' event to ensure inventory is deducted.
    const isTransitioningThroughPrep =
      ['in_progress', 'ready', 'served'].includes(status) &&
      ['new', 'acknowledged'].includes(item.item_status);

    if (isTransitioningThroughPrep) {
      eventBus.publish('order.item.status_changed', {
        orderId: order.id,
        branchId: order.branch_id,
        itemId: item.id,
        menuItemId: item.menu_item_id,
        quantity: item.quantity,
        recipeVersionSnapshot: item.recipe_version_snapshot,
        modifiersSnapshot: item.modifiers_snapshot,
        status: 'in_progress',
        staffId: req.staff!.id,
      });

      // Wait a tiny bit for the event loop/prisma writes to register before proceeding
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    // Update status
    const updatedItem = await prisma.orderItem.update({
      where: { id: itemId },
      data: { item_status: status },
    });

    // Emit event: if transitioned to in_progress, it triggers inventory stock deduction!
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

    // Roll up order state
    const allItems = await prisma.orderItem.findMany({ where: { order_id: order.id } });
    const activeItems = allItems.filter(i => i.item_status !== 'voided');

    let nextOrderStatus = order.status;

    if (activeItems.length === 0) {
      nextOrderStatus = 'VOIDED';
    } else if (activeItems.every(i => i.item_status === 'served')) {
      nextOrderStatus = 'SERVED';
      if (order.table_id) {
        await prisma.table.update({ where: { id: order.table_id }, data: { status: 'dirty' } });
      }
    } else if (activeItems.every(i => i.item_status === 'ready' || i.item_status === 'served')) {
      nextOrderStatus = 'READY';
    } else if (activeItems.some(i => i.item_status === 'in_progress' || i.item_status === 'acknowledged')) {
      if (order.status === 'PLACED') {
        nextOrderStatus = 'IN_PREPARATION';
      }
    }

    if (nextOrderStatus !== order.status) {
      await prisma.order.update({
        where: { id: order.id },
        data: { status: nextOrderStatus },
      });
    }

    // Reconcile complete order
    await reconcileOrderCompletion(order.id);

    res.json({ item: updatedItem, order_status: nextOrderStatus });
  } catch (err) {
    console.error('Update item status error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to update item status.' },
    });
  }
});

// 5. Void Order (PLACED -> VOIDED) - Requires Manager PIN
orderRouter.post('/:id/void', authenticate, requireManagerApproval, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { reason } = req.body;

  if (!reason) {
    return res.status(400).json({
      error: { code: 'REASON_REQUIRED', message: 'A void reason is required.' },
    });
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id },
      include: { items: true },
    });

    if (!order || ['VOIDED', 'COMPLETED', 'ABANDONED'].includes(order.status)) {
      return res.status(400).json({
        error: { code: 'INVALID_STATE', message: 'Order is already closed or completed.' },
      });
    }

    // Set order to VOIDED
    const voidedOrder = await prisma.order.update({
      where: { id },
      data: { status: 'VOIDED' },
    });

    // Void all items
    await prisma.orderItem.updateMany({
      where: { order_id: id },
      data: { item_status: 'voided' },
    });

    // Reset table status to free if seated
    if (order.table_id) {
      await prisma.table.update({
        where: { id: order.table_id },
        data: { status: 'free' },
      });
    }

    // Log the void
    await writeAuditLog({
      actorId: req.staff!.id,
      action: 'order.void',
      entityType: 'Order',
      entityId: id,
      before: order,
      after: voidedOrder,
      reason: `Approved by Manager ${req.manager!.name}. Reason: ${reason}`,
    });

    eventBus.publish('order.voided', { orderId: id, reason, approvedBy: req.manager!.id });

    res.json({ order: voidedOrder });
  } catch (err) {
    console.error('Void order error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to void order.' },
    });
  }
});

// 6. Get Single Order Details
orderRouter.get('/:id', authenticate, async (req, res) => {
  try {
    const order = await prisma.order.findUnique({
      where: { id: req.params.id },
      include: {
        items: { include: { menu_item: true } },
        payments: true,
        discounts: true,
      },
    });

    if (!order) {
      return res.status(404).json({
        error: { code: 'ORDER_NOT_FOUND', message: 'Order not found.' },
      });
    }

    res.json({ order });
  } catch (err) {
    console.error('Get order error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to get order details.' },
    });
  }
});

// 7. List Orders (Cursor-based pagination)
orderRouter.get('/', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const limit = parseInt(req.query.limit as string) || 10;
  const cursor = req.query.cursor as string;
  let branchId = req.query.branchId as string;
  if (!branchId && req.staff) {
    branchId = req.staff.branch_id;
  }

  const where: any = {};
  if (branchId) {
    where.branch_id = branchId;
  }

  try {
    const orders = await prisma.order.findMany({
      where,
      take: limit,
      skip: cursor ? 1 : 0,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { created_at: 'desc' },
      include: {
        payments: true,
        items: {
          include: {
            menu_item: true,
          },
        },
      },
    });

    const nextCursor = orders.length === limit ? orders[orders.length - 1].id : null;

    res.json({
      orders,
      next_cursor: nextCursor,
    });
  } catch (err) {
    console.error('List orders error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to list orders.' },
    });
  }
});

// 8. Apply Coupon to Order
orderRouter.post('/:id/coupons', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { code } = req.body;

  if (!code) {
    return res.status(400).json({
      error: { code: 'COUPON_CODE_REQUIRED', message: 'Coupon code is required.' },
    });
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id },
    });

    if (!order || order.status !== 'DRAFT') {
      return res.status(400).json({
        error: { code: 'INVALID_STATE', message: 'Coupon can only be applied to DRAFT orders.' },
      });
    }

    const coupon = await prisma.coupon.findUnique({
      where: { code },
    });

    if (!coupon) {
      return res.status(404).json({
        error: { code: 'COUPON_NOT_FOUND', message: 'Coupon code not found.' },
      });
    }

    // Check dates
    const now = new Date();
    if (coupon.valid_from && now < new Date(coupon.valid_from)) {
      return res.status(400).json({
        error: { code: 'COUPON_NOT_ACTIVE', message: 'Coupon is not active yet.' },
      });
    }
    if (coupon.valid_to && now > new Date(coupon.valid_to)) {
      return res.status(400).json({
        error: { code: 'COUPON_EXPIRED', message: 'Coupon has expired.' },
      });
    }

    // Check usage limits
    if (coupon.usage_limit && coupon.used_count >= coupon.usage_limit) {
      return res.status(400).json({
        error: { code: 'COUPON_LIMIT_REACHED', message: 'Coupon usage limit has been reached.' },
      });
    }

    // Parse coupon rules to see value and type
    let couponRules: any = {};
    try {
      couponRules = typeof coupon.rules === 'string' ? JSON.parse(coupon.rules) : coupon.rules;
    } catch {}

    const discountType = couponRules.type || 'percentage'; // "percentage" | "amount" | "comp"
    const discountValue = couponRules.value || 0; // value

    // Remove any existing coupon discounts for this order to satisfy "one active coupon" policy
    await prisma.discount.deleteMany({
      where: {
        order_id: id,
        reason: { startsWith: 'Coupon:' },
      },
    });

    // Create a discount entry linked to the order
    await prisma.discount.create({
      data: {
        order_id: id,
        type: discountType,
        value: discountValue,
        approved_by: req.staff!.id,
        reason: `Coupon: ${code}`,
      },
    });

    // Increment usage count of the coupon
    await prisma.coupon.update({
      where: { id: coupon.id },
      data: { used_count: { increment: 1 } },
    });

    res.json({ message: 'Coupon applied successfully.' });
  } catch (err) {
    console.error('Apply coupon error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to apply coupon.' },
    });
  }
});

// 9. Coupon CRUD - List all coupons
orderRouter.get('/coupons/list', authenticate, async (req, res) => {
  try {
    const coupons = await prisma.coupon.findMany({
      orderBy: { code: 'asc' },
    });
    res.json({ coupons });
  } catch (err) {
    console.error('List coupons error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to list coupons.' } });
  }
});

// 10. Coupon CRUD - Create a coupon
orderRouter.post('/coupons/create', authenticate, async (req, res) => {
  const { code, rules, valid_from, valid_to, usage_limit } = req.body;
  if (!code || !rules) {
    return res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'code and rules are required.' } });
  }
  try {
    const coupon = await prisma.coupon.create({
      data: {
        code: code.toUpperCase(),
        rules: typeof rules === 'string' ? rules : JSON.stringify(rules),
        valid_from: new Date(valid_from || Date.now()),
        valid_to: new Date(valid_to || Date.now() + 30 * 24 * 60 * 60 * 1000),
        usage_limit: parseInt(usage_limit) || 100,
      },
    });
    res.json({ coupon });
  } catch (err: any) {
    console.error('Create coupon error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to create coupon.' } });
  }
});

// 11. Coupon CRUD - Delete/Expire a coupon
orderRouter.post('/coupons/delete/:id', authenticate, async (req, res) => {
  try {
    await prisma.coupon.delete({
      where: { id: req.params.id },
    });
    res.json({ message: 'Coupon deleted successfully.' });
  } catch (err) {
    console.error('Delete coupon error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to delete coupon.' } });
  }
});
