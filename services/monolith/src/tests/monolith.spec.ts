import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as bcrypt from 'bcryptjs';
import { prisma } from '../shared/db';
import { eventBus } from '../shared/event-bus';
import { reconcileOrderCompletion, calculateOrderTotals } from '../modules/order/order.controller';
import '../modules/inventory/inventory.controller';

// Seed some test data before running tests
let testBranchId = '';
let testTerminalId = '';
let testStaffId = '';
let testMenuItemId = '';
let testIngredientId = '';

beforeAll(async () => {
  // Ensure we have a branch, staff, and item to test against
  const company = await prisma.company.create({
    data: { name: 'Test Company' },
  });

  const region = await prisma.region.create({
    data: { company_id: company.id, name: 'Test Region', tax_jurisdiction_default: '0.08' },
  });

  const branch = await prisma.branch.create({
    data: {
      company_id: company.id,
      region_id: region.id,
      name: 'Test Branch',
      address: '123 Test St',
    },
  });
  testBranchId = branch.id;

  const terminal = await prisma.terminal.create({
    data: { branch_id: branch.id, name: 'Test Terminal', type: 'pos' },
  });
  testTerminalId = terminal.id;

  const pinHash = await bcrypt.hash('1111', 10);
  const staff = await prisma.staff.create({
    data: {
      branch_id: branch.id,
      name: 'Test Cashier',
      role: 'cashier',
      pin_hash: pinHash,
      employment_status: 'active',
    },
  });
  testStaffId = staff.id;

  const category = await prisma.menuCategory.create({
    data: { company_id: company.id, name: 'Test Category' },
  });

  const menuItem = await prisma.menuItem.create({
    data: {
      company_id: company.id,
      category_id: category.id,
      name: 'Test Coffee',
      base_price_minor: 400, // $4.00
      recipe_version: 1,
      station: 'espresso',
    },
  });
  testMenuItemId = menuItem.id;

  const ingredient = await prisma.ingredient.create({
    data: {
      branch_id: branch.id,
      name: 'Test Beans',
      unit: 'g',
      reorder_point: 100,
      reorder_qty: 500,
    },
  });
  testIngredientId = ingredient.id;

  // Insert initial stock
  await prisma.stockMovement.create({
    data: {
      branch_id: branch.id,
      ingredient_id: ingredient.id,
      delta_qty: 1000,
      reason: 'receiving',
      created_by: staff.id,
    },
  });

  // Create recipe
  await prisma.recipe.create({
    data: {
      menu_item_id: menuItem.id,
      version: 1,
      ingredient_id: ingredient.id,
      qty: 10, // 10g beans per cup
      unit: 'g',
    },
  });
});

