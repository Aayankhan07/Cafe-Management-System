import { Router, Response } from 'express';
import { prisma } from '../../shared/db';
import { authenticate, requirePermission, requireStaff, resolveBranchId, AuthenticatedRequest } from '../../shared/auth';
import { sendError, clampLimit, bad } from '../../shared/http';

export const reportingRouter = Router();

// ---- Time helpers: "today" is computed in the branch's timezone, not the server's ----

function zonedParts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts: Record<string, number> = {};
  for (const p of fmt.formatToParts(date)) if (p.type !== 'literal') parts[p.type] = parseInt(p.value, 10);
  return parts as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

function tzOffsetMs(date: Date, timeZone: string) {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

function safeZone(tz: string | null | undefined) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC' });
    return tz || 'UTC';
  } catch {
    return 'UTC';
  }
}

// Start of the current local day in the branch timezone, as a UTC instant.
export function startOfBranchDay(timeZone: string, now = new Date()): Date {
  const p = zonedParts(now, timeZone);
  const localMidnightAsUtc = Date.UTC(p.year, p.month - 1, p.day, 0, 0, 0);
  return new Date(localMidnightAsUtc - tzOffsetMs(now, timeZone));
}

export function hourInZone(date: Date, timeZone: string): number {
  return zonedParts(date, timeZone).hour;
}

async function branchContext(req: AuthenticatedRequest) {
  const branchId = await resolveBranchId(req.staff!, req.query.branchId);
  const branch = await prisma.branch.findUnique({ where: { id: branchId }, select: { timezone: true } });
  const timeZone = safeZone(branch?.timezone);
  return { branchId, timeZone, startOfDay: startOfBranchDay(timeZone) };
}

function parseRange(req: AuthenticatedRequest): { from?: Date; to?: Date } {
  const range: { from?: Date; to?: Date } = {};
  if (req.query.from) {
    range.from = new Date(String(req.query.from));
    if (isNaN(range.from.getTime())) throw bad('VALIDATION_ERROR', 'from must be a date.');
  }
  if (req.query.to) {
    range.to = new Date(String(req.query.to));
    if (isNaN(range.to.getTime())) throw bad('VALIDATION_ERROR', 'to must be a date.');
  }
  return range;
}

function lineRevenue(item: { unit_price_minor: number; quantity: number; modifiers_snapshot: string }) {
  let delta = 0;
  try {
    const mods = JSON.parse(item.modifiers_snapshot);
    if (Array.isArray(mods)) delta = mods.reduce((s: number, m: any) => s + (Number.isInteger(m?.price_delta_minor) ? m.price_delta_minor : 0), 0);
  } catch {}
  return (item.unit_price_minor + delta) * item.quantity;
}

const view = [authenticate, requireStaff, requirePermission('reporting:view_financial')];

// 1. Dashboard KPIs (Today's Sales, Orders Count, Avg Ticket, Voids)
reportingRouter.get('/kpis', ...view, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { branchId, startOfDay } = await branchContext(req);
    const where = { branch_id: branchId, created_at: { gte: startOfDay } };

    const byStatus = await prisma.order.groupBy({
      by: ['status'],
      where,
      _count: { _all: true },
      _sum: { total_minor: true },
    });

    const completed = byStatus.find((r) => r.status === 'COMPLETED');
    const totalSalesMinor = completed?._sum.total_minor ?? 0;
    const ordersCount = completed?._count._all ?? 0;
    const totalOrdersCount = byStatus.filter((r) => !['DRAFT', 'ABANDONED'].includes(r.status)).reduce((s, r) => s + r._count._all, 0);
    const voidedOrdersCount = byStatus.find((r) => r.status === 'VOIDED')?._count._all ?? 0;
    const voidRate = totalOrdersCount > 0 ? (voidedOrdersCount / totalOrdersCount) * 100 : 0;

    res.json({
      kpis: {
        today_sales_minor: totalSalesMinor,
        orders_count: ordersCount,
        average_ticket_minor: ordersCount > 0 ? Math.round(totalSalesMinor / ordersCount) : 0,
        void_rate_percentage: parseFloat(voidRate.toFixed(2)),
      },
    });
  } catch (err) {
    sendError(res, err, 'Failed to retrieve reporting KPIs.');
  }
});

