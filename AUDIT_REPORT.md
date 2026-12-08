# CaféOS — Full Application Audit

Date: 2026-12-09 · Scope: whole monorepo (`services/monolith`, `apps/pos-terminal`, `apps/kds`, `apps/admin-dashboard`, `packages/design-system`, `PLAN/`)

How this was done: every source file was read and compared against the specs in `PLAN/`. TypeScript type-check passes for all four packages (`tsc --noEmit`, zero errors). The vitest suite was **not** run because it writes to the live `dev.db` (see §6).

Priority legend: **P0** = fix before anyone uses this with real money or real staff · **P1** = broken or wrong behaviour · **P2** = missing / half-built · **P3** = polish / optimisation

---

## 0. Top 10 — do these first

| # | Pri | Problem | Where |
|---|-----|---------|-------|
| 1 | P0 | Any cashier can reset a manager's PIN, then use it to approve voids/refunds (staff CRUD has no permission check) | `staff.controller.ts:479, 516, 560` |
| 2 | P0 | Client sends modifier prices; server trusts them. Negative `price_delta_minor` or negative `quantity` = free/negative orders | `order.controller.ts:165-217`, `:40` |
| 3 | P0 | Payment `amount_minor` not validated (negative, zero, string accepted) | `payment.controller.ts:13, 58` |
| 4 | P0 | KDS has no login; it hard-codes cashier PIN `1234` in every request | `apps/kds/src/App.tsx:60, 75, 160, 191` |
| 5 | P0 | Any staff member can create a 100%-off coupon (coupon CRUD has no permission check) | `order.controller.ts:662, 675, 698` |
| 6 | P0 | Customer names + order history are public: `/api/loyalty/lookup` and `/api/customers` need no auth; portal renders data with `innerHTML` (stored XSS) | `index.ts:29, 312-318, 386` |
| 7 | P1 | Admin login screen is pre-filled with `admin@cafeos.dev / CafeOS-2026-Secure!` but seed creates `admin@cafeos.com / admin123` → default login fails | `admin App.tsx:52-53`, `run.bat`, `seed.ts:15-16` |
| 8 | P1 | Deleting a branch always fails: branch creation auto-seeds ingredients, so the FK blocks the delete (500) | `index.ts:544-551, 589` |
| 9 | P1 | KDS location switcher resets on every live event (stale closure sends `branchId=` empty → falls back to Downtown) | `apps/kds/src/App.tsx:46-49, 113-140` |
| 10 | P1 | Cash over-tender is stored as the full tendered amount (not net of change) → sales, till "expected" and variance are all inflated | `payment.controller.ts:58-68`, `staff.controller.ts:311-324` |

---

## 1. Security (P0)

### 1.1 Authorization holes
- **Staff management has no `requirePermission`.** `POST/PUT/DELETE /api/staff` only check "not admin → same branch, can't create admin/manager". A cashier can therefore:
  - hire staff, terminate their own manager (`DELETE /api/staff/:id`),
  - change a manager's PIN (`PUT /api/staff/:id {pin}` — the role check only blocks *promoting*, not editing an existing manager),
  - then use that PIN as `x-manager-pin` to approve voids and refunds.
  Fix: add `requirePermission('staff:manage')`, and forbid non-admins from editing anyone whose current role is manager/admin.
- **Coupons:** list/create/delete only require login. Add `requirePermission('menu:edit')` or a new `promo:manage`.
- **Suppliers & purchase orders:** no permission check, and `branch_id` is taken from the request body/query (`inventory.controller.ts:368, 387, 408, 435`). Submit/receive PO has no check at all (`:466, :480`). Anyone can inject stock into any branch.
- **Cross-branch access (IDOR):** `GET /orders?branchId=…` (`order.controller.ts:525`), `GET /orders/:id`, item-status, void, payments, refunds, till endpoints (`/till/expected|history/:id`, `/till/close`) never check that the record belongs to the caller's branch.
- **Audit logs** are global — a branch manager sees every branch (`reporting.controller.ts:232`).
- **Manager approval** accepts a manager PIN from *any* branch (`auth.ts:178-190`).
- **Seeded roles:** only `cashier`, `manager`, `admin` exist in the `Role` table. The admin UI lets you hire `barista`, `kitchen`, `supervisor` (`admin App.tsx:2286-2288`) — those users get zero permissions but can still create orders (order routes only call `authenticate`).

