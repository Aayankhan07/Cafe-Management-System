import { Router, Response } from 'express';
import { prisma } from '../../shared/db';
import { authenticate, requirePermission, requireStaff, resolveBranchId, AuthenticatedRequest } from '../../shared/auth';
import { writeAuditLog } from '../../shared/audit-logger';
import { eventBus } from '../../shared/event-bus';
import { sendError, bad, conflict, notFound, requireString, requireInt, requireEnum, requireNumber } from '../../shared/http';

export const menuRouter = Router();

export const STATIONS = ['espresso', 'kitchen'] as const;

async function loadMenuItem(req: AuthenticatedRequest, id: string) {
  const item = await prisma.menuItem.findUnique({ where: { id } });
  if (!item || item.company_id !== req.staff!.company_id) throw notFound('MENU_ITEM_NOT_FOUND', 'Menu item not found.');
  return item;
}

async function loadCategory(req: AuthenticatedRequest, id: unknown) {
  const category = await prisma.menuCategory.findUnique({ where: { id: requireString(id, 'category_id') } });
  if (!category || category.company_id !== req.staff!.company_id) throw bad('VALIDATION_ERROR', 'Unknown category.');
  return category;
}

// 1. Get Menu (Categories + Items + Modifiers).
// Branch overrides (price, 86'd) for the caller's branch are applied. Recipes (with
// ingredient costs) are only returned to menu editors. 86'd items are hidden unless
// include_unavailable=true; archived items only with include_archived=true (editors).
menuRouter.get('/', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const p = req.staff!;
    const isEditor = p.permissions.includes('menu:edit') || p.permissions.includes('menu:override');
    const includeArchived = isEditor && req.query.include_archived === 'true';
    const includeUnavailable = isEditor || req.query.include_unavailable === 'true';
    const branchId = await resolveBranchId(p, req.query.branchId);

    const categories = await prisma.menuCategory.findMany({
      where: { company_id: p.company_id },
      orderBy: { sort_order: 'asc' },
      include: {
        items: {
          where: includeArchived ? undefined : { is_active: true },
          orderBy: { name: 'asc' },
          include: {
            modifiers: { include: { group: true } },
            branch_overrides: { where: { branch_id: branchId } },
            ...(isEditor ? { recipes: { include: { ingredient: { select: { id: true, name: true, unit: true, unit_cost_minor: true, branch_id: true } } } } } : {}),
          },
        },
      },
    });

    const shaped = categories.map((cat) => ({
      ...cat,
      items: cat.items
        .map((item: any) => {
          const override = item.branch_overrides[0];
          const is86d = !!override && (override.is_86d || override.is_available === false);
          const { branch_overrides, ...rest } = item;
          return {
            ...rest,
            ...(rest.recipes ? { recipes: rest.recipes.filter((r: any) => r.version === item.recipe_version) } : {}),
            company_price_minor: item.base_price_minor,
            base_price_minor: override?.price_override_minor ?? item.base_price_minor,
            price_override_minor: override?.price_override_minor ?? null,
            is_86d: is86d,
          };
        })
        .filter((item: any) => includeUnavailable || !item.is_86d),
    }));

    res.json({ categories: shaped });
  } catch (err) {
    sendError(res, err, 'Failed to fetch menu.');
  }
});

// 2. Create Menu Item
menuRouter.post('/items', authenticate, requireStaff, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const category = await loadCategory(req, req.body.category_id);
    const name = requireString(req.body.name, 'name', { max: 100 });
    const base_price_minor = requireInt(req.body.base_price_minor, 'base_price_minor', { min: 0, max: 10_000_000 });
    const station = requireEnum(req.body.station, 'station', STATIONS);

    const item = await prisma.menuItem.create({
      data: { company_id: req.staff!.company_id, category_id: category.id, name, base_price_minor, station, is_active: true },
    });

    await writeAuditLog({ actorId: req.staff!.id, action: 'menu.item.create', entityType: 'MenuItem', entityId: item.id, after: item });
    eventBus.publish('menu.updated', { menuItemId: item.id, companyId: req.staff!.company_id });
    res.json({ item });
  } catch (err) {
    sendError(res, err, 'Failed to create menu item.');
  }
});