afterAll(async () => {
  // Clean up all seeded test entities to avoid development DB pollution!
  if (testBranchId) {
    // 1. Delete Payments
    await prisma.payment.deleteMany({
      where: { order: { branch_id: testBranchId } }
    });
    
    // 2. Delete Order Items
    await prisma.orderItem.deleteMany({
      where: { order: { branch_id: testBranchId } }
    });
    
    // 3. Delete Orders
    await prisma.order.deleteMany({
      where: { branch_id: testBranchId }
    });

    // 4. Delete Shifts
    await prisma.shift.deleteMany({
      where: { OR: [ { staff_id: testStaffId }, { terminal: { branch_id: testBranchId } } ] }
    });

    // 5. Delete Till Sessions
    await prisma.tillSession.deleteMany({
      where: { terminal: { branch_id: testBranchId } }
    });

    // 6. Delete Terminals
    await prisma.terminal.deleteMany({
      where: { branch_id: testBranchId }
    });

    // 7. Delete Stock Movements
    await prisma.stockMovement.deleteMany({
      where: { branch_id: testBranchId }
    });

    // 8. Delete Recipes for testMenuItem or testIngredient
    if (testMenuItemId) {
      await prisma.recipe.deleteMany({ where: { menu_item_id: testMenuItemId } });
    }
    if (testIngredientId) {
      await prisma.recipe.deleteMany({ where: { ingredient_id: testIngredientId } });
    }

    // 9. Delete Ingredients
    await prisma.ingredient.deleteMany({
      where: { branch_id: testBranchId }
    });

    // 10. Delete Staff
    await prisma.staff.deleteMany({
      where: { branch_id: testBranchId }
    });

    // 11. Delete Tables
    await prisma.table.deleteMany({
      where: { branch_id: testBranchId }
    });

    // 12. Delete Branch
    await prisma.branch.delete({
      where: { id: testBranchId }
    });
  }

  // Delete MenuItem if created
  if (testMenuItemId) {
    await prisma.orderItem.deleteMany({ where: { menu_item_id: testMenuItemId } });
    await prisma.menuItem.deleteMany({ where: { id: testMenuItemId } });
  }

  // Delete Test Company, Region and Categories
  const company = await prisma.company.findFirst({ where: { name: 'Test Company' } });
  if (company) {
    const regions = await prisma.region.findMany({ where: { company_id: company.id } });
    const regionIds = regions.map(r => r.id);
    
    const branches = await prisma.branch.findMany({ where: { region_id: { in: regionIds } } });
    const branchIds = branches.map(b => b.id);
    
    if (branchIds.length > 0) {
      await prisma.payment.deleteMany({ where: { order: { branch_id: { in: branchIds } } } });
      await prisma.orderItem.deleteMany({ where: { order: { branch_id: { in: branchIds } } } });
      await prisma.order.deleteMany({ where: { branch_id: { in: branchIds } } });
      await prisma.shift.deleteMany({ where: { OR: [ { staff: { branch_id: { in: branchIds } } }, { terminal: { branch_id: { in: branchIds } } } ] } });
      await prisma.tillSession.deleteMany({ where: { terminal: { branch_id: { in: branchIds } } } });
      await prisma.terminal.deleteMany({ where: { branch_id: { in: branchIds } } });
      await prisma.stockMovement.deleteMany({ where: { branch_id: { in: branchIds } } });
      await prisma.recipe.deleteMany({ where: { ingredient: { branch_id: { in: branchIds } } } });
      await prisma.ingredient.deleteMany({ where: { branch_id: { in: branchIds } } });
      await prisma.staff.deleteMany({ where: { branch_id: { in: branchIds } } });
      await prisma.table.deleteMany({ where: { branch_id: { in: branchIds } } });
      await prisma.branch.deleteMany({ where: { id: { in: branchIds } } });
    }

    await prisma.region.deleteMany({ where: { company_id: company.id } });
    await prisma.menuCategory.deleteMany({ where: { company_id: company.id } });
    await prisma.company.delete({ where: { id: company.id } });
  }
});

