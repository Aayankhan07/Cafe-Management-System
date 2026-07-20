# database-and-api.md — Data Contracts, Schema Rules & Privacy

> Load this before any schema change, new endpoint, auth change, or anything
> touching money/PII.

---

## 1. Core Entity Schema (reference — adapt types to chosen DB, keep shape)

```
Company        (id, name, default_currency, created_at)
Region         (id, company_id, name, tax_jurisdiction_default)
Branch         (id, company_id, region_id, name, address, timezone, currency, locale)
Terminal       (id, branch_id, name, type[pos|kds|kiosk], last_seen_at)

Staff          (id, branch_id, name, role, pin_hash, employment_status, hired_at)
Role           (id, name, permissions[])              -- RBAC, server-enforced
Shift          (id, staff_id, terminal_id, clock_in_at, clock_out_at, till_session_id)
TillSession    (id, terminal_id, opened_by, opening_float_minor, closing_count_minor,
                expected_minor, variance_minor, opened_at, closed_at)

MenuCategory   (id, company_id, name, sort_order)
MenuItem       (id, company_id, category_id, name, base_price_minor, tax_class_id,
                is_active, recipe_version)
MenuItemBranchOverride (id, menu_item_id, branch_id, price_override_minor NULLABLE,
                is_86d, is_available)
Modifier       (id, menu_item_id, name, price_delta_minor, group_id)
ModifierGroup  (id, name, min_select, max_select)
Recipe         (id, menu_item_id, version, ingredient_id, qty, unit)   -- snapshot on order

Ingredient     (id, branch_id, name, unit, current_stock_qty [derived],
                reorder_point, reorder_qty)
StockMovement  (id, branch_id, ingredient_id, delta_qty, reason[sale|waste|
                transfer_in|transfer_out|adjustment|receiving], reference_id,
                created_by, created_at)   -- APPEND-ONLY, source of truth
Supplier       (id, branch_id, name, contact_info)
PurchaseOrder  (id, branch_id, supplier_id, status, expected_at)
PurchaseOrderLine (id, purchase_order_id, ingredient_id, qty_ordered, qty_received,
                unit_cost_minor)

Table          (id, branch_id, section_id, label, seats, status)
Reservation    (id, branch_id, table_id NULLABLE, customer_id, party_size, time_slot,
                status)

Order          (id, branch_id, table_id NULLABLE, order_type[dine_in|takeaway|
                delivery|kiosk|online], status, customer_id NULLABLE,
                subtotal_minor, discount_minor, tax_minor, total_minor,
                created_at, completed_at, terminal_id, client_generated_id)
OrderItem      (id, order_id, menu_item_id, recipe_version_snapshot, quantity,
                unit_price_minor, modifiers_snapshot JSON, station,
                item_status[new|acknowledged|in_progress|ready|served|voided])
Discount       (id, order_id NULLABLE, order_item_id NULLABLE, type, value,
                approved_by NULLABLE, reason)
Payment        (id, order_id, method[cash|card|wallet|loyalty|gift_card|
                store_credit], amount_minor, status[pending|captured|failed|
                refunded], gateway_ref, idempotency_key, original_payment_id
                NULLABLE, created_at)

Customer       (id, company_id, name, contact_hashed/tokenized, allergens_notes)
LoyaltyAccount (id, customer_id, points_balance, tier)
LoyaltyLedger  (id, loyalty_account_id, delta_points, reason, reference_id,
                created_at)   -- APPEND-ONLY
Coupon         (id, code, rules JSON, valid_from, valid_to, usage_limit, used_count)

AuditLog       (id, actor_id, action, entity_type, entity_id, before JSON,
                after JSON, reason NULLABLE, created_at)   -- APPEND-ONLY, immutable
```

### Non-negotiable modeling rules
1. **All money fields are integers in minor units** (`_minor` suffix), never
   float/decimal-as-string ambiguity. Currency is always explicit at the Branch
   level; never assume USD.
2. **StockMovement, LoyaltyLedger, and AuditLog are append-only.** Current
   balances/state are derived (materialized views or computed on read/cached) —
   never mutate historical ledger rows.
3. **Recipe snapshots onto the order** at `PLACED` time (`recipe_version_snapshot`,
   `modifiers_snapshot`) so historical orders remain accurate even after menu
   edits — never join live to a mutable recipe table for historical orders.
4. **Soft-delete only for reference data** (menu items, staff) via `is_active` —
   never hard-delete anything referenced by a historical order/payment/audit row.
