# Phase 6B blockers and release gates

## Managed database ownership

`AGENTS.md` reserves database schema changes and generated files for Lovable. Proposal [004_atomic_payment_settlement.sql](managed-proposals/004_atomic_payment_settlement.sql) must be reconciled against the current managed schema and applied through the authorized Lovable workflow. Do not set `PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY=true` before the RPC and outbox are applied and verified in staging. No hosted mutation was performed.

The same restriction applies to booking amendments, cumulative refunds, work orders, cleaning tasks, notification delivery, scoped staff permissions and secure media policies. Each needs a reviewed managed transaction and policy, not an application-only substitute.

## Provider configuration

No PayMongo test merchant credentials or endpoint configuration were available. A signed event plus a session fetched under the configured test secret is the current evidence path; the merchant account identity has not been independently asserted against an approved configured merchant ID. Payment methods are configured by environment but have not been checked against the actual merchant capabilities. No genuine provider payment or refund was made.

Five additional provider sandbox adapters and mocked request/verification fixtures are present, with credentials disabled in `.env.example`. The existing Payments desk now exposes a protected, read-only summary of server-side sandbox settings. It does not test connectivity, configure a merchant, route customer checkout, receive provider webhooks, perform refunds, or settle bookings. The multi-provider database contract in proposal 006 is handoff documentation only and has not been applied.

## Notification delivery

Proposal 004 stores durable notification intents in the settlement transaction. A service-role worker, retry/backoff policy, delivery adapters, recipient preferences, monitoring and customer/staff inbox integration remain unimplemented. An outbox row does not prove an email or in-app notification was delivered.

## Independent and hosted environments

Business-owned Supabase access, staging project ownership, approved data export, Auth identity portability, storage object inventory and restore rehearsal remain unverified. The setup and acceptance checklists in [independent Supabase setup](INDEPENDENT_SUPABASE_SETUP.md), [staging configuration](STAGING_CONFIGURATION.md), and [staging acceptance](STAGING_ACCEPTANCE.md) are preparatory only. No project or paid resource was created.

## Remaining implementation gates

- Transactional booking amendments: the customer UI, server-side quote/revision checks and guarded RPC adapter are in source. Run #67 passed proposal 005's promotion writer serialization and concurrency suite in disposable PostgreSQL. The readiness flag remains unset pending managed staging review. Staff mutation UI, payment-bearing amendment settlement and balance collection remain open.
- Refund approval, persistent provider state machine, concurrent cumulative refund limits and completion reconciliation remain blocked. Five sandbox transport helpers are implemented with fixture tests, but no route calls them and both workflow gates default false. Flutterwave v3 refunds remain unsupported pending an idempotent integration contract.
- Reservation-aware property/unit archive and publication workflows.
- Private storage buckets and object policies, signed-link expiry and media authorization tests.
- Support queues, staff transfer, server-side history search and accurate unread counts.
- Persistent housekeeping and maintenance tasks with property scope and inventory blocking.
- Staff invitation, suspension, MFA review, session revocation and last-owner staging acceptance.
- Customer self-service and support, financial reporting, accessibility and responsive coverage for the newly implemented workflows.
- Hosted staging, genuine sandbox provider, and latest-commit Actions evidence.

## Release decision

Keep PR #1 in draft. Keep hosted privileged changes, uploads, live payment processing and production deployment disabled. Re-evaluate only after the applicable managed, security, data recovery, staging and provider gates are evidenced.

# Customer authentication verification

The mode-controlled registration and synthetic signup path passed isolated
Chromium acceptance in Actions run #58 at 390px and 1440px against baseline and
hardened local Supabase. The test reproduced a tab click arriving before React
hydration after a full navigation; the auth panel is now inert until handlers
are attached. This reproduces the failure mechanism in CI, not the prior hosted
runtime. Hosted SMTP delivery, configured callback URLs, Google OAuth and
managed-project MFA behavior still require an authorized staging operator.
