# coding-conventions.md — Language Patterns & Performance Boundaries

> Load this before writing or refactoring any code in this repository.

---

## 1. Recommended Stack (adapt if repo already establishes one — never mix conventions mid-repo)

- **Backend services:** TypeScript (Node.js) or a statically-typed language of the
  team's choice; strong typing is mandatory regardless of language chosen — no
  `any`/dynamic-typed escape hatches in domain logic.
- **Frontend (POS/KDS/Admin):** React + TypeScript, component library built on the
  design tokens in `design.md`.
- **Database:** PostgreSQL as system of record (ACID transactions matter — orders,
  payments, inventory ledgers are relational and transactional by nature). Redis
  for caching/session/real-time presence. An event bus (e.g., Kafka/NATS/Postgres
  LISTEN-NOTIFY for smaller deployments) for async domain events.
- **Realtime:** WebSockets (or a managed realtime service) for KDS/floor-plan/POS sync.

If the existing repository already uses a different stack, **follow the existing
stack** — these conventions describe patterns, not a mandate to rewrite tooling.

---

## 2. Naming Conventions

- **Files:** `kebab-case.ts` for modules, `PascalCase.tsx` for React components.
- **Domain types/DTOs:** PascalCase nouns matching the ubiquitous language in
  `database-and-api.md` (e.g., `OrderItem`, `StockMovement`, `PaymentIntent`) —
  never invent a synonym for a concept that already has a name in that doc.
- **Events:** `domain.entity_verb_past_tense` (e.g., `order.placed`,
  `inventory.deducted`) — see architecture.md §7 for the canonical list; extend,
  don't rename.
- **Money fields:** always suffixed `_minor` when storing integer minor units,
  e.g. `total_minor`, `unit_price_minor`. Never name a money field `amount` or
  `price` without the suffix — ambiguity here is how currency bugs happen.
- **Booleans:** prefix `is_`/`has_`/`can_` (`is_86d`, `has_paid`, `can_void`).
- **IDs:** UUIDv4/UUIDv7 for all entities that may be created offline (orders,
  payments, order items). Sequential IDs are acceptable only for purely
  server-side, never-offline-created entities (e.g., report snapshots).

---

## 3. Error Handling

- Domain errors are typed/classed, not raw strings — e.g., `InsufficientStockError`,
  `PaymentDeclinedError`, `InvalidStateTransitionError`. Never swallow an error from
  a payment or inventory mutation; it must surface to the caller and be logged with
  full context (order id, actor, attempted transition).
- Every mutating endpoint returns a consistent error envelope (see
  `database-and-api.md` §6 for the exact shape) — no ad hoc error formats per module.
- **Never fail silently on a partial batch.** If deducting stock for 5 order items
  and item 3 fails, the whole operation rolls back inside a DB transaction — no
  partial deductions left dangling.
- State-machine violations (architecture.md §2) throw
  `InvalidStateTransitionError` and are always logged as a warning even if
  handled gracefully — repeated occurrences indicate a client bug worth surfacing.

---

## 4. Performance Boundaries (hard limits, not suggestions)

- **No N+1 queries** in any list endpoint (menu listing, order history, inventory
  report). Use joins/batched loaders. If reviewing generated code and it loops over
  a result set issuing one query per row, that is a defect, not a style preference.
- **POS order-placement endpoint** (`PLACED` transition) must complete in **<300ms
  p95** under normal load — this is the path a customer is standing in front of;
  do not add synchronous calls to non-critical services (loyalty, reporting) on this
  path. Those subscribe to `order.placed` asynchronously instead.
- **KDS ticket push latency** target: **<500ms** from `order.placed`/status-change
  event to ticket appearing on the kitchen screen.
- **Reporting/analytics queries** must never run against the live transactional
  tables under load-bearing OLTP paths — use read replicas or a
  materialized/aggregate reporting store. A manager pulling a monthly P&L must
  never be able to slow down the POS.
- **Pagination is mandatory** on every list endpoint that can grow unbounded
  (orders, stock movements, audit log) — no "return all rows" endpoints in
  production code.
- Database indices are required on every foreign key used in a WHERE/JOIN and on
  every column used for the state-machine queries (e.g., "all orders currently
  `IN_PREPARATION` for branch X").

---

## 5. Concurrency & Idempotency Patterns

- Any endpoint that mutates money or stock must accept and honor an
  `Idempotency-Key` header; duplicate keys within the dedup window return the
  original result, not a re-execution.
- Use optimistic concurrency control (version column) on entities that can be
  edited from multiple terminals concurrently (order, table, till session) —
  reject stale writes with a clear conflict error rather than last-write-wins.
- Background workers (inventory deduction, loyalty accrual, report aggregation)
  must be safe to re-run against the same event (at-least-once delivery
  assumption) — design consumers to be idempotent via a processed-event-id ledger,
  not "assume exactly-once."

---

## 6. Testing Expectations at Code-Review Time

(Full detail in `testing.md` — summarized here as a coding-time reminder.)
- New domain logic ships with unit tests in the same PR, not "added later."
- Any change to the order state machine, payment flow, or inventory deduction
  requires an integration test exercising the actual transition, not just a
  mocked-out unit test of the surrounding code.

---

## 7. Git & Commit Conventions

- Conventional commits: `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`,
  scoped where useful (`feat(pos): add split-bill support`).
- One logical change per commit; do not bundle a schema migration with an
  unrelated UI change.
- PR description must state: which state-machine transitions are touched (if
  any), whether monetary/inventory logic is affected, and what tests were added.
- Never commit secrets, API keys, or payment gateway credentials — these are
  environment-injected only.

---

## 8. Code Style Baseline

- Formatter/linter config in the repo is authoritative — do not hand-format
  against it.
- Prefer small, single-purpose functions over large branching handlers,
  especially in state-machine transition handlers — one function per transition
  is easier to test and audit than one giant `switch`.
- Comments explain *why*, not *what* — especially around any business rule that
  isn't obvious from the code (e.g., "deduct inventory at IN_PREPARATION not
  COMPLETED, see architecture.md §4").
- No magic numbers for thresholds (low-stock point, SLA timers, tax rates) —
  these are configuration, not literals in code.