// 3. Update Menu Item
menuRouter.put('/items/:id', authenticate, requireStaff, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await loadMenuItem(req, req.params.id);
    const data: any = {};
    if (req.body.name !== undefined) data.name = requireString(req.body.name, 'name', { max: 100 });
    if (req.body.base_price_minor !== undefined) data.base_price_minor = requireInt(req.body.base_price_minor, 'base_price_minor', { min: 0, max: 10_000_000 });
    if (req.body.station !== undefined) data.station = requireEnum(req.body.station, 'station', STATIONS);
    if (req.body.category_id !== undefined) data.category_id = (await loadCategory(req, req.body.category_id)).id;

    const item = await prisma.menuItem.update({ where: { id: existing.id }, data });
    await writeAuditLog({ actorId: req.staff!.id, action: 'menu.item.update', entityType: 'MenuItem', entityId: item.id, before: existing, after: item });
    eventBus.publish('menu.updated', { menuItemId: item.id, companyId: req.staff!.company_id });
    res.json({ item });
  } catch (err) {
    sendError(res, err, 'Failed to update menu item.');
  }
});

// 4. Soft Delete (Archive) Menu Item
menuRouter.delete('/items/:id', authenticate, requireStaff, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await loadMenuItem(req, req.params.id);
    const item = await prisma.menuItem.update({ where: { id: existing.id }, data: { is_active: false } });
    await writeAuditLog({ actorId: req.staff!.id, action: 'menu.item.archive', entityType: 'MenuItem', entityId: item.id, before: { is_active: true }, after: { is_active: false } });
    eventBus.publish('menu.updated', { menuItemId: item.id, companyId: req.staff!.company_id });
    res.json({ success: true, item });
  } catch (err) {
    sendError(res, err, 'Failed to archive menu item.');
  }
});

// 5. Restore (Unarchive) Menu Item
menuRouter.post('/items/:id/restore', authenticate, requireStaff, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await loadMenuItem(req, req.params.id);
    const item = await prisma.menuItem.update({ where: { id: existing.id }, data: { is_active: true } });
    await writeAuditLog({ actorId: req.staff!.id, action: 'menu.item.restore', entityType: 'MenuItem', entityId: item.id, before: { is_active: false }, after: { is_active: true } });
    eventBus.publish('menu.updated', { menuItemId: item.id, companyId: req.staff!.company_id });
    res.json({ success: true, item });
  } catch (err) {
    sendError(res, err, 'Failed to restore menu item.');
  }
});

// 6. Replace an item's recipe. Creates a new recipe version so orders already placed
// keep deducting with the version they were placed under.
menuRouter.put('/items/:id/recipe', authenticate, requireStaff, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const item = await loadMenuItem(req, req.params.id);
    const lines = req.body.lines;
    if (!Array.isArray(lines) || lines.length > 50) throw bad('VALIDATION_ERROR', 'lines must be an array.');

    const parsed: { ingredient_id: string; qty: number; unit: string }[] = [];
    for (const line of lines) {
      const ingredient = await prisma.ingredient.findUnique({ where: { id: String(line?.ingredient_id ?? '') }, include: { branch: { select: { company_id: true } } } });
      if (!ingredient || ingredient.branch.company_id !== req.staff!.company_id) throw bad('VALIDATION_ERROR', 'Unknown ingredient in recipe.');
      if (parsed.some((p) => p.ingredient_id === ingredient.id)) throw bad('VALIDATION_ERROR', `${ingredient.name} is listed twice.`);
      parsed.push({ ingredient_id: ingredient.id, qty: requireNumber(line.qty, 'qty', { positive: true, max: 100_000 }), unit: ingredient.unit });
    }

    const nextVersion = item.recipe_version + 1;
    const updated = await prisma.$transaction(async (tx) => {
      if (parsed.length > 0) {
        await tx.recipe.createMany({ data: parsed.map((p) => ({ ...p, menu_item_id: item.id, version: nextVersion })) });
      }
      return tx.menuItem.update({
        where: { id: item.id },
        data: { recipe_version: nextVersion },
        include: { recipes: { where: { version: nextVersion }, include: { ingredient: true } } },
      });
    });

    await writeAuditLog({ actorId: req.staff!.id, action: 'menu.recipe.update', entityType: 'MenuItem', entityId: item.id, after: { version: nextVersion, lines: parsed } });
    eventBus.publish('menu.updated', { menuItemId: item.id, companyId: req.staff!.company_id });
    res.json({ item: updated });
  } catch (err) {
    sendError(res, err, 'Failed to update recipe.');
  }
});

