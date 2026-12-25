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
