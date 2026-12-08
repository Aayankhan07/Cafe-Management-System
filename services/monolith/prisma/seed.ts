import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { secretLookup, hashContact } from '../src/shared/security';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/shared/auth';

const prisma = new PrismaClient();

const DEMO_CUSTOMER_PHONE = '555-0100';

async function main() {
  console.log('🌱 Starting database seeding...');

  // Hash PINs
  const cashierPinHash = await bcrypt.hash('1234', 10);
  const managerPinHash = await bcrypt.hash('5678', 10);
  const adminPinHash = await bcrypt.hash('9999', 10);

  // Generate Admin Dashboard Account
  const adminEmail = 'admin@cafeos.com';
  const adminPassword = 'admin123';
  const adminPasswordHash = await bcrypt.hash(adminPassword, 10);

  // Generate Manager Dashboard Account
  const managerEmail = 'bob@cafeos.com';
  const managerPassword = 'manager123';
  const managerPasswordHash = await bcrypt.hash(managerPassword, 10);

  // 1. Create Company
  const company = await prisma.company.create({
    data: {
      name: 'Green Roast Coffee Co.',
      default_currency: 'USD',
    },
  });
  console.log(`🏢 Created Company: ${company.name}`);

  // 2. Create Region
  const region = await prisma.region.create({
    data: {
      company_id: company.id,
      name: 'Northeast Region',
      tax_jurisdiction_default: '0.08', // 8% sales tax
    },
  });

  // 3. Create Branch
  const branch = await prisma.branch.create({
    data: {
      company_id: company.id,
      region_id: region.id,
      name: 'Downtown Main St.',
      address: '100 Main Street, Boston, MA 02110',
      timezone: 'America/New_York',
      currency: 'USD',
      locale: 'en-US',
    },
  });
  console.log(`📍 Created Branch: ${branch.name}`);

  // 4. Create Terminals
  const posTerminal = await prisma.terminal.create({
    data: {
      id: 'pos-terminal-01',
      branch_id: branch.id,
      name: 'POS-Terminal-01',
      type: 'pos',
    },
  });
  const kdsKitchen = await prisma.terminal.create({
    data: {
      id: 'kds-kitchen-01',
      branch_id: branch.id,
      name: 'KDS-Kitchen-01',
      type: 'kds',
    },
  });
  const kdsBar = await prisma.terminal.create({
    data: {
      id: 'kds-bar-01',
      branch_id: branch.id,
      name: 'KDS-Espresso-01',
      type: 'kds',
    },
  });
  console.log('🖥️ Created Terminals (POS, Kitchen KDS, Espresso KDS)');

  // 5. Create Staff with Hashed PINs/Passwords
  const cashierStaff = await prisma.staff.create({
    data: {
      branch_id: branch.id,
      name: 'Alice Cashier',
      role: 'cashier',
      pin_hash: cashierPinHash,
      employment_status: 'active',
    },
  });

  const managerStaff = await prisma.staff.create({
    data: {
      branch_id: branch.id,
      name: 'Bob Manager',
      role: 'manager',
      pin_hash: managerPinHash,
      email: managerEmail,
      password_hash: managerPasswordHash,
      employment_status: 'active',
    },
  });

  const adminStaff = await prisma.staff.create({
    data: {
      branch_id: branch.id,
      name: 'Charlie Admin',
      role: 'admin',
      pin_hash: adminPinHash,
      email: adminEmail,
      password_hash: adminPasswordHash,
      employment_status: 'active',
    },
  });
  console.log('👤 Created Staff accounts (Alice [1234], Bob [5678], Charlie [9999])');

  // 3b. Create Uptown Branch
  const branchUptown = await prisma.branch.create({
    data: {
      company_id: company.id,
      region_id: region.id,
      name: 'Uptown Coffee Hub',
      address: '500 Boylston Street, Boston, MA 02116',
      timezone: 'America/New_York',
      currency: 'USD',
      locale: 'en-US',
    },
  });
  console.log(`📍 Created Uptown Branch: ${branchUptown.name}`);

  // 4b. Create Uptown Terminals
  await prisma.terminal.create({
    data: {
      id: 'pos-terminal-02',
      branch_id: branchUptown.id,
      name: 'POS-Terminal-02',
      type: 'pos',
    },
  });
  await prisma.terminal.create({
    data: {
      id: 'kds-kitchen-02',
      branch_id: branchUptown.id,
      name: 'KDS-Kitchen-02',
      type: 'kds',
    },
  });
  await prisma.terminal.create({
    data: {
      id: 'kds-bar-02',
      branch_id: branchUptown.id,
      name: 'KDS-Espresso-02',
      type: 'kds',
    },
  });
  console.log('🖥️ Created Uptown Terminals (POS, Kitchen KDS, Espresso KDS)');

  // 5b. Create Uptown Staff
  await prisma.staff.create({
    data: {
      branch_id: branchUptown.id,
      name: 'Uptown Cashier',
      role: 'cashier',
      pin_hash: await bcrypt.hash('1111', 10),
      employment_status: 'active',
    },
  });
  await prisma.staff.create({
    data: {
      branch_id: branchUptown.id,
      name: 'Uptown Manager',
      role: 'manager',
      pin_hash: await bcrypt.hash('2222', 10),
      employment_status: 'active',
    },
  });
  console.log('👤 Created Uptown Staff accounts (Uptown Cashier [1111], Uptown Manager [2222])');

  // Seed default Role permissions
  for (const [name, permissions] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
    await prisma.role.upsert({
      where: { name },
      create: { name, permissions: JSON.stringify(permissions) },
      update: { permissions: JSON.stringify(permissions) },
    });
  }

  // 6. Create Menu Categories
  const catEspresso = await prisma.menuCategory.create({
    data: { company_id: company.id, name: 'Espresso Drinks', sort_order: 1 },
  });
  const catBrewed = await prisma.menuCategory.create({
    data: { company_id: company.id, name: 'Brewed Coffee', sort_order: 2 },
  });
  const catTea = await prisma.menuCategory.create({
    data: { company_id: company.id, name: 'Hot & Iced Teas', sort_order: 3 },
  });
  const catPastry = await prisma.menuCategory.create({
    data: { company_id: company.id, name: 'Fresh Pastries', sort_order: 4 },
  });
  const catSandwich = await prisma.menuCategory.create({
    data: { company_id: company.id, name: 'Sandwiches', sort_order: 5 },
  });
  const catCold = await prisma.menuCategory.create({
    data: { company_id: company.id, name: 'Cold Drinks', sort_order: 6 },
  });
  console.log('📋 Created Menu Categories');

  // 7. Create Menu Items
  // Prices in minor units (cents)
  const itemEspresso = await prisma.menuItem.create({
    data: { company_id: company.id, category_id: catEspresso.id, name: 'Espresso (Double Shot)', base_price_minor: 300, station: 'espresso' },
  });
  const itemCappuccino = await prisma.menuItem.create({
    data: { company_id: company.id, category_id: catEspresso.id, name: 'Cappuccino', base_price_minor: 450, station: 'espresso' },
  });
  const itemLatte = await prisma.menuItem.create({
    data: { company_id: company.id, category_id: catEspresso.id, name: 'Caffè Latte', base_price_minor: 475, station: 'espresso' },
  });
  const itemHouseDrip = await prisma.menuItem.create({
    data: { company_id: company.id, category_id: catBrewed.id, name: 'House Drip Coffee', base_price_minor: 250, station: 'espresso' },
  });
  const itemMatcha = await prisma.menuItem.create({
    data: { company_id: company.id, category_id: catTea.id, name: 'Matcha Latte', base_price_minor: 500, station: 'espresso' },
  });
  const itemCroissant = await prisma.menuItem.create({
    data: { company_id: company.id, category_id: catPastry.id, name: 'Chocolate Croissant', base_price_minor: 375, station: 'kitchen' },
  });
  const itemMuffin = await prisma.menuItem.create({
    data: { company_id: company.id, category_id: catPastry.id, name: 'Blueberry Muffin', base_price_minor: 325, station: 'kitchen' },
  });
  const itemPanini = await prisma.menuItem.create({
    data: { company_id: company.id, category_id: catSandwich.id, name: 'Turkey Pesto Panini', base_price_minor: 850, station: 'kitchen' },
  });
  const itemColdBrew = await prisma.menuItem.create({
    data: { company_id: company.id, category_id: catCold.id, name: 'Cold Brew', base_price_minor: 420, station: 'espresso' },
  });
  console.log('☕ Created Menu Items');

  // 8. Create Modifier Groups and Modifiers
  const sizeGroup = await prisma.modifierGroup.create({
    data: { name: 'Size', min_select: 1, max_select: 1 },
  });
  const modifierSmall = await prisma.modifier.create({
    data: { menu_item_id: itemLatte.id, name: 'Small', price_delta_minor: 0, group_id: sizeGroup.id },
  });
  const modifierMedium = await prisma.modifier.create({
    data: { menu_item_id: itemLatte.id, name: 'Medium', price_delta_minor: 50, group_id: sizeGroup.id },
  });
  const modifierLarge = await prisma.modifier.create({
    data: { menu_item_id: itemLatte.id, name: 'Large', price_delta_minor: 100, group_id: sizeGroup.id },
  });

  // Link Size Group to Cappuccino and Cold Brew too
  await prisma.modifier.createMany({
    data: [
      { menu_item_id: itemCappuccino.id, name: 'Small', price_delta_minor: 0, group_id: sizeGroup.id },
      { menu_item_id: itemCappuccino.id, name: 'Medium', price_delta_minor: 50, group_id: sizeGroup.id },
      { menu_item_id: itemCappuccino.id, name: 'Large', price_delta_minor: 100, group_id: sizeGroup.id },
      { menu_item_id: itemColdBrew.id, name: 'Medium', price_delta_minor: 0, group_id: sizeGroup.id },
      { menu_item_id: itemColdBrew.id, name: 'Large', price_delta_minor: 75, group_id: sizeGroup.id },
    ]
  });

  const milkGroup = await prisma.modifierGroup.create({
    data: { name: 'Milk Option', min_select: 0, max_select: 1 },
  });
  await prisma.modifier.createMany({
    data: [
      { menu_item_id: itemLatte.id, name: 'Oat Milk', price_delta_minor: 75, group_id: milkGroup.id },
      { menu_item_id: itemLatte.id, name: 'Almond Milk', price_delta_minor: 75, group_id: milkGroup.id },
      { menu_item_id: itemCappuccino.id, name: 'Oat Milk', price_delta_minor: 75, group_id: milkGroup.id },
      { menu_item_id: itemCappuccino.id, name: 'Almond Milk', price_delta_minor: 75, group_id: milkGroup.id },
      { menu_item_id: itemMatcha.id, name: 'Oat Milk', price_delta_minor: 75, group_id: milkGroup.id },
    ]
  });
  console.log('🥛 Created Modifiers & Groups (Size, Milk options)');

  // 9. Create Ingredients (Stock levels)
  const ingEspressoBeans = await prisma.ingredient.create({
    data: { branch_id: branch.id, name: 'Espresso Roast Beans', unit: 'g', reorder_point: 3000, reorder_qty: 10000 },
  });
  const ingCoffeeBeans = await prisma.ingredient.create({
    data: { branch_id: branch.id, name: 'Drip Coffee Beans', unit: 'g', reorder_point: 2000, reorder_qty: 5000 },
  });
  const ingWholeMilk = await prisma.ingredient.create({
    data: { branch_id: branch.id, name: 'Whole Milk', unit: 'ml', reorder_point: 5000, reorder_qty: 10000 },
  });
  const ingOatMilk = await prisma.ingredient.create({
    data: { branch_id: branch.id, name: 'Oat Milk', unit: 'ml', reorder_point: 3000, reorder_qty: 8000 },
  });
  const ingMatcha = await prisma.ingredient.create({
    data: { branch_id: branch.id, name: 'Uji Matcha Powder', unit: 'g', reorder_point: 200, reorder_qty: 500 },
  });
  const ingCroissant = await prisma.ingredient.create({
    data: { branch_id: branch.id, name: 'Frozen Chocolate Croissants', unit: 'pcs', reorder_point: 10, reorder_qty: 30 },
  });
  const ingMuffin = await prisma.ingredient.create({
    data: { branch_id: branch.id, name: 'Frozen Blueberry Muffins', unit: 'pcs', reorder_point: 10, reorder_qty: 30 },
  });
  const ingTurkey = await prisma.ingredient.create({
    data: { branch_id: branch.id, name: 'Turkey Breast Slices', unit: 'pcs', reorder_point: 15, reorder_qty: 50 },
  });
  const ingBread = await prisma.ingredient.create({
    data: { branch_id: branch.id, name: 'Panini Bread Loaves', unit: 'pcs', reorder_point: 10, reorder_qty: 30 },
  });
  console.log('📦 Created Ingredients');

  // Seed Initial Stock Movements (Receiving)
  const initialMovements = [
    { ingId: ingEspressoBeans.id, qty: 15000 },
    { ingId: ingCoffeeBeans.id, qty: 10000 },
    { ingId: ingWholeMilk.id, qty: 25000 },
    { ingId: ingOatMilk.id, qty: 18000 },
    { ingId: ingMatcha.id, qty: 1000 },
    { ingId: ingCroissant.id, qty: 50 },
    { ingId: ingMuffin.id, qty: 40 },
    { ingId: ingTurkey.id, qty: 100 },
    { ingId: ingBread.id, qty: 50 },
  ];

  for (const m of initialMovements) {
    await prisma.stockMovement.create({
      data: {
        branch_id: branch.id,
        ingredient_id: m.ingId,
        delta_qty: m.qty,
        reason: 'receiving',
        created_by: adminStaff.id,
      },
    });
  }
  console.log('📥 Seeded Initial Stock Movement Ledgers');

  // 9b. Create Ingredients for Uptown Branch
  const ingEspressoBeansUptown = await prisma.ingredient.create({
    data: { branch_id: branchUptown.id, name: 'Espresso Roast Beans', unit: 'g', reorder_point: 3000, reorder_qty: 10000 },
  });
  const ingCoffeeBeansUptown = await prisma.ingredient.create({
    data: { branch_id: branchUptown.id, name: 'Drip Coffee Beans', unit: 'g', reorder_point: 2000, reorder_qty: 5000 },
  });
  const ingWholeMilkUptown = await prisma.ingredient.create({
    data: { branch_id: branchUptown.id, name: 'Whole Milk', unit: 'ml', reorder_point: 5000, reorder_qty: 10000 },
  });
  const ingOatMilkUptown = await prisma.ingredient.create({
    data: { branch_id: branchUptown.id, name: 'Oat Milk', unit: 'ml', reorder_point: 3000, reorder_qty: 8000 },
  });
  const ingMatchaUptown = await prisma.ingredient.create({
    data: { branch_id: branchUptown.id, name: 'Uji Matcha Powder', unit: 'g', reorder_point: 200, reorder_qty: 500 },
  });
  const ingCroissantUptown = await prisma.ingredient.create({
    data: { branch_id: branchUptown.id, name: 'Frozen Chocolate Croissants', unit: 'pcs', reorder_point: 10, reorder_qty: 30 },
  });
  const ingMuffinUptown = await prisma.ingredient.create({
    data: { branch_id: branchUptown.id, name: 'Frozen Blueberry Muffins', unit: 'pcs', reorder_point: 10, reorder_qty: 30 },
  });
  const ingTurkeyUptown = await prisma.ingredient.create({
    data: { branch_id: branchUptown.id, name: 'Turkey Breast Slices', unit: 'pcs', reorder_point: 15, reorder_qty: 50 },
  });
  const ingBreadUptown = await prisma.ingredient.create({
    data: { branch_id: branchUptown.id, name: 'Panini Bread Loaves', unit: 'pcs', reorder_point: 10, reorder_qty: 30 },
  });

  const initialMovementsUptown = [
    { ingId: ingEspressoBeansUptown.id, qty: 12000 },
    { ingId: ingCoffeeBeansUptown.id, qty: 8000 },
    { ingId: ingWholeMilkUptown.id, qty: 20000 },
    { ingId: ingOatMilkUptown.id, qty: 15000 },
    { ingId: ingMatchaUptown.id, qty: 800 },
    { ingId: ingCroissantUptown.id, qty: 40 },
    { ingId: ingMuffinUptown.id, qty: 35 },
    { ingId: ingTurkeyUptown.id, qty: 80 },
    { ingId: ingBreadUptown.id, qty: 45 },
  ];

  for (const m of initialMovementsUptown) {
    await prisma.stockMovement.create({
      data: {
        branch_id: branchUptown.id,
        ingredient_id: m.ingId,
        delta_qty: m.qty,
        reason: 'receiving',
        created_by: adminStaff.id,
      },
    });
  }
  console.log('📥 Seeded Uptown Initial Stock Movement Ledgers');

  // 10. Create Recipes (BOM)
  // Espresso Double Shot Recipe
  await prisma.recipe.create({
    data: { menu_item_id: itemEspresso.id, version: 1, ingredient_id: ingEspressoBeans.id, qty: 18, unit: 'g' },
  });

  // Cappuccino Recipe
  await prisma.recipe.create({
    data: { menu_item_id: itemCappuccino.id, version: 1, ingredient_id: ingEspressoBeans.id, qty: 18, unit: 'g' },
  });
  await prisma.recipe.create({
    data: { menu_item_id: itemCappuccino.id, version: 1, ingredient_id: ingWholeMilk.id, qty: 150, unit: 'ml' },
  });

  // Latte Recipe
  await prisma.recipe.create({
    data: { menu_item_id: itemLatte.id, version: 1, ingredient_id: ingEspressoBeans.id, qty: 18, unit: 'g' },
  });
  await prisma.recipe.create({
    data: { menu_item_id: itemLatte.id, version: 1, ingredient_id: ingWholeMilk.id, qty: 200, unit: 'ml' },
  });

  // House Drip Recipe
  await prisma.recipe.create({
    data: { menu_item_id: itemHouseDrip.id, version: 1, ingredient_id: ingCoffeeBeans.id, qty: 15, unit: 'g' },
  });

  // Matcha Recipe
  await prisma.recipe.create({
    data: { menu_item_id: itemMatcha.id, version: 1, ingredient_id: ingMatcha.id, qty: 6, unit: 'g' },
  });
  await prisma.recipe.create({
    data: { menu_item_id: itemMatcha.id, version: 1, ingredient_id: ingWholeMilk.id, qty: 200, unit: 'ml' },
  });

  // Pastry Recipes (1 to 1)
  await prisma.recipe.create({
    data: { menu_item_id: itemCroissant.id, version: 1, ingredient_id: ingCroissant.id, qty: 1, unit: 'pcs' },
  });
  await prisma.recipe.create({
    data: { menu_item_id: itemMuffin.id, version: 1, ingredient_id: ingMuffin.id, qty: 1, unit: 'pcs' },
  });

  // Panini Recipe
  await prisma.recipe.create({
    data: { menu_item_id: itemPanini.id, version: 1, ingredient_id: ingTurkey.id, qty: 3, unit: 'pcs' },
  });
  await prisma.recipe.create({
    data: { menu_item_id: itemPanini.id, version: 1, ingredient_id: ingBread.id, qty: 1, unit: 'pcs' },
  });

  // Cold Brew Recipe
  await prisma.recipe.create({
    data: { menu_item_id: itemColdBrew.id, version: 1, ingredient_id: ingCoffeeBeans.id, qty: 25, unit: 'g' },
  });
  console.log('📖 Seeded Recipe BOM mappings (Bill of Materials)');

  // 11. Create Tables
  const t1 = await prisma.table.create({
    data: { branch_id: branch.id, section_id: 'Main Room', label: 'Table 1', seats: 2, status: 'free' },
  });
  const t2 = await prisma.table.create({
    data: { branch_id: branch.id, section_id: 'Main Room', label: 'Table 2', seats: 4, status: 'free' },
  });
  const t3 = await prisma.table.create({
    data: { branch_id: branch.id, section_id: 'Patio', label: 'Table 11', seats: 2, status: 'free' },
  });
  const t4 = await prisma.table.create({
    data: { branch_id: branch.id, section_id: 'Patio', label: 'Table 12', seats: 6, status: 'free' },
  });
  console.log('🪑 Seeded Tables (Main Room & Patio)');

  // 12. Create a Customer and Loyalty Account
  const customer = await prisma.customer.create({
    data: {
      company_id: company.id,
      name: 'John Doe',
      contact_hashed: hashContact(DEMO_CUSTOMER_PHONE),
      allergens_notes: 'Nut allergy',
    },
  });

  const loyaltyAccount = await prisma.loyaltyAccount.create({
    data: {
      customer_id: customer.id,
      points_balance: 120,
      tier: 'silver',
    },
  });

  await prisma.loyaltyLedger.create({
    data: {
      loyalty_account_id: loyaltyAccount.id,
      delta_points: 120,
      reason: 'sign_up_bonus',
    },
  });
  console.log(`💳 Created Customer ${customer.name} with Loyalty Account`);

  // 13. Create Historical Orders
  // Order 1: 2 Cappuccinos, Dine-In Table 1
  const order1 = await prisma.order.create({
    data: {
      branch_id: branch.id,
      table_id: t1.id,
      order_type: 'dine_in',
      status: 'COMPLETED',
      subtotal_minor: 900,
      tax_minor: 72,
      total_minor: 972,
      created_at: new Date(Date.now() - 3600000 * 2), // 2 hours ago
      completed_at: new Date(Date.now() - 3600000 * 1.8),
      terminal_id: posTerminal.id,
    },
  });

  await prisma.orderItem.createMany({
    data: [
      {
        order_id: order1.id,
        menu_item_id: itemCappuccino.id,
        recipe_version_snapshot: 1,
        quantity: 2,
        unit_price_minor: 450,
        modifiers_snapshot: JSON.stringify([{ name: 'Small', price_delta_minor: 0 }]),
        station: 'espresso',
        item_status: 'served',
      },
    ],
  });

  await prisma.payment.create({
    data: {
      order_id: order1.id,
      method: 'card',
      amount_minor: 972,
      status: 'captured',
      gateway_ref: 'ch_fake_111',
      idempotency_key: 'idemp_key_hist_1',
    },
  });

  // Deduct inventory for historical order 1
  await prisma.stockMovement.createMany({
    data: [
      { branch_id: branch.id, ingredient_id: ingEspressoBeans.id, delta_qty: -36, reason: 'sale', reference_id: order1.id, created_by: cashierStaff.id },
      { branch_id: branch.id, ingredient_id: ingWholeMilk.id, delta_qty: -300, reason: 'sale', reference_id: order1.id, created_by: cashierStaff.id },
    ],
  });

  // Order 2: Turkey Panini + Latte (Oat Milk), Takeaway
  const order2 = await prisma.order.create({
    data: {
      branch_id: branch.id,
      order_type: 'takeaway',
      status: 'COMPLETED',
      subtotal_minor: 1400,
      tax_minor: 112,
      total_minor: 1512,
      created_at: new Date(Date.now() - 3600000 * 5), // 5 hours ago
      completed_at: new Date(Date.now() - 3600000 * 4.8),
      terminal_id: posTerminal.id,
    },
  });

  await prisma.orderItem.createMany({
    data: [
      {
        order_id: order2.id,
        menu_item_id: itemPanini.id,
        recipe_version_snapshot: 1,
        quantity: 1,
        unit_price_minor: 850,
        modifiers_snapshot: JSON.stringify([]),
        station: 'kitchen',
        item_status: 'served',
      },
      {
        order_id: order2.id,
        menu_item_id: itemLatte.id,
        recipe_version_snapshot: 1,
        quantity: 1,
        unit_price_minor: 550, // 475 base + 75 oat milk
        modifiers_snapshot: JSON.stringify([{ name: 'Oat Milk', price_delta_minor: 75 }]),
        station: 'espresso',
        item_status: 'served',
      },
    ],
  });

  await prisma.payment.create({
    data: {
      order_id: order2.id,
      method: 'cash',
      amount_minor: 1512,
      status: 'captured',
      idempotency_key: 'idemp_key_hist_2',
    },
  });

  // Deduct inventory for historical order 2
  await prisma.stockMovement.createMany({
    data: [
      { branch_id: branch.id, ingredient_id: ingTurkey.id, delta_qty: -3, reason: 'sale', reference_id: order2.id, created_by: cashierStaff.id },
      { branch_id: branch.id, ingredient_id: ingBread.id, delta_qty: -1, reason: 'sale', reference_id: order2.id, created_by: cashierStaff.id },
      { branch_id: branch.id, ingredient_id: ingEspressoBeans.id, delta_qty: -18, reason: 'sale', reference_id: order2.id, created_by: cashierStaff.id },
      { branch_id: branch.id, ingredient_id: ingOatMilk.id, delta_qty: -200, reason: 'sale', reference_id: order2.id, created_by: cashierStaff.id },
    ],
  });
  console.log('📈 Seeded Historical Sales & Deductions');

  // PIN lookups (fast, unique PIN login)
  const pinsByName: Record<string, string> = {
    'Alice Cashier': '1234',
    'Bob Manager': '5678',
    'Charlie Admin': '9999',
    'Uptown Cashier': '1111',
    'Uptown Manager': '2222',
  };
  for (const [name, pin] of Object.entries(pinsByName)) {
    await prisma.staff.updateMany({ where: { name }, data: { pin_lookup: secretLookup(pin) } });
  }

  // KDS device key (dev). The KDS app sends it in the x-device-key header.
  const kdsDeviceKey = process.env.SEED_KDS_DEVICE_KEY || 'dev-kds-device-key';
  await prisma.terminal.update({ where: { id: 'kds-kitchen-01' }, data: { device_key_lookup: secretLookup(`device:${kdsDeviceKey}`) } });

  // Standard ingredient costs (minor units per stock unit), editable in the dashboard.
  const unitCosts: Record<string, number> = {
    'Espresso Roast Beans': 2,
    'Drip Coffee Beans': 2,
    'Whole Milk': 0.2,
    'Oat Milk': 0.2,
    'Uji Matcha Powder': 10,
    'Frozen Chocolate Croissants': 100,
    'Frozen Blueberry Muffins': 80,
    'Turkey Breast Slices': 50,
    'Panini Bread Loaves': 60,
  };
  for (const [name, unit_cost_minor] of Object.entries(unitCosts)) {
    await prisma.ingredient.updateMany({ where: { name }, data: { unit_cost_minor } });
  }

  console.log('\n======================================================');
  console.log('🎉 Seeding successfully completed!');
  console.log(`🔑 Admin Dashboard Account:`);
  console.log(`📧 Email:    ${adminEmail}`);
  console.log(`🔒 Password: ${adminPassword}`);
  console.log(`\n🔑 Manager Dashboard Account:`);
  console.log(`📧 Email:    ${managerEmail}`);
  console.log(`🔒 Password: ${managerPassword}`);
  console.log(`\nKDS device key: ${kdsDeviceKey}`);
  console.log(`Demo loyalty customer phone: ${DEMO_CUSTOMER_PHONE}`);
  console.log('======================================================\n');
}

main()
  .catch((e) => {
    console.error('❌ Error during seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
