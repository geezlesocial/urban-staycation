# P0 hosted authorization reconciliation

**Repository baseline:** `b40531292b442280c6789a9b131a89ff7409d51e` on
`feature/platform-foundation-admin`, draft PR #1 to `develop`; previously
reported exact-head CI run `51909556024`. **Hosted changes: none.** The
operator-supplied inventory is sufficient to prepare and locally test the
upgrade; this session did not connect to Supabase.

## Operator-reported baseline

The supplemental SQL export identifies staging project
`rxxghbklppwbvnirzfzr` in `eu-central-1` and reports 203 catalog/status records.
For `geezlesocial@gmail.com`, it reports one existing global owner account,
confirmed, nonanonymous, not suspended, with verified TOTP. Current/fresh AAL2
is still unverified. The account and existing role must remain unchanged.

The export reports the partially hardened state described in
[`HOSTED_AUTHORIZATION_UPGRADE_RUNBOOK.md`](HOSTED_AUTHORIZATION_UPGRADE_RUNBOOK.md):
legacy role bootstrap and role-audit shape; absent owner-control/support
objects; stale property/thread helpers; four broad policies; only
`public.messages` published; and no private Realtime policies. Eleven named
hardened policies and all historical role-audit/application records must be
preserved. These are supplied operator findings, not independently observed
hosted state.

## Prepared upgrade

The exact preflight, five ordered transactional SQL proposals, postflight,
operator steps, backup/recovery requirements, expected results, hosted
acceptance matrix, and GO/NO-GO rules are in the
[hosted authorization upgrade runbook](HOSTED_AUTHORIZATION_UPGRADE_RUNBOOK.md).
The upgrade does not run proposal 001 wholesale, create/promote an owner, call
bootstrap, reset a password/MFA, modify customer or business records, touch
Lovable credentials, or enable production payments.

The ordered SQL is:

1. `docs/managed-proposals/012_hosted_access_helpers.sql`
2. `docs/managed-proposals/002_owner_controls.sql`
3. `docs/managed-proposals/003_support_routing.sql`
4. `docs/managed-proposals/005_hosted_authorization_reconciliation.sql`
5. `docs/managed-proposals/013_hosted_realtime_publication.sql`

Each file has an independent transaction. A verified backup/recovery point and
separate operator approval are required before any hosted mutation. Preflight
must match the recorded starting state, and postflight plus authenticated
staging tests must pass. Never skip a drift guard to force deployment.

## SHA-256 package checksums

These checksums cover the exact files in this repository. Recompute them from
the workspace before any future SQL Editor run; do not execute a different
copy.

| File | SHA-256 |
| --- | --- |
| `scripts/hosted-authorization-upgrade-preflight.sql` | `4989AB382EAC74268229A8F38077B1F72C9D5BC538E3F488F390C958E03C863C` |
| `docs/managed-proposals/012_hosted_access_helpers.sql` | `5326CDA7BBE0E93E9AD693C53A1865EA85FE13CD376E72EE28BCDBBE20FB36A9` |
| `docs/managed-proposals/002_owner_controls.sql` | `6A86039011CC3780B3B2B8FECBB6321523BE2F54FE350E7B54F0AC200180D184` |
| `docs/managed-proposals/003_support_routing.sql` | `34BF0ECA054D4AE3536555BAA20DDCBB580520A38432CA4EC5D38D0911520D10` |
| `docs/managed-proposals/005_hosted_authorization_reconciliation.sql` | `7CFF90FB2ED94897807EA7ACF764C176D1A247C6E4756C58A16ADE6A6624EA97` |
| `docs/managed-proposals/013_hosted_realtime_publication.sql` | `25A60BAE44D8DD8C22BB641F950D55CB16C183D1BC03EA7F43E0D8841D671A9B` |
| `scripts/hosted-authorization-upgrade-postflight.sql` | `2B9DC9BEB99AAEA9E997C738237209753FAC4CD4535499B89FAF3198BF6966A2` |

## Local validation boundary

The disposable PostgreSQL test builds an actual-shaped starting baseline with
the existing owner role and historical audit row, old bootstrap function,
missing support/owner objects, legacy property/thread definitions, four broad
policies, and only the messages publication. It runs preflight, applies the
ordered package, verifies the postflight, reapplies for idempotency, checks
drift rejection/rollback, and exercises owner preservation, audit history,
customer/property/support/Realtime authorization and revocation behavior.

Passing disposable PostgreSQL, unit, lint, TypeScript, browser, or build checks
does **not** prove that hosted project configuration or authenticated behavior
passes. Record outcomes separately:

| Capability | Current classification |
| --- | --- |
| Repository SQL package and baseline simulator | Implemented; disposable DB verification recorded in the current engineering checkpoint |
| Reported hosted starting state | Operator-reported; not independently connected |
| Hosted SQL upgrade | Not applied; approval and recoverable backup remain required |
| Hosted RLS/RPC/Realtime acceptance | Not verified; synthetic account tests remain required |
| Owner's fresh AAL2 and admin dashboard | Not verified; keep `STAFF_POLICY_VERIFIED` unset |
| Production and live payments | NO-GO |

Supabase's project-level Realtime **Allow public access** setting is outside
these SQL scripts and must be checked separately. Existing websocket
subscriptions must be tested after assignment, suspension, and role changes;
new RLS policies alone do not prove active channels have disconnected.
