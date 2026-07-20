import { Router, Response } from 'express';
import { prisma } from '../../shared/db';
import { authenticate, requirePermission, AuthenticatedRequest } from '../../shared/auth';

export const reportingRouter = Router();

// 1. Dashboard KPIs (Today's Sales, Orders Count, Avg Ticket, Voids)
reportingRouter.get('/kpis', authenticate, requirePermission('reporting:view_financial'), async (req: AuthenticatedRequest, res: Response) => {
  let branchId = req.staff!.branch_id;
  if (req.staff!.role === 'admin' && req.query.branchId) {
    branchId = req.query.branchId as string;
  }
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  try {
    // 1. Sales minor unit sum
    const completedOrders = await prisma.order.findMany({
      where: {
        branch_id: branchId,
        status: 'COMPLETED',
        created_at: { gte: startOfDay },
      },
    });

    const totalSalesMinor = completedOrders.reduce((sum, o) => sum + o.total_minor, 0);
    const ordersCount = completedOrders.length;
    const avgTicketMinor = ordersCount > 0 ? Math.round(totalSalesMinor / ordersCount) : 0;

    // 2. Void rate
    const totalOrdersCount = await prisma.order.count({
      where: {
        branch_id: branchId,
        created_at: { gte: startOfDay },
      },
    });

    const voidedOrdersCount = await prisma.order.count({
      where: {
        branch_id: branchId,
        status: 'VOIDED',
        created_at: { gte: startOfDay },
      },
    });

    const voidRate = totalOrdersCount > 0 ? (voidedOrdersCount / totalOrdersCount) * 100 : 0;

    res.json({
      kpis: {
        today_sales_minor: totalSalesMinor,
        orders_count: ordersCount,
        average_ticket_minor: avgTicketMinor,
        void_rate_percentage: parseFloat(voidRate.toFixed(2)),
      },
    });
  } catch (err) {
    console.error('KPIs retrieval error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to retrieve reporting KPIs.' },
    });
  }
});

// 2. Daily Sales Summary & Z-Report
reportingRouter.get('/sales-summary', authenticate, requirePermission('reporting:view_financial'), async (req: AuthenticatedRequest, res: Response) => {
  let branchId = req.staff!.branch_id;
  if (req.staff!.role === 'admin' && req.query.branchId) {
    branchId = req.query.branchId as string;
  }
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  try {
    // Payment Method Breakdown
    const payments = await prisma.payment.findMany({
      where: {
        order: {
          branch_id: branchId,
          created_at: { gte: startOfDay },
        },
        status: 'captured',
      },
    });

    const methodBreakdown: Record<string, { count: number; sum_minor: number }> = {};
    for (const p of payments) {
      if (!methodBreakdown[p.method]) {
        methodBreakdown[p.method] = { count: 0, sum_minor: 0 };
      }
      methodBreakdown[p.method].count++;
      methodBreakdown[p.method].sum_minor += p.amount_minor;
    }

    // Category Sales Breakdown
    const orderItems = await prisma.orderItem.findMany({
      where: {
        order: {
          branch_id: branchId,
          status: 'COMPLETED',
          created_at: { gte: startOfDay },
        },
        item_status: { not: 'voided' },
      },
      include: {
        menu_item: {
          include: { category: true },
        },
      },
    });

    const categoryBreakdown: Record<string, { count: number; revenue_minor: number }> = {};
    for (const item of orderItems) {
      const catName = item.menu_item.category.name;
      if (!categoryBreakdown[catName]) {
        categoryBreakdown[catName] = { count: 0, revenue_minor: 0 };
      }
      categoryBreakdown[catName].count += item.quantity;
      categoryBreakdown[catName].revenue_minor += item.unit_price_minor * item.quantity;
    }

    // Tax summary
    const completedOrders = await prisma.order.findMany({
      where: {
        branch_id: branchId,
        status: 'COMPLETED',
        created_at: { gte: startOfDay },
      },
    });

    const subtotalSum = completedOrders.reduce((sum, o) => sum + o.subtotal_minor, 0);
    const taxSum = completedOrders.reduce((sum, o) => sum + o.tax_minor, 0);
    const totalSum = completedOrders.reduce((sum, o) => sum + o.total_minor, 0);

    res.json({
      summary: {
        subtotal_sum_minor: subtotalSum,
        tax_sum_minor: taxSum,
        total_sum_minor: totalSum,
        payment_methods: methodBreakdown,
        categories: categoryBreakdown,
      },
    });
  } catch (err) {
    console.error('Sales summary retrieval error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to retrieve sales summary.' },
    });
  }
});

