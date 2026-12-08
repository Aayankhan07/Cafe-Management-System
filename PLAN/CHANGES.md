# CHANGES.md — Additional Specifications & Implementations

This document tracks all new design decisions, architectural changes, role permissions, and interface updates implemented in CaféOS. These configurations are additive and supplement the initial design docs in this folder.

---

## 1. Multi-Branch Café Architecture
* **Dual-Store Seeding:**
  - Seeded `"Downtown Main St."` (original) and `"Uptown Coffee Hub"` store branches.
  - Assigned separate POS terminals, KDS terminals, cashier accounts, and starting stock balance ledgers.
* **POS Dynamic Branching:**
  - Cashier verification payload returns their home branch name and associated terminal list.
  - Register till session openings, floats, checkouts, and customer transactions are automatically dispatched using the cashier's active branch terminal ID (`pos-terminal-01` or `pos-terminal-02`).
* **KDS Active Location Selector:**
  - Added a **Location** dropdown selector in the top-right KDS header so that kitchen operators can switch views and bump tickets for whichever store kitchen they are active in.
* **HQ global location switcher:**
  - Added a dropdown selector in the dashboard sub-header allowing system administrators to toggle branches to filter KPI metrics, COGS charts, transaction logs, and stock lists.

---

## 2. Owner vs. Manager Role Separation
* **Tab Visibility Guards (Dashboard):**
  - **Locations** (Branch CRUD) and **Menu Options** tabs are hidden from Branch Managers and visible only to Café Owners (`admin` role).
  - A fallback route forces managers to the `'analytics'` dashboard if they attempt to navigate to hidden panels directly.
* **Scoped Employee CRUD Controls:**
  - Hires, updates, listings, and terminations are routed through scoped API controllers (`/api/staff`):
    - **Branch Managers:** Can view, hire, update, and terminate employees *only for their home branch*. They are blocked from selecting other branches and cannot promote employees to Manager or Admin roles.
    - **Café Owners (Admin):** Retain global CRUD scopes across all company locations.
* **Backend API Permission Checks:**
  - Menu CRUD routes (`POST /api/menu/items`, `DELETE /api/menu/items/:id`, and `POST /api/menu/items/:id/restore`) are secured with `requirePermission('menu:edit')`.
  - Branch CRUD routes (`POST /api/branches`, `PUT /api/branches/:id`, and `DELETE /api/branches/:id`) are secured with `requirePermission('staff:manage')`.

---

