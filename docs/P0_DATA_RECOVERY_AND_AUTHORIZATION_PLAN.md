# P0 data recovery and hosted authorization plan

## Verified checkpoint

The public application schema comparison passed after narrowly removing only
PostgreSQL 17.12 `pg_attver` dump metadata from comparison. The accepted
recovery schema inventory matched the approved V8 application definitions;
the separately reviewed managed `rls_auto_enable()` difference remains
documented. The comparator change is commit
`d5ee77be75d7a42bc1a11b875bf59554eb1bbcb3` and exact-head CI run
52190209746 passed. This does not establish recovery of staging rows, usable
Auth credentials, MFA/AAL2, Vault plaintext, or application readiness.

Encrypted backup material, native exports, private evidence, and schema dumps
remain on the approved encrypted recovery volume and are not repository
artifacts.

## 2027-01-02 operator evidence reconciliation

The owner reports staging aggregate counts of 2 Auth users, 2 identities, 1
MFA factor, 2 profiles, 1 role grant and 1 role-audit row. The isolated
Recovery Rehearsal reportedly has zero in each category. Both projects
reportedly have the same 24 application table names, RLS enabled on all 24 and
67 policies, with zero properties, units, bookings, payments, Storage buckets
and Storage objects. The operator says a second aggregate query reproduced
the first. The query export files and hashes were not supplied to this
repository, and no private row digest or identity mapping is recorded here.
Treat these as operator-reported counts, not proof of backup content or data
restoration. The operator also reports the canonical encrypted staging archive
and checksum recorded in the [disaster recovery record](DISASTER_RECOVERY.md).
It remains unrestored. The accepted V16 public-schema comparison is preserved;
no schema dump or restoration is repeated by this reconciliation.

## Recovery sequence for staging data

1. **Preserve source and target.** Keep Frankfurt staging unchanged. Keep the
   recovery project isolated: no app binding, no customer traffic, no email,
   OAuth, payment, webhook, or production integration. Reuse the verified
   archive and checksums; do not repeat the schema dump or V16 check.
2. **Make a redacted row inventory.** On the protected source, capture table
   counts, FK dependency order, stable UUID digests, and aggregate financial
   totals. Never put row values, email addresses, tokens, or secrets in chat,
   Git, or general logs. Compare the inventory with the preserved canonical
   backup before importing.
3. **Restore supported Auth identity state first.** Preserve each `auth.users`
   UUID and its `auth.identities.user_id` mapping through a Supabase-supported
   restore/import procedure. Keep provider, provider-subject, confirmation,
   and unique identity relationships intact. Do not recreate managed Auth
   tables, triggers, grants, or roles from an unfiltered SQL dump. If Supabase
   does not support merging this state safely into the already schema-restored
   project, stop and obtain provider guidance; do not improvise direct writes.
   Supabase's generic manual restore example includes changing
   `session_replication_role` to `replica`, which suppresses triggers, and its
   Vault guidance for cross-project recovery may require copying an encryption
   root key. Neither step is authorized here. Do not run that generic sequence
   as-is: obtain a provider-supported import path that preserves required
   security-trigger behavior and does not transfer prohibited keys, or stop
   this recovery path and retain the verified encrypted source backup.
4. **Restore application rows in FK order.** Restore approved public rows
   with original primary keys, preserving booking, payment, ledger, vendor,
   audit, and actor relationships. Use the reviewed target-only import list,
   `ON_ERROR_STOP`, TLS verification, and an explicit rollback/commit boundary.
   Keep provider-managed schemas, global roles, extensions, service history,
   and event triggers out of the import. Verify constraints and sequence values
   after loading. The existing Auth-to-profile trigger may create a minimal
   profile first; restore the source profile fields by matching the same Auth
   UUID, never by email alone.
5. **Verify before any application binding.** Check source/target redacted UUID
   digests and counts, FK integrity, financial invariants, owner and audit
   identities, RLS policy behavior with positive and negative sessions, and
   zero unintended privileges. Keep the recovery project quarantined until
   independent security acceptance.

The source inventory previously reported 2 Auth users, 2 Auth identities,
1 MFA factor, 1 owner-role assignment, 1 role-audit row, and no Storage
buckets or objects. Those are acceptance targets from the operator inventory,
not proof that the recovery target contains the records. Recapture the
redacted baseline immediately before a separately approved data import.

## Auth, MFA, Vault, Storage, and Realtime

- **Auth and identities:** Preserve the original Auth UUIDs and provider
  identity mappings with a supported Supabase restore/import. Password hashes,
  refresh tokens, and Auth state are sensitive. Do not replay arbitrary
  `auth` DDL or publish personal rows. A new-project manual dump does not carry
  project settings or API keys; plan to require new sessions after recovery.
- **MFA:** A restored factor row is not proof that its encrypted secret can be
  decrypted or that the user can attain AAL2. Do not transfer MFA secrets or
  project encryption keys. If the factor is unusable, leave elevated access
  blocked. A separately approved identity-recovery procedure must verify the
  owner's identity out of band, record an authorized security approver,
  revoke only the unusable factor through the supported Auth flow, and require
  fresh TOTP enrollment plus challenge verification. Confirm `aal2` in a new
  session before owner/admin acceptance. No MFA reset is authorized by this
  plan.
