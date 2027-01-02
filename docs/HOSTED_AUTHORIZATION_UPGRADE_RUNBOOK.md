# Hosted authorization upgrade runbook

**Environment:** operator-designated staging project `rxxghbklppwbvnirzfzr`
(`eu-central-1`, Frankfurt). **Hosted SQL status: NOT APPLIED.** This package
must not be run against Lovable production or any project whose reference has
not been independently checked.

## Evidence and scope

The starting state below comes from the operator's supplied SQL inventory. No
connection to Supabase was made from this repository session:

- One existing global owner is reported for `geezlesocial@gmail.com`; the
  account is confirmed, nonanonymous, active, and has verified TOTP. The fresh
  session's AAL2 assurance is not yet established.
- The existing `role_change_audit` table, owner role, audit history, and
  `guard_role_change` trigger must remain. The table is missing `approved_by`
  and `change_reason`.
- The service-role-only legacy `bootstrap_first_owner(uuid,text)` exists.
  `owner_bootstrap_authorizations`, `owner_bootstrap_status()`, and
  `change_global_role(...)` do not.
- Support routing tables/functions and revocation/audit triggers are absent.
- `access_property_manager(uuid)` recognizes property `admin` only.
  `access_thread(uuid)` grants global desk access to any open conversation.
- Four broad policies remain on `unit_allocations`, `reviews`,
  `newsletter_subscribers`, and `site_settings`. Eleven previously identified
  hardened policies are to be preserved.
- The `supabase_realtime` publication contains `public.messages` only. The
  inventory reports no private policies on `realtime.messages`.

The package preserves the existing owner and historical audit records. It does
not bootstrap an owner, promote anyone, change a password, reset MFA, write
booking/customer/payment/content records, configure CMS credentials, change a
Storage bucket, activate payments, or deploy an application. The target
`access_verified_staff_identity()` requires confirmed, nonanonymous, active
identity, verified TOTP, and AAL2.

## Exact package and ordering

Run the files in the sequence below. Use the full file paths; proposal numbers
alone are ambiguous because this repository already has both `003` and both
`005` proposal files. Proposal `001_access_contract.sql` is deliberately not
run wholesale against this partially hardened baseline.

| Order | File | Expected result |
| --- | --- | --- |
| 0 | [`scripts/hosted-authorization-upgrade-preflight.sql`](../scripts/hosted-authorization-upgrade-preflight.sql) | Read-only, one JSON result. Continue only when `baseline_matches_reported_staging_state` is `true`, owner counts are both `1`, audit columns are both absent, and realtime policy count is `0`. |
| 1 | [`docs/managed-proposals/012_hosted_access_helpers.sql`](managed-proposals/012_hosted_access_helpers.sql) | One committed transaction. Reconciles helper semantics and the three broader property/image/unit visibility policies. No application rows change. |
| 2 | [`docs/managed-proposals/016_financial_access_reconciliation.sql`](managed-proposals/016_financial_access_reconciliation.sql) | One committed transaction. Keeps payment reads to the booking customer and verified global owners/admins; provider-event records are global-owner/admin only. It removes only known legacy policies, rejects unexpected applicable policy drift, and does not write payment data. |
| 3 | [`docs/managed-proposals/015_profile_provisioning.sql`](managed-proposals/015_profile_provisioning.sql) | One committed transaction. Installs minimal, idempotent Auth-to-profile provisioning for new Auth users. It preserves existing profiles and identity UUID mappings, creates no roles, and aborts unless the existing trigger owner/RLS/ACL prerequisites pass. No existing-user backfill is included. |
| 4 | [`docs/managed-proposals/002_owner_controls.sql`](managed-proposals/002_owner_controls.sql) | One committed transaction. Adds nullable audit metadata columns, preserves historical rows, replaces the role guard and retires the obsolete service bootstrap. Does not add an owner authorization row or change a role. |
| 5 | [`docs/managed-proposals/003_support_routing.sql`](managed-proposals/003_support_routing.sql) | One committed transaction. Creates scoped support routing operations, audit/notification objects and assignment-revocation behavior. Adds only its required notification table to the existing publication. It leaves `public.conversations` unpublished. |
| 6 | [`docs/managed-proposals/005_hosted_authorization_reconciliation.sql`](managed-proposals/005_hosted_authorization_reconciliation.sql) | One committed transaction. Replaces the four identified broad policies, reconciles the legacy conversation reader to the `access_thread` membership policy, validates role-audit/helper grants, and installs private typing Broadcast policies. It refuses unreviewed extra conversation readers. |
| 7 | [`docs/managed-proposals/013_hosted_realtime_publication.sql`](managed-proposals/013_hosted_realtime_publication.sql) | One committed transaction. Requires the exact member-scoped conversation SELECT policy and no other applicable public/authenticated reader before adding `public.conversations`, whether or not the table is already published. |
| 8 | [`scripts/hosted-authorization-upgrade-postflight.sql`](../scripts/hosted-authorization-upgrade-postflight.sql) | Read-only, one JSON result. Continue only when `database_postflight_pass` is `true`. |
| 9 | [`scripts/hosted-profile-provisioning-postflight.sql`](../scripts/hosted-profile-provisioning-postflight.sql) | Read-only, aggregate-only SELECT. Run in a `BEGIN READ ONLY` transaction and roll back. Require `profile_provisioning_postflight_pass=true`; it also reports whether the existing global owner already has a profile, without returning identity data. |

