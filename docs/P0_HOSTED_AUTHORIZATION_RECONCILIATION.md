# P0 hosted authorization reconciliation

**Repository starting point:** `4e02268fd00a3f1d55049caa8a59eed3b656d5eb` on
`feature/platform-foundation-admin`, draft PR #1 to `develop`. Exact-head
GitHub Actions run [51917373915](https://github.com/geezlesocial/urban-staycation/actions/runs/51917373915)
completed successfully on that starting point. **No hosted changes have been
made.**

## Operator-reported staging baseline

The operator supplied a read-only preflight for project `rxxghbklppwbvnirzfzr`
in Frankfurt (`eu-central-1`) with `baseline_matches_reported_staging_state=true`,
one global owner, one eligible global owner, one retained role-audit row, and
zero existing `realtime.messages` policies. Expected legacy policy and missing
prerequisite flags match the prepared upgrade baseline. This remains
operator-supplied evidence; this repository session did not connect to
Supabase.

Preserve the current owner account and role, role audit history, customer and
business records, MFA, existing services, and application configuration. No
owner creation/promotion, MFA reset, live payment change, Lovable disconnect,
production deployment, or destructive database operation is authorized.

## Final SQL package

The beginner steps, preflight/postflight, failure handling, acceptance matrix,
and execution-window instructions are in the
[hosted authorization upgrade runbook](HOSTED_AUTHORIZATION_UPGRADE_RUNBOOK.md).
The seven mutating files run in this exact order, each in its own transaction:

1. `docs/managed-proposals/012_hosted_access_helpers.sql`
2. `docs/managed-proposals/016_financial_access_reconciliation.sql`
3. `docs/managed-proposals/015_profile_provisioning.sql`
4. `docs/managed-proposals/002_owner_controls.sql`
5. `docs/managed-proposals/003_support_routing.sql`
6. `docs/managed-proposals/005_hosted_authorization_reconciliation.sql`
7. `docs/managed-proposals/013_hosted_realtime_publication.sql`

Proposal 003 adds only the support-notification publication member. It does
not publish conversations. Proposal 005 accepts only the known legacy
conversation SELECT policy or its exact member-scoped target, rejects other
applicable readers, enables/validates RLS, and replaces the legacy reader with
`public.access_thread(id)`. Proposal 013 unconditionally checks that exact
authenticated member policy and rejects any additional applicable public or
authenticated reader before it adds conversations. The check applies whether
conversations are currently unpublished or already published. Postflight
independently requires the member policy and publication membership.

Proposal 016 closes the financial-read gap independently of the broad local
access-contract fixture: customers can read payments for their own bookings,
verified global owners/admins can read platform financial records, and support
cannot read payments or provider-event payloads. It replaces only the two
known legacy payment policies and fails closed on any unexpected applicable
policy drift. The postflight now checks both policy shapes, RLS and direct
`anon`/`PUBLIC` SELECT grants.

The package preserves the owner and audit rows and does not write business
records. Every mutating file commits separately. If a later file fails,
earlier files remain committed. Stop on the first failure, retain the last
successful step and error, and follow the runbook's forward-recovery or
approved-restore procedure. Never bypass a drift guard. Keep
`STAFF_POLICY_VERIFIED` unset.

## SHA-256 package checksums

The table below identifies exact repository file bytes; it is not permission to
execute. Recompute before an operator's future SQL Editor window and stop if a
value differs.

| File | SHA-256 |
| --- | --- |
| `scripts/hosted-authorization-upgrade-preflight.sql` | `4989AB382EAC74268229A8F38077B1F72C9D5BC538E3F488F390C958E03C863C` |
| `docs/managed-proposals/012_hosted_access_helpers.sql` | `4E8B2EE75382AD56242C86B740512A6E2C11802D6018737CF624239B9E14B87F` |
| `docs/managed-proposals/016_financial_access_reconciliation.sql` | `2AF908AE4F0638B53402C5E721654A11CFE95B4F7BF45E9FD3E631B96BE186C0` |
| `docs/managed-proposals/015_profile_provisioning.sql` | `A5255617654F8DF39BFDB59975D5D7CE19F8848C8CB5526C2B8F40075A66F17C` |
| `docs/managed-proposals/002_owner_controls.sql` | `6A86039011CC3780B3B2B8FECBB6321523BE2F54FE350E7B54F0AC200180D184` |
| `docs/managed-proposals/003_support_routing.sql` | `02A27F048205D1077C1F29BD1E5EE1875E1FF2451E284CFBCCA88CA80D50458A` |
| `docs/managed-proposals/005_hosted_authorization_reconciliation.sql` | `1C256C6A40E7E94DA5145A05A36204E9AD4880562DA00D29E8864725B530FB52` |
| `docs/managed-proposals/013_hosted_realtime_publication.sql` | `0FCEAD74E66A29B406A800168F0ADA2FB8CF312C9798068810861525A81FC0D2` |
| `scripts/hosted-authorization-upgrade-postflight.sql` | `7B920F3EA5E24C7593EDBD6941F1CE4569B23213423ED60331B2A0866254F075` |
| `scripts/hosted-profile-provisioning-postflight.sql` | `4CD8B6D4855E3D99F3E3218D33827AE5FEDA9B4813015604ABB78A9799E58F31` |

## Backup and recovery gate

The operator reports completion and checksum verification of the canonical
staging logical archive and its independent encrypted backup copy. The
separately authorized recovery project passed a synthetic-schema rehearsal and
public-schema comparison. This does **not** establish restoration of real
staging Auth identities, owner/audit rows, business records, Vault ciphertext,
or functional MFA/AAL2. Those data-portability requirements remain open, and
the recovery project is not a substitute for staging. **Hosted staging SQL
remains NO-GO** until a current preflight, recovery point, approval, and freeze
are reconfirmed.

## Verification boundary

The local disposable PostgreSQL baseline test runs the reported legacy
conversation policy through proposal 005, proves proposal 003 leaves
conversations unpublished, verifies proposal 013 rejects a missing member
policy both before and after publication, checks that rejection preserves
publication state, then runs postflight and idempotent reapplication. This is
local simulation, not hosted acceptance.

| Capability | Classification |
| --- | --- |
| Operator-reported staging preflight | **COMPLETED AND VERIFIED as supplied by operator**; not independently connected |
| Earlier exact-head CI run 51917373915 | **COMPLETED AND VERIFIED** for starting commit `4e02268...` |
| Updated SQL guardrails and regression tests | **Implemented; local regression and current-head CI evidence recorded in the engineering checkpoint** |
| Encrypted logical export and independent encrypted copy | **REPORTED CHECKSUM-VERIFIED; preserve artifacts** |
| Real staging-data/Auth/MFA restore rehearsal | **NOT ACCEPTED; synthetic-schema-only recovery passed** |
| Hosted SQL upgrade / hosted auth and Realtime acceptance | **NOT APPLIED / NOT VERIFIED** |
| Fresh owner AAL2, dashboard access, `STAFF_POLICY_VERIFIED` | **NOT VERIFIED; keep the flag unset** |
| Production, live payments, and transport | **NO-GO / deferred** |

Supabase's project-level Realtime **Allow public access** setting and existing
websocket revocation behavior remain separate hosted acceptance checks.
