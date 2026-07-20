# design.md — CaféOS Design System (Neomorphism)

> Load this before any UI/UX work. Every component built for CaféOS must be
> expressed in these tokens — no ad hoc styling, no components that deviate from
> this system without an explicit, documented exception.

---

## 1. Design Philosophy

CaféOS uses **soft neomorphism** ("soft UI"): elements appear extruded from or
pressed into a single-tone background, using dual-directional soft shadows rather
than flat fills or hard borders. The effect should read as calm, tactile, and
premium — never gaudy or overly skeuomorphic.

**Critical constraint:** neomorphism is notoriously bad for accessibility
(low contrast, weak affordances, ambiguous interactive states) — this is a known,
real risk, not a stylistic footnote. This system therefore uses a **hybrid
approach**: neomorphic surfaces for structural/decorative chrome (cards, panels,
containers, toggles, dials), combined with high-contrast conventional treatments
for anything accessibility-critical (body text, primary CTAs, alerts, KDS timers,
error states). Never sacrifice legibility or interactive clarity for the aesthetic
— see §7.

---

## 2. Color Tokens

### 2.1 Base surface (light mode)
```
--bg-base:            #E6E9EF     /* the "clay" background everything sits on */
--surface-raised:     #E6E9EF     /* same hue as bg-base — neomorphism relies on shadow, not color, to show elevation */
--shadow-light:       #FFFFFF     /* top-left light source highlight */
--shadow-dark:        #B8BCC7     /* bottom-right shadow */
--shadow-dark-strong: #A3A8B5     /* used for "pressed/inset" states */
```

### 2.2 Base surface (dark mode)
```
--bg-base-dark:            #2B2F38
--surface-raised-dark:     #2B2F38
--shadow-light-dark:       #363B46   /* lighter highlight edge */
--shadow-dark-dark:        #1E2127   /* deeper shadow edge */
--shadow-dark-strong-dark: #15171B
```

### 2.3 Accent / brand
```
--accent-primary:     #C97B4A   /* warm espresso/terracotta — primary actions */
--accent-primary-hover: #B56A3C
--accent-secondary:   #6FA88A   /* sage green — success, confirmations, "ready" states */
--accent-info:        #5B8DBE   /* soft blue — informational */
```

### 2.4 Semantic / high-contrast (NOT neomorphic — flat, WCAG-compliant)
```
--text-primary:       #1F2229   (light mode) / #EDEFF3 (dark mode)
--text-secondary:     #5B5F6B   (light mode) / #A6ABB5 (dark mode)
--status-error:       #C0392B   (flat fill, white text on top)
--status-warning:     #C98A2C   (flat fill)
--status-success:     #3E8E5A   (flat fill)
--status-info:        #2E6DA4   (flat fill)
```
Rule: **status/alert colors are always flat, high-contrast fills — never
neomorphic soft-shadow treatments.** A "low stock" or "order overdue" alert must
never rely on subtle shadow depth to communicate urgency.

---

## 3. Shadow & Elevation System

Neomorphism is built entirely from shadow pairs. Define elevation as tokens, not
ad hoc box-shadow values per component.

```css
/* Raised / extruded (default resting state — buttons, cards, panels) */
--elevation-raised-sm:
  4px 4px 8px var(--shadow-dark),
  -4px -4px 8px var(--shadow-light);

--elevation-raised-md:
  8px 8px 16px var(--shadow-dark),
  -8px -8px 16px var(--shadow-light);

--elevation-raised-lg:
  12px 12px 24px var(--shadow-dark),
  -12px -12px 24px var(--shadow-light);

/* Pressed / inset (active/selected state — toggles, active tab, pressed button) */
--elevation-pressed:
  inset 4px 4px 8px var(--shadow-dark-strong),
  inset -4px -4px 8px var(--shadow-light);

/* Flat / disabled (no shadow, reduced opacity) */
--elevation-flat: none;
```

Rules:
- **Resting interactive elements = raised.** **Active/toggled/pressed = inset.**
  This raised↔pressed swap IS the primary affordance for "this is clickable and
  this is its current state" — do not rely on color alone.
- Never stack more than 2 elevation levels visually adjacent (e.g., a raised card
  containing a raised button reads as flat noise) — nest raised-in-flat or
  pressed-in-raised, not raised-in-raised.
