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
| 2 | [`docs/managed-proposals/002_owner_controls.sql`](managed-proposals/002_owner_controls.sql) | One committed transaction. Adds nullable audit metadata columns, preserves historical rows, replaces the role guard and retires the obsolete service bootstrap. Does not add an owner authorization row or change a role. |
| 3 | [`docs/managed-proposals/003_support_routing.sql`](managed-proposals/003_support_routing.sql) | One committed transaction. Creates scoped support routing operations, audit/notification objects and assignment-revocation behavior. Adds only its required notification table to the existing publication. |
| 4 | [`docs/managed-proposals/005_hosted_authorization_reconciliation.sql`](managed-proposals/005_hosted_authorization_reconciliation.sql) | One committed transaction. Replaces the four identified broad policies with narrower policies, validates role-audit and helper grants, and installs private typing Broadcast policies. |
| 5 | [`docs/managed-proposals/013_hosted_realtime_publication.sql`](managed-proposals/013_hosted_realtime_publication.sql) | One committed transaction. Adds `public.conversations` to the existing publication after RLS and notification prerequisites pass. |
| 6 | [`scripts/hosted-authorization-upgrade-postflight.sql`](../scripts/hosted-authorization-upgrade-postflight.sql) | Read-only, one JSON result. Continue only when `database_postflight_pass` is `true`. |

Every mutating file has its own `BEGIN`/`COMMIT`; the entire multi-file package
is not one atomic transaction. A failure rolls back the current file's
transaction, but earlier files may already have committed. This is why a
recoverable pre-change backup and an operator-approved staged execution window
are mandatory. A preflight mismatch or a drift exception is a stop condition;
do not edit the guard or skip the file to force progress.

## Backup and recovery gate

Before the first mutation, the staging owner must establish and record a
recoverable point using a backup/export and restore mechanism actually
available to this project. Confirm that the mechanism covers the application
schema and the Auth identity/role state needed to preserve the existing owner;
confirm who can perform a restore and how restoration is tested. Dashboard
backup options vary by project plan and settings. If the dashboard does not
provide a suitable recoverable point, stop and obtain an approved export and
restore plan from the project owner/provider. A SQL Editor query result alone
is not a database backup. Never put database passwords or connection secrets
in this repository, command history, screenshots, or the exported report.

Retain the preflight JSON, backup/export identifier, UTC start time, project
reference, each SQL Editor success result, and postflight JSON in a restricted
operator record. Do not include user email, UUIDs, tokens, credentials, or
message/payment contents in a public issue or PR.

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
  '.\docs\managed-proposals\002_owner_controls.sql',
  '.\docs\managed-proposals\003_support_routing.sql',
  '.\docs\managed-proposals\005_hosted_authorization_reconciliation.sql',
  '.\docs\managed-proposals\013_hosted_realtime_publication.sql',
  '.\scripts\hosted-authorization-upgrade-postflight.sql'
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
4. For each mutating file in orders 1 through 5, use a separate new SQL Editor
   query. Copy the entire exact file, paste, run once, and record success before
   proceeding to the next file. Do not edit the SQL or combine/omit steps.
5. Run the postflight file as a separate read-only query. Save/export its
   one-row result. `database_postflight_pass` must be `true`. Compare owner
   counts and audit counts to preflight. The existing owner must still be the
   only global owner; the audit count must not decrease.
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
