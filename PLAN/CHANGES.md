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
