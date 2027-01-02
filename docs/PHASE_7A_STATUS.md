# Phase 7A engineering status

## Checkpoint

- Repository: `geezlesocial/urban-staycation`
- Branch: `feature/platform-foundation-admin`
- Draft PR: [#1](https://github.com/geezlesocial/urban-staycation/pull/1), targeting `develop`
- Initial Phase 7A commit: `36e0b4b0892a1f19e66430fb8ff9507669684d7c`
- Phase 7A implementation verification head: `0ee355607e9659b2ef7954e626008d21ffa58c4a`
- [GitHub Actions #72](https://github.com/geezlesocial/urban-staycation/actions/runs/51158280744) passed on that exact head.
- Hosted owner-controlled staging: **not provisioned or accepted**
- Production and live payment processing: **NO-GO**

## Engineering changes

- Production policy and the provider transport guards now reject every enabled sandbox checkout/refund operation for PayMongo, PayPal, Xendit, Stripe, Paystack and Flutterwave. Previously the production runtime policy only rejected PayMongo's switch, and adapter helpers could still run sandbox transports if misconfigured in production.
- `PAYMENT_LIVE_PROCESSING_ENABLED=true` is rejected in every environment because the application has no approved live-payment workflow.
- Secure runtime policy can verify `SUPABASE_PROJECT_ID` against `URBAN_EXPECTED_DATABASE_PROJECT_ID`; existing host matching remains in force.
- Added regression cases for all six production sandbox gates, live-payment rejection, project ID mismatch and staging sandbox allowance.
- Added a manual Cloudflare staging workflow. It runs validation first, requires the feature branch and explicit dispatch choice, then requires a protected GitHub `staging` environment, owner-set enablement and verified staff-policy status. It builds for the exact staging Supabase project, hashes and verifies the deploy archive, installs the staging service-role key as a Worker secret, and performs an HTTP smoke check. The workflow has no push or pull-request trigger and no production job.
- Added the step-by-step [business owner staging setup guide](BUSINESS_OWNER_SETUP.md), including secret names, provider limits, ownership decision, setup duties, rollback and current blockers.

## Capability matrix

| Capability | Classification | Evidence and limits |
| --- | --- | --- |
| Development/test/production environment policy | **COMPLETED AND VERIFIED** | Existing runtime policy plus new unit regressions; local ESLint, TypeScript and Vitest results are recorded below after execution. |
| All six production sandbox switches rejected | **COMPLETED AND VERIFIED** | Regression tests cover every current provider switch. This is application configuration enforcement, not provider acceptance. |
| Live payments remain disabled | **COMPLETED AND VERIFIED** | Explicit live-processing flag is rejected; no live provider operation is implemented. |
| Project identity validation | **IMPLEMENTED — VERIFICATION PENDING** | Exact expected host remains enforced for secure environments. An optional expected project ID now must equal `SUPABASE_PROJECT_ID`; hosted staging values have not been set or tested. |
| Controlled staging workflow | **IMPLEMENTED — VERIFICATION PENDING** | Workflow is manual, branch-scoped, environment-protected by configuration, least-privilege and disabled by default. No Cloudflare or GitHub staging credentials/environment exist, so it has not run. |
| Supabase account/project setup | **BLOCKED BY EXTERNAL CONFIGURATION** | Requires the business owner to create an organization/project and choose region, account custodians and plan. No project was created. |
| Database ownership decision | **BLOCKED BY EXTERNAL CONFIGURATION** | `AGENTS.md` continues to reserve schema changes to Lovable. Independent repository-managed migrations require explicit owner decision and a reviewed governance update. |
| Proposals 001–005 | **COMPLETED AND VERIFIED (disposable PostgreSQL only)** | Existing CI rehearsal applies these SQL contracts to disposable databases. This is not application to the managed Lovable database or an independently owned staging project. |
| Proposals 006–007 | **NOT IMPLEMENTED as database migrations** | These are Markdown design contracts only; they have not been applied or tested as executable schema. |
| Consolidated empty-database rehearsal | **PARTIALLY IMPLEMENTED** | Existing CI covers the core migration and proposals 001–005 with synthetic identities, authorization, booking, payment and concurrency checks. It does not cover proposal 007, external Auth/OAuth, hosted Storage, hosted Realtime, business notifications, fiscal issuance or independent hosted backup/restore. |
| Secure first business owner | **BLOCKED BY EXTERNAL CONFIGURATION** | App requires verified identity and privileged MFA; the managed owner transaction, intended identity proof, last-owner and audit acceptance remain external gates. No account was promoted. |
| Advanced tax CRUD, immutable documents and tax ledger | **BLOCKED BY EXTERNAL CONFIGURATION** | Proposal 007 is unapplied; tax configuration and accounting approval are absent. |
| Inclusive tax extraction | **COMPLETED AND VERIFIED in Phase 6C unit/CI** | Deterministic calculator covers one noncompound inclusive percentage rule. Current checkout remains wired to the legacy exclusive property-rate path. |
| Payment routing and atomic multi-provider settlement | **NOT IMPLEMENTED** | Six provider sandbox adapters exist, but only isolated fixtures; no customer routing, persistent attempts or gateway-specific settlement handlers. Live operation is disabled. |
| Refund workflow | **NOT IMPLEMENTED** | Five provider transport helpers have fixture coverage; no approved authorization, cumulative reservation, ledger, reconciliation or customer/admin workflow. Flutterwave refund stays unsupported. |
| Private storage and verified upload workflow | **BLOCKED BY EXTERNAL CONFIGURATION** | No staging buckets/policies or hosted isolation tests; upload flags remain off. |
| Private Realtime authorization | **BLOCKED BY EXTERNAL CONFIGURATION** | Existing messaging has synthetic CI evidence, but hosted private-topic policy and revoked-membership acceptance are not verified. |
| Housekeeping and maintenance persistence | **NOT IMPLEMENTED** | No complete managed operational workflows or hosted acceptance. |
| Durable notifications/outbox delivery | **PARTIALLY IMPLEMENTED** | Some transactional outbox contracts are proposals. No accepted delivery worker, retry service or provider delivery evidence. |
| Hosting compatibility | **IMPLEMENTED — VERIFICATION PENDING** | Existing build emits Nitro `cloudflare-module` output with Node compatibility. Cloudflare Free has a 10 ms CPU invocation limit; dynamic SSR must be benchmarked. Netlify and Vercel remain alternatives, not tested deployments. |
| Hosted staging / production | **NOT IMPLEMENTED** | No hosted owner-controlled environment, business data, real merchant sandbox, deployment or rollback drill. |

## Database contract maturity

`docs/managed-proposals/001_access_contract.sql` through `005_transactional_booking_amendments.sql` are still marked proposal-only. The latest existing GitHub validation applied these to disposable PostgreSQL and tested selected constraints and transaction races. The application remains gated where managed staging acceptance is required. Proposals 006 (multi-gateway payment) and 007 (tax and financial documents) are written handoffs only. No managed SQL was changed in this phase.

The current database integration script creates a disposable loopback PostgreSQL cluster and verifies its `data_directory` before writes. It uses synthetic Auth fixtures and removes only its own temporary directory. Local PostgreSQL binaries are not installed on this workstation; the integration suite therefore needs the GitHub runner for current verification.

## Hosting and cost assessment

The current build already emits Cloudflare Workers module output through Nitro, so Cloudflare Workers is the lowest-change staging candidate. The free plan's published limit is 100,000 Worker requests per day and 10 ms CPU per invocation; this could be tight for SSR and needs a hosted synthetic benchmark. Workers Paid currently starts at USD $5/month plus metered usage. No plan was purchased.

Netlify is the practical alternative: its official framework docs support TanStack Start, and its current Free plan has a hard 300-credit monthly cap and states that commercial projects are allowed. Vercel supports TanStack Start through Nitro, but its Hobby terms restrict use to non-commercial projects; a commercial deployment needs a paid plan. No provider account was connected.

Supabase Free is useful for synthetic rehearsal only: 500 MB DB, 1 GB Storage, 5 GB egress and 50,000 MAU at current published limits; projects can pause after a week of low activity and do not get automatic downloadable backups. Pro currently starts at USD $25/month and lists seven-day daily backups, with compute/usage costs beyond quotas. Recheck before purchase; no paid infrastructure was created.

## Verification environment

| Check | Result |
| --- | --- |
| Start-Dev.ps1 `-EnvironmentOnly` | Passed; portable Bun 1.5.0 and Node 22.23.4 discovered on the configured Windows setup. |
| ESLint | Passed after formatting corrections; zero errors. |
| TypeScript | Passed. |
| Vitest | 124 tests across 20 files passed. |
| Dependency audit | Passed locally (558 packages; no high or critical advisories). |
| PostgreSQL integration | Local run unavailable because PostgreSQL binaries are absent. GitHub Actions #72 passed disposable PostgreSQL integration on the exact verified head. |
| Production build | Passed; Nitro emitted the Cloudflare module preset with Node compatibility. This is build evidence, not a hosted runtime test. |
| Browser / viewport acceptance | GitHub Actions #72 passed synthetic baseline and hardened browser acceptance at 390 and 1440 px, including authentication, authorization, admin mutations, messaging, realtime and isolation. Homepage layout passed 14 viewport sizes from 320 through 1920 px. No hosted browser acceptance. |
| Staging workflow static/config checks | YAML parsed, immutable action SHA confirmed, and CLI guard passed against synthetic values. Actual deployment workflow not run; external GitHub environment and staging credentials do not exist. |
| Hosted database / provider acceptance | Not run. |

## Owner actions needed to unblock the next stage

1. Choose who owns schema changes: continue Lovable-mediated changes, or authorize an independent repository-managed migration history and governance update.
2. If independent staging is authorized, create the Supabase organization/project with synthetic data and two custodians; do not migrate live records.
3. Provide a scoped Cloudflare Workers token through the protected GitHub `staging` environment, configure a required reviewer, and enter the exact staging-only Supabase variables and service-role key there.
4. Reconcile and apply the required security/authorization contracts through the chosen managed process, then run hosted denial and restore tests before setting `STAGING_STAFF_POLICY_VERIFIED=true` or enabling delivery.
5. Obtain accountant and merchant approvals before enabling tax rules, fiscal documents or any payment sandbox flow.

Official, time-sensitive provider facts used for this assessment were checked 2026-12-23. See [Supabase pricing](https://supabase.com/pricing), [Supabase backup guide](https://supabase.com/docs/guides/platform/backups), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [TanStack hosting](https://tanstack.com/start/latest/docs/framework/react/guide/hosting), [Netlify pricing](https://www.netlify.com/pricing/) and [Vercel terms](https://vercel.com/legal/terms).
