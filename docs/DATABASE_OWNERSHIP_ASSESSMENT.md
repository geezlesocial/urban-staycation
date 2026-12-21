# Database ownership and continuity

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

## Reference points

The [Supabase pricing page](https://supabase.com/pricing) lists a Free allowance of two active projects, a 500 MB database, 1 GB of file storage, 5 GB egress and 50,000 monthly active users. Free projects may pause after one week of inactivity. Pro starts at USD 25 per month before extras. Recheck terms and account-specific pricing before a decision. [Supabase backup guidance](https://supabase.com/docs/guides/platform/backups) describes seven days of daily backups on Pro and recommends separate exports on Free. Database backups exclude stored file contents. [Lovable hosting options](https://docs.lovable.dev/features/hosting-options) outline portability. Confirm the actual export rights for this workspace independently.