### 1.2 Authentication
- **PIN login is O(n) bcrypt.** Every PIN request loads all active staff and runs `bcrypt.compare` one by one (`auth.ts:57-67`, `staff.controller.ts:20-30`). ~70 ms per compare → 50 staff ≈ 3.5 s *per request*. Also: PINs are not unique, so two staff with the same PIN log in as whoever is first.
  Fix: require `staff_id` (or terminal-scoped staff list) + PIN, or store a fast keyed HMAC of the PIN for lookup and bcrypt for verify; enforce unique PIN per branch.
- **No rate limiting** on `/verify-pin`, `/login`, or `x-staff-pin` → a 4-digit PIN is brute-forced in ≤10 000 requests. Add lockout/backoff.
- **`x-staff-pin` header as a credential on every request** — PIN travels with every call and is re-hashed each time. Use the token only.
- **JWT secret has a hard-coded fallback** `'cafeos-secret-key-2026'` (`auth.ts:6`). Fail startup if `JWT_SECRET` is missing.
- Signature compared with `!==` (`auth.ts:37`) — use `crypto.timingSafeEqual`.
- Hand-rolled JWT: consider `jose`/`jsonwebtoken`. No revocation; terminated staff keep working tokens for 12 h only because the profile is re-checked (good) — keep that.
- **Password/PIN hashes are returned** in hire/update responses (`staff.controller.ts:508, 552`). Use `select`.

### 1.3 Data exposure
- `GET /api/loyalty/lookup?query=` — unauthenticated, substring match on `name`, returns customer + last 5 orders. Anyone can enumerate customers.
- `GET /api/customers` — unauthenticated full customer list incl. `allergens_notes`.
- `GET /api/tables`, `GET /api/menu` (with recipes/ingredient data) — unauthenticated.
- **Loyalty portal XSS:** item names/status inserted via `innerHTML` (`index.ts:312-318`). A menu item named `<img src=x onerror=…>` executes for every visitor.
- **WebSocket** has no auth and broadcasts every branch's events (orders, stock) to any client (`index.ts:599-664`).
- **CORS** is `cors()` wide open (`index.ts:18`).
- `contact_hashed` is used as a plain lookup string — no hashing happens anywhere; PLAN §7 privacy requirements (encryption, erasure) are not implemented.

---

## 2. Broken or wrong behaviour (P1)

### 2.1 Orders
- **Price tampering:** modifiers come from the POS with their own `price_delta_minor`, saved verbatim and summed into totals. Server must look modifiers up from the `Modifier` table by ID.
- **Quantity** not validated (negative, 0, decimals, strings).
- **`order_type`** not validated against the allowed list.
- **Double stock-deduction race:** when an item jumps from `new` → `in_progress`, the controller publishes `in_progress` twice (`order.controller.ts:353-387`) and "fixes" it with a 50 ms `setTimeout`. The idempotency check in the inventory subscriber is a non-atomic find-then-create (`inventory.controller.ts:37-47`). Under load both runs pass the check. Fix: deduct inside the same DB transaction as the status update, keyed by a unique `(reference_id, ingredient_id, reason)` constraint.
- **Void** does not reverse stock deductions, does not release coupon usage, and voiding a *paid* order leaves the money captured with no refund.
- **No transactions** anywhere in order placement/void (multiple writes can half-succeed).
- **Abandoned orders:** if checkout fails after step 1, a `DRAFT` order is left behind; closing the payment modal leaves a `PLACED` unpaid order on the KDS. Nothing ever sets `ABANDONED`.
- `GET /orders` `limit` is unbounded (`?limit=100000`).

### 2.2 Coupons
- Created codes are upper-cased (`order.controller.ts:683`), lookup uses the raw input (`:588`) → `summer10` fails, `SUMMER10` works.
- `used_count` is incremented on every apply, even when re-applying to the same order (`:627-650`); never decremented on void.
- `rules.value` not validated (a 500% or negative discount is accepted).
- There is **no coupon entry in the POS**, so coupons can be created but never used.

