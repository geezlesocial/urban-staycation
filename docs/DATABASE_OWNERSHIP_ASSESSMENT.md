# Database ownership and continuity

## Phase 8A.4 project-binding evidence (2026-12-25)

The local web and server URLs both point to a Lovable Cloud proxy. This workspace has no verified direct connection to the separate Frankfurt project. The proxy's project identity cannot be inferred from its hostname; a configured project ID alone is not independent proof of its backend. No hosted database request or export was made. The operator-provided project screenshots establish only that a Free Frankfurt project was created and appeared healthy when captured. Its exact reference, current state, owner access, schema, backup and restore route remain unverified. Preserve the current Lovable-managed system while the independent project is evaluated. See [hosted infrastructure verification](PHASE_8A_4_HOSTED_INFRASTRUCTURE.md).

## Evidence at the Phase 3 inspection

A read-only Lovable connector inspection reported an enabled Supabase stack. The SQL session runs as postgres through Lovable. This establishes a mediated query path. There is no evidence of an independent business-controlled dashboard, project membership, management token, direct connection, export privilege or tested restore. The repository's public API settings give none of those capabilities. No keys were exported or replaced. There was no hosted DDL, grant, account creation, bucket creation or data migration.

- The public catalog held 23 tables and 67 policies. All tables had RLS enabled. There were zero user role rows, zero non-demo properties and zero messages at inspection. This is a point-in-time observation and says nothing about other customer records.
- Auth has user, identity and MFA tables. The app offers email/password and brokered Google login. Confirm email verification, reset URLs, OAuth ownership, rate limits, MFA factors, anonymous access and SMTP in the control plane. Table presence cannot verify these settings.
- No storage buckets or Realtime policies were present. Only messages appeared in the Realtime publication. Postgres Changes subscriptions rely on table RLS. Private broadcast authorization requires separate policies.
- The checked-in core migration is under drizzle/migrations. AGENTS.md reserves schema, generated types and managed migrations to Lovable. The earlier managed change request remains unverified. Reconcile its status with the hosted catalog before resubmitting. Do not apply repository SQL to the hosted project.
- Browser and server use Supabase Auth and PostgREST. Most reads use the caller JWT. Trusted booking, media and selected administrative writes need SUPABASE_SERVICE_ROLE_KEY. Local settings contained only project ID, URL and publishable key names with server and VITE_ variants. Local absence of a secret does not establish absence in hosted Secrets. See [release configuration](RELEASE_READINESS.md).

## Options for the business

| Decision | A · Existing Lovable project | B · Owner-controlled Supabase | C · Independent PostgreSQL and services |
| --- | --- | --- | --- |
| Data and rollback | Same database, verify restore before changes | Preserve IDs, relationships and ledger in a rehearsed export. Keep A read-only for fallback | Same data mapping plus extensions, policies, functions and job replacements. Keep A for fallback |
| Auth and customers | Current IDs and sessions. Require owner recovery access | Test supported Auth transfer with UUIDs, hashes, MFA and OAuth mappings. Reauthenticate users after key changes | Build an identity bridge retaining UUIDs or explicitly remap all references. Budget for re-enrolment and recovery |
| Storage | Provision private buckets and control downloads | Copy objects separately, preserve keys and policies, refresh signed links | Replace bucket APIs, policies, signing and lifecycle jobs |
| Messaging | Existing publication, missing private policies | Recreate publication, membership policies and reconnect tests | Operate an authorized event service with replay and membership checks |
| Costs and limits | Current plan, usage, credits and backup retention require owner confirmation. Supabase retail quotas may differ | Free fits limited testing. Paid compute, egress, storage and backups depend on usage | Hosting, transfer, backups, monitoring, auth, messaging and on-call time. Free limits depend on each provider |
| Administration | Lowest transition effort, high dependence on managed editor availability | Moderate transition, business owns billing and recovery. Supabase API dependency remains | Highest engineering and operational load. Greater service portability, several replacement dependencies |
| Backups | Require documented export and restore access through operator | Schedule encrypted off-site exports and test restores. Confirm plan retention | Own snapshots, WAL archiving, restore drills and object backups |
| Maintenance | Operator coordinates schema and incident response | Designate two business custodians, manage changes and monitor quotas | Team owns upgrades, security patching, replication, incident response and capacity |

**Recommendation.** Preserve A now. Request explicit owner access, recovery contacts and a sanctioned export. Rehearse B on disposable infrastructure only after access and business approval. B preserves the largest share of current Auth, SQL, storage and Realtime contracts. Choose C only with staffed operations and a demonstrated requirement. See the [migration runbook](DATABASE_MIGRATION_PLAN.md).