Every mutating file has its own `BEGIN`/`COMMIT`; the entire multi-file package
is not one atomic transaction. A failure rolls back the current file's
transaction, but earlier files may already have committed. This is why a
recoverable pre-change backup and an operator-approved staged execution window
are mandatory. A preflight mismatch or a drift exception is a stop condition;
do not edit the guard or skip the file to force progress.

## Backup and recovery gate

The operator reports a checksum-verified canonical logical staging export and
an independently downloaded encrypted backup copy. A separate recovery project
passed synthetic schema acceptance and the source-schema comparison. This is
not evidence that real staging Auth identities, owner/audit rows, business data,
Vault ciphertext, or functional MFA/AAL2 were restored: the recovery exercise
was synthetic-schema-only. Those full-data portability requirements remain
open. Do not repeat the accepted schema-only recovery work. Any future staging
mutation still requires the owner-approved recovery point and a current
read-only baseline matching the exact target.

Retain the preflight JSON, backup/export identifier, SHA-256 manifest, UTC
timestamps, exact project reference, each SQL Editor success result, and
postflight JSON in a restricted operator record. Do not include user email,
UUIDs, tokens, credentials, MFA secrets, or message/payment contents in GitHub
or a general-purpose report. The authenticated owner must approve backup
custody and the connection method before any export is started.

## Change-freeze execution window

Before opening SQL Editor, announce a short staging schema-change freeze to all
operators. During the seven mutating files, do not run another migration, deploy
the staging app, change roles/assignments/policies/publication settings, or
perform admin/customer acceptance writes. Keep the freeze until postflight is
saved. Confirm the dashboard project reference again immediately before the
first mutation. Do not set `STAFF_POLICY_VERIFIED` during or after this window.

Run each file once and record its commit result before starting the next.
Files 1 through 7 each commit independently. If file 4 fails, files 1 through 3 remain
committed; if file 7 fails, files 1 through 6 remain committed. Stop at the first
failure, preserve the last successful step and full error, and use the
documented forward-recovery or approved restore process. Do not rerun earlier
files as a rollback and do not open the freeze until the state is understood.

If a file fails, stop. Save the complete error and identify the last committed
step. A guard rejection is evidence of drift and requires a reviewed forward
change. Do not run later steps or a hand-written reverse script. If the
staging owner chooses restoration, restore the approved recovery point through
the verified provider procedure, then rerun the read-only preflight. Otherwise,
fix the reviewed proposal and resume from the first failed, rolled-back file;
these proposals are designed for safe target-state reapplication, but the
preflight and postflight must still pass. Never restore by dropping tables or
deleting owner/audit/customer data.

## Verify files and SHA-256

From PowerShell, in `E:\Development\urban-staycation`, run:

```powershell
$files = @(
  '.\scripts\hosted-authorization-upgrade-preflight.sql',
  '.\docs\managed-proposals\012_hosted_access_helpers.sql',
  '.\docs\managed-proposals\016_financial_access_reconciliation.sql',
  '.\docs\managed-proposals\015_profile_provisioning.sql',
  '.\docs\managed-proposals\002_owner_controls.sql',
  '.\docs\managed-proposals\003_support_routing.sql',
  '.\docs\managed-proposals\005_hosted_authorization_reconciliation.sql',
  '.\docs\managed-proposals\013_hosted_realtime_publication.sql',
  '.\scripts\hosted-authorization-upgrade-postflight.sql',
  '.\scripts\hosted-profile-provisioning-postflight.sql'
)
Get-FileHash -LiteralPath $files -Algorithm SHA256
```

