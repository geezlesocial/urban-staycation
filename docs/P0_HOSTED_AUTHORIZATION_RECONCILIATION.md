# P0 hosted authorization reconciliation

**Target:** operator-confirmed staging project `rxxghbklppwbvnirzfzr` in
`eu-central-1` only. **Hosted schema changes: none.** **Owner restoration:
NO-GO** until the managed authorization and authenticated staging acceptance
gates below pass.

## Evidence boundary

The following values are operator-reported from a Supabase SQL Editor export;
this repository session did not connect to the hosted database:

- Four listed deployed functions: `access_global_manager()`,
  `access_verified_staff_identity()`, `has_role(uuid, app_role)`, and
  `is_staff(uuid)`. The reported `access_verified_staff_identity()` does not
  check `auth.users.banned_until`.
- The second export reports 88 records: one environment, 18 relation inventory
  entries (17 present), 33 policies, and 36 API permission entries. All 17
  present inspected relations report RLS enabled.
- The four reported legacy broad policies are on `unit_allocations`, `reviews`,
  `newsletter_subscribers`, and `site_settings`. Eleven other named policies
  already match the hardened own/manager, booking, payment, conversation, and
  message access contract. Reconciliation must preserve those policies.
- No private Realtime policy was reported. `staff_assignments` was not found.
  The managed contract scopes property grants through
  `user_roles.property_id`; a second assignments table is unnecessary unless
  the actual inventory disproves that model.

The exports are not proof of authenticated row-denial behavior, actual REST
authorization, current MFA/AAL, an authorized owner identity, support assignment
revocation, private Realtime behavior, or backup restoration. Run the
supplemental inventory in [hosted-authorization-supplemental-inventory.sql](../scripts/hosted-authorization-supplemental-inventory.sql)
to capture those schema details in one exportable result set. Its owner result
contains counts and booleans only. Function definitions are included to inspect
authorization logic; review the export for accidentally embedded sensitive
constants before sharing it.

## Schema interpretation and prerequisites

`user_roles.property_id` is the intended property assignment source in proposal 001. A missing `staff_assignments` table is expected if that column exists. The
new inventory reports both facts so an operator can confirm rather than infer.

The four deployed functions named in the first CSV do not include the required
property, booking, thread, owner-bootstrap, role-audit, or support-routing
contracts from proposals 001, 002, and 003. The reported function list may be a
filtered inventory; until the supplemental result confirms those objects,
proposal 005 intentionally stops before changing anything. Its preflight
requires the property/thread helpers, owner audit controls, support routing
tables and revocation triggers, plus the Supabase-owned `realtime.messages`
table. Do not remove these guards to force the package through.

Do not apply proposal 001 wholesale to the hosted project: its baseline checks
and several drop statements target the earlier broad policy names, while the
operator reports that eleven hardened policies already exist. The managed
schema owner must first reconcile missing helper/owner/support contracts against
the supplemental inventory, preserving those eleven policies and all existing
rows. Then re-export and review the inventory before considering proposal 005.

## Targeted proposal effects

[Proposal 005](managed-proposals/005_hosted_authorization_reconciliation.sql)
is proposal-only and wraps its changes in one transaction. With its exact
prerequisites present, it:

1. Checks relation, helper function, RLS, role grant, audit trigger, support
   revocation trigger, and policy baselines. Unexpected drift raises an error
   before changes.
2. Adds the missing suspension test to
   `access_verified_staff_identity()` while retaining confirmed email,
   non-anonymous identity, verified MFA factor, and AAL2 requirements.
3. Replaces only the four named broad policies. Property inventory access is
   limited to global managers and staff/admin assigned through
   `user_roles.property_id`; review visibility retains published reviews and
   the customer’s own reviews; newsletter and settings reads are manager-only.
4. Adds authenticated-only SELECT/INSERT Broadcast policies for the exact
   `typing:<conversation UUID>` topic, gated by current conversation access.
   It does not add table grants, change publication membership, or alter the
   owner of `realtime.messages`.
5. Does not assign, revoke, or otherwise modify any user role; does not update
   booking, payment, property, CMS, message, or customer data.

The SQL transaction rolls back on any failed precondition or statement. Before
any separately approved hosted application, the operator must retain a verified
database recovery point and export the current function and policy definitions.
If a committed change must be reversed, restore the captured exact definitions
through the managed database workflow and re-run the same denial tests. This
proposal does not supply a generic reverse script because recreating the
operator’s unknown prior function and policy SQL from assumptions could broaden
access. A database dump does not by itself demonstrate private object-storage
recovery.

