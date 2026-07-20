# AGENTS.md — Cafe Management System (Enterprise Edition)

> **This file is loaded EVERY session.** It is the entry point for any coding agent
> working on this repository. Read this file fully before touching any code.
> Deep-dive references live in `.agent_docs/` and are loaded on demand — read the
> relevant one(s) before starting work in that domain (see "When to load what" below).

---

## 1. Product Summary

**CaféOS** is an enterprise-grade, multi-branch Cafe Management System covering the
full operational lifecycle of a café/coffeehouse chain: point-of-sale, kitchen
operations, inventory & procurement, workforce management, customer loyalty,
finance/reporting, and multi-tenant/multi-branch administration.

This is not a toy CRUD app. Treat every module as production software that will
handle real money, real inventory, and real payroll. Correctness, auditability, and
data integrity take priority over speed of delivery.

### Target users
- **Cashier / Barista** — POS terminal, order entry, payments.
- **Kitchen / Bar staff** — Kitchen Display System (KDS), order queue, prep timers.
- **Shift Supervisor** — Till reconciliation, void/refund approval, staff clock-in oversight.
- **Store Manager** — Inventory, purchasing, scheduling, local reporting.
- **Regional/HQ Admin** — Multi-branch analytics, pricing, menu rollout, franchise controls.
- **Customer** (optional storefront/kiosk/app) — Loyalty, pre-order, online payment.

---

## 2. Full Feature Scope (Enterprise Requirements)

### 2.1 Point of Sale (POS)
- Order types: dine-in (table-based), takeaway, delivery, drive-thru, kiosk, online/app.
- Menu with categories, modifiers/add-ons, combos, variants (size/temperature/milk type), and item-level tax classes.
- Split bill, merge bills, table transfer, item transfer between orders.
- Discounts: item-level, order-level, coupon codes, staff-comp, manager-approval-required overrides.
- Multiple payment methods per order (split payment): cash, card, wallet, loyalty points, gift card, store credit.
- Order hold/recall, park sale, quick-reorder from history.
- Offline-first POS: must queue transactions locally and sync when connectivity returns (no lost sales).
- Receipt printing (thermal ESC/POS) + digital receipt (email/SMS/QR).

### 2.2 Kitchen Display System (KDS)
- Real-time order routing to kitchen/bar stations by item category.
- Ticket states: `new → acknowledged → in_progress → ready → served/completed`.
- Prep-time tracking and SLA alerts (order aging highlighted after threshold).
- Bump bar / touch interaction, recall last bumped ticket.
- Station load-balancing (route drinks to bar station, food to kitchen station).

### 2.3 Table & Floor Management
- Visual floor plan editor, table status (`free/seated/ordered/billed/dirty/reserved`).
- Reservations with time slots, party size, and waitlist management.
- Server assignment per table/section.

### 2.4 Inventory & Procurement
- Ingredient-level stock tracking (not just finished-item stock) with recipe/BOM (bill of materials) per menu item.
- Auto stock deduction on order completion, based on recipe quantities.
- Low-stock alerts, reorder points, reorder quantities.
- Supplier management, purchase orders, goods-received-note (GRN) reconciliation with variance detection.
- Stock transfer between branches, wastage/spoilage logging with reason codes.
- Batch/lot tracking and expiry-date tracking for perishables.
- Full inventory audit trail (who changed what stock, when, why).

### 2.5 Staff & Workforce Management
- Role-based access control (RBAC): Cashier, Barista, Kitchen, Supervisor, Manager, Admin, Auditor (read-only).
- Shift scheduling, clock-in/clock-out (with geofence/terminal binding optional), break tracking.
- Till/cash-drawer assignment, cash-up reconciliation (expected vs counted, over/short reporting).
- Commission/tips tracking if applicable to region.
- Performance metrics: sales per staff, average ticket time, void/refund rate per staff (fraud signal).

### 2.6 Customer & Loyalty
- Customer profiles, order history, preferences, allergens/notes.
- Loyalty program: points accrual/redemption rules, tiers, punch-card style rewards.
- Coupons/promotions engine with eligibility rules (date range, min spend, item scope, one-time-use codes).
- Marketing opt-in and segmentation (for external marketing tools — CaféOS does not send marketing emails itself, only exposes segments via API).

### 2.7 Finance & Reporting
- Daily sales summary (Z-report), shift reports (X-report), tax breakdown by jurisdiction.
- P&L rollups by branch/region/company, COGS calculation from recipe costing.
- Payment reconciliation against payment-processor settlement reports.
- Refund/void/discount audit reports with approval chain visibility.
- Exportable reports (CSV/PDF) and a reporting API for BI tool integration.
- All monetary values stored as integer minor units (cents) — see `database-and-api.md`.