// 7. Categories
menuRouter.post('/categories', authenticate, requireStaff, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const name = requireString(req.body.name, 'name', { max: 80 });
    const sort_order = req.body.sort_order === undefined ? 0 : requireInt(req.body.sort_order, 'sort_order', { min: 0, max: 1000 });
    const category = await prisma.menuCategory.create({ data: { company_id: req.staff!.company_id, name, sort_order } });
    await writeAuditLog({ actorId: req.staff!.id, action: 'menu.category.create', entityType: 'MenuCategory', entityId: category.id, after: category });
    res.json({ category });
  } catch (err) {
    sendError(res, err, 'Failed to create category.');
  }
});

menuRouter.put('/categories/:id', authenticate, requireStaff, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await loadCategory(req, req.params.id);
    const data: any = {};
    if (req.body.name !== undefined) data.name = requireString(req.body.name, 'name', { max: 80 });
    if (req.body.sort_order !== undefined) data.sort_order = requireInt(req.body.sort_order, 'sort_order', { min: 0, max: 1000 });
    const category = await prisma.menuCategory.update({ where: { id: existing.id }, data });
    res.json({ category });
  } catch (err) {
    sendError(res, err, 'Failed to update category.');
  }
});

menuRouter.delete('/categories/:id', authenticate, requireStaff, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await loadCategory(req, req.params.id);
    const count = await prisma.menuItem.count({ where: { category_id: existing.id } });
    if (count > 0) throw conflict('CATEGORY_IN_USE', 'Move or archive the items in this category first.');
    await prisma.menuCategory.delete({ where: { id: existing.id } });
    await writeAuditLog({ actorId: req.staff!.id, action: 'menu.category.delete', entityType: 'MenuCategory', entityId: existing.id, before: existing });
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, 'Failed to delete category.');
  }
});

// 8. Modifier groups & modifiers
menuRouter.get('/modifier-groups', authenticate, requireStaff, async (_req: AuthenticatedRequest, res: Response) => {
  try {
    res.json({ groups: await prisma.modifierGroup.findMany({ orderBy: { name: 'asc' } }) });
  } catch (err) {
    sendError(res, err, 'Failed to list modifier groups.');
  }
});

menuRouter.post('/modifier-groups', authenticate, requireStaff, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const name = requireString(req.body.name, 'name', { max: 60 });
    const min_select = req.body.min_select === undefined ? 0 : requireInt(req.body.min_select, 'min_select', { min: 0, max: 10 });
    const max_select = req.body.max_select === undefined ? 1 : requireInt(req.body.max_select, 'max_select', { min: 1, max: 10 });
    if (min_select > max_select) throw bad('VALIDATION_ERROR', 'min_select cannot exceed max_select.');
    const group = await prisma.modifierGroup.create({ data: { name, min_select, max_select } });
    res.json({ group });
  } catch (err) {
    sendError(res, err, 'Failed to create modifier group.');
  }
});

