# Independent environment rehearsal and rollback

## Phase 8A.4-8A.6 preflight result (2026-12-25)

Repository proposal checksums were recalculated from the checked-in files and match the recorded values: 001 `b95392d42cb6a313685c8e0bc0644f70ba3df0663feafb3eeb8817af4b37f2b3`, 002 `5420df1eb83fc7d3b17325f174c6798d5a7a93664ff955d809d7f5737d17b030`, and 003 `34bf0eca054d4ae3536555baaa20ddcbb580520a38432ca4ec5d38d0911520d10`. This confirms repository artifact identity only, not a hosted migration. Proposal 001 was reportedly run by the operator, but exact target and current state remain unverified; proposal 002 is unverified and 003 remains proposal-only. No Lovable-managed or Frankfurt schema was changed.

Static destructive-operation review found no `DROP TABLE`, `DROP SCHEMA`, `TRUNCATE` or broad data deletion in proposals 001/003. They replace functions and remove/recreate named policies/triggers inside transactions. Proposal 002 also deletes a specific global role row for an authorized role revocation; its guard is intended to preserve the last owner, so exact migration and concurrency behavior must be matched to the hosted definition before use. This is source review only, not an independent hosted-schema comparison or migration approval.

The read-only [`hosted-schema-inventory.sql`](../scripts/hosted-schema-inventory.sql) gathers catalog metadata, migration identifiers, trigger definitions by hash, RLS, grants and publication membership without reading application rows. It has not been executed. The exact project reference and owner confirmation are required before running even this read-only query. Do not reconcile or apply a proposal based on screenshots or CI fixtures alone.

This is a proposed runbook. No cutover, provisioning or live export was performed. Preserve Lovable, credentials, settings, billing and customer records until the business separately authorizes a change.

1. Have the business designate two custodians, verify project, region and billing ownership, and record recovery access. Agree on maximum downtime, tolerable data loss and deletion deadlines. Get provider confirmation of export rights for Auth, database, objects and logs. Stop if any critical collection cannot be restored.
2. Inventory extensions (including btree_gist), SQL definitions, triggers, owner and grants, RLS, Auth providers and redirects, mail, MFA, storage policies, objects, Realtime publication and topics, scheduled expiry, integrations, encryption requirements, webhook endpoints and outstanding bookings and payments. Record secret **names** in the checklist. Use an approved vault for values.
3. Create an isolated, approved target for rehearsal. Disable outbound mail, live payments, production callbacks and indexing. Use synthetic data first. Have the operator export schema, data, roles and supported identity material to encrypted restricted storage. Never put dumps, object copies, credentials or password hashes into Git, issue threads or CI logs. Copy private objects separately. Record time, row counts, object hashes and backup identifiers.
4. Restore compatible extensions and service roles before data. Use the provider-supported Auth import and preserve user UUIDs and verified identity links. Never infer identity by matching an email string alone. Reconcile profiles, grants, foreign keys, sequences, timestamps, historical quotes, currency totals and immutable event IDs. Recreate functions, RLS, constraints, publication, private policies and jobs. Inventory any migration drift through the managed editor. For option C provide equivalents for auth.uid(), JWT validation, object signing, PostgREST and subscription authorization first.
5. Compare source and target counts and hashes, including inactive inventory, outstanding holds, charge/refund links, private objects and role scopes. Require zero unexplained differences. Test anonymous and verified login, reset flows, MFA, reauthentication, customer separation, last-owner protection, simultaneous reservations, channel isolation, signed URL expiry, backup restoration and signed sandbox replay. A failed gate leaves A authoritative.
6. For a separately approved change window, pause new writes, checkout and schedulers. Drain webhooks into a durable deduplicated queue. Take a final backup and apply the final delta once. Replay by provider event ID, confirm ledger totals and assign a single writable system. Update credentials only via the authorized secret manager. Verify DNS, origin restrictions, reset redirects, payment callbacks and expiry jobs. Rotate transferred credentials and invalidate old sessions.
7. Roll back on auth loss, mismatched totals, missing files or authorization failures. Stop target writes and jobs, preserve changes since cutover and reconcile by stable IDs before re-enabling A. Restore routing and callbacks, replay buffered events once, verify inventory and balances, then notify the owner. Never allow simultaneous writers or discard post-cutover bookings. Retain encrypted snapshots through the agreed window, record measured restore time and loss, and obtain sign-off before any retirement.

## Phase 6 portability constraints (checked 2026-12-22)

