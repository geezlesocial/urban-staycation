# Phase 6 release readiness

**Decision: NO-GO for production.** Keep [PR #1](https://github.com/geezlesocial/urban-staycation/pull/1) in draft against `develop`. No merge, production deployment, hosted database migration, privileged live account, live transaction or paid service was used.

## Current status

| Capability | Classification | Release evidence required |
| --- | --- | --- |
| Development launcher | **COMPLETED AND VERIFIED** | Local IPv4 launch/readiness, environment setup, safe conflict handling and external-drive cache configuration. |
| Responsive homepage refinement | **IMPLEMENTED — VERIFICATION PENDING** | Green CI viewport sweep at all 14 requested sizes, then visual/accessibility review on representative browsers. |
| Existing platform unit suite, TypeScript, ESLint and production build | **COMPLETED AND VERIFIED** | Local: 58 tests / 14 files, TypeScript pass, lint pass with zero warnings, production build pass. Re-run CI on current PR head. |
| Baseline isolated database/browser acceptance | **COMPLETED AND VERIFIED** | Existing CI #42 on the prior head. It is not evidence for the new commit. |
| Hardened SQL + actual app browser acceptance | **IMPLEMENTED — VERIFICATION PENDING** | New CI path awaits a passing run on the current PR head. |
| Database ownership and independent control | **BLOCKED BY EXTERNAL CONFIGURATION** | Confirm project access, approved export/restore privileges, Auth identity path, owner custody and cost. Do not infer these from source configuration. |
| Hosted role and row-level security | **BLOCKED BY EXTERNAL CONFIGURATION** | Managed proposals must be reviewed/applied through Lovable and independently tested against direct API and Realtime paths. |
| Owner onboarding | **IMPLEMENTED — VERIFICATION PENDING** | Synthetic owner flow is covered in new hardened CI once green. Real identity verification and grant remain blocked until managed protections pass. |
| Reservation mutation concurrency | **PARTIALLY IMPLEMENTED** | Existing holds and decisions have isolated coverage; revisions, expiry/payment races and refund settlement need transactional implementation and concurrency proof. |
| PayMongo | **BLOCKED BY EXTERNAL CONFIGURATION** | Code remains sandbox-gated. Merchant entitlements, sandbox webhook delivery, reconciliation and refund acceptance are unverified. |
| Private media and storage | **BLOCKED BY EXTERNAL CONFIGURATION** | Buckets and policies have not been verified. Upload paths remain gated. |
| Admin CRUD, housekeeping, maintenance and durable notifications | **PARTIALLY IMPLEMENTED** | See route matrix and feature status. Persistent workflows and remaining mutations need implementation and acceptance. |
| Hosted staging and production telemetry | **NOT IMPLEMENTED** | No authorized staging runtime, secrets, monitoring, backup process or rollback drill. |

## Provider and continuity findings

As checked on 2026-12-22, Supabase Free lists two projects, 500 MB database, 1 GB Storage, 5 GB egress and no automatic database backups; inactive Free projects may pause after a week. Pro starts at USD 25/month and lists seven daily backups, with additional compute/usage costs possible. The documented new-project restore flow is beta, requires a paid source with physical backups, transfers database and Auth records but requires manual settings and object transfer. These facts do not reveal the Lovable account's plan or grant export rights. See the [Supabase pricing page](https://supabase.com/pricing), [backup guide](https://supabase.com/docs/guides/platform/backups) and [clone-project guide](https://supabase.com/docs/guides/platform/clone-project).

## Required before production review

1. Pass the expanded GitHub workflow on the exact PR head and preserve its link in the evidence report.
2. Complete managed database policy changes and direct-API isolation tests, then verify property-level roles, staff revocation and audit trails.
3. Complete transactionally safe booking amendments, expiry, payments/refunds and reconciliation with race tests.
4. Provision and verify private media, approved notifications and sandbox merchant capabilities in isolated staging.
5. Establish business-owned backups and restore, operator custody, incident/rollback procedures, accessible real-browser review and monitored staging sign-off.

Detailed evidence is in [PHASE_6_ACCEPTANCE.md](PHASE_6_ACCEPTANCE.md); open work is in [PHASE_6_BLOCKERS.md](PHASE_6_BLOCKERS.md). The prior module matrix remains in [FEATURE_STATUS.md](FEATURE_STATUS.md).
