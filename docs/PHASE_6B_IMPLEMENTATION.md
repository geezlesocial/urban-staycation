# Phase 6B implementation checkpoint

- **State:** In progress; payment atomicity is verified in disposable CI PostgreSQL. Proposal 005 was applied in Actions #61 and the first amendment transaction passed. Actions #62 also passed that transaction and stopped on a strict comparison of postgres.js `Result` rows with a plain array; the harness now converts the rows before comparing, and the next run must complete the remaining amendment races.
- **Starting commit:** `98adcdb9981cb2c4acd239411a7e23eb845339d5`
- **Last verified head:** `c31b50ff625bd910b7dd217e6f66c532b38b851e`
- **Branch / pull request:** `feature/platform-foundation-admin` / [draft #1](https://github.com/geezlesocial/urban-staycation/pull/1)
- **Latest completed full workflow:** [run #59](https://github.com/geezlesocial/urban-staycation/actions/runs/51012030286) passed secret scanning, dependency audit, TypeScript, ESLint, 62 unit/routing/authorization tests, disposable PostgreSQL, production build, and baseline plus hardened authenticated Chromium acceptance. It validated `c31b50f`. [Run #60](https://github.com/geezlesocial/urban-staycation/actions/runs/51017366309) stopped in fixture setup before proposal 005 was applied; [run #61](https://github.com/geezlesocial/urban-staycation/actions/runs/51018269883) applied proposal 005 and passed the first amendment transaction, then exposed a date result-shape mismatch. [Run #62](https://github.com/geezlesocial/urban-staycation/actions/runs/51018912774) passed the amendment transaction again and stopped when the postgres.js `Result` wrapper failed a strict array comparison. The harness now normalizes the result.
- **Database:** No hosted database changes. The proposal below is subject to Lovable's managed-database workflow.

## Payment and inventory settlement

The existing webhook called `release_expired_holds()` and `record_provider_payment()` separately. The prior settlement function accepted an `awaiting_payment` booking without checking the hold deadline or the complete reserved inventory. It also returned early for some local payment states before recording the signed provider event.

The application now has a guarded settlement path:

- A signed PayMongo event is checked against the configured test organization and a server-side test-key session lookup. The remote response must match session, reference, paid payment ID, amount, currency, test mode and paid status. The lookup is bounded to 4.5 seconds; transient errors return a retryable server error.
- The separate expiry-cleanup call and local-state early returns have been removed from the webhook. One database function call is the settlement boundary.
- A paid event that fails provider, reference, amount, currency, inventory or hold checks is recorded for reconciliation by the proposed contract instead of being silently dropped.
- Checkout requires both existing sandbox opt-in and `PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY=true`. The latter must only be set after the managed RPC has been reconciled, applied and verified in the intended environment.
- [004_atomic_payment_settlement.sql](managed-proposals/004_atomic_payment_settlement.sql) proposes a locked booking → payment → inventory flow, a database-clock decision after lock waits, exact allocation validation, one payment/booking transition, event deduplication and a durable notification outbox. It is proposal-only.
- `scripts/database-check.mjs` now contains isolated cases for normal settlement, retries, mismatches, expired and released inventory, concurrency, cleanup races and transactional rollback.

Run #58 applied proposal 004 only to disposable CI PostgreSQL and passed settlement and concurrency cases. This does not establish hosted database acceptance or a genuine PayMongo merchant test. See [Phase 6B acceptance](PHASE_6B_ACCEPTANCE.md) and [blockers](PHASE_6B_BLOCKERS.md).

## Transactional booking amendments

Proposal [005_transactional_booking_amendments.sql](managed-proposals/005_transactional_booking_amendments.sql) defines an atomic amendment boundary for confirmed bookings. It checks verified customer or property-scoped staff authority, stale booking revisions, current payment obligations, guest capacity, property-local stay rules, add-on and promotion eligibility, and a server-generated quote context against the locked live pricing rows. It changes booking details and unit allocations together and appends immutable before/after price snapshots.

The SQL is proposal-only. `scripts/database-check.mjs` applies it only after payment settlement in the isolated PostgreSQL harness and exercises actor scoping, pricing staleness, payment blocking, direct RPC denial, audit snapshots, inventory replacement, promotion rollback and overlapping concurrent changes. Run #60 failed before proposal execution because the fixture used the wrong staff role. Runs #61 and #62 applied the proposal and passed the first successful amendment mutation, then stopped on harness result-shape assertions (first a date serialization mismatch, then postgres.js `Result` versus plain array). Both assertions are corrected; the next CI run must finish the complete integration suite. No customer mutation control or server call has been connected; keep the operation disabled until the managed database owner applies and verifies the contract. The full interface and exact quote context are documented in [booking amendments](PHASE_6B_BOOKING_AMENDMENTS.md).

## Remaining Phase 6B work

Transactional booking amendments, refund and balance workflows, property and media operations, support workspace completion, housekeeping and maintenance, notification delivery workers, broader role lifecycle, customer self-service, independent staging and responsive acceptance remain in progress or not implemented. Existing Phase 6 acceptance results remain valid only for the checkpoint and tests named in [Phase 6 implementation](PHASE_6_IMPLEMENTATION.md); this document does not extend those results to Phase 6B features.

## Managed database change procedure

Do not edit `drizzle/`, `supabase/migrations/`, or generated Supabase types. Reconcile proposals 004 and 005 with the current managed catalog, apply reviewed equivalents through Lovable, regenerate types there, and run the documented synthetic staging checks. Keep their application readiness flags unset until those sequences pass. No live account, production database, credential or payment was changed for this implementation.

## Customer authentication correction

The registration mode is controlled by the validated mode search parameter. `/auth` remains compatible and defaults to sign-in; direct sign-in and registration URLs are `/auth?mode=signin` and `/auth?mode=signup`. Mode changes use client-side router navigation while preserving a validated return path. Browser history changes follow the URL, and password fields are cleared whenever the selected mode changes.

The registration form validates name, email, password length and confirmation before using the existing Supabase sign-up API. It prevents duplicate submissions, shows accessible error and status feedback, supports email confirmation resend, and never writes a staff role. The isolated browser suite retrieves the synthetic confirmation link from Mailpit, verifies the account, signs in, signs out and checks that ordinary registration creates no staff role.

Chromium reproduced a hydration timing failure: immediately after a full `/auth` navigation the server-rendered tab could receive input before its React handler was attached, so the URL did not change. The authentication panel is now inert and marked busy until hydration completes. Runs #58 and #59 passed mouse, touch, keyboard, direct URL, refresh, Back/Forward, registration, confirmation and sign-in acceptance at 390px and 1440px against both baseline and hardened disposable databases. This confirms the failure mechanism in isolated CI; it does not prove the state of a prior hosted/Lovable runtime.

## Latest local and CI verification

- Local on Windows/E after adding the proposal harness: `bun run lint`, `bunx tsc --noEmit`, `bun run test` (62/62 across 15 files), `bun run build`, `node --check scripts/database-check.mjs`, and `git diff --check` passed.
- CI run #59 on the prior verified head passed disposable PostgreSQL settlement tests and baseline/hardened authenticated Chromium acceptance. Browser identities and email were synthetic; Mailpit captured the confirmation flow.
- Runs #61 and #62 applied proposal 005 in disposable PostgreSQL and verified the first amendment's persisted booking state and inventory update. Both stopped at harness assertion-shape issues, which are now corrected. The remaining cases have not completed; the next run must validate them. The harness's JavaScript syntax check passed locally.
- Local PostgreSQL integration binaries are unavailable. The integration result is GitHub-hosted disposable PostgreSQL, not the Lovable database.
- No hosted Supabase, business-controlled staging, genuine PayMongo merchant test, real payment, or production deployment was used.
