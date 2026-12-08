# API changes (audit remediation)

All routes are under `http://localhost:4000/api` (configurable on the clients through `VITE_API_BASE`).
Errors always use `{ error: { code, message, details? } }`.

## Authentication

- Staff: `Authorization: Bearer <token>` from `POST /staff/verify-pin` (POS) or `POST /staff/login` (dashboard).
- KDS devices: `x-device-key: <key>` (dev key `dev-kds-device-key`, set by the seed and by the dev server on boot).
  Devices can list branches, list orders, and bump items for every branch of their company.
- `x-staff-pin` is **no longer accepted** as a per-request credential.
- Manager approval for void/refund: `x-manager-pin` header, must belong to a manager of the same branch (or an admin).
- Failed PIN / password / manager-PIN / device-key attempts are rate-limited (8 failures → 5 min block, HTTP 429).
- WebSocket: `ws://localhost:4000/?token=<token>` or `?device_key=<key>`. Events only reach clients allowed to see the event's branch.

## Permissions (role defaults, merged into the Role table on server start)

| Permission | Roles |
|---|---|
| `order:create`, `payment:capture`, `customer:read`, `customer:create`, `reservation:manage` | cashier, supervisor, manager, admin |
| `kds:bump` | barista, kitchen, supervisor, manager, admin, KDS devices |
| `order:void`, `payment:refund`, `inventory:adjust`, `inventory:transfer`, `reporting:view_financial`, `staff:manage_branch`, `promo:manage`, `customer:manage`, `table:manage`, `menu:override` | manager, admin |
| `menu:edit`, `staff:manage` (owner) | admin |

## Changed behaviour

- `GET /menu` now requires auth. Prices include the caller's branch override (`base_price_minor`; the company price is `company_price_minor`). 86'd items are hidden for POS users (`include_unavailable=true` shows them with `is_86d: true`). Editors get `recipes` (current version only) with `ingredient.unit_cost_minor`.
- `GET /tables`, `GET /customers` require auth.
- `POST /orders` requires `order_type` in `dine_in|takeaway|delivery|kiosk|online`; optional `table_id`, `customer_id`, `terminal_id`, `client_generated_id`.
- `POST /orders/:id/items` — `quantity` 1–99. `modifiers` is a list of `{ name }` or `{ id }`; prices come from the DB. Unknown modifiers → 422 `INVALID_MODIFIER`; group min/max enforced (`MODIFIER_REQUIRED`).
- `GET /orders?status=active` returns open kitchen orders (PLACED, IN_PREPARATION, READY, SERVED), oldest first. `limit` max 100.
- `POST /payments/:orderId/payments` — `method` in `cash|card|loyalty|wallet`, `amount_minor` integer ≥ 1. Cash over-tender: `amount_minor` stored = applied amount, plus `tendered_minor` and `change_minor`; response has `change_minor` and `order_status`. Paying a fully paid order → 409 `ALREADY_PAID`.
- `POST /payments/:orderId/refund` — refunds captured payments; loyalty redemptions return points. Order becomes `REFUNDED` only if it was `COMPLETED` and is now fully refunded.
- `POST /orders/:id/void` — 409 `REFUND_REQUIRED` if money is still held; reverses stock and coupon usage.
- `POST /orders/:id/coupons` — works on DRAFT, or PLACED with nothing paid (totals recalculated; response includes `order`). Codes are case-insensitive.
- Till expected cash = float + cash applied during the session − cash refunds. `GET /staff/till/history/:id` returns COMPLETED and REFUNDED orders.
- Staff CRUD requires `staff:manage` (company-wide) or `staff:manage_branch` (own branch, never manager/admin accounts). PINs are exactly 4 digits and unique (409 `PIN_IN_USE`). Hashes are never returned.
- `DELETE /branches/:id` works for branches without orders/staff (409 with a reason otherwise).
- Reports: `GET /reports/kpis` and `/sales-summary` use the branch timezone; COGS uses real sold prices and ingredient `unit_cost_minor`; audit logs are branch-scoped.
- `GET /loyalty/lookup?contact=<phone or email>` — exact match only, minimal fields, rate-limited.

## New endpoints

| Method & path | Permission | Notes |
|---|---|---|
| `POST /orders/:id/abandon` | order:create | DRAFT → ABANDONED (frees table) |
| `POST /orders/:id/customer` `{customer_id \| null}` | order:create | attach customer for loyalty |
| `GET /staff/shift/active` | staff | current clock-in shift or null |
| `GET /reports/hourly` | reporting:view_financial | `{ hourly: [{hour, revenue_minor}] (24), order_types: {dine_in: n, ...} }` today, branch tz |
| `GET /reports/sales-summary?from&to` | reporting:view_financial | Z-report: totals, discounts, tax, refunds, payment methods, categories, status counts |
| `GET /customers?query=` | customer:read | name contains, or exact phone/email |
| `GET /customers/:id` | customer:read | with loyalty ledger and last orders |
| `POST /customers` `{name, contact, allergens_notes?}` | customer:create | creates loyalty account; 409 `CUSTOMER_EXISTS` |
| `PUT /customers/:id` | customer:manage | |
| `POST /customers/:id/anonymize` | customer:manage | right-to-erasure |
| `POST /tables` `{label, seats, section_id?}` / `PUT /tables/:id` / `DELETE /tables/:id` | table:manage | |
| `PUT /tables/:id/status` `{status}` | table:manage or order:create | free, seated, ordered, billed, dirty, reserved |
| `GET /reservations?date=YYYY-MM-DD` | reservation:manage | default: upcoming |
| `POST /reservations` `{party_size, time_slot, table_id?, customer_id? \| customer_name + customer_contact}` | reservation:manage | clash check ±90 min |
| `PUT /reservations/:id/status` `{status}` | reservation:manage | pending, confirmed, seated, cancelled, no_show |
| `PUT /menu/items/:id` `{name?, base_price_minor?, category_id?, station?}` | menu:edit | stations: espresso, kitchen |
| `PUT /menu/items/:id/recipe` `{lines: [{ingredient_id, qty}]}` | menu:edit | creates a new recipe version |
| `POST /menu/categories`, `PUT/DELETE /menu/categories/:id` | menu:edit | |
| `GET/POST /menu/modifier-groups` | staff / menu:edit | |
| `POST /menu/items/:id/modifiers` `{group_id, name, price_delta_minor}`, `DELETE /menu/modifiers/:id` | menu:edit | |
| `GET /menu/overrides?branchId` | menu:override | |
| `PUT /menu/items/:id/override` `{branch_id?, price_override_minor? (null clears), is_86d?}` | menu:override | managers: own branch only |
| `PUT /inventory/ingredients/:id` `{reorder_point?, reorder_qty?, unit_cost_minor?}` | inventory:adjust | |
| `POST /inventory/transfers` `{ingredient_id, to_branch_id, qty}` | inventory:transfer | paired transfer_out/transfer_in |
| `PUT /inventory/suppliers/:id`, `DELETE /inventory/suppliers/:id` | inventory:adjust | |
| `POST /inventory/purchase-orders/:id/cancel` | inventory:adjust | |
| `POST /inventory/purchase-orders/:id/receive` `{lines?: [{line_id, qty_received}]}` | inventory:adjust | partial receipt → `partially_received` |
