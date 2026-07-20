# architecture.md — Core Engine Flow & System Invariants

> Load this before any change touching module boundaries, state machines, event flow,
> offline sync, or real-time behavior.

---

## 1. High-Level Architecture

CaféOS is an **event-driven, service-oriented system** with offline-capable edge
clients (POS terminals, KDS screens).

```
[POS Terminal] ─┐                         ┌─> [KDS Client]
[Kiosk/Online]  ├─> Order Service ──event──┤   [Waiter Mobile]
[Delivery Webhook]│      │                  └─> [Admin Dashboard]
                  │      ▼
                  │  Event Bus (pub/sub)
                  │      │
        ┌─────────┼──────┼─────────┬───────────────┐
        ▼         ▼      ▼         ▼               ▼
  Inventory   Payment  Staff   Loyalty        Reporting
  Service     Service  Service Service        Service
```

- Each domain (Order, Inventory, Payment, Staff, Loyalty, Reporting) is an
  independently deployable service with its own datastore boundary (or schema
  namespace if starting from a monolith — see §5 "Monolith-first path").
- Services communicate synchronously (REST/gRPC) for request/response needs and
  asynchronously (event bus) for side effects that other domains must react to
  (e.g., "order.completed" → inventory deducts stock, loyalty accrues points,
  reporting updates aggregates).
- Real-time UI updates (KDS ticket appears, table status changes) are pushed via
  websockets subscribed to the same event bus topics — never via polling in
  production.

---

## 2. Core Order State Machine

This is the single most important invariant in the system. Every order,
regardless of channel (dine-in, takeaway, delivery, kiosk), must pass through this
state machine. **No code path may skip states or write an order directly into a
terminal state without passing through the required predecessor.**

```
DRAFT ──> PLACED ──> IN_PREPARATION ──> READY ──> SERVED ──> COMPLETED
  │           │             │              │                    ▲
  │           │             │              │                    │
  │           └──────> VOIDED (requires approval + reason)       │
  │                                                              │
  └──> ABANDONED (cart never submitted)                          │
                                                                  │
COMPLETED ──> REFUNDED (partial or full, requires approval)  ────┘
```

Rules:
- `DRAFT → PLACED` requires: all items validated against current menu availability, all modifiers valid, table/order-type resolved.
- `PLACED → IN_PREPARATION` is driven by the KDS acknowledging the ticket (per-station; an order can have items across multiple stations progressing independently — track sub-ticket state per station, roll up to order-level state).
- Payment capture may happen at `PLACED` (pre-pay, e.g. kiosk/online) or after `SERVED` (pay-at-table) — **both are valid**, but the order cannot reach `COMPLETED` without a resolved payment state (`paid`, `comped`, or `written_off` with manager approval).
- `VOIDED` and `REFUNDED` always require: approver identity, reason code, and are immutable audit events (never delete/edit — append a reversing entry).
- Inventory deduction is triggered on transition into `IN_PREPARATION` per item (not on `COMPLETED`) so stock reflects committed usage as soon as prep starts — this prevents overselling during a rush.

---

## 3. Payment Flow Invariants

1. Payment intents are created idempotently: every payment attempt carries a
   client-generated idempotency key; retries with the same key must not double-charge.
2. Split payments: an order may have N payment records; order is "paid" only when
   `sum(payment.amount) >= order.total` and every payment record is in a terminal
   success state.
3. Never mutate a payment record after settlement — corrections are new reversing
   records (refund/chargeback), linked to the original via `original_payment_id`.
4. The payment service is the **only** service allowed to talk to external payment
   gateways. No other service or client may hold gateway credentials or raw card data.
5. On gateway timeout/ambiguous response, the system must reconcile via a
   status-check call before assuming failure — never blind-retry a charge without
   first confirming it didn't already succeed.

---

## 4. Inventory Deduction Flow

```
Order item enters IN_PREPARATION
        │
        ▼
Resolve recipe (BOM) for menu item + selected modifiers/variant
        │
        ▼
For each ingredient in recipe: deduct qty × order-item-quantity from branch stock
        │
        ▼
If resulting stock < reorder_point → emit "inventory.low_stock" event
        │
        ▼
If deduction would take stock negative → do NOT block the order by default
        (configurable per branch: allow negative stock with alert, or hard-block)
        but ALWAYS emit "inventory.oversell_risk" event with detail
```

- Recipe resolution must be versioned: an order placed under recipe v3 must deduct
  using recipe v3 even if the recipe is edited mid-shift. Snapshot the recipe onto
  the order line at `PLACED` time.
- Stock transfers and wastage entries use the same ledger table as sales
  deductions (append-only stock-movement ledger; current stock = sum of movements).
  Never store "current stock" as a mutable field updated in place without a
  corresponding ledger row — the ledger is the source of truth, current stock is a
  derived/cached projection.

---

## 5. Offline-First Edge Clients (POS / KDS)

- POS terminals maintain a local write-ahead log of orders/payments and sync to
  the Order Service when connectivity is available.
- Every locally-created record gets a client-generated UUID at creation time —
  never rely on server-assigned IDs for offline records, to avoid collision on sync.
- Conflict resolution: last-write-wins is **not acceptable** for orders/payments.
  Use an append-only event log per order (each state transition is an event) and
  replay/merge by causal order (vector clock or simple monotonic sequence per
  terminal is sufficient for v1) — never overwrite an order's full state wholesale
  from a stale client.
- On reconnect: sync queue drains oldest-first; server validates each event
  against the current state machine (§2) and rejects/flags invalid transitions
  (e.g., a terminal tries to replay `PLACED` for an order the server already knows
  was `VOIDED` by a supervisor on another terminal) rather than silently applying.
- KDS clients subscribe to server-pushed events when online; when offline they
  continue operating on their last-known ticket queue and clearly indicate
  "offline — showing last synced state" in the UI.

---

## 6. Multi-Branch Data Model Boundaries

- **Company** owns global menu templates, brand-level loyalty rules, and reporting rollups.
- **Region** (optional layer) owns pricing zones, tax jurisdiction defaults, and regional promotions.
- **Branch** owns actual inventory, staff, tills, tables, and local menu overrides (price override, 86-list, local-only items).
- **Terminal/Till** is the leaf: belongs to exactly one branch, has one active cash drawer session at a time.
- Menu changes propagate Company → Region → Branch as **override layers**, never
  by copying/duplicating the base record — a branch-level override is a delta on
  top of the company template, so central updates still flow through unless
  explicitly overridden.

---

## 7. Event Catalog (extend, don't fork)

Minimum canonical events other services rely on — keep names and payload shapes
stable; add new events rather than repurposing these:

- `order.placed`, `order.item.status_changed`, `order.completed`, `order.voided`, `order.refunded`
- `payment.captured`, `payment.failed`, `payment.refunded`
- `inventory.deducted`, `inventory.low_stock`, `inventory.oversell_risk`, `inventory.transfer_completed`
- `staff.clocked_in`, `staff.clocked_out`, `staff.shift_closed`
- `loyalty.points_accrued`, `loyalty.points_redeemed`
- `menu.updated`, `menu.item_86d`

---

## 8. Monolith-First Path (pragmatic default)

If the agent is starting a greenfield build and a full microservice split is
overkill for the current stage: implement as a modular monolith with clear
module boundaries mirroring §1 (order/inventory/payment/staff/loyalty/reporting
as separate modules/packages with their own internal APIs and an in-process event
bus), so it can be split into real services later without a rewrite. **Do not**
skip the event-driven boundaries just because it's one deployable — the invariants
in this file apply regardless of deployment topology.