// 3. COGS & Margins Report
reportingRouter.get('/cogs', authenticate, requirePermission('reporting:view_financial'), async (req: AuthenticatedRequest, res: Response) => {
  let branchId = req.staff!.branch_id;
  if (req.staff!.role === 'admin' && req.query.branchId) {
    branchId = req.query.branchId as string;
  }

  try {
    // 1. Get menu items sold
    const itemsSold = await prisma.orderItem.groupBy({
      by: ['menu_item_id'],
      _sum: { quantity: true },
      where: {
        order: {
          branch_id: branchId,
          status: 'COMPLETED',
        },
        item_status: { not: 'voided' },
      },
    });

    const report = [];

    for (const item of itemsSold) {
      const menuItem = await prisma.menuItem.findUnique({
        where: { id: item.menu_item_id },
        include: {
          recipes: {
            include: { ingredient: true },
          },
        },
      });

      if (!menuItem) continue;

      const quantitySold = item._sum.quantity ?? 0;
      const revenueMinor = menuItem.base_price_minor * quantitySold;

      // Calculate unit cost from recipe ingredients
      // For demo, we mock unit cost of ingredients since PO lines are relational
      // Let's assume cost is unit_cost_minor in purchase lines or default to a reasonable value:
      // Coffee Beans: $0.02 / g, Milk: $0.002 / ml, Match powder: $0.10 / g, etc.
      let itemUnitCostMinor = 0;
      for (const recipeLine of menuItem.recipes) {
        let ingUnitCostMinor = 1; // Default 1 cent per unit
        if (recipeLine.ingredient.name.includes('Beans')) ingUnitCostMinor = 2; // 2 cents per gram
        if (recipeLine.ingredient.name.includes('Milk')) ingUnitCostMinor = 0.2; // 0.2 cents per ml
        if (recipeLine.ingredient.name.includes('Matcha')) ingUnitCostMinor = 10; // 10 cents per gram
        if (recipeLine.ingredient.name.includes('Croissant')) ingUnitCostMinor = 100; // $1 per pc
        if (recipeLine.ingredient.name.includes('Muffin')) ingUnitCostMinor = 80; // $0.80 per pc
        if (recipeLine.ingredient.name.includes('Turkey')) ingUnitCostMinor = 50; // $0.50 per slice
        if (recipeLine.ingredient.name.includes('Bread')) ingUnitCostMinor = 60; // $0.60 per loaf

        itemUnitCostMinor += Math.round(recipeLine.qty * ingUnitCostMinor);
      }

      const totalCostMinor = itemUnitCostMinor * quantitySold;
      const grossMarginMinor = revenueMinor - totalCostMinor;
      const marginPercentage = revenueMinor > 0 ? (grossMarginMinor / revenueMinor) * 100 : 0;

      report.push({
        id: menuItem.id,
        name: menuItem.name,
        quantity_sold: quantitySold,
        revenue_minor: revenueMinor,
        total_cogs_minor: totalCostMinor,
        gross_margin_minor: grossMarginMinor,
        margin_percentage: parseFloat(marginPercentage.toFixed(2)),
      });
    }

    res.json({ cogs_report: report });
  } catch (err) {
    console.error('COGS retrieval error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to retrieve COGS report.' },
    });
  }
});

// 4. Immutable Audit Logs (Paginated)
reportingRouter.get('/audit-logs', authenticate, requirePermission('reporting:view_financial'), async (req: AuthenticatedRequest, res: Response) => {
  const limit = parseInt(req.query.limit as string) || 15;
  const cursor = req.query.cursor as string;

  try {
    const logs = await prisma.auditLog.findMany({
      take: limit,
      skip: cursor ? 1 : 0,
      cursor: cursor ? { id: cursor } : undefined,
      orderBy: { created_at: 'desc' },
    });

    const nextCursor = logs.length === limit ? logs[logs.length - 1].id : null;

    res.json({
      audit_logs: logs,
      next_cursor: nextCursor,
    });
  } catch (err) {
    console.error('Audit logs retrieval error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to retrieve audit logs.' },
    });
  }
});