- Do not treat a synthetic CI PostgreSQL restore as an authorized source export. The current browser suite applies the application core schema and reviewed proposals to GitHub-hosted disposable Supabase only; it has no connection to Lovable or customer data.
- Supabase currently documents a beta **Restore to a new project** option. It requires a paid-plan source with physical backups enabled. It copies the PostgreSQL schema/data and Auth records, including password hashes, but not Storage object bytes, Storage settings, Auth configuration/API keys, Realtime settings or external integrations. These missing components need separate transfer and acceptance. This option's availability for the Lovable-managed source is unconfirmed. See [clone project](https://supabase.com/docs/guides/platform/clone-project).
- Supabase's current Free plan does not provide automatic database backups and may pause after low activity. Pro lists seven days of daily database backups; backups still omit object bytes. Keep a separate encrypted export and object backup with verified restores. Do not use a free project as the only continuity copy. See [pricing](https://supabase.com/pricing) and [backup guidance](https://supabase.com/docs/guides/platform/backups).
- Auth UUID preservation is a gate because application rows reference those IDs. Exporting `auth.users`/`auth.identities` does not by itself prove that hashed credentials, provider links, MFA and active-session behavior can be restored. Only an approved provider path and synthetic-to-authorized rehearsal can settle that question. Do not place identity exports in the repository or ordinary CI artifacts.
- Option C requires explicit replacements for Supabase Auth JWT claims and `auth.uid()`, PostgREST/RLS behavior, private object signing and deletion, Realtime membership enforcement, and all managed scheduled work. That implementation and operations plan is not complete; do not cut over to generic PostgreSQL based on schema compatibility alone.

## Phase 8A.2 support-routing migration plan (proposal only)

**Execution decision: STOP before hosted SQL.** The exact staging project reference, current schema fingerprint, ownership readback, and verified recovery point are not in the evidence record. The operator previously reported that proposal 001 was run, but the target project and current state have not been independently confirmed. No migration in this phase has been applied.

### Ordered artifacts and checksums

| Order | Artifact | SHA-256 | Status |
| --- | --- | --- | --- |
| Existing access contract | `docs/managed-proposals/001_access_contract.sql` | `b95392d42cb6a313685c8e0bc0644f70ba3df0663feafb3eeb8817af4b37f2b3` | Operator-reported apply; exact project/state unverified |
| Existing owner controls | `docs/managed-proposals/002_owner_controls.sql` | `5420df1eb83fc7d3b17325f174c6798d5a7a93664ff955d809d7f5737d17b030` | Apply state unverified; do not rerun over an existing definition |
| Support routing | `docs/managed-proposals/003_support_routing.sql` | `02a27f048205d1077c1f29bd1e5ee1875e1ff2451e284cfbcca88ca80d50458a` | Proposal only; does not publish conversations before proposal 005 installs the member policy. |

### Preflight, execution, and recovery

1. Verify project reference and owner in Supabase Project Settings. Confirm the application’s server-side project binding matches; compare project identifiers only and keep all keys private.
2. Export a read-only inventory and schema fingerprint: relations/columns, constraints/indexes, role grants, RLS/policies, functions/definitions, triggers, publication membership, storage buckets/policies, Auth settings and migration history. Resolve conflicts before proceeding.
3. Obtain a current database recovery point and prove a restore path. A dashboard without backup evidence is a stop condition. Keep private object backups separate and encrypted.
4. Confirm the required base schema and exact 001/002 states. Do not replay either file if its objects are already present; reconcile definitions and checksums with the managed owner first. Require proposals 001 and 002 to be verified before 003.
5. Obtain written authorization naming the exact project reference and the exact SHA-256 for proposal 003. Run it once in a controlled window. It is transactional and should roll back on failure.
6. Verify the new identity helper, role grants, columns, indexes, RLS, trigger definitions, RPC signatures/execute grants, direct denial cases, manager AAL2, concurrent expected-assignee conflicts, assignment/revocation records, and Realtime publication membership using synthetic identities.
7. Only after those checks pass, set server-only `MANAGED_SUPPORT_ROUTING_RPC_READY=true` in the matching staging deployment. Keep it unset in production until a separate release authorization.

Proposal 003 changes the trusted staff identity predicate to reject currently banned identities and identities without a verified factor, adds constrained priority/escalation fields, append-only operational events and recipient notifications, and manager-only filtered/metrics/history/routing RPCs. Caller identity/MFA/role rows and target identity/MFA/role rows are locked before conversation writes; the expected prior assignee is compared after the conversation row lock to reject stale concurrent updates. Revoking the last global support/staff role atomically returns that user’s conversations to the supervisor queue and creates audit events. Proposal 003 publishes only the notification table; the final P0 package installs the `access_thread` conversation SELECT policy in proposal 005 and adds `public.conversations` in proposal 013 only after validating that policy.

Do not roll back by dropping audit tables or deleting operational history after the feature has been used. A failure during the transaction is a full rollback. A post-commit defect requires disabling the server readiness switch, preserving evidence, and applying a reviewed forward correction or restoring the verified database recovery point under an approved incident plan. There is no hosted rollback claim until that recovery procedure is tested.

## Phase 8A.10 additional table-privilege remediation gate