### 2.8 Multi-Branch / Multi-Tenant Administration
- Central menu authoring with branch-level overrides (price, availability, 86'd items).
- Branch-level tax/currency/locale configuration.
- Franchise hierarchy: Company → Region → Branch → Till/Terminal.
- Central push of menu/price changes with scheduled activation (e.g., "new menu live at 6am tomorrow, all branches").

### 2.9 Integrations (external boundaries)
- Payment gateway abstraction (must support swapping providers without touching order logic).
- Accounting export (e.g., QuickBooks/Xero-style ledger export format).
- Delivery-platform webhook ingestion (order-in from third-party delivery apps) — normalize into the same order pipeline as native orders.
- Printer/hardware abstraction layer (ESC/POS, kitchen printers, cash drawer kick).

### 2.10 Platform / Non-functional requirements
- Full audit logging of all state-changing actions (who/what/when/before-after).
- Idempotent APIs for anything payment- or inventory-affecting.
- Real-time updates across POS/KDS/floor-plan via event bus / websockets.
- Offline resilience at terminal level; eventual consistency with conflict resolution rules.
- Observability: structured logs, metrics, tracing on all critical flows (order, payment, inventory deduction).
- Security: encryption at rest for PII/payment tokens, PCI-DSS-aligned handling (never store raw card PAN/CVV — tokenize via payment processor only).

---

## 3. When to Load What (`.agent_docs/`)

Do not load every doc for every task — load what's relevant, but always re-check this
list before starting a non-trivial change:

| Task involves... | Load |
|---|---|
| System flow, module boundaries, event bus, offline sync, state machines | `.agent_docs/architecture.md` |
| Writing/refactoring code, naming, error handling, performance limits, git/commit rules | `.agent_docs/coding-conventions.md` |
| Any schema change, new endpoint, API contract, auth, money/PII handling | `.agent_docs/database-and-api.md` |
| Writing tests, mocking hardware/payments, coverage requirements, CI gates | `.agent_docs/testing.md` |
| Any UI/UX work, components, screens, styling | `design.md` (neomorphism design system) |

**Rule:** if a task touches more than one domain (e.g., a new "split bill" feature
touches architecture + database-and-api + testing + design), load **all** relevant
docs before writing code, not just one.

---

## 4. Non-Negotiable Operating Principles

1. **Money is sacred.** Never perform floating-point arithmetic on currency. Every monetary field is an integer in minor units. All payment/refund logic must be idempotent (see `database-and-api.md`).
2. **Inventory deductions and payments are transactional.** An order cannot be marked "paid" without either successful payment capture or explicit manager override with audit reason — no silent partial states.
3. **Audit everything that changes money, stock, or permissions.** If it's not audit-logged, it didn't happen, as far as compliance is concerned.
4. **No feature ships without a corresponding test per `testing.md`.** POS/payment/inventory code paths require unit + integration coverage before merge.
5. **Offline-first at the terminal.** POS/KDS clients must degrade gracefully on connectivity loss and reconcile deterministically on reconnect.
6. **RBAC is enforced server-side, always.** Never trust a client-sent role claim; re-check permissions on every mutating endpoint.
7. **Backwards-compatible schema changes only**, unless a migration plan is explicitly written and reviewed (see `database-and-api.md` migration rules).
8. **Design consistency is enforced via the design system** in `design.md` — no ad hoc styling, no component that isn't expressed in neomorphism tokens.
9. **Ask, don't assume**, when a requirement in this file conflicts with an explicit user instruction in the current task — the user's current instruction wins, but flag the conflict.

---

## 5. Suggested Repository Layout

```
/apps
  /pos-terminal          # cashier/order-entry client
  /kds                   # kitchen display client
  /admin-dashboard       # HQ/manager web app
  /waiter-mobile         # optional mobile app for table service
/services
  /order-service
  /inventory-service
  /payment-service
  /staff-service
  /loyalty-service
  /reporting-service
  /notification-service
/packages
  /design-system         # neomorphism component library (see design.md)
  /shared-types           # DTOs/contracts shared across services & clients
  /event-bus-client
/infra
  /migrations
  /docker
.agent_docs/
AGENTS.md
design.md
```

Agents should treat this as a default; adapt only if the existing repo already
established a different structure — do not restructure an existing codebase without
explicit instruction.

---

## 6. Definition of Done (any feature)

- [ ] Schema/API changes documented and consistent with `database-and-api.md`.
- [ ] Business logic covered by unit tests; critical flows covered by integration tests (`testing.md`).
- [ ] All monetary/inventory mutations are idempotent and audit-logged.
- [ ] RBAC checks present on every new endpoint.
- [ ] UI built from `design.md` neomorphism tokens/components only.
- [ ] Offline behavior considered for any POS/KDS-facing feature.
- [ ] No breaking schema change without a migration note.