### 2.3 Payments
- `amount_minor` unvalidated (negative = money out). `method` unvalidated.
- Over-payment guard only runs when `remaining > 0` (`payment.controller.ts:58`) — once paid, any further payment of any size is accepted.
- **Cash change is not modelled:** tendering $20 on a $4.75 order stores a $20 captured payment. Sales reports, loyalty points (20 pts instead of 4) and till expected cash are all wrong. Store `amount_minor = applied` and `tendered/change` separately.
- Payments allowed on `DRAFT` orders (total is 0).
- Concurrent requests with the same idempotency key → unique-constraint 500 instead of the cached result.
- **POS idempotency key is useless:** `idemp_${orderId}_${Date.now()}` is new on every click (`pos App.tsx:428`). Generate once per payment attempt.
- **Refund:** works on any order state (DRAFT, VOIDED…), sets status `REFUNDED` even for a partial refund, is not transactional, refunding a loyalty payment does **not** return the points, and the points claw-back can push a balance negative.
- Loyalty accrual happens outside the payment transaction.

### 2.4 Till / shifts
- Expected cash is computed from orders *created* after the session opened (`staff.controller.ts:311-320`), not payments *taken* in the session. Orders started before opening are missed; cash refunds (status `refunded`) are ignored.
- Any authenticated user can close any till session.
- `clock-in` / `clock-out` endpoints exist but **no app calls them** — shifts are never recorded, so `Shift.till_session_id` linking never happens.

### 2.5 Inventory
- Alt-milk logic crashes if a modifier has no `name` (`inventory.controller.ts:63`), treats any non-oat "milk" as almond, and deducts a hard-coded 200 ml regardless of cup size.
- Recipes point to Downtown ingredient IDs and are re-mapped to other branches **by ingredient name** (`:70-80`). Renaming an ingredient silently stops deductions.
- Ingredient list is N+1: one `aggregate` query per ingredient (`:181-187`). Use one `groupBy`.
- PO receive always receives the full ordered quantity — no partial receipt, no cancel, `expected_at` never set, `unit_cost_minor` never used for costing.
- Stock deduction is not in a transaction.

### 2.6 Reporting
- **COGS uses fake costs** hard-coded by ingredient name (`reporting.controller.ts:195-202`) and the same table is duplicated in the admin UI (`admin App.tsx:473-490`). Real PO costs are ignored. Revenue uses `base_price_minor`, not the price actually charged; no date filter (all-time).
- "Today" uses the **server's** midnight, not the branch timezone.
- Category revenue ignores modifiers and discounts.
- Admin hourly chart + donut are computed from only the **last 20 orders** fetched for the table (`admin fetchOrders limit=20`) — the charts are wrong on any real day. Add a server-side aggregate endpoint.
- `/reports/sales-summary` (Z-report) exists but **no UI uses it**.

### 2.7 Branches & menu
- **Branch delete always fails** for UI-created branches (auto-seeded ingredients block the FK). Either cascade/soft-delete or block with a proper 409 message.
- Branch create: falls back to `company_id = ''` if no branch exists; 9 ingredient inserts are not in a transaction; no audit log.
- Branch update/delete: no audit log, no validation.
- Menu item create: `base_price_minor` not validated (`parseInt('abc')` = NaN); `station` free text.
- Admin offers station `bar` (`admin App.tsx:1968`) but the KDS only has `kitchen` / `espresso` tabs → `bar` items only show under "All".

### 2.8 Frontend bugs
- **POS cart double-increment in dev:** `updated[i].quantity += 1` mutates the existing object inside a state updater (`pos App.tsx:294, 333`). React StrictMode runs updaters twice → +2. Use `{...item, quantity: item.quantity + 1}`.
- **POS loyalty payment always fails:** the button is offered but there is no customer picker, so orders have no `customer_id` → `CUSTOMER_REQUIRED`.
- **POS dine-in has no table:** tables are fetched but `table_id: null` is always sent; table status logic on the backend is dead code.
- POS shows "Payment Successful! Order Completed." when the order is actually still `PLACED/IN_PREPARATION`.
- POS/KDS **WebSocket leaks:** `connectWebSocket()` runs on every effect re-run with no cleanup; `onclose` schedules reconnects forever, even after lock/unmount → duplicate sockets and duplicate handlers.
- KDS fetches only the latest 30 orders (any status) then filters → during a rush, older active tickets disappear.
- KDS chimes for orders from **every** branch.
- Admin token kept in React state only → page refresh logs you out.
- Close-till uses `prompt()`, everything else uses `alert()`/`confirm()` (blocks the UI, not touch-friendly).
- API URLs hard-coded to `http://localhost:4000` in all three apps — no env config, can't deploy.