5. **PII minimization:** raw card PAN/CVV are **never** stored — payment gateway
   tokens only. Customer contact info should be stored tokenized/hashed where the
   raw value isn't needed for an active workflow (e.g., store a lookup hash for
   dedup, keep raw contact only where a feature genuinely requires it, encrypted
   at rest).

---

## 2. Migration Rules

- Every migration must be **additive and backwards-compatible** by default:
  add nullable columns, add new tables, add new enum values — do not rename or
  drop columns/tables in the same migration that also ships the code depending on
  the new shape (two-phase: add new → migrate reads/writes → deprecate old →
  remove old in a later migration once nothing references it).
- Any migration touching `Order`, `Payment`, or `StockMovement` requires a
  written rollback plan in the PR description — these tables cannot be
  reconstructed from scratch if a migration goes wrong.
- Enum changes: prefer a lookup table over a hard DB enum where the set of
  values will plausibly grow (order types, discount types, stock movement
  reasons) so new values don't require a schema migration.

---

## 3. API Design Conventions

- REST (or GraphQL if the repo already uses it) — pick one, be consistent.
  REST resource examples:
  - `POST /orders` (create, DRAFT), `POST /orders/{id}/place`,
    `POST /orders/{id}/items/{itemId}/status` (KDS transitions),
    `POST /orders/{id}/payments`, `POST /orders/{id}/void`,
    `POST /orders/{id}/refund`.
- **Every mutating endpoint requires `Idempotency-Key` header** for
  order/payment/inventory-affecting operations (see coding-conventions.md §5).
- Versioned API surface (`/v1/...`) from day one — multi-branch rollouts mean
  old terminal firmware/app versions will lag behind server deploys; the API
  must tolerate that.
- Pagination: cursor-based (`?cursor=...&limit=...`) for any endpoint returning
  an unbounded collection (orders, audit log, stock movements).
- Timestamps: ISO 8601 UTC on the wire always; convert to branch-local timezone
  only at the presentation layer.

---

## 4. Authentication & Authorization

- Staff authenticate at the terminal via PIN (fast, POS-appropriate) backed by a
  proper account (email/password or SSO) for admin-dashboard access.
- Session tokens (JWT or opaque, server-validated) carry staff id + role, but
  **role/permission checks are always re-verified server-side per request**
  against the current DB role assignment — never trust a claim embedded in an
  old token as the sole source of truth for a sensitive action (void, refund,
  price override).
- RBAC permission examples (extend as needed): `order:create`, `order:void`,
  `payment:refund`, `inventory:adjust`, `staff:manage`, `menu:edit`,
  `reporting:view_financial`, `pricing:override`.
- Manager-approval-required actions (void, large discount, negative stock
  override, refund above threshold) require a **second-factor approval**
  (supervisor PIN entry or explicit approval record) captured in the
  `AuditLog`/`Discount.approved_by` fields — not just a role check.

---

## 5. Real-Time & Sync Contracts

- Event payloads on the bus mirror the REST resource shape where possible —
  don't invent a parallel schema for the same entity.
- Offline client sync endpoint (`POST /sync/batch`) accepts an ordered array of
  client-generated events per terminal; server applies them transactionally per
  order, validating each against the current state machine
  (architecture.md §2/§5) and returns per-event accept/reject status — never an
  all-or-nothing batch failure that silently drops valid events alongside one bad one.

---

## 6. Standard Error Envelope

```json
{
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "Not enough stock for ingredient 'Oat Milk' at branch X.",
    "details": { "ingredient_id": "...", "available_qty": 2, "requested_qty": 5 }
  }
}
```
- `code` is a stable, machine-readable identifier (SCREAMING_SNAKE_CASE) —
  clients branch on `code`, never on `message` text.
- HTTP status reflects category (400 validation, 401/403 auth, 409 state
  conflict, 422 business rule violation, 500 unexpected).

---

## 7. Privacy & Compliance Notes

- Treat customer contact details, allergen/health notes, and staff PII under the
  same care as payment data: encrypted at rest, access-logged, and excluded from
  general-purpose analytics exports without an explicit anonymization step.
- Right-to-erasure requests: design customer deletion as anonymization of the
  `Customer` record (retain the `Order`/`Payment` historical rows for financial
  audit requirements, strip identifying fields) rather than cascading hard-delete
  through financial history.
- Audit log entries referencing a since-anonymized customer retain the
  entity_id link but must not re-surface now-erased PII fields.
