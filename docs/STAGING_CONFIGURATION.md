# Staging configuration

## Purpose and separation

Staging must use an independently controlled project and synthetic data. Keep the current Lovable project, credentials and production records unchanged. Do not share server secrets between development, staging and production. No staging project is currently connected or verified.

## Required application settings

| Setting                                                        | Staging rule                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SUPABASE_URL` and `VITE_SUPABASE_URL`                         | Staging project URL only.                                                                                                                                                                                                                                                                                      |
| `SUPABASE_PROJECT_ID` / `URBAN_EXPECTED_DATABASE_PROJECT_ID`   | The staging project ref. When the expected ID is configured, the server policy requires an exact match.                                                                                                                                                                                                        |
| `SUPABASE_PUBLISHABLE_KEY` and `VITE_SUPABASE_PUBLISHABLE_KEY` | Staging publishable key. The `VITE_` value is public.                                                                                                                                                                                                                                                          |
| `SUPABASE_SERVICE_ROLE_KEY`                                    | Staging server secret only; never build into browser assets.                                                                                                                                                                                                                                                   |
| Auth Site URL / redirects                                      | Exact HTTPS staging origin and required callback paths; keep localhost entries only in development.                                                                                                                                                                                                            |
| Payment                                                        | `PAYMONGO_SANDBOX_ENABLED=true` only with a test key and test webhook secret. `PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY=true` only after proposal 004 is applied and accepted in this staging database.                                                                                                            |
| Booking amendments                                             | `MANAGED_BOOKING_AMENDMENT_RPC_READY=true` only after proposal 005 is reconciled/applied and its authorization, stale quote, payment, inventory concurrency, history and notification rollback cases pass in this staging database. Server-only; never expose with a `VITE_` prefix.                           |
| Guest stay requests                                            | `MANAGED_GUEST_STAY_REQUEST_RPC_READY=true` only after proposal 022 is reconciled/applied and owner isolation, scoped staff AAL2, idempotency, version conflicts, audit history, and no-side-effect approval tests pass in this staging database. Server-only; never expose with a `VITE_` prefix.             |
| Staff stay operations                                          | `MANAGED_BOOKING_OPERATIONS_RPC_READY=true` only after proposals 001, 012, 022 and 023 are reconciled/applied and hosted state-transition, property-role/AAL2, inventory, payment-ledger, idempotency, and audit checks pass. Server-only; never expose with a `VITE_` prefix.                                 |
| Housekeeping and maintenance operations                        | `MANAGED_UNIT_OPERATIONS_RPC_READY=true` only after proposals 001, 012, 022, 023 and 025 are reconciled/applied and hosted checkout task creation, property isolation, MFA/AAL2, assignment, inspection, block exclusion, version and readiness checks pass. Server-only; never expose with a `VITE_` prefix.  |
| Named property-operation assignment                            | `MANAGED_UNIT_ASSIGNMENT_DIRECTORY_READY=true` only after proposal 027 is reconciled/applied and property-scoped directory, AAL2, confirmed-identity, role filtering, and anon/service-role denial checks pass. Requires `MANAGED_UNIT_OPERATIONS_RPC_READY`; server-only, never expose with a `VITE_` prefix. |
| Refund request/review workflow                                 | `MANAGED_REFUND_RECONCILIATION_RPC_READY=true` only after proposal 030 is reconciled/applied and customer ownership, manager MFA/AAL2, cancellation-policy calculations, cumulative ledger caps, duplicate-request handling, settlement-only notification and provider isolation tests pass. Server-only; do not enable live refund processing with this flag. |
| Payment return origin                                          | Exact staging origin. Provider webhook endpoint must be HTTPS and publicly reachable under provider delivery rules.                                                                                                                                                                                            |
| Storage                                                        | Provision only approved buckets and RLS policies. Use synthetic files. Keep upload flows disabled until access tests pass.                                                                                                                                                                                     |
| Realtime                                                       | Restrict private channels with topic policies and test member, non-member and revoked-session behavior.                                                                                                                                                                                                        |
| Email/SMS                                                      | Capture in a test inbox or provider sandbox. No customer or staff messages.                                                                                                                                                                                                                                    |
| Database backups                                               | Establish owner, cadence, encrypted location and a completed restore rehearsal before importing approved data.                                                                                                                                                                                                 |

## Hosted delivery controls

The build output currently uses Nitro's `cloudflare-module` preset and Node compatibility. This is build evidence only; a Worker has not been deployed or accepted. The manual workflow `.github/workflows/staging-deploy.yml` runs static, unit and disposable PostgreSQL checks, then requires all of the following before it can deploy:

- Dispatch from `feature/platform-foundation-admin` with `authorize_staging_deploy=yes`.
- A GitHub `staging` environment with required reviewers and restricted deployment branches.
- `STAGING_DEPLOYMENT_ENABLED=true`, an exact HTTPS origin, and matching staging Supabase URL/project ref.
- `STAGING_STAFF_POLICY_VERIFIED=true` after hosted authorization denial tests have passed.
- Staging-only Cloudflare and Supabase credentials.

The workflow uses only read access to repository contents and a Cloudflare token scoped to the staging account. It uploads the staging service-role key as a Worker secret, verifies the deployment archive digest, deploys `urban-staycation-staging`, and checks HTTP availability. It is manual and does not deploy from pull requests or pushes. The smoke test does not establish hosted authentication, schema, RLS, payment, storage, messaging, or backup readiness.

Production rejects every provider sandbox switch and any `PAYMENT_LIVE_PROCESSING_ENABLED=true`. Keep live financial processing false; no live payment operation exists in this application.

## Database readiness sequence

1. Reconcile current schema and policies through Lovable's managed database workflow.
2. Apply reviewed contracts to an isolated clone; never run repository proposal files against hosted production.
3. Regenerate Supabase types through Lovable and build the app against those types.
4. Verify RLS, functions and service-role grants using synthetic identities, including property scope, finance denial, message membership and last-owner protection.
5. Run payment, booking and refund concurrency checks against the disposable/staging database.
6. Verify backup restore, storage object counts and access after role revocation.
7. Set feature readiness flags only after the corresponding checks pass and record environment and commit.

## Access and secrets

Grant named staging access by least privilege. Require MFA for administrators and record who may see provider events, customer data and financial information. Never paste secret values into this repository or CI logs. GitHub Actions must continue to use local synthetic Postgres and local Supabase only.

See [staging acceptance](STAGING_ACCEPTANCE.md) for the evidence checklist and [production blockers](PRODUCTION_BLOCKERS.md) for release gates.
See [business owner setup](BUSINESS_OWNER_SETUP.md) for the exact owner-side sequence, secret names, current plan limits, rollback and outstanding decisions.
