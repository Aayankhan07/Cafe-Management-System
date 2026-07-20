# testing.md — Verification Protocols & Mocking Standards

> Load this before writing tests, touching CI config, or building any mock for
> hardware/payment/third-party integrations.

---

## 1. Test Pyramid & Coverage Expectations

| Layer | Scope | Minimum expectation |
|---|---|---|
| Unit | Pure business logic: pricing calc, discount rules, recipe cost rollup, state-machine transition validators | Required for all new domain logic; aim for high coverage on `services/*/domain` |
| Integration | DB-backed: order placement → inventory deduction → payment capture, across the real state machine, against a real (test) DB | Required for any change to order/payment/inventory flow |
| Contract | API request/response shape validation against `database-and-api.md` schemas | Required for every new/changed endpoint |
| End-to-end | Full user flow through UI: place order → send to KDS → bump ticket → take payment → close till | Required for POS and KDS critical paths before release, not on every PR |
| Load/Performance | POS order-placement latency, KDS push latency vs. targets in coding-conventions.md §4 | Run in CI on a schedule / pre-release, not per-PR |

Coverage is a signal, not a target to game — a state-machine transition with 100%
line coverage but no test for an *invalid* transition attempt is not adequately
tested. Every state machine change must include at least one test asserting an
illegal transition is rejected.

---

## 2. What Must Always Be Tested

- **Every order state transition** (architecture.md §2): legal transitions
  succeed, illegal transitions are rejected with `InvalidStateTransitionError`.
- **Payment idempotency:** replaying the same `Idempotency-Key` does not double-charge
  or double-create a payment record.
- **Split payment completeness:** an order is only "paid" once payments sum to
  total; partial payment sums must not flip order to paid.
- **Inventory deduction correctness:** deducting for an order with modifiers uses
  the correct recipe snapshot, not the live (possibly since-edited) recipe.
- **Negative-stock / oversell behavior:** matches branch configuration (hard-block
  vs. allow-with-alert) and always emits the correct event.
- **RBAC enforcement:** a request from a role lacking the required permission is
  rejected server-side even if the client claims otherwise (test this by forging
  a client-side bypass, not just calling the "correct" client code path).
- **Offline sync conflict handling:** replaying an out-of-order or
  already-superseded client event is rejected/flagged, not silently applied.
- **Money math:** all monetary calculations (tax, discount stacking, split-bill
  remainders) tested for correctness in integer minor units, including rounding
  edge cases (e.g., splitting an odd total 3 ways).

---

## 3. Mocking Standards

- **Payment gateways:** never call a real payment processor in tests, including
  CI. Use a recorded-fixture or sandbox-mode mock that can simulate: success,
  decline, timeout, and "ambiguous" (network drop after charge succeeded on
  gateway side) — the ambiguous case is the one real bugs hide in, so it must be
  an explicit test scenario, not an afterthought.
- **Hardware (printers, cash drawers, barcode scanners):** abstract behind an
  interface (`PrinterAdapter`, `CashDrawerAdapter`) and mock the adapter in tests
  — never attempt to simulate raw ESC/POS byte streams in unit tests.
- **Event bus:** use an in-memory pub/sub implementation for unit/integration
  tests; only exercise the real broker (Kafka/NATS/etc.) in a dedicated
  integration-test tier, not per-PR unit runs.
- **Clock/time:** inject a clock/time provider for anything involving shift
  timing, reservation slots, or SLA aging — never `Date.now()` directly in
  logic that a test needs to control.
- **Third-party delivery webhook ingestion:** test against recorded real-world
  payload fixtures (sanitized of PII) for each supported delivery platform, not
  hand-written minimal payloads that might miss real quirks.

---

## 4. Test Data Conventions

- Use factories/builders for entities (`buildOrder()`, `buildMenuItem()`) with
  sensible defaults, overridable per test — no giant copy-pasted fixture blocks.
- Money amounts in test data should include non-round numbers (e.g., cents that
  don't divide evenly) specifically to catch rounding bugs — don't only test with
  clean round-dollar amounts.
- Multi-branch tests must include at least two branches with **different
  currencies/tax rates** to catch hidden single-currency assumptions.

---

## 5. CI Gates (recommended minimum)

1. Lint + type-check must pass.
2. Unit tests must pass, no exceptions.
3. Integration tests for any PR touching `order`, `payment`, `inventory`, or
   `staff` modules must pass — auto-detect via changed-file paths and require
   the integration suite in CI when those paths are touched.
4. No PR merges with a reduced coverage delta on `services/*/domain` without an
   explicit justification in the PR description.
5. Schema migration PRs must run against a migration-up + migration-down
   (rollback) smoke test in CI.

---

## 6. Manual/Exploratory Testing Notes

Some things are impractical to fully automate early on and should be called out
explicitly in a PR for manual verification instead of silently skipped:
- Physical receipt printer formatting/alignment.
- Actual card-reader hardware integration (vs. mocked gateway).
- Touch-interaction ergonomics on the KDS bump bar and POS touchscreen sizes.

Never claim "tested" in a PR description for something only mocked — state
explicitly what was automated vs. what still needs manual/hardware verification.