- **Owner and audit rows:** Preserve the existing owner UUID, role row, audit
  identifier, actor, and timestamps. Never call the legacy first-owner
  bootstrap or create/promote a replacement owner. Compare stable identity
  digests and role count, then verify the owner account through normal Auth
  and MFA.
- **Storage:** Database backup contains Storage metadata but not Storage API
  object bytes. The recorded source inventory was zero buckets and zero
  objects, so no object transfer is expected; reconfirm aggregate counts
  before import. If either count is nonzero, stop and prepare a separately
  authorized object transfer with per-object hashes and private-bucket access
  tests.
- **Realtime:** Publication membership and project Realtime configuration
  require separate review. Preserve the accepted managed `ensure_rls` mapping
  and the approved `messages` publication membership. Test that subscriptions
  expose only rows allowed by RLS and that removed memberships lose access.
- **Vault:** Vault rows are ciphertext and require the source project's
  external root key to decrypt after a manual cross-project database restore.
  This plan forbids key transfer. Do not export decrypted secrets. Re-enter
  required credentials via approved secret-setting surfaces in the recovery
  project, or omit them until separately authorized. The generic CLI restore
  procedure is not approved for this recovery because its trigger-suppression
  step conflicts with the security requirements, and copying the source Vault
  root key is prohibited. Supabase documents that
  Storage object bytes and several project settings also need separate
  restoration/configuration. [Database backup guidance](https://supabase.com/docs/guides/platform/backups),
  [CLI backup/restore](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore),
  and [Vault key behavior](https://supabase.com/docs/guides/database/vault).

## Profile provisioning

Managed proposal 015 (`docs/managed-proposals/015_profile_provisioning.sql`)
replaces the legacy trigger body with a pinned-search-path, minimal profile
insert. It keeps the `auth.users.id` UUID as `profiles.id`, does not derive
roles from metadata, leaves existing rows alone, and revokes direct function
execution from application roles. The disposable integration harness tests
registration mapping and RLS. This is a review proposal only: the Lovable
managed schema workflow must review and apply it; no hosted mutation has been
performed. Existing missing-profile backfill, if any, is a separate change.

## Hosted administrator authorization gates

Disaster recovery and admin authorization are separate tracks. Schema
equivalence and an empty recovery-project rehearsal do not validate access to
the existing staging application.

Before enabling `STAFF_POLICY_VERIFIED`, require all of the following against
the actual staging identity and accepted authorization proposals:

1. Confirm the intended existing owner UUID maps to the verified owner
   identity; do not create or promote a role.
2. Complete a fresh sign-in and verified MFA challenge; prove current session
   AAL2 and verify the app's server-side session/JWT source.
3. Prove owner/admin access to `/admin` from the server guard and direct
   backend RPCs. Prove regular user, unverified session, AAL1, revoked staff,
   banned user, and unrelated tenant requests are denied.
4. Verify global roles, property-scoped roles, RLS policies, privileges, and
   role revocation against the hosted schema. Check that profile provisioning
   did not grant a role.
5. Verify admin navigation and data reads/writes on the appropriate rows,
   audit records for privileged changes, and correct denial after role/MFA
   revocation. Preserve the post-login redirect to `/account/bookings` for
   normal users.
6. Require an independent acceptance report and exact SQL/artifact checksums.
   Only then consider separately approving the existing hosted authorization
   migration package. `STAFF_POLICY_VERIFIED` remains unset until every test
   passes.

`MANAGED_VENDOR_APPLICATION_RPC_READY` is a separate vendor gate. It remains
unset until proposal 010's application lifecycle, MFA-protected review,
transactional approval, tenant isolation, private document access, revocation,
concurrency, and duplicate-request tests pass in an authorized environment.
Do not use this flag as an admin-access shortcut.

## Independent platform work and release order

Renter booking history, account profile, and the 19-section admin shell already
exist; each operational action still needs a verified backend path. Complete
booking detail/change/cancel/refund, check-in/out, receipts, notifications,
and support through real server/database contracts. Do not mark payment or
refund actions successful without provider confirmation and durable ledger
state.

The vendor application foundation remains separately gated. Continue local
synthetic tests and protected UI improvements; do not activate vendor listings,
commission, payouts, or payments until the RPC gate and hosted tenant tests
pass. Vehicle rental stays deferred.

SMTP and external email API credentials belong in the approved secret store,
not the app settings table or browser. Keep delivery disabled until a custom
domain and sender are verified, an idempotent outbox/adapter/retry path exists,
and provider sandbox acceptance passes. Supabase Auth SMTP is configured
separately from product notification delivery. No email credentials are
included in this proposal.

## Operator approvals still required

1. **Managed profile schema:** review proposal 015 and authorize its execution
   only in an explicitly named disposable or approved non-live Supabase
   environment. This does not authorize staging.
2. **Actual data recovery:** after a provider-supported Auth import method is
   identified, authorize a separately checksum-pinned recovery-target-only
   import. No staging restore or encryption-key transfer is requested.
3. **Hosted admin authorization:** approve the exact existing authorization
   SQL package only after the AAL2/owner and negative-access evidence above is
   ready. Until then, keep the admin access gate closed.

The connected Lovable workspace previously reported `needs_attention` due to
exhausted credits, so its managed-schema application is not presently
available through that workspace. Do not work around that boundary by editing
managed migrations or running the proposal in hosted SQL Editor.