## Current provider documentation check (2026-12-22)

Supabase currently lists Free at USD 0 with two projects, 500 MB database, 1 GB object storage, 5 GB egress, 50,000 MAU and no automatic database backups. Free projects may pause after a week of inactivity. Pro starts at USD 25/month; the current table lists daily backups retained for seven days, while compute and usage can add cost. PITR is a paid add-on. A Free project is suitable for isolated rehearsal, but its pause and recovery characteristics are not a production continuity plan. Reconfirm prices and quotas in the owner's account before any decision. See the [current pricing table](https://supabase.com/pricing) and [backup guide](https://supabase.com/docs/guides/platform/backups).

Supabase's documented **Restore to a new project** flow is marked beta and requires a paid-plan source with physical backups enabled. It copies database schema/data and Auth user data, including password hashes and authentication records, but it does not copy Storage objects or settings, Auth settings/API keys, Realtime settings, or integrations. This is useful evidence for a future Supabase-to-Supabase rehearsal, not proof that the business can invoke it against the Lovable project. Source project access and an approved backup/export route are still missing. See [Restore to a new project](https://supabase.com/docs/guides/platform/clone-project).

For a manually managed path, Supabase documents reading `auth.users` and `auth.identities` through SQL and exporting the results, but this alone does not establish that the managed workspace can provide a usable and approved identity export. Keep password hashes and identity records out of Git, CI, ordinary support tickets and diagnostics. Keep stable Auth UUIDs where possible; separately test OAuth providers, MFA recovery and session invalidation. Database backups do not include the object bytes held by Storage, so media requires its own inventory, copy and verification. See [Auth user management](https://supabase.com/docs/guides/auth/managing-user-data) and [database backups](https://supabase.com/docs/guides/platform/backups).

Private Storage access still depends on policies on `storage.objects`; signed URLs are bearer links valid until expiry, and private objects are not part of database backup contents. Recreate and test object access separately. Realtime private topics likewise require topic authorization, independently of ordinary table RLS. See [Storage access control](https://supabase.com/docs/guides/storage/security/access-control) and [Realtime Broadcast](https://supabase.com/docs/guides/realtime/broadcast).

No connected account or hosted settings were inspected for this addendum. It does not revise the older point-in-time managed catalog inventory below, and it does not establish what Lovable's current plan or project permissions allow.

## Earlier provider reference points

The earlier pricing snapshot is superseded by the dated provider check above. [Lovable hosting options](https://docs.lovable.dev/features/hosting-options) describe hosting portability but do not prove export permissions or project ownership for this workspace.

## Ownership and binding evidence update (2027-01-02)

The operator reports that the My Urban Staycation Supabase organization Team
page shows the operator as Owner with MFA verified, and that a fresh
management-account password/MFA login succeeded. This is management-account
evidence, not proof of membership on either named project, a database role,
application owner authorization, or a running application's project binding.
The operator classifies Staging `rxxghbklppwbvnirzfzr` and Recovery Rehearsal
`nbgyzgjkkuvhulwrxiap` as non-production. Repeated aggregate query results are
recorded in the [P0 checkpoint](G4_P0_SECURITY_RECOVERY_CHECKPOINT.md); raw
exports/checksums were not supplied for independent review.

Repository inspection shows environment-driven application configuration and
example environment files only; no `.env.local` is present in this checkout.
The checked-in `.env.local.example` names the Staging project reference, but an
example is not evidence that a process loaded it. `Start-Dev.ps1` can read a
private `.env.local` or inherited process environment and validates configured
and expected project references before connecting. The isolated Codespace
launcher source instead pins its preview to loopback Supabase and passes a
publishable key. Neither repository fact proves the current hosted/Lovable
runtime binding. AGENTS.md's existing
Lovable-managed schema, generated types and secret governance remains in force.
No project was repointed, no migration authority changed, and no hosted
database or secret was accessed by this documentation update.

Before a business-controlled transition, the owner must provide sanitized,
read-only evidence of (1) organization and project membership/roles for each
project, (2) the actual deployed runtime's project reference and its managed
secret custody, (3) Lovable's current database/schema authority and migration
permissions, and (4) named recovery custodians plus approved RPO/RTO. Do not
disconnect Lovable, transfer secrets, regenerate database types or apply
managed SQL until a separate transition approval and tested rollback plan.