menuRouter.post('/items/:id/modifiers', authenticate, requireStaff, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const item = await loadMenuItem(req, req.params.id);
    const group = await prisma.modifierGroup.findUnique({ where: { id: requireString(req.body.group_id, 'group_id') } });
    if (!group) throw bad('VALIDATION_ERROR', 'Unknown modifier group.');
    const name = requireString(req.body.name, 'name', { max: 60 });
    const price_delta_minor = requireInt(req.body.price_delta_minor ?? 0, 'price_delta_minor', { min: 0, max: 100_000 });
    const dup = await prisma.modifier.findFirst({ where: { menu_item_id: item.id, name } });
    if (dup) throw conflict('MODIFIER_EXISTS', 'This item already has a modifier with that name.');
    const modifier = await prisma.modifier.create({ data: { menu_item_id: item.id, group_id: group.id, name, price_delta_minor }, include: { group: true } });
    await writeAuditLog({ actorId: req.staff!.id, action: 'menu.modifier.create', entityType: 'Modifier', entityId: modifier.id, after: modifier });
    res.json({ modifier });
  } catch (err) {
    sendError(res, err, 'Failed to add modifier.');
  }
});

menuRouter.delete('/modifiers/:id', authenticate, requireStaff, requirePermission('menu:edit'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const modifier = await prisma.modifier.findUnique({ where: { id: req.params.id } });
    if (!modifier) throw notFound('NOT_FOUND', 'Modifier not found.');
    await loadMenuItem(req, modifier.menu_item_id);
    await prisma.modifier.delete({ where: { id: modifier.id } });
    await writeAuditLog({ actorId: req.staff!.id, action: 'menu.modifier.delete', entityType: 'Modifier', entityId: modifier.id, before: modifier });
    res.json({ success: true });
  } catch (err) {
    sendError(res, err, 'Failed to delete modifier.');
  }
});

// 9. Branch overrides (local price, 86'd)
menuRouter.get('/overrides', authenticate, requireStaff, requirePermission('menu:override'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const branchId = await resolveBranchId(req.staff!, req.query.branchId);
    const overrides = await prisma.menuItemBranchOverride.findMany({ where: { branch_id: branchId } });
    res.json({ overrides });
  } catch (err) {
    sendError(res, err, 'Failed to list overrides.');
  }
});

menuRouter.put('/items/:id/override', authenticate, requireStaff, requirePermission('menu:override'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const item = await loadMenuItem(req, req.params.id);
    const branchId = await resolveBranchId(req.staff!, req.body.branch_id);
    const price =
      req.body.price_override_minor === null || req.body.price_override_minor === ''
        ? null
        : req.body.price_override_minor === undefined
          ? undefined
          : requireInt(req.body.price_override_minor, 'price_override_minor', { min: 0, max: 10_000_000 });
    const is86d = req.body.is_86d === undefined ? undefined : !!req.body.is_86d;

    const before = await prisma.menuItemBranchOverride.findUnique({ where: { menu_item_id_branch_id: { menu_item_id: item.id, branch_id: branchId } } });
    const override = await prisma.menuItemBranchOverride.upsert({
      where: { menu_item_id_branch_id: { menu_item_id: item.id, branch_id: branchId } },
      create: { menu_item_id: item.id, branch_id: branchId, price_override_minor: price ?? null, is_86d: is86d ?? false, is_available: true },
      update: { ...(price !== undefined ? { price_override_minor: price } : {}), ...(is86d !== undefined ? { is_86d: is86d, is_available: true } : {}) },
    });

    await writeAuditLog({ actorId: req.staff!.id, action: 'menu.override.update', entityType: 'MenuItem', entityId: item.id, before, after: override });
    if (is86d !== undefined && is86d !== (before?.is_86d ?? false)) {
      eventBus.publish('menu.item_86d', { menuItemId: item.id, branchId, is86d, name: item.name });
    } else {
      eventBus.publish('menu.updated', { menuItemId: item.id, branchId });
    }
    res.json({ override });
  } catch (err) {
    sendError(res, err, 'Failed to update branch override.');
  }
});

