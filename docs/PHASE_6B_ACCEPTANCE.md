# Phase 6B acceptance record

This record distinguishes application behavior and disposable CI from managed staging and production. **PENDING** is not a pass.

Last verified branch head: `c31b50ff625bd910b7dd217e6f66c532b38b851e`

Latest completed workflow: [GitHub Actions run #59](https://github.com/geezlesocial/urban-staycation/actions/runs/51012030286) succeeded on the verified head above. New amendment checks await the next workflow.

| Capability | Status | Evidence / next check |
| --- | --- | --- |
| Customer registration mode switching | **COMPLETED AND VERIFIED (isolated CI)** | Chromium at 390px and 1440px passed mouse, touch, keyboard, direct URL, refresh, Back/Forward and redirect-retention checks against baseline and hardened disposable Supabase. |
| Registration validation and account creation | **COMPLETED AND VERIFIED (isolated CI)** | Invalid email and password mismatch were rejected without account creation. Synthetic signup used Supabase Auth; Mailpit captured resend and confirmation, the confirmed user signed in and out, and no staff role was assigned. |
| Authentication failure mechanism | **COMPLETED AND VERIFIED (isolated CI)** | A fresh full navigation exposed an SSR tab before React attached its handler; clicking in that interval did not change URL state. The auth panel is inert and busy until hydration. Historical hosted runtime is not available to prove it had the same timing. |
| Google sign-in, hosted callbacks and password reset | **PARTIALLY IMPLEMENTED** | Application flows exist. Provider credentials, hosted callback allow-list and hosted email delivery remain unverified. |
| Raw-body PayMongo signature validation | **COMPLETED AND VERIFIED (local unit)** | Existing signature unit tests pass. No live provider event was submitted. |
| PayMongo sandbox configuration and session comparison | **IMPLEMENTED — VERIFICATION PENDING** | Application requires sandbox/test configuration and compares provider organization, session, reference, payment ID, amount, currency and state. No genuine merchant account has been configured. |
| Atomic payment and inventory contract | **COMPLETED AND VERIFIED (disposable PostgreSQL)** | Run #58 applied proposal 004 to disposable CI PostgreSQL and passed valid settlement, mismatch, duplicate, expiry, inventory, concurrency and rollback cases. Lovable was not modified. |
| Booking amendment transaction contract | **IMPLEMENTED — VERIFICATION PENDING** | Proposal 005 and isolated PostgreSQL cases cover scope, quote staleness, payment blocking, inventory changes and audit history. The next CI run must execute them. No customer mutation UI/server call is connected and Lovable was not modified. |
| Hosted database application | **BLOCKED BY EXTERNAL CONFIGURATION** | Managed owner must reconcile and apply proposal 004 through Lovable, then verify it in authorized staging before setting its readiness flag. |
| Payment notification outbox | **IMPLEMENTED — VERIFICATION PENDING** | Proposal 004 transactionally records outbox intents. Delivery worker, retry policy and customer/staff notification surfaces are not implemented. |
| Genuine PayMongo sandbox acceptance | **BLOCKED BY EXTERNAL CONFIGURATION** | Requires test merchant credentials, verified account capabilities and an authorized public webhook endpoint. No transaction has been sent. |
| Live payments and refunds | **NOT IMPLEMENTED** | Live payment functionality remains disabled. |
| Customer/admin booking amendment workflow | **NOT IMPLEMENTED** | The database proposal is being tested separately. Server quote integration, booking UI, cache invalidation and managed staging acceptance remain outstanding. |
| Refund ledger and refund workflow | **NOT IMPLEMENTED** | Requires cumulative refund limits, provider reconciliation, immutable ledger entries and atomic booking/payment handling. |
| Property CRUD and reservation-safe lifecycle | **PARTIALLY IMPLEMENTED** | Existing property and unit operations remain available; reservation-aware archive and broader lifecycle acceptance remain outstanding. |
| Private storage | **BLOCKED BY EXTERNAL CONFIGURATION** | Hosted buckets and access policies are unverified. Upload-dependent flows remain disabled. |
| Messaging and support workspace | **PARTIALLY IMPLEMENTED** | Existing Phase 6 synthetic inbox checks remain valid for their tested paths. Phase 6B history search, transfer, offline recovery and support queues remain unverified. |
| Housekeeping and maintenance | **NOT IMPLEMENTED** | No persistent Phase 6B operational workflow exists. |
| Business-controlled staging | **NOT VERIFIED** | No owner-controlled staging project or authorized synthetic identities were provided. |
| Production readiness | **NOT READY** | Managed authorization, booking/refund operations, recovery, provider and operational gates remain open. |

## Local verification

- `bun run lint`: passed with no warnings.
- `bunx tsc --noEmit`: passed.
- `bun run test`: 62 passing across 15 files.
- `bun run build`: passed.
- `node --check scripts/database-check.mjs` and `scripts/browser-acceptance.mjs`: passed.
- `git diff --check`: passed.
- Local PostgreSQL binaries are unavailable. Run #59 passed proposal 004 disposable PostgreSQL integration in GitHub Actions; proposal 005 awaits the next run.

## Isolated browser evidence

Runs #58 and #59 used local Supabase, Mailpit and synthetic identities only. Both baseline and hardened database configurations passed registration, email confirmation, sign-in, logout, role isolation, staff MFA and administrative route checks at 390px and 1440px. The workflow is not hosted Lovable or business staging acceptance.

## Remaining release gates

Hosted email/OAuth callbacks, managed database proposal review, private storage policies, a genuine PayMongo merchant test, business-controlled backup/restore, customer/admin amendment UI and managed application, refunds, operational task workflows and notification delivery remain open. See [booking amendment contract](PHASE_6B_BOOKING_AMENDMENTS.md), [Phase 6B blockers](PHASE_6B_BLOCKERS.md) and [production blockers](PRODUCTION_BLOCKERS.md).
