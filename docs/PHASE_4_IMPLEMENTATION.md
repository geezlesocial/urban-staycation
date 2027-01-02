# Phase 4 implementation

## Baseline and scope

Started from 20e11ab866ccc2745eec4d7fd19596117e7e49f1 on feature/platform-foundation-admin. The branch targets develop through draft pull request #1. AGENTS.md reserves drizzle definitions, Supabase migrations and generated files to the Lovable workflow. No hosted schema, owner grant, credentials or customer data were changed. The external drive had 13.26 GB free at the start. Existing Bun and PostgreSQL tooling was reused.

## Status

| Area | State | What this phase added or checked |
| --- | --- | --- |
| Development, test, staging and production configuration | IMPLEMENTED — VERIFICATION PENDING | Explicit URBAN_ENV, matching server and browser API URLs, known host, secret separation, deployment policy attestation and MFA requirement. Isolated tests cover missing or mixed settings. Hosted secrets and environment ownership remain external. |
| Database migration rehearsal | COMPLETED AND VERIFIED | Synthetic disposable PostgreSQL database, pg_dump and pg_restore to a second database. Compare Auth and public row fingerprints, UUIDs, functions, grants, constraints, policies, triggers, publication and currency ledger groups. Verify source remains unchanged after target mutation. This does not exercise hosted exports or storage objects. |
| Database authorization | BLOCKED BY EXTERNAL CONFIGURATION | Independent SQL roles demonstrate support finance and unassigned transcript reads, plus cross-property access. Exact managed correction is in SECURITY_REVIEW.md and PHASE_4_BLOCKERS.md. |
| Privileged access | IMPLEMENTED — VERIFICATION PENDING | Fail-closed configuration, verified identity, aal2 and an enrolled authenticator in secure environments, per-request grant recheck, bounded per-process action limits and security event summaries. No global revocation ledger or durable audit table. |
| Owner and staff roles | BLOCKED BY EXTERNAL CONFIGURATION | Existing staff directory is read-only. First owner bootstrap, invitations, grant changes, suspension and last-owner protection need managed transactional functions. No real account promoted. |
| Reservation and inventory | IN PROGRESS | Existing exclusion constraint, hold, decision and cancellation races pass in isolated SQL. Atomic date and unit revisions, expiration during payment and no-show require managed transactions. The customer can submit a booking-linked inquiry without altering inventory. |
| Payment and refunds | IN PROGRESS | Existing test-only checkout and signed webhook. Shared ledger arithmetic now calculates captured, refunded, pending and maximum refundable amounts and detects mismatches. No refund issuance, balance collection or merchant acceptance. All PayMongo rows are excluded from genuine reporting until managed records distinguish test from live money. |
| Reporting | IMPLEMENTED — VERIFICATION PENDING | Server-side paged reporting and currency separation from Phase 3. Refund arithmetic now uses the same ledger rules as guest balances. Reports provide a scoped print view alongside CSV. Historical active unit denominators and a consistent database snapshot still need managed support. |
| Messaging | IN PROGRESS | Existing cursor history, assignment controls and two-client isolated acceptance. Staff-only direct policy is too broad. No authenticated private typing, archive, transfer, durable notifications or provider delivery. |
| Media, housekeeping and maintenance | BLOCKED BY EXTERNAL CONFIGURATION | No private storage buckets or authorized housekeeping or work-order schema. No browser-only persistence substitute was added. |
| Notifications | IN PROGRESS | Existing in-app event summaries and tab-scoped chat alerts. Persistent outbox and delivery providers require managed persistence and credentials. |
| Customer design | IMPLEMENTED — VERIFICATION PENDING | Existing brand and booking flow preserved. Short desktop screens and assistive technology need acceptance. |

## Environment variables

Configure values in the authorized secret manager. URBAN_ENV identifies development, test, staging or production. Staging and production require HTTPS SUPABASE_URL and identical VITE_SUPABASE_URL, matching publishable keys, a separate server-only SUPABASE_SERVICE_ROLE_KEY, URBAN_EXPECTED_DATABASE_HOST equal to the approved hostname, and STAFF_POLICY_VERIFIED=true only after managed policy tests pass. Administrative MFA is compulsory in these modes. CI test mode accepts loopback only. Keep payment, media and private typing flags off until their documented acceptance gates pass. Never set a service key in a VITE_ variable.

The policy marker is an operator attestation. Setting it cannot correct a broad database policy. Document its approval and bind it to managed schema version and independent denial evidence before using it on a hosted environment.

## Migration compatibility

| Surface | Synthetic rehearsal | Hosted transition requirement |
| --- | --- | --- |
| Core schema, relationships, functions, constraints and triggers | Restored and fingerprinted | Compare Lovable's live version and extension rights |
| Auth UUIDs and identity relationships | Synthetic auth.users and profiles preserved | Provider-supported identities, password hashes and MFA transfer need operator verification |
| Reservation and money | Booking and payment rows fingerprinted | Freeze writes, export immutable quotes and reconcile actual provider events |
| RLS and grants | Definitions and denials compared | Fix documented broad policies through Lovable and rerun direct REST tests |
| Storage | No buckets in source inspection | Provision and copy objects separately, verify private access and signed expiry |
| Realtime | Publication includes messages | Private broadcast policies and reauthentication need managed acceptance |
| Backup and rollback | Source remained intact after restoring and mutating target | Business-controlled export and a staged restoration with actual access remain external |

Read [the detailed migration plan](DATABASE_MIGRATION_PLAN.md) before an owner-authorized transition. This phase did not migrate any hosted data.
