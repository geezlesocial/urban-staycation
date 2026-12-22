# Phase 6B implementation checkpoint

- **State:** In progress. Local amendment, multi-gateway adapter, sanitized gateway-status, and documentation changes pass TypeScript, ESLint, all 83 unit tests, and production build. The proposal 005 sorted-lock concurrency correction still awaits disposable PostgreSQL CI. No new provider has customer checkout or booking-settlement wiring.
- **Starting commit:** `98adcdb9981cb2c4acd239411a7e23eb845339d5`
- **Last pushed head:** `4fdb5f488941b73e9da894cbb88906238cb4b18d` (run #64 failed in the amendment concurrency scenario; local work has advanced beyond this SHA)
- **Branch / pull request:** `feature/platform-foundation-admin` / [draft #1](https://github.com/geezlesocial/urban-staycation/pull/1)
- **Latest completed full workflow:** [run #59](https://github.com/geezlesocial/urban-staycation/actions/runs/51012030286) passed secret scanning, dependency audit, TypeScript, ESLint, 62 unit/routing/authorization tests, disposable PostgreSQL, production build, and baseline plus hardened authenticated Chromium acceptance on `c31b50f`. Runs #60–#62 applied proposal 005 and successively exposed fixture authorization/date/result-shape issues. [Run #63](https://github.com/geezlesocial/urban-staycation/actions/runs/51019623694) passed the payment settlement suite then found an amendment RPC-denial assertion issue. [Run #64](https://github.com/geezlesocial/urban-staycation/actions/runs/51021343718) passed payment settlement and stopped on a real amendment allocation deadlock. The denial assertion is corrected; proposal 005 now serializes affected unit rows in stable order.
- **Database:** No hosted database changes. The proposal below is subject to Lovable's managed-database workflow.

## Multi-gateway payment addition

Five server-only sandbox adapters now provide hosted checkout creation, provider-side verification and provider-authenticity helpers for PayPal, Xendit, Stripe, Paystack and Flutterwave. Contract fixtures use mocked responses. The existing PayMongo path remains the only connected checkout and settlement implementation, and remains gated by its managed contract. The owner/admin Payments desk shows a credential-safe read-only summary of sandbox settings; it cannot edit or activate providers. Proposal 006 is documentation only. No new-provider webhook endpoints, persistent attempts, refunds, ledger, balances, deposits, routing, genuine provider sandbox acceptance or live payment is implemented.

PayMongo currently calls Hosted Checkout v1; the provider's current docs also describe v2. The migration is intentionally pending reconciliation of v2 callback/event shapes with the existing managed settlement contract. See [multi-gateway readiness](MULTI_GATEWAY_PAYMENTS.md), [payment architecture](PAYMENT_ARCHITECTURE.md), and [managed proposal 006](managed-proposals/006_multi_gateway_payment_contract.md).

## Payment and inventory settlement

The existing webhook called `release_expired_holds()` and `record_provider_payment()` separately. The prior settlement function accepted an `awaiting_payment` booking without checking the hold deadline or the complete reserved inventory. It also returned early for some local payment states before recording the signed provider event.

The application now has a guarded settlement path:

- A signed PayMongo event is checked against the configured test organization and a server-side test-key session lookup. The remote response must match session, reference, paid payment ID, amount, currency, test mode and paid status. The lookup is bounded to 4.5 seconds; transient errors return a retryable server error.
- The separate expiry-cleanup call and local-state early returns have been removed from the webhook. One database function call is the settlement boundary.
- A paid event that fails provider, reference, amount, currency, inventory or hold checks is recorded for reconciliation by the proposed contract instead of being silently dropped.
- Checkout requires both existing sandbox opt-in and `PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY=true`. The latter must only be set after the managed RPC has been reconciled, applied and verified in the intended environment.
- [004_atomic_payment_settlement.sql](managed-proposals/004_atomic_payment_settlement.sql) proposes a locked booking → payment → inventory flow, a database-clock decision after lock waits, exact allocation validation, one payment/booking transition, event deduplication and a durable notification outbox. It is proposal-only.
- `scripts/database-check.mjs` now contains isolated cases for normal settlement, retries, mismatches, expired and released inventory, concurrency, cleanup races and transactional rollback.

Runs #58, #63 and #64 applied proposal 004 only to disposable CI PostgreSQL and passed settlement, expiration, duplicate and concurrency cases. This does not establish hosted database acceptance or a genuine PayMongo merchant test. See [Phase 6B acceptance](PHASE_6B_ACCEPTANCE.md) and [blockers](PHASE_6B_BLOCKERS.md).

## Transactional booking amendments

Proposal [005_transactional_booking_amendments.sql](managed-proposals/005_transactional_booking_amendments.sql) defines an atomic amendment boundary for confirmed bookings. It checks verified identity, customer or property-scoped staff authority, verified staff MFA, stale booking revisions, current payment obligations, guest capacity, property-local stay rules, add-on and promotion eligibility, and a server-generated quote context against locked live pricing rows. It changes booking details and unit allocations together, appends immutable before/after snapshots and a customer-visible history event, and writes a durable notification outbox row.

The SQL is proposal-only. `scripts/database-check.mjs` applies it only after payment settlement in disposable PostgreSQL. The suite covers actor/property scope, staff MFA, stale pricing, payment blocking, direct RPC denial, audit/history/outbox rows, outbox-trigger rollback, inventory replacement, promotion rollback and overlapping concurrent changes. Run #64 showed the original concurrent target-unit path could deadlock; the new sorted locks are pending CI validation. The customer UI and server path now exist, but the managed readiness flag is unset. Keep it disabled until the managed owner applies the reconciled contract and verifies it in staging. Staff mutation UI, payment-bearing amendment settlement and balance collection remain outstanding. See [booking amendments](PHASE_6B_BOOKING_AMENDMENTS.md).

## Remaining Phase 6B work

Refund and balance workflows, staff amendment UI, property and media operations, support workspace completion, housekeeping and maintenance, notification delivery workers, broader role lifecycle, customer self-service, independent staging and responsive acceptance remain in progress or not implemented. Existing Phase 6 acceptance results remain valid only for the checkpoint and tests named in [Phase 6 implementation](PHASE_6_IMPLEMENTATION.md); this document does not extend those results to Phase 6B features.

## Managed database change procedure

Do not edit `drizzle/`, `supabase/migrations/`, or generated Supabase types. Reconcile proposals 004 and 005 with the current managed catalog, apply reviewed equivalents through Lovable, regenerate types there, and run the documented synthetic staging checks. Keep their application readiness flags unset until those sequences pass. No live account, production database, credential or payment was changed for this implementation.

## Customer authentication correction

The registration mode is controlled by the validated mode search parameter. `/auth` remains compatible and defaults to sign-in; direct sign-in and registration URLs are `/auth?mode=signin` and `/auth?mode=signup`. Mode changes use client-side router navigation while preserving a validated return path. Browser history changes follow the URL, and password fields are cleared whenever the selected mode changes.

The registration form validates name, email, password length and confirmation before using the existing Supabase sign-up API. It prevents duplicate submissions, shows accessible error and status feedback, supports email confirmation resend, and never writes a staff role. The isolated browser suite retrieves the synthetic confirmation link from Mailpit, verifies the account, signs in, signs out and checks that ordinary registration creates no staff role.

Chromium reproduced a hydration timing failure: immediately after a full `/auth` navigation the server-rendered tab could receive input before its React handler was attached, so the URL did not change. The authentication panel is now inert and marked busy until hydration completes. Runs #58 and #59 passed mouse, touch, keyboard, direct URL, refresh, Back/Forward, registration, confirmation and sign-in acceptance at 390px and 1440px against both baseline and hardened disposable databases. This confirms the failure mechanism in isolated CI; it does not prove the state of a prior hosted/Lovable runtime.

## Latest local and CI verification

- Local Windows/E: ESLint passed with zero warnings; `bunx --no-install tsc --noEmit` passed; `bun run test` passed 83 tests across 17 files; `bun run build`, `node --check scripts/database-check.mjs`, `node --check scripts/browser-acceptance.mjs`, and `git diff --check` passed. One simultaneous local lint/test/build run exceeded Vitest worker startup deadlines; the standalone full test run passed.
- CI run #59 on `c31b50f` remains the latest fully green workflow and passed disposable PostgreSQL plus baseline/hardened authenticated Chromium acceptance. Browser identities and email were synthetic; Mailpit captured the confirmation flow.
- Runs #63 and #64 passed the proposal 004 payment settlement/concurrency suite. Run #64 stopped in proposal 005's competing amendment case on a real `deadlock detected` result. The proposal now uses sorted unit locks and includes staff-MFA, customer-history, durable-outbox, and outbox-failure rollback assertions. Those latest database assertions have not yet run in CI.
- Local PostgreSQL integration binaries are unavailable. The proposal tests require GitHub-hosted disposable PostgreSQL and are not results from Lovable or business staging. The six-gateway tests are mocked provider-contract tests only.
- The amendment UI remains hidden because `MANAGED_BOOKING_AMENDMENT_RPC_READY` is unset. No hosted Supabase, business-controlled staging, genuine PayMongo merchant test, real payment, or production deployment was used.