- Corner radius scales with elevation: sm → `12px`, md → `16px`, lg → `24px`.
  Larger, softer radii reinforce the soft-clay feel; never use sharp corners
  (`0–4px`) on a neomorphic surface.

---

## 4. Typography

- **Font:** a clean geometric or humanist sans-serif (e.g., Inter, or the
  existing product's brand font if one is defined elsewhere) — avoid decorative
  fonts; neomorphism already carries visual softness, typography should be
  neutral and highly legible.
- **Scale** (px, desktop; POS/KDS touch screens use the "Touch" column):

| Role | Desktop/Admin | POS/KDS (touch) | Weight |
|---|---|---|---|
| Display (KDS ticket total, big numbers) | 32 | 40 | 700 |
| H1 (screen title) | 28 | 32 | 700 |
| H2 (section header) | 22 | 26 | 600 |
| Body | 16 | 18 | 400 |
| Body small / meta | 13 | 15 | 400 |
| Button label | 15 | 18 | 600 |

- **Contrast rule:** all text sits on flat `--text-primary`/`--text-secondary`
  tokens against the base surface, never colored to match surrounding shadow
  hues — text is the one place neomorphism yields entirely to legibility
  (minimum WCAG AA contrast ratio 4.5:1 for body text, 3:1 for large text).

---

## 5. Spacing & Layout Grid

- Base unit: **8px**. All padding/margin/gaps are multiples of 8 (4px allowed
  only for icon-to-label micro-spacing).
- Touch targets (POS/KDS): minimum **48×48px** hit area, with **12px** minimum
  gutter between adjacent tappable elements — cafés run on gloved/wet/fast hands,
  mis-taps are costly.
- Admin dashboard: standard 12-column responsive grid, 24px gutters.
- Card padding: 16px (sm card, e.g. menu item tile) / 24px (md/lg panels).

---

## 6. Core Components

### 6.1 Button
- **Primary action** (Place Order, Take Payment): raised, `--accent-primary`
  tinted surface (a subtle warm tint of the base clay, not a saturated flat
  fill — keep the neomorphic softness), white/high-contrast label text, raised
  shadow at rest, inset shadow on press, with a brief scale-down (0.97) on
  press for tactile feedback.
- **Secondary action:** raised, neutral clay surface, `--text-primary` label.
- **Destructive** (Void, Refund, Delete): raised at rest, but label and icon use
  `--status-error` (flat, high-contrast) — the *surface* stays neomorphic, the
  *semantic color* stays flat/accessible.
- **Disabled:** flat elevation, 40% opacity, no shadow — must look inert, not
  just dimmed.

### 6.2 Card / Panel
- Menu item tiles, order summary panels, inventory rows: raised-sm/md,
  16–24px radius, no border (shadows alone define edges).
- Selected/active card (e.g., selected order in a list): swap to inset elevation
  + a 2px `--accent-primary` outline — outline is required here because inset
  shadow alone is too subtle a signal for "selected" at a glance; this is a
  deliberate accessibility exception to "shadow alone" affordance.

### 6.3 Input Fields
- Neomorphic **inset** styling by default (fields look "pressed into" the
  surface, signaling "type here"), with a clear flat-colored focus ring
  (`--accent-info`, 2px) on focus — inset shadow alone is not sufficient focus
  indication for keyboard/accessibility users.
- Numeric keypad (POS cash entry, PIN entry): large raised circular/rounded-square
  keys, inset on press, minimum 64×64px on POS touch screens.

### 6.4 Toggle / Switch
- Classic neomorphic toggle: track is inset, knob is raised; knob position +
  an accent-colored fill on the active side (not just position) communicates
  state — never position-only, since that fails for anyone who can't perceive
  subtle depth shift.

### 6.5 Status Badges & Alerts (order status, low-stock, SLA-breach)
- **Always flat, never neomorphic.** Solid-fill rounded pill using the semantic
  status colors (§2.4), white/high-contrast text, optional icon. This is the one
  component category exempt from the soft-shadow system entirely, by design —
  alerts must be unambiguous at a glance across a noisy, busy kitchen environment.

### 6.6 Modal / Dialog (manager approval, void confirmation)
- Raised-lg surface, elevated above a dimmed flat scrim (`rgba(0,0,0,0.4)` over
  the background — the scrim is flat/dark, not neomorphic, to clearly separate
  modal-layer from base-layer).
- Destructive confirmations always pair a flat `--status-error` icon/heading
  with the neomorphic card body — never let the "are you sure you want to void
  this $40 order" moment hide behind subtle styling.

### 6.7 Navigation (Admin Dashboard sidebar / POS top bar)
- Sidebar: flat base panel (slightly darker tint of `--bg-base`, not a shadow
  trick) containing raised nav-item pills; active nav item = inset + accent
  color icon/text.
- POS top bar: raised strip housing order-type selector (dine-in/takeaway/
  delivery) as a segmented control — active segment inset, inactive raised.

---

## 7. Accessibility Guardrails (mandatory, not optional polish)

1. **Never encode state through shadow depth alone.** Every raised/pressed
   distinction must be paired with a secondary signal (color, icon, outline, or
   text) for anyone who has difficulty perceiving subtle shadow contrast.
2. **All body text and numerals meet WCAG AA contrast** against their
   background — this overrides "keep it monochrome" neomorphic purity every time
   there's a conflict. Numbers on a POS/KDS (prices, quantities, timers) are
   operationally critical; legibility wins.
3. **Focus states are always visible and flat-colored** (never rely on inset
   shadow as the sole focus indicator) — required for keyboard nav on the admin
   dashboard and for switch/assistive-input support.
4. **Status/alert color is never the only signal** — pair with icon and text
   label (e.g., not just a red pill, but a red pill with a "!" icon and the word
   "OVERDUE").
5. **Dark mode is a first-class variant**, not an inverted filter — use the
   dedicated dark tokens in §2.2, re-tuned so shadows remain perceptible on dark
   clay (light source shifts to a dim highlight, not pure white).
6. **Reduced-motion setting** disables the press scale-down/transition
   animations; state changes still apply instantly via the elevation swap.

---

## 8. Screen-Level Guidance

### 8.1 POS Terminal
- Left: scrollable menu grid (raised item tiles, category tabs as a raised
  segmented control along the top). Right: raised "order ticket" panel (fixed),
  showing line items with inset quantity steppers, running total in Display
  scale typography, and a full-width primary "Charge" button raised with the
  accent tint.
- Order-type selector and table indicator always visible at the top — never
  buried in a menu.

### 8.2 Kitchen Display System (KDS)
- High-contrast, larger-scale variant of the system: dark-mode base by default
  (kitchens are often bright/harsh-lit and screens get greasy — high contrast +
  dark base holds up best). Tickets are raised cards in a horizontal
  swim-lane-per-station layout.
- Ticket aging uses the flat semantic badge system (§6.5) exclusively — a ticket
  crossing its SLA threshold gets a flat `--status-warning` then
  `--status-error` badge/border, never a subtle shadow-only cue.
- Bump interaction: large raised "Bump" button per ticket, full inset-press
  feedback, minimum 64px height for gloved/fast taps.

### 8.3 Admin Dashboard
- Standard neomorphic card-grid for KPI tiles (today's sales, orders, avg
  ticket) using Display-scale numerals; charts sit inside flat (non-neomorphic)
  containers since data-ink clarity matters more than surface texture for
  graphs/tables — apply neomorphism to the chrome around data, not to the data
  visualization itself.
- Tables (order history, staff list, inventory) are flat rows within a raised
  panel container, with inset row-hover state — full neomorphic styling on every
  row would create visual noise at data-density.

### 8.4 Waiter/Mobile App
- Same token system, mobile-adapted spacing (16px base padding), larger tap
  targets than desktop admin, floor-plan view uses raised table icons colored by
  flat status badges (free/seated/billed/dirty) rather than shadow-only states —
  color-blind-safe palette required here (do not rely on red/green alone;
  pair with icon/pattern).

---

## 9. Do / Don't Summary

**Do:**
- Use raised↔pressed shadow pairs for structural chrome and interactive affordance.
- Keep the base surface a single consistent hue per mode; let shadows do the work.
- Use flat, high-contrast treatment for anything safety/urgency/legibility-critical.
- Pair every state change with more than one visual signal.

**Don't:**
- Don't apply neomorphism to alerts, status badges, or destructive-action labels.
- Don't nest raised-on-raised surfaces.
- Don't use color alone, or shadow alone, to indicate selected/active state.
- Don't reduce contrast on numerals, prices, or timers for the sake of the aesthetic.
- Don't skip a visible flat focus ring on any focusable/keyboard-navigable element.
