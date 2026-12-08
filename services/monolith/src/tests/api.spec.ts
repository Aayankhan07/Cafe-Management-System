import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as bcrypt from 'bcryptjs';
import { prisma } from '../shared/db';
import { createApp } from '../app';
import { ensureDefaultRoles, generateToken } from '../shared/auth';
import { secretLookup, hashContact } from '../shared/security';
import { getIngredientStock } from '../modules/inventory/stock.service';

// HTTP-level tests for the security and correctness fixes from the audit.

let server: http.Server;
let base = '';
const ids: Record<string, string> = {};
const tokens: Record<string, string> = {};
const DEVICE_KEY = 'test-device-key-123';

async function api(method: string, path: string, opts: { token?: string; body?: any; headers?: Record<string, string> } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.headers ?? {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

async function makeStaff(name: string, role: string, pin: string, branchId: string) {
  const s = await prisma.staff.create({
    data: { name, role, pin_hash: await bcrypt.hash(pin, 4), pin_lookup: secretLookup(pin), branch_id: branchId, employment_status: 'active' },
  });
  tokens[name] = generateToken({ id: s.id, email: '', role });
  ids[name] = s.id;
  return s;
}

beforeAll(async () => {
  await ensureDefaultRoles();
  const company = await prisma.company.create({ data: { name: 'API Co' } });
  const region = await prisma.region.create({ data: { company_id: company.id, name: 'R', tax_jurisdiction_default: '0.10' } });
  const a = await prisma.branch.create({ data: { company_id: company.id, region_id: region.id, name: 'A', address: '1 A St', timezone: 'America/New_York' } });
  const b = await prisma.branch.create({ data: { company_id: company.id, region_id: region.id, name: 'B', address: '1 B St' } });
  ids.company = company.id;
  ids.branchA = a.id;
  ids.branchB = b.id;
  ids.posA = (await prisma.terminal.create({ data: { branch_id: a.id, name: 'POS A', type: 'pos' } })).id;
  ids.posB = (await prisma.terminal.create({ data: { branch_id: b.id, name: 'POS B', type: 'pos' } })).id;
  await prisma.terminal.create({ data: { branch_id: a.id, name: 'KDS A', type: 'kds', device_key_lookup: secretLookup(`device:${DEVICE_KEY}`) } });

  await makeStaff('cashierA', 'cashier', '4101', a.id);
  await makeStaff('managerA', 'manager', '4102', a.id);
  await makeStaff('adminA', 'admin', '4103', a.id);
  await makeStaff('cashierB', 'cashier', '4201', b.id);

  const cat = await prisma.menuCategory.create({ data: { company_id: company.id, name: 'Coffee' } });
  const latte = await prisma.menuItem.create({ data: { company_id: company.id, category_id: cat.id, name: 'Latte', base_price_minor: 500, station: 'espresso' } });
  ids.latte = latte.id;
  const size = await prisma.modifierGroup.create({ data: { name: 'Size', min_select: 1, max_select: 1 } });
  const milk = await prisma.modifierGroup.create({ data: { name: 'Milk', min_select: 0, max_select: 1 } });
  await prisma.modifier.createMany({
    data: [
      { menu_item_id: latte.id, group_id: size.id, name: 'Small', price_delta_minor: 0 },
      { menu_item_id: latte.id, group_id: size.id, name: 'Large', price_delta_minor: 100 },
      { menu_item_id: latte.id, group_id: milk.id, name: 'Oat Milk', price_delta_minor: 75 },
    ],
  });

  const beans = await prisma.ingredient.create({ data: { branch_id: a.id, name: 'Beans', unit: 'g', reorder_point: 10, reorder_qty: 100, unit_cost_minor: 2 } });
  const whole = await prisma.ingredient.create({ data: { branch_id: a.id, name: 'Whole Milk', unit: 'ml', reorder_point: 10, reorder_qty: 100 } });
  const oat = await prisma.ingredient.create({ data: { branch_id: a.id, name: 'Oat Milk', unit: 'ml', reorder_point: 10, reorder_qty: 100 } });
  ids.beans = beans.id;
  ids.whole = whole.id;
  ids.oat = oat.id;
  for (const ing of [beans, whole, oat]) {
    await prisma.stockMovement.create({ data: { branch_id: a.id, ingredient_id: ing.id, delta_qty: 5000, reason: 'receiving', created_by: 'seed' } });
  }
  await prisma.recipe.createMany({
    data: [
      { menu_item_id: latte.id, version: 1, ingredient_id: beans.id, qty: 18, unit: 'g' },
      { menu_item_id: latte.id, version: 1, ingredient_id: whole.id, qty: 200, unit: 'ml' },
    ],
  });

  const customer = await prisma.customer.create({
    data: { company_id: company.id, name: 'Jane <img src=x onerror=alert(1)> Roe', contact_hashed: hashContact('555-777-1234'), loyalty_account: { create: { points_balance: 1000 } } },
  });
  ids.customer = customer.id;

  server = http.createServer(createApp());
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server?.close();
  await prisma.$disconnect();
});

async function placeLatte(token: string, mods: any[] = [{ name: 'Small' }], qty = 1) {
  const created = await api('POST', '/api/orders', { token, body: { order_type: 'takeaway' } });
  expect(created.status).toBe(200);
  const orderId = created.data.order.id;
  const added = await api('POST', `/api/orders/${orderId}/items`, { token, body: { menu_item_id: ids.latte, quantity: qty, modifiers: mods } });
  expect(added.status).toBe(200);
  const placed = await api('POST', `/api/orders/${orderId}/place`, { token });
  expect(placed.status).toBe(200);
  return placed.data.order;
}

describe('Authorization', () => {
  it('rejects requests without credentials, and the old x-staff-pin header', async () => {
    expect((await api('GET', '/api/orders')).status).toBe(401);
    expect((await api('GET', '/api/orders', { headers: { 'x-staff-pin': '4101' } })).status).toBe(401);
  });

  it('cashier cannot hire, edit a manager PIN, or terminate staff', async () => {
    const t = tokens.cashierA;
    expect((await api('POST', '/api/staff', { token: t, body: { name: 'X', role: 'cashier', pin: '7777' } })).status).toBe(403);
    expect((await api('PUT', `/api/staff/${ids.managerA}`, { token: t, body: { pin: '0000' } })).status).toBe(403);
    expect((await api('DELETE', `/api/staff/${ids.managerA}`, { token: t })).status).toBe(403);
  });

  it('manager cannot change another manager or admin, can hire a cashier, and PINs must be unique', async () => {
    const t = tokens.managerA;
    expect((await api('PUT', `/api/staff/${ids.adminA}`, { token: t, body: { pin: '0000' } })).status).toBe(403);
    const dup = await api('POST', '/api/staff', { token: t, body: { name: 'Dup', role: 'cashier', pin: '4101' } });
    expect(dup.status).toBe(409);
    const ok = await api('POST', '/api/staff', { token: t, body: { name: 'New Hire', role: 'cashier', pin: '4555' } });
    expect(ok.status).toBe(200);
    expect(ok.data.staff.pin_hash).toBeUndefined();
    expect(ok.data.staff.branch_id).toBe(ids.branchA);
  });

  it('cashier cannot manage coupons', async () => {
    const res = await api('POST', '/api/orders/coupons/create', { token: tokens.cashierA, body: { code: 'FREE100', rules: { type: 'percentage', value: 100 } } });
    expect(res.status).toBe(403);
  });

  it('customer list and customer data are not public', async () => {
    expect((await api('GET', '/api/customers')).status).toBe(401);
    expect((await api('GET', '/api/tables')).status).toBe(401);
    expect((await api('GET', '/api/menu')).status).toBe(401);
  });

  it('staff cannot read another branch’s orders', async () => {
    const order = await placeLatte(tokens.cashierB.length ? tokens.cashierA : tokens.cashierA);
    expect((await api('GET', `/api/orders/${order.id}`, { token: tokens.cashierB })).status).toBe(404);
    expect((await api('GET', `/api/orders?branchId=${ids.branchA}`, { token: tokens.cashierB })).status).toBe(403);
  });

  it('KDS device key authenticates, wrong key is rejected', async () => {
    expect((await api('GET', `/api/orders?status=active&branchId=${ids.branchB}`, { headers: { 'x-device-key': DEVICE_KEY } })).status).toBe(200);
    expect((await api('GET', '/api/orders', { headers: { 'x-device-key': 'wrong-key-000' } })).status).toBe(401);
  });
});

describe('Order & payment validation', () => {
  it('uses server-side modifier prices and rejects unknown modifiers / bad quantities', async () => {
    const created = await api('POST', '/api/orders', { token: tokens.cashierA, body: { order_type: 'takeaway' } });
    const orderId = created.data.order.id;
    const tampered = await api('POST', `/api/orders/${orderId}/items`, {
      token: tokens.cashierA,
      body: { menu_item_id: ids.latte, quantity: 1, modifiers: [{ name: 'Large', price_delta_minor: -10000 }] },
    });
    expect(tampered.status).toBe(200);
    expect(JSON.parse(tampered.data.orderItem.modifiers_snapshot)[0].price_delta_minor).toBe(100);

    expect((await api('POST', `/api/orders/${orderId}/items`, { token: tokens.cashierA, body: { menu_item_id: ids.latte, quantity: 1, modifiers: [{ name: 'Gold Flakes' }] } })).status).toBe(422);
    expect((await api('POST', `/api/orders/${orderId}/items`, { token: tokens.cashierA, body: { menu_item_id: ids.latte, quantity: -3, modifiers: [{ name: 'Small' }] } })).status).toBe(400);
    expect((await api('POST', `/api/orders/${orderId}/items`, { token: tokens.cashierA, body: { menu_item_id: ids.latte, quantity: 1, modifiers: [] } })).status).toBe(422);
    expect((await api('POST', '/api/orders', { token: tokens.cashierA, body: { order_type: 'free_food' } })).status).toBe(400);
  });

  it('rejects negative/zero payment amounts', async () => {
    const order = await placeLatte(tokens.cashierA);
    for (const amount of [-500, 0, 'abc', 1.5]) {
      const r = await api('POST', `/api/payments/${order.id}/payments`, { token: tokens.cashierA, body: { method: 'card', amount_minor: amount } });
      expect(r.status).toBe(400);
    }
  });

  it('records cash change separately and refuses payment on a paid order', async () => {
    const order = await placeLatte(tokens.cashierA); // 500 + 10% tax = 550
    expect(order.total_minor).toBe(550);
    const pay = await api('POST', `/api/payments/${order.id}/payments`, { token: tokens.cashierA, body: { method: 'cash', amount_minor: 2000 } });
    expect(pay.status).toBe(200);
    expect(pay.data.payment.amount_minor).toBe(550);
    expect(pay.data.payment.tendered_minor).toBe(2000);
    expect(pay.data.change_minor).toBe(1450);
    const again = await api('POST', `/api/payments/${order.id}/payments`, { token: tokens.cashierA, body: { method: 'cash', amount_minor: 100 } });
    expect(again.status).toBe(409);
  });

  it('idempotency key returns the same payment', async () => {
    const order = await placeLatte(tokens.cashierA);
    const headers = { 'Idempotency-Key': `k-${order.id}` };
    const first = await api('POST', `/api/payments/${order.id}/payments`, { token: tokens.cashierA, headers, body: { method: 'card', amount_minor: 100 } });
    const second = await api('POST', `/api/payments/${order.id}/payments`, { token: tokens.cashierA, headers, body: { method: 'card', amount_minor: 100 } });
    expect(first.status).toBe(200);
    expect(second.data.cached).toBe(true);
    expect(second.data.payment.id).toBe(first.data.payment.id);
  });

  it('loyalty payment works once a customer is attached; refund gives the points back', async () => {
    const order = await placeLatte(tokens.cashierA);
    const noCustomer = await api('POST', `/api/payments/${order.id}/payments`, { token: tokens.cashierA, body: { method: 'loyalty', amount_minor: 550 } });
    expect(noCustomer.data.error.code).toBe('CUSTOMER_REQUIRED');
    expect((await api('POST', `/api/orders/${order.id}/customer`, { token: tokens.cashierA, body: { customer_id: ids.customer } })).status).toBe(200);
    const paid = await api('POST', `/api/payments/${order.id}/payments`, { token: tokens.cashierA, body: { method: 'loyalty', amount_minor: 550 } });
    expect(paid.status).toBe(200);
    let acct = await prisma.loyaltyAccount.findUnique({ where: { customer_id: ids.customer } });
    expect(acct!.points_balance).toBe(450);

    const refund = await api('POST', `/api/payments/${order.id}/refund`, { token: tokens.cashierA, headers: { 'x-manager-pin': '4102' }, body: { reason: 'test' } });
    expect(refund.status).toBe(200);
    acct = await prisma.loyaltyAccount.findUnique({ where: { customer_id: ids.customer } });
    expect(acct!.points_balance).toBe(1000);
  });

  it('manager PIN from another branch cannot approve', async () => {
    await makeStaff('managerB', 'manager', '4202', ids.branchB);
    const order = await placeLatte(tokens.cashierA);
    const r = await api('POST', `/api/orders/${order.id}/void`, { token: tokens.cashierA, headers: { 'x-manager-pin': '4202' }, body: { reason: 'x' } });
    expect(r.status).toBe(403);
  });
});

describe('Coupons', () => {
  it('codes are case-insensitive and usage is counted once per order', async () => {
    const created = await api('POST', '/api/orders/coupons/create', { token: tokens.managerA, body: { code: 'save10', rules: { type: 'percentage', value: 10 }, usage_limit: 5 } });
    expect(created.status).toBe(200);
    expect(created.data.coupon.code).toBe('SAVE10');
    expect((await api('POST', '/api/orders/coupons/create', { token: tokens.managerA, body: { code: 'BAD', rules: { type: 'percentage', value: 500 } } })).status).toBe(400);

    const order = await placeLatte(tokens.cashierA);
    const a1 = await api('POST', `/api/orders/${order.id}/coupons`, { token: tokens.cashierA, body: { code: 'save10' } });
    expect(a1.status).toBe(200);
    expect(a1.data.order.total_minor).toBe(495); // 450 + 10% tax
    await api('POST', `/api/orders/${order.id}/coupons`, { token: tokens.cashierA, body: { code: 'SAVE10' } });
    const coupon = await prisma.coupon.findUnique({ where: { code: 'SAVE10' } });
    expect(coupon!.used_count).toBe(1);
  });
});

describe('Kitchen & inventory', () => {
  it('deducts stock exactly once and swaps whole milk for oat milk', async () => {
    const order = await placeLatte(tokens.cashierA, [{ name: 'Small' }, { name: 'Oat Milk' }], 2);
    const item = (await prisma.orderItem.findMany({ where: { order_id: order.id } }))[0];
    const beansBefore = await getIngredientStock(ids.beans);
    const oatBefore = await getIngredientStock(ids.oat);
    const wholeBefore = await getIngredientStock(ids.whole);

    const dev = { 'x-device-key': DEVICE_KEY };
    const [r1, r2] = await Promise.all([
      api('POST', `/api/orders/${order.id}/items/${item.id}/status`, { headers: dev, body: { status: 'in_progress' } }),
      api('POST', `/api/orders/${order.id}/items/${item.id}/status`, { headers: dev, body: { status: 'ready' } }),
    ]);
    expect([r1.status, r2.status]).toContain(200);

    expect(beansBefore - (await getIngredientStock(ids.beans))).toBe(36);
    expect(oatBefore - (await getIngredientStock(ids.oat))).toBe(400);
    expect(await getIngredientStock(ids.whole)).toBe(wholeBefore);
  });

  it('void requires refund first, and voiding puts stock back', async () => {
    const order = await placeLatte(tokens.cashierA);
    const item = (await prisma.orderItem.findMany({ where: { order_id: order.id } }))[0];
    const before = await getIngredientStock(ids.beans);
    await api('POST', `/api/orders/${order.id}/items/${item.id}/status`, { headers: { 'x-device-key': DEVICE_KEY }, body: { status: 'in_progress' } });
    expect(await getIngredientStock(ids.beans)).toBe(before - 18);

    await api('POST', `/api/payments/${order.id}/payments`, { token: tokens.cashierA, body: { method: 'card', amount_minor: order.total_minor } });
    const blocked = await api('POST', `/api/orders/${order.id}/void`, { token: tokens.cashierA, headers: { 'x-manager-pin': '4102' }, body: { reason: 'x' } });
    expect(blocked.status).toBe(409);

    await api('POST', `/api/payments/${order.id}/refund`, { token: tokens.cashierA, headers: { 'x-manager-pin': '4102' }, body: { reason: 'customer left' } });
    const voided = await api('POST', `/api/orders/${order.id}/void`, { token: tokens.cashierA, headers: { 'x-manager-pin': '4102' }, body: { reason: 'customer left' } });
    expect(voided.status).toBe(200);
    expect(await getIngredientStock(ids.beans)).toBe(before);
  });
});

describe('Till', () => {
  it('expected cash counts applied amounts (not tendered) and cash refunds', async () => {
    // Close any session left open and start fresh
    const open = await api('POST', '/api/staff/till/open', { token: tokens.cashierB, body: { terminal_id: ids.posB, opening_float_minor: 10000 } });
    expect(open.status).toBe(200);
    const created = await api('POST', '/api/orders', { token: tokens.cashierB, body: { order_type: 'takeaway', terminal_id: ids.posB } });
    const orderId = created.data.order.id;
    await api('POST', `/api/orders/${orderId}/items`, { token: tokens.cashierB, body: { menu_item_id: ids.latte, quantity: 1, modifiers: [{ name: 'Small' }] } });
    await api('POST', `/api/orders/${orderId}/place`, { token: tokens.cashierB });
    await api('POST', `/api/payments/${orderId}/payments`, { token: tokens.cashierB, body: { method: 'cash', amount_minor: 2000 } });

    const expected = await api('GET', `/api/staff/till/expected/${open.data.session.id}`, { token: tokens.cashierB });
    expect(expected.data.expected_minor).toBe(10000 + 550);

    // Another branch cannot read or close it
    expect((await api('GET', `/api/staff/till/expected/${open.data.session.id}`, { token: tokens.cashierA })).status).toBe(404);
  });
});

describe('Branches', () => {
  it('a newly created branch can be deleted', async () => {
    const created = await api('POST', '/api/branches', { token: tokens.adminA, body: { name: 'Pop-up', address: '9 Pop St' } });
    expect(created.status).toBe(200);
    expect(await prisma.ingredient.count({ where: { branch_id: created.data.branch.id } })).toBeGreaterThan(0);
    const del = await api('DELETE', `/api/branches/${created.data.branch.id}`, { token: tokens.adminA });
    expect(del.status).toBe(200);
  });
});

describe('Loyalty portal', () => {
  it('looks up by exact phone only and returns minimal data', async () => {
    expect((await api('GET', '/api/loyalty/lookup?contact=Jane')).status).toBe(404);
    const ok = await api('GET', '/api/loyalty/lookup?contact=(555) 777-1234');
    expect(ok.status).toBe(200);
    expect(ok.data.customer.name).toBe('Jane');
    expect(ok.data.customer.contact_hashed).toBeUndefined();
    expect(ok.data.customer.allergens_notes).toBeUndefined();
  });

  it('portal page does not use innerHTML', async () => {
    const res = await fetch(`${base}/loyalty`);
    const html = await res.text();
    expect(html).not.toContain('innerHTML');
  });
});

describe('Rate limiting', () => {
  it('blocks PIN brute force after repeated failures', async () => {
    let last = 0;
    for (let i = 0; i < 9; i++) {
      last = (await api('POST', '/api/staff/verify-pin', { body: { pin: String(9000 + i) } })).status;
    }
    expect(last).toBe(429);
  });
});