// 1b. Today's hourly sales and order-type mix (server-side, all of today's orders)
reportingRouter.get('/hourly', ...view, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { branchId, timeZone, startOfDay } = await branchContext(req);
    const orders = await prisma.order.findMany({
      where: { branch_id: branchId, created_at: { gte: startOfDay }, status: { notIn: ['DRAFT', 'ABANDONED'] } },
      select: { created_at: true, status: true, total_minor: true, order_type: true },
    });

    const hourly = new Map<number, number>();
    const types: Record<string, number> = {};
    for (const o of orders) {
      types[o.order_type] = (types[o.order_type] ?? 0) + 1;
      if (o.status === 'COMPLETED') {
        const h = hourInZone(o.created_at, timeZone);
        hourly.set(h, (hourly.get(h) ?? 0) + o.total_minor);
      }
    }

    res.json({
      hourly: Array.from({ length: 24 }, (_, hour) => ({ hour, revenue_minor: hourly.get(hour) ?? 0 })),
      order_types: types,
      timezone: timeZone,
    });
  } catch (err) {
    sendError(res, err, 'Failed to retrieve hourly sales.');
  }
});

// 2. Daily Sales Summary & Z-Report
reportingRouter.get('/sales-summary', ...view, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { branchId, startOfDay } = await branchContext(req);
    const range = parseRange(req);
    const createdAt = { gte: range.from ?? startOfDay, ...(range.to ? { lte: range.to } : {}) };

    // Payment method breakdown: money applied (net of refunds and cash change).
    const payments = await prisma.payment.findMany({
      where: { created_at: createdAt, status: { in: ['captured', 'refunded'] }, order: { branch_id: branchId } },
      select: { method: true, amount_minor: true, status: true },
    });
    const methodBreakdown: Record<string, { count: number; sum_minor: number }> = {};
    let refundsMinor = 0;
    for (const p of payments) {
      if (!methodBreakdown[p.method]) methodBreakdown[p.method] = { count: 0, sum_minor: 0 };
      if (p.status === 'captured') methodBreakdown[p.method].count++;
      else refundsMinor += -p.amount_minor;
      methodBreakdown[p.method].sum_minor += p.amount_minor;
    }

    const orderItems = await prisma.orderItem.findMany({
      where: { order: { branch_id: branchId, status: 'COMPLETED', created_at: createdAt }, item_status: { not: 'voided' } },
      select: { quantity: true, unit_price_minor: true, modifiers_snapshot: true, menu_item: { select: { category: { select: { name: true } } } } },
    });
    const categoryBreakdown: Record<string, { count: number; revenue_minor: number }> = {};
    for (const item of orderItems) {
      const catName = item.menu_item.category.name;
      if (!categoryBreakdown[catName]) categoryBreakdown[catName] = { count: 0, revenue_minor: 0 };
      categoryBreakdown[catName].count += item.quantity;
      categoryBreakdown[catName].revenue_minor += lineRevenue(item);
    }

    const totals = await prisma.order.aggregate({
      where: { branch_id: branchId, status: 'COMPLETED', created_at: createdAt },
      _sum: { subtotal_minor: true, discount_minor: true, tax_minor: true, total_minor: true },
      _count: { _all: true },
    });
    const statusCounts = await prisma.order.groupBy({ by: ['status'], where: { branch_id: branchId, created_at: createdAt }, _count: { _all: true } });

    res.json({
      summary: {
        from: createdAt.gte,
        to: range.to ?? new Date(),
        orders_count: totals._count._all,
        subtotal_sum_minor: totals._sum.subtotal_minor ?? 0,
        discount_sum_minor: totals._sum.discount_minor ?? 0,
        tax_sum_minor: totals._sum.tax_minor ?? 0,
        total_sum_minor: totals._sum.total_minor ?? 0,
        refunds_sum_minor: refundsMinor,
        payment_methods: methodBreakdown,
        categories: categoryBreakdown,
        status_counts: Object.fromEntries(statusCounts.map((s) => [s.status, s._count._all])),
      },
    });
  } catch (err) {
    sendError(res, err, 'Failed to retrieve sales summary.');
  }
});