Compare each SHA-256 value with the table in
[`P0_HOSTED_AUTHORIZATION_RECONCILIATION.md`](P0_HOSTED_AUTHORIZATION_RECONCILIATION.md).
If any differs, do not execute the SQL until the change is reviewed and the
approved package checksums are updated.

## Beginner-friendly Supabase SQL Editor procedure

These are operator steps for a separately approved staging window. No hosted
mutation is authorized by this document itself.

1. Sign in to the Supabase dashboard. Open **My Urban Staycation Staging** and
   verify its project reference is exactly `rxxghbklppwbvnirzfzr` and its
   region is Frankfurt (`eu-central-1`). Stop if the reference differs.
2. Confirm the backup/recovery gate above and record the recovery-point ID.
3. Open **SQL Editor** and choose **New query**. Open the local preflight file
   in an editor, copy the entire file, paste it into the SQL Editor, and run it.
   It is read-only. Save/export its one-row result. Continue only if the
   baseline flag is `true`; otherwise stop and report the mismatching flags.
4. For each mutating file in orders 1 through 7, use a separate new SQL Editor
   query. Copy the entire exact file, paste, run once, and record success before
   proceeding to the next file. Do not edit the SQL or combine/omit steps.
5. Run both postflight files as read-only queries. Run the profile query in a
   `BEGIN READ ONLY` transaction and finish with `ROLLBACK`. Save/export their
   one-row results. Both `database_postflight_pass` and
   `profile_provisioning_postflight_pass` must be `true`. Compare owner counts
   and audit counts to preflight. The existing owner must still be the only
   global owner, must already have a profile, and the audit count must not
   decrease.
6. If any stage errors, stop in the current state and follow the recovery gate.
   Do not set `STAFF_POLICY_VERIFIED`, change owner roles, or call bootstrap.

## Required hosted acceptance after SQL

Postflight verifies catalog state, not authenticated behavior. Before setting
`STAFF_POLICY_VERIFIED` or restoring the administrator dashboard, run staging
tests with synthetic accounts, through both the application and direct
authorized APIs:

- Existing owner: verify fresh AAL2, verified TOTP, confirmed nonanonymous
  active identity, unchanged global owner row, owner dashboard, and all 19
  admin sections. Confirm audited role management and last-owner protection.
- Profile provisioning: register a synthetic identity through the actual Auth
  flow, verify one profile with the same Auth UUID, verify another identity
  linked to that same Auth account does not create a second profile, and prove
  ordinary users cannot execute the trigger function or read/update another
  user's profile. The proposal does not backfill existing profiles.
- Customer A/B: test own versus other profile, booking, payment, conversation,
  message, and receipt; verify no other-customer reads or writes.
- Global support: verify assigned-only threads, minimum support fields, no
  finance/settings access, successful supervisor routing, and immediate
  denial after reassignment, role revocation, suspension, and reconnect.
- Property staff/admin for two properties: verify assigned-property inventory
  and booking scope and cross-property denial.
- Anonymous and AAL1 staff: verify private rows and privileged RPCs are denied.
- Realtime: verify `messages`, `conversations`, and assignment notifications
  receive only RLS-authorized rows; test private `typing:<conversation UUID>`
  read/write for a member and denial for a nonmember. Test both reconnect and
  an already-established subscription after assignment revocation, suspension,
  and role removal. A database policy update alone is not proof that an
  existing websocket was terminated.
- In Supabase project settings, independently verify the Realtime **Allow
  public access** setting is disabled. SQL cannot establish that external
  project setting.

Capture status codes and redacted outcomes only. Do not include identity
addresses/IDs or customer data in the evidence. Disposable local PostgreSQL
tests do not substitute for these hosted checks.

## Decision gates

| Gate | Current decision |
| --- | --- |
| Repository implementation | **Prepared; local disposable PostgreSQL passed** |
| Hosted SQL package | **NOT APPLIED; explicit operator approval and recovery point still required** |
| Hosted authorization behavior | **NOT VERIFIED; synthetic staging acceptance pending** |
| Fresh owner AAL2/dashboard | **NO-GO until hosted acceptance** |
| `STAFF_POLICY_VERIFIED` | **Must remain unset** |
| Live payment, production, Lovable disconnection | **NO-GO** |