---

## 3. Not built / half-built (P2)

Compared with `PLAN/architecture.md`, `database-and-api.md`, `design.md` and `CHANGES.md`:

**Missing UI for existing backend features**
- Void order (manager PIN) — backend only.
- Refund — backend only.
- Apply coupon at POS.
- Clock in / clock out.
- Z-report / sales summary.
- Payment reconcile (`/payments/reconcile`).
- Stock movement ledger viewer (`/inventory/movements`).

**Missing features (schema or plan exists, no code)**
- Offline-first POS/KDS: local write-ahead log, `POST /sync/batch`, `client_generated_id` (column exists, unused).
- Table / floor management, seating, table status UI.
- Reservations (`Reservation` model unused).
- Customer management: create/register customers, edit, PII handling, right-to-erasure.
- Loyalty tiers: `tier` is never recalculated; no rules engine.
- Menu editing: no edit of name/price/category, no category CRUD, no modifier/modifier-group editor (POS hard-codes Small/Medium/Large and milk options with hard-coded prices), no recipe/BOM editor, `recipe_version` never increments.
- Branch overrides: price override and 86-list exist in schema and are enforced in `add item`, but there is no UI to set them; no `menu.item_86d` event.
- Stock transfers between branches (only manual ±adjust exists; no paired transfer_out/transfer_in with `inventory.transfer_completed`).
- Purchase orders: partial receive, cancel, supplier edit/delete, expected dates.
- Manual discounts with manager approval / `pricing:override`.
- Real payment gateway (card is mocked; `gateway_ref: 'declined'` is a test hook in production code).
- Receipts (print/email), cash-drawer kick, kitchen ticket printing.
- Waiter mobile app, kiosk/online/delivery channels (listed in plan and allowed as `order_type`, no client).
- Events in PLAN §7 never emitted: `order.refunded`, `inventory.deducted`, `inventory.transfer_completed`, `loyalty.points_redeemed`, `menu.updated`, `menu.item_86d`.
- Dine-in completion: reaching `COMPLETED` requires all items `served`; there's no POS screen to mark served or pay a served table later (pay-at-table flow).
- KDS "offline — showing last synced state" indicator (plan §5).

---

## 4. Remove / clean up

| Item | Why |
|------|-----|
| `services/monolith/src/test-post.ts` | Scratch script with a hard-coded table UUID and PIN. |
| `services/monolith/src/inspect-db.ts` | Debug dump of DB; move to `scripts/` or delete. |
| Hard-coded PIN `1234` in KDS | Security hole (see 1.1). Replace with KDS device login. |
| Pre-filled admin email/password in `admin App.tsx:52-53` | Credentials in client bundle; also wrong. |
| Demo credentials printed in `run.bat` | Fine for dev, must not ship. |
| Fake ingredient-cost tables (backend + frontend copy) | Replace with real cost data. |
| `gateway_ref === 'declined' / 'timeout'` mock branches | Move behind a test/mock gateway adapter. |
| Verbose `console.log` of every event payload (`event-bus.ts:10`) and every audit write | Noise + leaks data into logs. Use a leveled logger (pino). |
| Prisma `log: ['info', …]` | Too chatty for production. |
| Unused imports (`requireManagerApproval` in inventory controller, `requirePermission` unused in order/payment) | Dead code. |
| Duplicate `// 7.` route comments in `staff.controller.ts` | Minor. |
| Inline 270-line HTML loyalty portal inside `index.ts` | Move to its own static file / small app. |

---

## 5. Architecture & code quality (P2–P3)