The existing `scripts/hosted-schema-inventory.sql` records direct and effective table privileges (including `TRUNCATE` and `TRIGGER`) and default ACLs. `docs/PHASE_8A_5_7_CHECKPOINT.md` records that the hosted inventory was **NOT RUN** and explicitly says that the historical excessive-grant claim requires sanitized query output before any broad revoke. No object-owner, inherited-grant, `PUBLIC`-grant, default-ACL or usage-impact evidence is currently available.

Accordingly, this phase did **not** create another SQL proposal and did not add an unverified managed schema fingerprint. The current checked-in proposals 001–003 and their recorded hashes remain unchanged. When authorized read-only inventory evidence arrives, a separate proposal may target only proven grants and creators; it must first be applied to a disposable PostgreSQL copy with application-role and service-role compatibility checks, effective-privilege assertions, and rollback verification. Managed database owner review and explicit exact-project approval remain required before hosted execution.

## Phase 8A.10–8A.11 managed artifact inventory (2026-12-25)

SHA-256 values below identify the exact repository bytes only. They do not establish that a file was reviewed, approved, or applied to Lovable or the Frankfurt project. No hosted SQL was executed for this inventory.

| File | SHA-256 | Hosted status known from this workspace |
| --- | --- | --- |
| `001_access_contract.sql` | `b95392d42cb6a313685c8e0bc0644f70ba3df0663feafb3eeb8817af4b37f2b3` | Operator-reported apply; exact target and current definition unverified |
| `002_owner_controls.sql` | `5420df1eb83fc7d3b17325f174c6798d5a7a93664ff955d809d7f5737d17b030` | Hosted state unverified |
| `003_guest_arrival.sql` | `f906a63fc4bd09621e19901e7a01be0e7f2b56561101dca2b7a8395fa2a2e7bd` | No hosted application verified |
| `003_support_routing.sql` | `02a27f048205d1077c1f29bd1e5ee1875e1ff2451e284cfbcca88ca80d50458a` | Proposal only; no hosted application verified |
| `004_atomic_payment_settlement.sql` | `39023be031ad1e1c6aaca13e21f8de68a91b0bf0a0b3c1bc8bf239962012fcce` | Disposable acceptance only; no hosted application verified |
| `005_transactional_booking_amendments.sql` | `efb1af47a9a58dfecd08f6a2a8c683d5f1fffa05599ccafbf68f45cd63309396` | Disposable acceptance only; no hosted application verified |
| `006_multi_gateway_payment_contract.md` | `6466512d0a1c818d7bd0a5de52126b37b0645e796f80e4533b001cf79fe3dd8a` | Design contract only |
| `007_tax_financial_documents.md` | `55e6f3382392a247b1c3539a68bc894485f6068002085f0378c18181a77b8275` | Design contract only |
| `008_rewards_referrals.md` | `7559673781f9fa1ce72041fe54cb5b12e7cf42440dd542cd59f866f6faa8c851` | Design contract only |
| `009_gift_vouchers.md` | `38dda35a7fa0d9c408d347520906e6b003abd2761ec13abb59b5a5cf30177977` | Design contract only |
| `010_vendor_marketplace_contract.md` | `e7f6bf885084146f8a4d986dc287a26340eec84dd464f0c872a37ba71a2b66a7` | Design contract only |

Two distinct files use the `003_` prefix. Any operator handoff, inventory comparison, approval, or managed-editor review must identify the complete filename and SHA-256; “proposal 003” alone is ambiguous. Preserve both files and their contents until the managed owner resolves the installed schema and chooses an explicit naming/versioning convention. Do not replay a proposal based only on its checksum or CI fixture.

### Backup capability boundary

Supabase currently lists automatic database backups as unavailable on Free and recommends regular CLI `db dump` exports plus off-site custody. Its backup documentation says database backups do not include Storage object bytes. Supabase's beta **Restore to a new project** requires a paid source with physical backups enabled; it transfers database data and Auth records plus the encryption root key and selected database configuration, but Storage objects/settings, Auth settings/API keys, Realtime settings, and integrations still need separate configuration or transfer. Confirm current project plan and source eligibility in the dashboard before relying on any provider recovery feature. No Free-plan export, customer data export, paid infrastructure, or restore was performed here. See [Supabase pricing](https://supabase.com/pricing), [database backups](https://supabase.com/docs/guides/platform/backups), and [restore to a new project](https://supabase.com/docs/guides/platform/clone-project).

The current operating choice remains: keep the Frankfurt project protected, keep Lovable connected, and use isolated synthetic CI for SQL/security regression. Before any business-data export, name custodians and an encrypted destination, get owner approval, confirm Auth and object recovery coverage, and pass an independent disposable restore rehearsal. The proposed RPO/RTO remain subject to business-owner approval; they are not measured guarantees.