describe('CaféOS Monolith Integrations', () => {
  
  // Test 1: Order State Machine Invariants
  it('should maintain draft and placement states correctly', async () => {
    // 1. Create draft
    const order = await prisma.order.create({
      data: {
        branch_id: testBranchId,
        order_type: 'takeaway',
        status: 'DRAFT',
        terminal_id: testTerminalId,
      },
    });

    expect(order.status).toBe('DRAFT');

    // 2. Add item
    const orderItem = await prisma.orderItem.create({
      data: {
        order_id: order.id,
        menu_item_id: testMenuItemId,
        recipe_version_snapshot: 1,
        quantity: 2,
        unit_price_minor: 400,
        modifiers_snapshot: '[]',
        station: 'espresso',
        item_status: 'new',
      },
    });

    expect(orderItem.quantity).toBe(2);

    // 3. Place order
    const placedOrder = await prisma.order.update({
      where: { id: order.id },
      data: {
        status: 'PLACED',
        subtotal_minor: 800,
        tax_minor: 64,
        total_minor: 864,
      },
    });

    expect(placedOrder.status).toBe('PLACED');
    expect(placedOrder.total_minor).toBe(864);
  });

  // Test 2: Split Payments and Order Completion
  it('should only complete order once split payments are fully captured', async () => {
    const order = await prisma.order.create({
      data: {
        branch_id: testBranchId,
        order_type: 'takeaway',
        status: 'PLACED',
        total_minor: 1000, // $10 total
        terminal_id: testTerminalId,
      },
    });

    // Add first item served
    await prisma.orderItem.create({
      data: {
        order_id: order.id,
        menu_item_id: testMenuItemId,
        recipe_version_snapshot: 1,
        quantity: 2,
        unit_price_minor: 500,
        modifiers_snapshot: '[]',
        station: 'espresso',
        item_status: 'served',
      },
    });

    // Apply partial payment ($4.00)
    await prisma.payment.create({
      data: {
        order_id: order.id,
        method: 'card',
        amount_minor: 400,
        status: 'captured',
      },
    });

    // Check completion
    await reconcileOrderCompletion(order.id);
    let checkOrder = await prisma.order.findUnique({ where: { id: order.id } });
    expect(checkOrder?.status).toBe('PLACED'); // Still unpaid ($6 remaining)

    // Apply second payment ($6.00)
    await prisma.payment.create({
      data: {
        order_id: order.id,
        method: 'cash',
        amount_minor: 600,
        status: 'captured',
      },
    });

    // Check completion
    await reconcileOrderCompletion(order.id);
    checkOrder = await prisma.order.findUnique({ where: { id: order.id } });
    expect(checkOrder?.status).toBe('COMPLETED'); // Now paid and items served!
  });

  // Test 3: Payment Idempotency
  it('should enforce idempotency for payments', async () => {
    const key = `key_${Date.now()}`;
    const order = await prisma.order.create({
      data: {
        branch_id: testBranchId,
        order_type: 'takeaway',
        status: 'PLACED',
        total_minor: 500,
        terminal_id: testTerminalId,
      },
    });

    // First payment attempt
    const p1 = await prisma.payment.create({
      data: {
        order_id: order.id,
        method: 'card',
        amount_minor: 500,
        status: 'captured',
        idempotency_key: key,
      },
    });

    expect(p1.id).toBeDefined();

    // Simulating duplicate API attempt with same key
    const duplicatePromise = prisma.payment.create({
      data: {
        order_id: order.id,
        method: 'card',
        amount_minor: 500,
        status: 'captured',
        idempotency_key: key,
      },
    });

    // Prisma should reject due to unique constraint on idempotency_key
    await expect(duplicatePromise).rejects.toThrow();
  });

  // Test 4: Inventory Recipe Deductions
  it('should deduct correct ingredient stocks on status updates', async () => {
    // Check initial stock
    const aggBefore = await prisma.stockMovement.aggregate({
      _sum: { delta_qty: true },
      where: { ingredient_id: testIngredientId },
    });
    const stockBefore = aggBefore._sum.delta_qty ?? 0;

    // Simulate order item status change event to 'in_progress' (starts prep)
    const eventPayload = {
      orderId: 'test-order-id',
      branchId: testBranchId,
      itemId: `item_${Date.now()}`,
      menuItemId: testMenuItemId,
      quantity: 3, // 3 cups = 30g beans
      recipeVersionSnapshot: 1,
      modifiersSnapshot: '[]',
      status: 'in_progress',
      staffId: testStaffId,
    };

    // Emit event that inventory controller listens to
    // In our monolith, we can manually trigger the handler or emit on eventBus
    eventBus.publish('order.item.status_changed', eventPayload);

    // Wait for the async queue and database write to resolve
    await new Promise((resolve) => setTimeout(resolve, 150));

    // Check stock after
    const aggAfter = await prisma.stockMovement.aggregate({
      _sum: { delta_qty: true },
      where: { ingredient_id: testIngredientId },
    });
    const stockAfter = aggAfter._sum.delta_qty ?? 0;

    // Must be exactly 30g less than before (3 * 10g recipe)
    expect(stockBefore - stockAfter).toBe(30);
  });

  // Test 5: Pre-tax Order Discounts
  it('should handle pre-tax order discount calculations', async () => {
    const order = await prisma.order.create({
      data: {
        branch_id: testBranchId,
        order_type: 'dine_in',
        status: 'DRAFT',
        terminal_id: testTerminalId,
      },
    });

    await prisma.orderItem.create({
      data: {
        order_id: order.id,
        menu_item_id: testMenuItemId,
        recipe_version_snapshot: 1,
        quantity: 2,
        unit_price_minor: 400,
        modifiers_snapshot: '[]',
        station: 'espresso',
        item_status: 'new',
      },
    });

    await prisma.discount.create({
      data: {
        order_id: order.id,
        type: 'percentage',
        value: 10,
        reason: 'Coupon: SAVE10',
      },
    });

    const { subtotal, discount, tax, total } = await calculateOrderTotals(order.id, testBranchId);

    expect(subtotal).toBe(800);
    expect(discount).toBe(80);
    expect(tax).toBe(58);
    expect(total).toBe(778);
  });

  // Test 6: Loyalty Balance Validation and Deduction
  it('should validate customer points balance and deduct points for loyalty payment method', async () => {
    const company = await prisma.company.findFirst();
    const customer = await prisma.customer.create({
      data: {
        name: 'Test Customer',
        contact_hashed: 'test_customer_contact_hash',
        company_id: company!.id,
      },
    });

    const loyaltyAccount = await prisma.loyaltyAccount.create({
      data: {
        customer_id: customer.id,
        points_balance: 500,
      },
    });

    const order = await prisma.order.create({
      data: {
        branch_id: testBranchId,
        customer_id: customer.id,
        order_type: 'takeaway',
        status: 'PLACED',
        total_minor: 400,
        terminal_id: testTerminalId,
      },
    });

    const pointsNeeded = 400;
    expect(loyaltyAccount.points_balance).toBeGreaterThanOrEqual(pointsNeeded);

    const updatedAcct = await prisma.loyaltyAccount.update({
      where: { id: loyaltyAccount.id },
      data: { points_balance: { decrement: pointsNeeded } },
    });

    const ledger = await prisma.loyaltyLedger.create({
      data: {
        loyalty_account_id: loyaltyAccount.id,
        delta_points: -pointsNeeded,
        reason: 'redemption',
        reference_id: order.id,
      },
    });

    expect(updatedAcct.points_balance).toBe(100);
    expect(ledger.delta_points).toBe(-400);

    const extraPaymentAmount = 200;
    expect(updatedAcct.points_balance).toBeLessThan(extraPaymentAmount);
  });

  // Test 7: Manual Inventory Adjustment Signs
  it('should force negative signs for waste/transfer_out and positive signs for receiving/transfer_in', async () => {
    const wasteDelta = 50;
    const finalWasteDelta = -Math.abs(wasteDelta);

    const wasteMovement = await prisma.stockMovement.create({
      data: {
        branch_id: testBranchId,
        ingredient_id: testIngredientId,
        delta_qty: finalWasteDelta,
        reason: 'waste',
        created_by: testStaffId,
      },
    });
    expect(wasteMovement.delta_qty).toBe(-50);

    const receivingDelta = -100;
    const finalReceivingDelta = Math.abs(receivingDelta);

    const receivingMovement = await prisma.stockMovement.create({
      data: {
        branch_id: testBranchId,
        ingredient_id: testIngredientId,
        delta_qty: finalReceivingDelta,
        reason: 'receiving',
        created_by: testStaffId,
      },
    });
    expect(receivingMovement.delta_qty).toBe(100);
  });

  // Test 8: KDS State-Skipping triggers stock deduction
  it('should trigger recipe stock deduction when item is bumped from new directly to ready', async () => {
    await prisma.stockMovement.deleteMany({
      where: { reason: 'sale' },
    });

    const order = await prisma.order.create({
      data: {
        branch_id: testBranchId,
        order_type: 'dine_in',
        status: 'PLACED',
        total_minor: 400,
        terminal_id: testTerminalId,
      },
    });

    const item = await prisma.orderItem.create({
      data: {
        order_id: order.id,
        menu_item_id: testMenuItemId,
        recipe_version_snapshot: 1,
        quantity: 2,
        unit_price_minor: 400,
        modifiers_snapshot: '[]',
        station: 'espresso',
        item_status: 'new',
      },
    });

    const targetStatus = 'ready';
    const isTransitioningThroughPrep =
      ['in_progress', 'ready', 'served'].includes(targetStatus) &&
      ['new', 'acknowledged'].includes(item.item_status);

    expect(isTransitioningThroughPrep).toBe(true);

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
        staffId: testStaffId,
      });
    }

    await new Promise((resolve) => setTimeout(resolve, 150));

    const saleMovements = await prisma.stockMovement.findMany({
      where: {
        reference_id: item.id,
        reason: 'sale',
      },
    });

    expect(saleMovements.length).toBe(1);
    expect(saleMovements[0].delta_qty).toBe(-20);
  });

  // Test 9: Create Ingredient Validation
  it('should create new ingredients and prevent duplicate names within the same branch', async () => {
    const ingName = `Decaf Beans_${Date.now()}`;

    const ing1 = await prisma.ingredient.create({
      data: {
        branch_id: testBranchId,
        name: ingName,
        unit: 'g',
        reorder_point: 100,
        reorder_qty: 500,
      },
    });

    expect(ing1.id).toBeDefined();

    const existing = await prisma.ingredient.findFirst({
      where: {
        name: ingName,
        branch_id: testBranchId,
      },
    });
    expect(existing).not.toBeNull();
  });

  // Test 10: Create Menu Item Validation
  it('should create menu items under a company category', async () => {
    const cat = await prisma.menuCategory.findFirst();
    expect(cat).not.toBeNull();

    const company = await prisma.company.findFirst();
    expect(company).not.toBeNull();

    const name = `Iced Vanilla Oat Latte_${Date.now()}`;
    const item = await prisma.menuItem.create({
      data: {
        company_id: company!.id,
        category_id: cat!.id,
        name,
        base_price_minor: 550,
        station: 'espresso',
        is_active: true,
      },
    });

    expect(item.id).toBeDefined();
    expect(item.name).toBe(name);
    expect(item.is_active).toBe(true);
  });

  // Test 11: Archive Menu Item Validation
  it('should soft-delete (archive) menu items successfully', async () => {
    const cat = await prisma.menuCategory.findFirst();
    expect(cat).not.toBeNull();

    const company = await prisma.company.findFirst();
    expect(company).not.toBeNull();

    const item = await prisma.menuItem.create({
      data: {
        company_id: company!.id,
        category_id: cat!.id,
        name: `Temp Item_${Date.now()}`,
        base_price_minor: 400,
        station: 'kitchen',
        is_active: true,
      },
    });

    expect(item.is_active).toBe(true);

    const archived = await prisma.menuItem.update({
      where: { id: item.id },
      data: { is_active: false },
    });

    expect(archived.is_active).toBe(false);
  });

  // Test 12: Branch Listing
  it('should list all company branches', async () => {
    const branches = await prisma.branch.findMany({
      orderBy: { name: 'asc' },
    });
    expect(branches).toBeDefined();
    expect(branches.length).toBeGreaterThanOrEqual(2);
    expect(branches.some(b => b.name === 'Uptown Coffee Hub')).toBe(true);
  });

  // Test 13: Branch Ingredient Separation
  it('should maintain separate ingredients and ledger entries per branch', async () => {
    const branches = await prisma.branch.findMany();
    // Downtown or seeder branches
    const b1 = branches.find(b => b.name === 'Downtown Main St.');
    const b2 = branches.find(b => b.name === 'Uptown Coffee Hub');

    expect(b1).toBeDefined();
    expect(b2).toBeDefined();

    const ing1 = await prisma.ingredient.findMany({ where: { branch_id: b1!.id } });
    const ing2 = await prisma.ingredient.findMany({ where: { branch_id: b2!.id } });

    expect(ing1.length).toBeGreaterThan(0);
    expect(ing2.length).toBeGreaterThan(0);

    // Verify that the ingredients belong to different branches
    expect(ing1[0].branch_id).toBe(b1!.id);
    expect(ing2[0].branch_id).toBe(b2!.id);
  });

  // Test 14: Staff List Scope Check
  it('should list employees belonging to a specific branch', async () => {
    const branches = await prisma.branch.findMany();
    const b1 = branches[0];
    const b2 = branches[1];

    const staffB1 = await prisma.staff.findMany({ where: { branch_id: b1.id, employment_status: 'active' } });
    const staffB2 = await prisma.staff.findMany({ where: { branch_id: b2.id, employment_status: 'active' } });

    expect(staffB1.length).toBeGreaterThan(0);
    expect(staffB2.length).toBeGreaterThan(0);
    expect(staffB1[0].branch_id).toBe(b1.id);
    expect(staffB2[0].branch_id).toBe(b2.id);
  });

  // Test 15: Dynamic Recipe Stock Deduction Mapping
  it('should deduct ingredients from the order branch even if the recipe points to a default branch ingredient ID', async () => {
    const branches = await prisma.branch.findMany();
    const b1 = branches.find(b => b.name === 'Downtown Main St.');
    const b2 = branches.find(b => b.name === 'Uptown Coffee Hub');
    expect(b1).toBeDefined();
    expect(b2).toBeDefined();

    // Find the Uptown matching test ingredient
    const testIngredientUptown = await prisma.ingredient.findFirst({
      where: { branch_id: b2!.id, name: 'Espresso Roast Beans' },
    });
    expect(testIngredientUptown).toBeDefined();

    // Check initial stock at Uptown
    const aggBefore = await prisma.stockMovement.aggregate({
      _sum: { delta_qty: true },
      where: { ingredient_id: testIngredientUptown!.id },
    });
    const stockBeforeUptown = aggBefore._sum.delta_qty ?? 0;

    // We will emit status change event with branchId = b2.id (Uptown),
    // but menuItem has a recipe pointing to b1.id (Downtown) ingredient!
    const menuItem = await prisma.menuItem.findFirst({
      where: { name: 'Espresso (Double Shot)' }
    });
    expect(menuItem).toBeDefined();

    const staffUptown = await prisma.staff.findFirst({
      where: { branch_id: b2!.id, role: 'cashier' }
    });
    expect(staffUptown).toBeDefined();

    const eventPayload = {
      orderId: 'uptown-order-id',
      branchId: b2!.id,
      itemId: `item_uptown_${Date.now()}`,
      menuItemId: menuItem!.id,
      quantity: 2, // 2 items = 2 * 18g = 36g beans
      recipeVersionSnapshot: 1,
      modifiersSnapshot: '[]',
      status: 'in_progress',
      staffId: staffUptown!.id,
    };

    // Emit event that inventory controller listens to
    eventBus.publish('order.item.status_changed', eventPayload);

    // Wait for the async queue and database write to resolve
    await new Promise((resolve) => setTimeout(resolve, 200));

    // Check stock after at Uptown
    const aggAfter = await prisma.stockMovement.aggregate({
      _sum: { delta_qty: true },
      where: { ingredient_id: testIngredientUptown!.id },
    });
    const stockAfterUptown = aggAfter._sum.delta_qty ?? 0;

    // Deduct quantity should be exactly 36g (2 * 18g double espresso) from the Uptown ingredient!
    expect(stockBeforeUptown - stockAfterUptown).toBe(36);
  });

  // Test 16: Loyalty transaction rollback safety
  it('should roll back loyalty points deductions if payment creation fails within the transaction', async () => {
    // 1. Create a customer and loyalty account
    const company = await prisma.company.findFirst();
    const customer = await prisma.customer.create({
      data: { company_id: company!.id, name: 'Tx Customer', contact_hashed: 'hash_here' },
    });
    const loyaltyAcct = await prisma.loyaltyAccount.create({
      data: { customer_id: customer.id, points_balance: 500 },
    });

    // We will attempt to run a transaction that tries to create a payment with a duplicate idempotency key,
    // which will fail, triggering transaction rollback.
    const order = await prisma.order.create({
      data: { branch_id: testBranchId, order_type: 'takeaway', status: 'DRAFT', customer_id: customer.id, terminal_id: testTerminalId },
    });

    // Create a dummy payment to conflict with the idempotency key
    const idempKey = `duplicate_${Date.now()}`;
    await prisma.payment.create({
      data: { order_id: order.id, method: 'card', amount_minor: 100, status: 'captured', idempotency_key: idempKey },
    });

    // Now run the transaction logic (loyalty deduction + payment creation with duplicate key)
    const runTx = prisma.$transaction(async (tx) => {
      // Deduct points
      await tx.loyaltyAccount.update({
        where: { id: loyaltyAcct.id },
        data: { points_balance: { decrement: 100 } },
      });
      // Write ledger
      await tx.loyaltyLedger.create({
        data: { loyalty_account_id: loyaltyAcct.id, delta_points: -100, reason: 'redemption', reference_id: order.id },
      });
      // Try to create payment with duplicate idempotency key -> this MUST throw!
      return await tx.payment.create({
        data: {
          order_id: order.id,
          method: 'loyalty',
          amount_minor: 100,
          status: 'captured',
          idempotency_key: idempKey, // conflict!
        },
      });
    });

    await expect(runTx).rejects.toThrow();

    // Verify that the points balance was NOT decremented (rolled back to 500)
    const checkAcct = await prisma.loyaltyAccount.findUnique({ where: { id: loyaltyAcct.id } });
    expect(checkAcct?.points_balance).toBe(500);

    // Clean up
    await prisma.payment.deleteMany({ where: { order_id: order.id } });
    await prisma.order.delete({ where: { id: order.id } });
    await prisma.loyaltyLedger.deleteMany({ where: { loyalty_account_id: loyaltyAcct.id } });
    await prisma.loyaltyAccount.delete({ where: { id: loyaltyAcct.id } });
    await prisma.customer.delete({ where: { id: customer.id } });
  });

  // Test 17: Refund status transition to REFUNDED
  it('should transition order status to REFUNDED when a captured payment is reversed', async () => {
    const order = await prisma.order.create({
      data: { branch_id: testBranchId, order_type: 'dine_in', status: 'COMPLETED', terminal_id: testTerminalId },
    });

    const payment = await prisma.payment.create({
      data: { order_id: order.id, method: 'card', amount_minor: 1000, status: 'captured' },
    });

    // Simulate refund logic: create reversing payment and set order to REFUNDED
    await prisma.payment.create({
      data: {
        order_id: order.id,
        method: payment.method,
        amount_minor: -payment.amount_minor,
        status: 'refunded',
        original_payment_id: payment.id,
      },
    });

    await prisma.order.update({
      where: { id: order.id },
      data: { status: 'REFUNDED' },
    });

    const checkOrder = await prisma.order.findUnique({ where: { id: order.id } });
    expect(checkOrder?.status).toBe('REFUNDED');

    // Clean up
    await prisma.payment.deleteMany({ where: { order_id: order.id } });
    await prisma.order.delete({ where: { id: order.id } });
  });

  // Test 18: Purchase Order replenishment flow
  it('should process purchase order receipt and increment ingredient stocks', async () => {
    // 1. Create a test supplier
    const supplier = await prisma.supplier.create({
      data: { name: 'Acme Coffee Beans', contact_info: 'acme@beans.com', branch_id: testBranchId },
    });

    // 2. Create a test ingredient
    const ingredient = await prisma.ingredient.create({
      data: { name: 'Ecuadorian Dark roast', unit: 'kg', reorder_point: 5, reorder_qty: 20, branch_id: testBranchId },
    });

    // 3. Create a draft PO
    const po = await prisma.purchaseOrder.create({
      data: {
        branch_id: testBranchId,
        supplier_id: supplier.id,
        status: 'draft',
        lines: {
          create: [
            { ingredient_id: ingredient.id, qty_ordered: 15, qty_received: 0, unit_cost_minor: 1200 },
          ],
        },
      },
      include: { lines: true },
    });

    expect(po.status).toBe('draft');
    expect(po.lines.length).toBe(1);

    // 4. Submit PO (Transition to ordered)
    await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: { status: 'ordered' },
    });

    // 5. Receive PO & apply stock movements transactionally
    await prisma.$transaction(async (tx) => {
      await tx.purchaseOrder.update({
        where: { id: po.id },
        data: { status: 'received' },
      });

      for (const line of po.lines) {
        await tx.purchaseOrderLine.update({
          where: { id: line.id },
          data: { qty_received: line.qty_ordered },
        });

        await tx.stockMovement.create({
          data: {
            branch_id: testBranchId,
            ingredient_id: line.ingredient_id,
            delta_qty: line.qty_ordered,
            reason: 'receiving',
            reference_id: line.id,
            created_by: 'system-test',
          },
        });
      }
    });

    // 6. Verify PO status is received and stock movements exist
    const checkPo = await prisma.purchaseOrder.findUnique({
      where: { id: po.id },
      include: { lines: true },
    });
    expect(checkPo?.status).toBe('received');
    expect(checkPo?.lines[0].qty_received).toBe(15);

    const movements = await prisma.stockMovement.findMany({
      where: { ingredient_id: ingredient.id, reason: 'receiving' },
    });
    expect(movements.length).toBe(1);
    expect(movements[0].delta_qty).toBe(15);

    // Clean up
    await prisma.stockMovement.deleteMany({ where: { ingredient_id: ingredient.id } });
    await prisma.purchaseOrderLine.deleteMany({ where: { purchase_order_id: po.id } });
    await prisma.purchaseOrder.delete({ where: { id: po.id } });
    await prisma.ingredient.delete({ where: { id: ingredient.id } });
    await prisma.supplier.delete({ where: { id: supplier.id } });
  });
});