- **3 giant single-file apps:** `admin-dashboard/App.tsx` is 2 451 lines with ~70 `useState`s; POS 929; KDS 437. Split into pages/components, an `api/` client, and hooks (`useAuth`, `useWebSocket`, `useOrders`).
- **No shared API client / types:** every call repeats `fetch` + headers + error handling; types are `any` everywhere (`useState<any[]>`). Create a shared `packages/api-client` with typed responses (or generate from a schema) and use React Query/TanStack Query for caching, retries and loading states.
- **No input validation layer.** Add `zod` schemas per route; that alone closes most of §2.
- **Business logic in controllers.** Move to services (`OrderService`, `PaymentService`) so it can be tested without HTTP and wrapped in transactions.
- **Event bus is in-process `EventEmitter`** with fire-and-forget `setImmediate`. If the process dies after a write but before the handler, stock is never deducted. Use an outbox table or do side effects inside the transaction.
- **SQLite** with hard-coded `file:./dev.db` in `schema.prisma`. Move URL to `DATABASE_URL`; plan for Postgres before multi-branch production use (concurrency, row locks).
- **Schema gaps:** no indexes on hot filters (`Order.branch_id, created_at`, `OrderItem.order_id`, `StockMovement.ingredient_id`, `Payment.order_id`); `Role.permissions` and `Coupon.rules` are JSON strings; no unique `(branch_id, name)` on `Ingredient`; `Order.terminal_id` is required but the API defaults it to `''` (FK will fail).
- **Error envelope** mostly follows the plan, but `txnError` objects are thrown as plain objects and caught by duck-typing.
- **No Express error middleware, no helmet, no request logging, no graceful shutdown** (`prisma.$disconnect`, closing sockets).
- **Builds:** `npm run build` for the monolith uses `tsc` but `rootDir: ./src` excludes `prisma/seed.ts`; design-system is consumed as raw TS source (`main: src/index.ts`) — fine for Vite, but no versioned build.

---

## 6. Testing (P2)

- Single integration file `monolith.spec.ts` (18 tests) runs **against the real `dev.db`** and never cleans up — every run pollutes your dev data with "Test Company" rows. Use a separate `DATABASE_URL` (e.g. `file:./test.db`) reset per run.
- Tests call helpers directly; **no HTTP-level tests**, so none of the authorization holes above are covered.
- **Zero frontend tests**.
- No CI config, no lint (ESLint/Prettier not installed).
- Missing tests that matter most: permission matrix per route, negative/invalid amounts, coupon limits, double-deduction race, till variance with change and refunds, branch isolation.

---

## 7. Performance & optimisation (P3)

**Backend**
- PIN auth bcrypt loop (see 1.2) — the biggest latency hit in the whole system; it runs on every KDS request because KDS uses `x-staff-pin`.
- `authenticate` does 2 queries per request (staff + role). Cache role permissions in memory (they rarely change).
- N+1 queries: ingredient stock (`inventory.controller.ts:181`), COGS per menu item (`reporting.controller.ts:174`), branch ingredient seeding (`index.ts:544`), recipe name mapping per line.
- Current stock = `SUM` over the whole ledger every read. Fine now; add a cached `current_qty` projection or periodic snapshots once the ledger grows (plan allows a derived cache).
- KPIs run 3 queries that could be one `groupBy`/`aggregate`.
- `GET /api/menu` sends recipes + full ingredient rows to every POS (public). Split into a POS menu endpoint (no recipes) and an admin endpoint.
- WebSocket broadcasts everything to everyone; clients then refetch the whole order list. Add per-branch/per-station rooms and push the changed order instead of triggering a refetch.

**Frontend**
- KDS re-renders the entire app every second (`setInterval` → `setTime`). Move the timer into a small `<ElapsedTime>` component per ticket.
- No memoisation in 2 000-line components; every keystroke in any admin form re-renders every tab.
- Google Fonts loaded from the internet (`index.css:2`) — POS/KDS should work offline; self-host the fonts.
- Code-split admin tabs with `React.lazy`.
- 359 inline `style={{…}}` objects across apps (admin 249, POS 86, KDS 24) — new objects every render and impossible to theme. Move to CSS classes / design-system components.

---

## 8. Design & UX upgrade