// Cost per unit for each ingredient name at a branch (standard cost on the branch row,
// falling back to the same-named ingredient elsewhere in the company).
async function ingredientCostsByName(branchId: string, companyId: string) {
  const rows = await prisma.ingredient.findMany({
    where: { branch: { company_id: companyId } },
    select: { name: true, branch_id: true, unit_cost_minor: true },
  });
  const costs = new Map<string, number>();
  for (const r of rows) if (r.branch_id !== branchId && r.unit_cost_minor > 0 && !costs.has(r.name)) costs.set(r.name, r.unit_cost_minor);
  for (const r of rows) if (r.branch_id === branchId && r.unit_cost_minor > 0) costs.set(r.name, r.unit_cost_minor);
  return costs;
}

// 3. COGS & Margins Report (actual sold prices, standard ingredient costs, optional ?from=&to=)
reportingRouter.get('/cogs', ...view, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branchId = await resolveBranchId(req.staff!, req.query.branchId);
    const range = parseRange(req);
    const createdAt = range.from || range.to ? { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) } : undefined;

    const items = await prisma.orderItem.findMany({
      where: { order: { branch_id: branchId, status: 'COMPLETED', ...(createdAt ? { created_at: createdAt } : {}) }, item_status: { not: 'voided' } },
      select: { menu_item_id: true, quantity: true, unit_price_minor: true, modifiers_snapshot: true, recipe_version_snapshot: true },
    });

    const menuItemIds = Array.from(new Set(items.map((i) => i.menu_item_id)));
    const menuItems = await prisma.menuItem.findMany({
      where: { id: { in: menuItemIds } },
      include: { recipes: { include: { ingredient: { select: { name: true } } } } },
    });
    const costs = await ingredientCostsByName(branchId, req.staff!.company_id);

    const unitCost = (menuItemId: string, version: number) => {
      const mi = menuItems.find((m) => m.id === menuItemId);
      if (!mi) return 0;
      return mi.recipes
        .filter((r) => r.version === version)
        .reduce((sum, r) => sum + r.qty * (costs.get(r.ingredient.name) ?? 0), 0);
    };

    const agg = new Map<string, { qty: number; revenue: number; cost: number }>();
    for (const it of items) {
      const a = agg.get(it.menu_item_id) ?? { qty: 0, revenue: 0, cost: 0 };
      a.qty += it.quantity;
      a.revenue += lineRevenue(it);
      a.cost += unitCost(it.menu_item_id, it.recipe_version_snapshot) * it.quantity;
      agg.set(it.menu_item_id, a);
    }

    const report = menuItems.map((mi) => {
      const a = agg.get(mi.id)!;
      const totalCostMinor = Math.round(a.cost);
      const grossMarginMinor = a.revenue - totalCostMinor;
      return {
        id: mi.id,
        name: mi.name,
        quantity_sold: a.qty,
        revenue_minor: a.revenue,
        total_cogs_minor: totalCostMinor,
        gross_margin_minor: grossMarginMinor,
        margin_percentage: a.revenue > 0 ? parseFloat(((grossMarginMinor / a.revenue) * 100).toFixed(2)) : 0,
      };
    });

    res.json({ cogs_report: report });
  } catch (err) {
    sendError(res, err, 'Failed to retrieve COGS report.');
  }
});

// 4. Immutable Audit Logs (Paginated). Branch managers only see actions by their branch's staff.
reportingRouter.get('/audit-logs', ...view, async (req: AuthenticatedRequest, res: Response) => {
  const limit = clampLimit(req.query.limit, 15, 100);
  const cursor = typeof req.query.cursor === 'string' && req.query.cursor ? req.query.cursor : undefined;

  try {
    const branchId = await resolveBranchId(req.staff!, req.query.branchId);
    const isOwnerView = req.staff!.role === 'admin' && !req.query.branchId;
    let where: any = {};
    if (!isOwnerView) {
      const [staffIds, terminalIds] = await Promise.all([
        prisma.staff.findMany({ where: { branch_id: branchId }, select: { id: true } }),
        prisma.terminal.findMany({ where: { branch_id: branchId }, select: { id: true } }),
      ]);
      where = { actor_id: { in: [...staffIds.map((s) => s.id), ...terminalIds.map((t) => t.id)] } };
    }

    const logs = await prisma.auditLog.findMany({
      where,
      take: limit,
      skip: cursor ? 1 : 0,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { created_at: 'desc' },
    });

    res.json({ audit_logs: logs, next_cursor: logs.length === limit ? logs[logs.length - 1].id : null });
  } catch (err) {
    sendError(res, err, 'Failed to retrieve audit logs.');
  }
});
