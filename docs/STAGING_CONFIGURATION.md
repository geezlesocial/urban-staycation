# Staging configuration

## Purpose and separation

Staging must use an independently controlled project and synthetic data. Keep the current Lovable project, credentials and production records unchanged. Do not share server secrets between development, staging and production. No staging project is currently connected or verified.

## Required application settings

| Setting                                                        | Staging rule                                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SUPABASE_URL` and `VITE_SUPABASE_URL`                         | Staging project URL only.                                                                                                                                                                                                                                                            |
| `SUPABASE_PUBLISHABLE_KEY` and `VITE_SUPABASE_PUBLISHABLE_KEY` | Staging publishable key. The `VITE_` value is public.                                                                                                                                                                                                                                |
| `SUPABASE_SERVICE_ROLE_KEY`                                    | Staging server secret only; never build into browser assets.                                                                                                                                                                                                                         |
| Auth Site URL / redirects                                      | Exact HTTPS staging origin and required callback paths; keep localhost entries only in development.                                                                                                                                                                                  |
| Payment                                                        | `PAYMONGO_SANDBOX_ENABLED=true` only with a test key and test webhook secret. `PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY=true` only after proposal 004 is applied and accepted in this staging database.                                                                                  |
| Booking amendments                                             | `MANAGED_BOOKING_AMENDMENT_RPC_READY=true` only after proposal 005 is reconciled/applied and its authorization, stale quote, payment, inventory concurrency, history and notification rollback cases pass in this staging database. Server-only; never expose with a `VITE_` prefix. |
| Payment return origin                                          | Exact staging origin. Provider webhook endpoint must be HTTPS and publicly reachable under provider delivery rules.                                                                                                                                                                  |
| Storage                                                        | Provision only approved buckets and RLS policies. Use synthetic files. Keep upload flows disabled until access tests pass.                                                                                                                                                           |
| Realtime                                                       | Restrict private channels with topic policies and test member, non-member and revoked-session behavior.                                                                                                                                                                              |
| Email/SMS                                                      | Capture in a test inbox or provider sandbox. No customer or staff messages.                                                                                                                                                                                                          |
| Database backups                                               | Establish owner, cadence, encrypted location and a completed restore rehearsal before importing approved data.                                                                                                                                                                       |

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