Supabase owns `realtime.messages`; its RLS is checked but never altered here.
The Supabase Realtime project setting **Allow public access** must also be
disabled for private channels. SQL policy presence cannot prove that external
setting. See the [Supabase Realtime authorization guide](https://supabase.com/docs/guides/realtime/authorization).

## Beginner-friendly operator sequence

1. In the Supabase dashboard, verify the selected project reference is exactly
   `rxxghbklppwbvnirzfzr` and the project is the staging project. Do not use a
   production project.
2. Open SQL Editor and create a new query. Copy all of
   `scripts/hosted-authorization-supplemental-inventory.sql`, run it, and export
   the single result set. This query is read-only.
3. Confirm whether the missing helper/owner/support objects are actually
   missing, check `user_roles.property_id`, review current helper definitions,
   verify the owner status booleans, and retain the export with a timestamp.
   Do not send credentials or secret values. If a function definition contains
   a credential, stop and rotate it through the approved secret manager.
4. Ask the managed schema owner to reconcile any missing prerequisites against
   proposals 001/002/003, preserving the eleven already-hardened policies and
   every existing record. Obtain a new inventory after that managed change.
5. Before proposal 005 is considered, verify a recoverable backup/export and
   restore procedure, confirm private Realtime access is configured, and review
   the proposal checksum shown by `Get-FileHash` below against the exact file.
   The SQL in this repository has not been applied to hosted Supabase.
6. Hosted SQL execution requires the separately recorded operator approval and
   recovery readiness specified by the project’s managed-database process.
   After any approved application, run the authenticated acceptance matrix
   below. Do not set `STAFF_POLICY_VERIFIED` until all required denial and
   identity tests pass against this exact staging project.

From PowerShell in the repository, the current checksums can be printed without
revealing any secret values:

```powershell
Get-FileHash .\scripts\hosted-authorization-supplemental-inventory.sql -Algorithm SHA256
Get-FileHash .\docs\managed-proposals\005_hosted_authorization_reconciliation.sql -Algorithm SHA256
```

Validated file checksums for this checkpoint:

| File                                                                 | SHA-256                                                            |
| -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `scripts/hosted-authorization-supplemental-inventory.sql`            | `9580E4D427044E1AA6055129CA027821BE701D58E5A4965371AFF6EE5369D451` |
| `docs/managed-proposals/005_hosted_authorization_reconciliation.sql` | `7E269F559A84C907493B6B5D0F5EAD98D7E42CBCC72B26E79357BF0315298A30` |

## Local validation checkpoint

The latest local checks completed on 2026-12-26:

- `bun run lint`: passed with zero ESLint errors.
- `bun x tsc --noEmit`: passed.
- `bun run test`: 34 files and 203 tests passed.
- `bun run build`: passed for client and server output. Payment secret
  environment variables were removed only from the build subprocess.
- `scripts/database-check.mjs`: passed with the already-installed PostgreSQL
  17 tools. The isolated run exercised the four reported legacy policies,
  suspension denial, member/nonmember typing Broadcast access, idempotent
  application, policy-drift rollback, protected-row counts, the single-result
  inventory query, and the existing dump/restore checks.

These are source and disposable-database results. They are not authenticated
acceptance against the Frankfurt project.

## Hosted acceptance matrix

Use synthetic staging identities. Record the project reference, UTC time,
identity category, assurance level, endpoint/channel, expected result, actual
status, and redacted response. Never use actual customer accounts as test
identities. Run table checks through direct REST and the application server, not
only through the SQL Editor.

| Identity                                                   | Required checks and expected result                                                                                                                                                                                                                 |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anonymous visitor                                          | Public published review data only; no private booking, customer, payment, conversation, settings, or role data; no private Realtime join/write.                                                                                                     |
| Customer A                                                 | Own profile/bookings/payments and own conversation only; cannot read Customer B’s private rows or send/mark receipts in B’s thread. Can use own `typing:<thread UUID>` channel only.                                                                |
| Global support agent, verified TOTP, AAL2                  | Only explicitly assigned support conversations and minimum support fields; no payment/payment-event, unrelated customer, property inventory, site settings, or broad review access. Assignment removal immediately denies thread and typing access. |
| Property staff assigned to Property A, verified TOTP, AAL2 | Only Property A’s authorized booking/inventory operations; Property B remains invisible. No global financial or owner data.                                                                                                                         |
| Staff assigned to Property B                               | Same checks as above in reverse; cannot read Property A rows.                                                                                                                                                                                       |
| Global administrator, verified TOTP, AAL2                  | Can access only manager-authorized data and operations; no direct writes that are reserved for transactional RPCs. Verify audit events for privileged mutations.                                                                                    |
| Global owner, verified TOTP, fresh AAL2                    | Existing owner account only; audited role control and last-owner protection work. Verify the intended identity without returning the email in exported reports.                                                                                     |
| Suspended or revoked staff                                 | All relevant REST/RPC and Realtime requests denied after suspension/role removal; stale session claims do not retain authority.                                                                                                                     |
| AAL1 staff session                                         | Every privileged database and Realtime operation is denied; fresh AAL2 is required.                                                                                                                                                                 |

For each table, test allowed and denied `SELECT`, `INSERT`, `UPDATE`, and
`DELETE` operations where that command is granted. Confirm customer privacy,
property isolation, finance isolation, conversation membership, assignment,
message authorship, and read-receipt participant ownership. Verify unauthorized
mutation attempts return denial and create no changed rows. For Realtime, test
private channel join, Broadcast receive and send, reconnect, assignment change,
role revocation, and a nonmember using the same topic. Postgres Changes message
visibility must remain subject to its table RLS.

These hosted tests are still **NOT RUN**. Disposable PostgreSQL tests validate
the proposal’s logic only and do not count as hosted staging acceptance.

## Administrator restoration gate

The current exact blocker remains `STAFF_POLICY_VERIFIED`. Leave it unset while
hosted denial checks are pending. The optional CMS server credential remains an
independent CMS/media setting and is not administrator authorization.

After an approved managed reconciliation and passing hosted acceptance:

1. Verify the project reference and environment settings through the approved
   secrets/configuration path; set `STAFF_POLICY_VERIFIED=true` for this staging
   environment only.
2. Restart the local server using the existing launcher from PowerShell:
   `Set-Location E:\Development\urban-staycation`, then
   `./Start-Dev.ps1 -Port 8082`. Preserve an already healthy process and use the
   launcher’s existing port checks.
3. Sign in as the existing intended owner. Verify the server-observed Auth user
   matches the operator-verified identity, email is confirmed, a TOTP factor is
   verified, the session has fresh AAL2, and the database has a global
   `owner` row (`property_id IS NULL`). Never use a hardcoded email exception.
4. Verify successful `/admin` dashboard access and all 19 route sections:
   Dashboard, Properties, Units, Bookings, Availability calendar, Customers,
   Payments, Refunds, Pricing, Promotions, Messages, Reviews, Notifications,
   Staff, Reports, Settings, Website content, Security, and Audit logs.
   Test representative reads and writes using intended transactional paths.
5. Sign in as a regular synthetic customer and confirm administrative routes,
   direct APIs, owner RPCs, and privileged Realtime access remain denied.

Until those steps pass, owner restoration is NO-GO. Do not create another owner,
promote an account through customer metadata, bypass MFA, or change RLS to clear
the local gate.

## Decisions

| Gate                                   | Decision                                                                  | Evidence                                                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Operator-reported inventory            | **REPORTED; not independently connected**                                 | Supplied export summary only.                                                                                               |
| Supplemental inventory SQL             | **COMPLETED AND VERIFIED locally**                                        | One read-only result set parsed and executed against disposable PostgreSQL; no hosted execution.                            |
| Corrective SQL package                 | **COMPLETED AND VERIFIED in disposable PostgreSQL; hosted apply blocked** | Narrowed simulated legacy policies, enforced suspension, scoped Realtime typing, passed idempotency and drift-abort checks. |
| Hosted authenticated authorization     | **NO-GO / NOT RUN**                                                       | No synthetic hosted REST/RPC/Realtime acceptance evidence.                                                                  |
| Existing owner restoration             | **NO-GO**                                                                 | Managed policy attestation and verified owner/AAL2/role remain unproven.                                                    |
| Staging application                    | **NO-GO for privileged use**                                              | A local server may render while privileged routes remain fail-closed.                                                       |
| Production deployment or live payments | **NO-GO**                                                                 | Existing production release restrictions remain active.                                                                     |