## 3. Dynamic Recipe-to-Branch Inventory Routing
* **Local Branch Ingredient Resolution:**
  - When order items transition to `in_progress` status, the stock-deduction handler resolves recipe BOM lines (which point to default Downtown ingredient IDs) and maps them to the *corresponding local branch ingredient ID* matched by name (e.g., deducting whole milk from Uptown's ledger when an Uptown cashier completes a Caffè Latte).
* **Automatic Branch Seeding:**
  - Creating a new branch via the Admin Dashboard automatically seeds a full suite of default ingredients (e.g. Espresso Roast Beans, Whole Milk, Oat Milk, Pastries) with zero starting balances so that order recipes resolve and function immediately.

---

## 4. POS UI & UX Refinements
* **High Contrast Surfaces:**
  - Changed the POS header and current ticket sidebar background from the grey body background to a clean, solid `#FFFFFF` card background with a soft drop shadow, creating visual separation.
* **Tactile Quantity Adjusters:**
  - Replaced flat blocks of increment/decrement buttons (`-` `1` `+`) in the cart list with unified neomorphic inset pill-selectors:
    - Inner selectors are styled within a pressed-depth box (`var(--elevation-pressed)`) containing standard math glyphs (`–` and `+`) with responsive color triggers (red for minus, green for plus).
* **Tactile Gradient Call-to-Actions:**
  - Styled the **Charge / Checkout** action button with a primary terracotta gradient (`var(--accent-primary-gradient)`), rounded borders, and hover micro-animations.

---

## 5. Soft-Deleted Menu Items & Restoration
* **Query Parameter Filtering:**
  - Extended `/api/menu` to accept `?include_archived=true`, allowing the Admin Dashboard to list soft-deleted/archived menu items.
* **Interactive Restoration:**
  - Added **Restore Item** action controls in the Menu tab and registered `POST /api/menu/items/:id/restore` in the server routes.

---

## 6. Dynamic POS Billing & Checkout Reconciliation
* **Dynamic Branch Tax Rate Routing:**
  - Cashier verification returns their home branch's regional tax rate (`branch_tax_rate`). The POS frontend loads this dynamically into states to perform checkout tax computations instead of relying on a hardcoded 8% value.
* **Checkout Balance Reconciliation:**
  - POS client tracks the finalized backend-returned order total (`orderTotalMinor`) upon order placement. Split payments are applied directly against this balance to ensure split receipts align without rounding mismatches.
* **Dynamic Expected Cash Float Prompt:**
  - Reconciles cash drawer counts by querying `GET /api/staff/till/expected/:sessionId` on close shift, pre-filling the counted input prompt with the computed expected float + cash receipts balance, and displaying it dynamically.
* **Shift Checkout History Panel:**
  - Added a **View History** button in the header of the POS terminal. Cashiers can click this button to review their shift's order checkout history, including order number, order type, timestamp, payment method, and total sales volume.

---

## 7. Transactional Loyalty Redemptions & Refund Transitions
* **Atomic Loyalty Redemptions:**
  - Wrapped loyalty account points deductions, loyalty ledger creation, and payment creation inside a Prisma transaction block (`$transaction`). If payment creation fails, the customer's points are automatically rolled back.
* **Refund Order State Transition:**
  - Reversing payments via the `/refund` endpoint transitions the order status to `'REFUNDED'`, satisfying the core state machine specifications (`COMPLETED` -> `REFUNDED`).
* **Stock Alert Branch Scoping:**
  - Manual stock adjustment alerts use `ingredient.branch_id` instead of `staff.branch_id` in the `inventory.low_stock` event payload, preventing cross-branch notification pollution when admins adjust records.

---

## 8. Premium Application Upgrades & Live Interactivity
* **Interactive HQ Sales Dashboard Visuals:**
  - Designed and embedded custom SVG visualization charts in the Owner's Admin Dashboard Analytics panel:
    - **Hourly Sales Trend:** A bar chart grouped by time blocks showing sales revenues dynamically updated from the transaction database.
    - **Order Ticket Type Mix:** An SVG segment Donut chart visualizing takeaways vs. dine-ins percentage ratios.
* **Centralized Coupon & Campaign Manager (Track B):**
  - Added new Coupon CRUD endpoints (`GET /api/orders/coupons/list`, `POST /api/orders/coupons/create`, and `POST /api/orders/coupons/delete/:id`) in the monolith.
  - Built an Admin Dashboard interface with code entry, percent vs. amount discount selectors, and campaign usage limits.
* **Supplier Purchase Order (PO) Logistics (Track C):**
  - Added supplier registry (`/inventory/suppliers`) and PO CRUD routes (`/inventory/purchase-orders`) in the backend.
  - Created a transactional PO reception routine that updates line statuses and logs `receiving` stock movements to increment physical ingredient balances in real-time.
  - Added an interactive PO compiler modal and active PO lifecycle manager inside the Admin Dashboard.
* **Self-Service Customer Loyalty Portal (Track E):**
  - Programmed a responsive, single-page dark-themed customer-facing portal rendered at `http://localhost:4000/loyalty`.
  - Customers can lookup points balances, tier standings (Bronze, Silver, Gold), and retrieve order histories dynamically.
* **KDS Sound Chime Notifications (Track D):**
  - Programmed a dual-tone synthetic chime using the HTML5 Web Audio API (`AudioContext`) that alerts kitchen staff whenever a new order is completed or prepared at the registers.
* **KDS Live Pulse Warnings (Track D):**
  - Styled visual alerts for pending kitchen tickets. Late tickets (5+ minutes) get warning amber borders with smooth hover pulses, and overdue tickets (10+ minutes) get red borders with rapid pulsating drop-shadow glows to focus kitchen throughput.
* **Interactive Recipe Cost & Margin Analyzer:**
  - Integrated nested ingredient lookups inside the monolith menu routing logic.
  - Upgraded the Owner's Admin Dashboard Menu Options layout table to dynamically compute raw ingredients cost of goods sold (COGS) based on recipe formulas.
  - Added warning badge margins (success for >=70%, warning for 50-69%, error for <50%) allowing managers to identify underpriced coffee or food menu campaigns.

---

## 9. Audit Remediation (see `AUDIT_REPORT.md` and `API-CHANGES.md`)
* **Security:** every write route checks permissions and branch scope; staff management limited to owners (company-wide) and managers (own branch, never manager/admin accounts); modifier prices, quantities and payment amounts validated server-side; KDS screens authenticate with a device key instead of a hard-coded PIN; coupons require `promo:manage`; customer data and tables require login; loyalty portal uses exact phone/email lookup and renders without `innerHTML`; PIN/password/manager-PIN attempts rate-limited; secrets come from env (dev values generated into a git-ignored file); WebSocket requires a token or device key and only delivers events for visible branches.
* **Correctness:** order placement, status changes, voids, payments and refunds run in transactions; stock is deducted exactly once per item (marker row) and restored on void; cash change stored separately (`tendered_minor`, `change_minor`); till expected cash uses applied amounts and cash refunds; coupons are case-insensitive and counted once per order; branch delete works for branches without history; KDS location no longer resets on live events; POS cart no longer double-increments.
* **New features:** POS void/refund with manager PIN, coupons, customer search/attach/create (loyalty payments), dine-in table selection, clock in/out; dashboard Sales Report (Z-report), Tables & Reservations, Customers, menu item edit, modifier and recipe editor (versioned), branch price overrides and 86 list, stock transfers between branches, partial PO receipt and cancel.
* **Performance:** PIN login is one indexed lookup + one bcrypt compare; role permissions cached; ingredient stock and reports use grouped queries; KDS tickets tick individually instead of re-rendering the whole screen every second; dashboard charts use a server-side hourly report for the whole day.
* **Removed:** scratch scripts, hard-coded credentials in client bundles, invented ingredient cost tables (costs now live on `Ingredient.unit_cost_minor`), mock gateway logic in the payment route (moved to a gateway adapter).
* **Tests:** run against a separate `prisma/test.db` reset each run; new HTTP-level tests cover the permission and validation fixes (39 tests).