### 8.1 Design-system problems
- **Accessibility guardrails from `PLAN/design.md` §7 are not met:**
  - zero `aria-*` attributes or `role`s in any app or component;
  - Modal has no focus trap, no `Esc` to close, no `role="dialog"`/`aria-modal`, close button is a bare "✕" with no label;
  - PIN keypad has no physical keyboard support;
  - no `@media (prefers-reduced-motion)`; no visible flat focus ring;
  - neomorphic low-contrast surfaces (`#F0F2F6` on `#F0F2F6` with shadow only) — check every text/surface pair for WCAG AA.
- **Dark mode** tokens exist (`.dark`, `[data-theme="dark"]`) but nothing toggles them. KDS ignores the tokens and hard-codes 16 hex colours instead; the loyalty portal has its own separate palette.
- **No responsive layout** — no `@media` queries at all. POS is meant for tablets; admin breaks on small screens.
- Components missing that every screen re-implements inline: `Table`, `Tabs`, `Select`, `Toast`, `ConfirmDialog`, `EmptyState`, `Skeleton`, `PageHeader`, `StatTile`, `Chart` container.
- Only 7 components; `Toggle` used once.

### 8.2 POS
- Order type + table always visible at top (plan §8.1) — currently chosen in a modal *after* "Charge".
- Customer search/attach (needed for loyalty) and coupon entry in the ticket panel.
- Modifiers driven by DB modifier groups (min/max select), not hard-coded size/milk.
- Replace `alert/prompt` with toasts and a proper cash-count dialog (denomination counter).
- Cash tender screen: quick-cash buttons ($5/$10/$20/exact), change due shown large.
- Item search, favourites, and 86'd items greyed out (not just rejected on add).
- Auto-lock after inactivity; staff name + shift timer in header.
- Void/refund flows with manager PIN modal.
- Receipt preview / print / email.

### 8.3 KDS
- Real device login; per-station swim-lanes (plan §8.2) instead of a flat grid.
- 64 px minimum bump targets, larger type for distance reading.
- Recall last bumped ticket; all-day item counts ("6× Latte pending").
- Offline/connection banner; chime only for own branch and station, with mute.
- Show modifiers prominently (oat milk, large) — they're what baristas actually need.

### 8.4 Admin dashboard
- Split into routed pages with a proper sidebar, breadcrumbs, persistent login.
- Date-range picker for every report; real aggregates from the server; CSV export.
- Charts: use a chart library or a flat chart container (plan §8.3 says no neomorphism on data). Add sales by day/week, top items, staff performance, labour vs sales.
- Menu editor with recipe builder and live margin from real PO costs.
- Branch overrides (price/86) per branch matrix.
- Inventory: movement history, transfer between branches, stock count sheet, low-stock list with "create PO" button.
- Customer & loyalty management.
- Tables with sorting, search, pagination, empty and loading states.
- Toasts instead of `alert()`; confirm dialogs instead of `confirm()`.

### 8.5 Loyalty portal
- Pre-fills "Tx Customer" and auto-searches on load — remove. Needs real customer auth (phone + OTP or a QR card), not name search.

---

## 9. Suggested order of work

1. **Security sprint (P0):** permission checks on staff/coupon/PO/supplier routes; branch scoping helper; zod validation on all write routes; server-side modifier pricing; lock down public endpoints & WebSocket; KDS login; rate limiting; JWT secret required; strip hashes from responses; fix portal XSS.
2. **Correctness sprint (P1):** transactions for order place/void/payment/refund/stock; atomic stock deduction; cash change model; till expected by payment time; coupon fixes; branch delete; admin default creds; KDS stale branch; POS cart mutation; WebSocket cleanup; idempotency key.
3. **Foundations:** split apps into components, shared typed API client + React Query, env config for API URLs, test DB isolation, HTTP permission tests, ESLint, CI.
4. **Missing features (P2):** void/refund/coupon/customer UI in POS, tables, menu & recipe editor, branch overrides, stock transfers, Z-report, clock-in.
5. **Design upgrade:** accessibility pass, responsive layouts, dark mode toggle, KDS swim-lanes, new DS components, remove inline styles.
6. **Scale:** Postgres, indexes, outbox for events, offline sync.
