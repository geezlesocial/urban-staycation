# Database and media disaster recovery

**Current status: hosted recovery NOT VERIFIED.** Operator screenshots identify the Frankfurt project as Free and show no backup in the dashboard. No backup artifact or restore rehearsal from that project exists in the evidence. No hosted backup/export was taken. The dashboard observation does not independently enumerate all provider recovery capability or prove data isolation.

## Provider limitations and data coverage

Supabase's current documentation says Free projects do not receive automatic daily database backups and recommends regular manual exports with the Supabase CLI. The production checklist also says Free-plan database backups are not downloadable from the dashboard. Free projects may pause after a week of low activity. Confirm current account terms and dashboard state before relying on any recovery capability. See [Free-plan backup FAQ](https://supabase.com/kb/faqs/platform/free-plan-backups), [database backups](https://supabase.com/docs/guides/platform/backups), and the [production checklist](https://supabase.com/docs/guides/deployment/going-into-prod).

Supabase CLI `db dump` is a logical-export mechanism. The current CLI reference says the default dump contains schema but no data or custom roles; `--data-only` and `--role-only` are separate options. Managed schemas such as Auth, Storage, and extension schemas are excluded by default, and Storage object bytes are never in a database dump. A complete recovery plan must separately handle approved application data, stable Auth identities and supported credential recovery, roles/grants, schema/functions/policies/publications, private object bytes, bucket policies, Auth settings, Realtime settings, environment configuration and external integrations. Do not assume an SQL dump alone is a restorable platform. See the [CLI database dump reference](https://supabase.com/docs/reference/cli/supabase-config#supabase-db-dump) and [backup guide](https://supabase.com/docs/guides/platform/backups).

## Evidence matrix

| Recovery check | Result |
| --- | --- |
| Hosted Frankfurt database backup/export | **NOT RUN**; target identity is operator-confirmed, but no authenticated export connection or approved encrypted destination is available here |
| Hosted Auth/identity recovery | **NOT RUN**; must use a supported, approved provider path and preserve UUID references |
| Storage object backup | **NOT RUN**; object bytes need a separate export and integrity manifest |
| Hosted restore into an isolated target | **NOT RUN** |
| Synthetic PostgreSQL `pg_dump` / `pg_restore` rehearsal | **PASS** in CI run 51669469853; synthetic Auth UUIDs, row fingerprints, ledger, constraints, functions, policies, publications and grants verified; source remained unchanged |
| Supabase Free automatic backup | **Unavailable per current provider documentation**; manual encrypted exports are required |
| RTO/RPO | **NOT SET**; business owner must choose acceptable downtime and data loss |

The successful CI restore is a disposable synthetic rehearsal, not a backup or restore of the user's hosted project.

## Recovery procedure to establish

1. Designate two authorized custodians and choose encrypted off-site storage with least-privilege access. Keep all backup artifacts out of Git, CI artifacts and chat.
2. Agree on recovery point and recovery time objectives before booking or payment data is accepted.
3. Produce separate, versioned exports for schema, approved application data, roles/grants, identity material through provider-supported procedures, and private Storage object bytes. Record cryptographic hashes, timestamps and counts without including private records in the evidence report.
4. Store encryption keys separately in an approved secrets manager. Verify backup integrity before restoration. Do not pass database passwords as shell command arguments or place credentials in shell history, process listings, repository files, logs or chat.
5. Restore only into an isolated disposable project with outbound email, production callbacks and live payments disabled. Never overwrite the active staging or production database for a rehearsal.
6. Reconcile Auth UUIDs, relationships, balances, inventory, policies, functions, triggers, publication membership and object hashes. Review target default privileges before loading a dump: the target can grant defaults that are broader than the source dump. Run direct authorization tests after restore.
7. Record measured restore duration, data-loss window, unavailable components, operator and cleanup evidence. A backup is not accepted until the isolated restore passes.

No paid recovery add-on or infrastructure was enabled. The business must decide whether manual exports meet its continuity needs or whether a paid plan is later justified; no plan change is performed by this work.

## Phase 8A.10 recovery coverage and acceptance gates

| Component | Required recovery material | Current state |
| --- | --- | --- |
| Application schema and data | Schema, rows, constraints, indexes, sequences and data checksums; split schema/data/role exports as required by the CLI | No hosted export or approved destination |
| Managed changes | Migration identifiers and timestamps, source migration files, checksums and an approved forward/rollback sequence | Repository artifacts are versioned; hosted installed state is unknown |
| Functions and authorization | Function definitions and ACLs, RLS policies, grants, default privileges, triggers, publication membership and post-restore denial tests | Synthetic restore covered these; hosted inventory and restore remain unverified |
| Auth | Supported user/identity recovery, stable UUID mapping, provider setup, confirmation policy, MFA recovery and session invalidation | Not exported or rehearsed from hosted Auth; do not assume database dump includes all settings/factors |
| Storage | Bucket configuration/policies plus object bytes, paths and per-object SHA-256 manifest in encrypted custody | Not inventoried or backed up; SQL export does not contain the object bytes |
| Runtime and providers | Redacted setting-name manifest, endpoint/project identity, callback URLs, SMTP/OAuth/MFA settings, provider account capability evidence and secret-manager references | No secrets exported; provider and runtime recovery is not verified |
| Release artifacts | Commit SHA, CI run, build artifact checksum, deployment configuration and rollback procedure | Repository/CI artifacts exist; no hosted Frankfurt deployment is certified |

Every future backup manifest should record the source project reference, UTC capture time, operator/change ticket, export tool/version and options, included/excluded components, schema signature, non-sensitive counts, file/object checksums, encryption key reference (never its value), custody location, retention expiry, restore target, validation result and cleanup record. Put neither real customer data nor credentials in Git, chat, ordinary CI logs or public artifacts.

For planning discussion only, a small early-stage target could start at **RPO no worse than 24 hours and RTO no worse than 24 hours**, with daily encrypted database and object exports plus an isolated restore drill. These values are not approved service objectives and are not achievable until operators provision custody, schedule exports, prove a restore and measure the process. A business requiring tighter recovery must choose a suitable plan/architecture and test it; the current Free project has no verified automated backup or point-in-time recovery here. Do not represent the proposed targets as operational guarantees.

### Controlled restore sequence

1. Confirm the encrypted backup manifest and checksums before decrypting. Record the approved isolated target reference and verify it is not the Frankfurt source.
2. Disable public traffic, outbound email/SMS, payment callbacks, scheduled jobs and all live payment paths on the target.
3. Restore compatible extensions, application roles/default ACLs and schema in the documented order. Inspect target grants before data loading; `pg_restore` can interact with target defaults.
4. Restore approved application data, then use provider-supported identity recovery. Preserve Auth UUIDs referenced by application rows; verify email/provider/MFA behavior using synthetic identities only.
5. Restore Storage buckets and policies, then object bytes from their separate encrypted archive. Compare object checksums and reference counts without making private objects public.
6. Run schema/ledger/catalog comparisons and direct anonymous/customer/staff/admin denial tests. Verify booking inventory, payment/refund totals, event idempotency, owner count and audit records.
7. Record measured restore duration and latest recoverable timestamp. Keep the target isolated until an authorized owner accepts the rehearsal and cleanup is verified.

The existing `scripts/database-check.mjs` exercises a synthetic local PostgreSQL dump and restore. It does not use the hosted project's backup, identities, files, policies, credentials, or data, and cannot establish hosted recovery objectives.
