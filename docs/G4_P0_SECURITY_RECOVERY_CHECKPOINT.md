# Milestone G.4 and P0 security/recovery checkpoint

Date: 2027-01-02. Reconciliation starts from `01514c8725509e63884f11e1e88eed2c6767e927`.

This checkpoint preserves G.3's isolated synthetic acceptance and records G.4
and P0 evidence without conflating local, isolated, persistent, hosted, and
production environments. G.4 implementation passed exact-head Linux and
Windows CI in [run 53270543872](https://github.com/geezlesocial/urban-staycation/actions/runs/53270543872)
at `7c669ca93fd0acf3abc82eeac73b105762ca8605`. The follow-up P0 evidence
documentation passed both exact-head jobs in
[run 53272795415](https://github.com/geezlesocial/urban-staycation/actions/runs/53272795415)
at `01514c8725509e63884f11e1e88eed2c6767e927`. This accepts the documented
isolated synthetic scope only; persistent, hosted, and production gates remain
closed.

## G.4 scope and controls

Proposal 047 extends Proposals 014/044/045/046 and reuses the one private
attachment catalog, scanner, Storage bucket, delivery route, audit events, and
cleanup model. It does not add direct Storage policies, public review media,
or another storage system. Review evidence is tied to the review's booking
owner, property, and pending state. Only the booking owner can submit evidence;
uploads are bounded, classified and quarantined for the existing ClamAV
inspection path. Clean files are available only through authorized private
delivery. Review evidence never appears in public review/property routes.

The proposal adds a property-scoped moderator queue and immutable decision
history. A review decision requires an eligible owner/global administrator or
property administrator, verified staff identity, AAL2, a non-revoked Auth
session row, property scope, a still-pending review, and matching review/booking
ownership. Both global and property-scoped moderation reject a sign-out-revoked
session even when its signed access token has not expired, and reject an
elapsed `not_after`. Supabase documents that time-box and inactivity expiry can
leave the session row present; this check does **not** independently establish
those project settings ([session documentation](https://supabase.com/docs/guides/auth/sessions)).
Reviewers can preview/download available evidence and archive through the existing versioned private
attachment operation. Exact-head CI run 53270543872 passed the disposable
database, hardened browser, ClamAV, responsive, native, build, dependency,
secret-scan, and Windows credential/lifecycle checks. Upload, scanner, review
RPC, and private delivery gates remain closed by default; Proposal 047 is a
managed proposal and has not been applied to persistent preview or a hosted
project.

The disposable PostgreSQL suite covers booking-owner and pending-only
submission, direct Storage and table denial, cross-booking and cross-property
denial, ordinary renter/support/unassigned staff/no-factor/low-AAL denial,
global and scoped positive moderation, revoked global and scoped sessions,
role revocation, quarantine denial, clean preview/download, stale decision,
audit history, and archive delivery revocation. Browser acceptance is wired to
the existing synthetic ClamAV/Storage harness and desktop/mobile review UI.
This is candidate scope; report actual pass/fail results from the exact-head
workflow, not from the planned checks.

## P0 evidence reconciliation

| Area                                                       | Evidence classification                                                                                                                                                                                                                                                                                                                           | Current decision                                                                                                                        |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub credential containment                              | Operator reports revoking the Codespaces application authorization, deleting a fine-grained token, and seeing `oauth_authorization.destroy` plus three `personal_access_token.destroy` Security Log events. Exact timestamps and a credential-to-event mapping were not supplied for independent review. Deletion events alone do not prove that each originally exposed credential is rejected. | Containment reported; invalidation **unverified**. Current sanitized `gh auth status` describes only the current CLI login. No unrelated Scrolith/DataFactor credential was changed. |
| Exposed local Supabase privileged key                      | Operator reports a previously exposed legacy `service_role` JWT for the local Codespace Supabase stack. The Codespace launcher uses the local API and publishable key only; repository review found no key in the Vite launch environment. Supabase documents that local-stack keys are unrelated to hosted project keys. No supported same-stack retirement or rejection test has been completed. | **Open P0 blocker for the local stack.** The evidence does not indicate access to the hosted staging project, but it also does not prove rejection by the local stack. |
| Synthetic owner password/TOTP                              | Operator reports the isolated synthetic owner's password and TOTP were rotated and a fresh sign-in, TOTP step-up, dashboard render, and hard refresh succeeded. No sanitized session claim or server-side evidence of the resulting `aal2` value was supplied in this checkpoint.                                                                                          | Operator-reported isolated UI acceptance; technical AAL2 claim and hosted-owner acceptance remain unverified. Do not repeat rotation. |
| Supabase management-account ownership/security             | Owner reports the My Urban Staycation organization Team view displays their Owner role and MFA checkmark, independent password authentication, enabled authenticator MFA, ten recovery codes available, and a successful fresh password/MFA sign-in in a separate browser session. No underlying screenshot or recovery code was added to the repository. | Operator-reported management-account acceptance. This is not application Auth MFA/AAL2, application owner-role proof, or proof of the running app's project binding. |
| Anonymous administrator denial                             | Operator reports a fresh unauthenticated `/admin/dashboard` session was redirected to sign-in.                                                                                                                                                                                                                                                    | Operator-verified local isolated denial.                                                                                                |
| Ordinary customer administrator denial                      | On 2027-01-02 the operator reports that a newly registered development customer signed in, opened `/admin/dashboard`, was redirected to `/account/profile?showAdminAccess=true`, and saw the explicit no-global-administrator-role denial. The operator describes this as screenshot-supported. The original Synthetic Preview Customer was not tested. | **Local route-level denial recorded (operator-supplied).** This does not prove direct REST/RPC denial, hosted authorization, or server-side AAL2. |
| Protected RPC/API, property, customer and vendor isolation | Disposable PostgreSQL and synthetic browser coverage exists in the cited proposal/workflow history. Proposal 047 adds its own positive and negative review-evidence cases.                                                                                                                                                                        | Isolated-only evidence; exact-hosted direct API/REST acceptance remains unverified.                                                     |
| Historical authorization findings                          | The disposable baseline intentionally reproduces support-finance reads, non-assignee transcript reads, and cross-property booking reads. Proposals 001/003 and their hardened disposable checks require denial after remediation.                                                                                                                 | Historical baseline is not evidence of current hosted state. Hosted RLS/grants and direct REST/RPC denials remain unverified.           |
| Private Storage                                            | G.1–G.3 isolated acceptance verifies direct Storage denial and scoped server delivery for the named accepted contexts. G.4 extends the same boundary for review evidence.                                                                                                                                                                         | No persistent/hosted bucket/policy/gate activation is accepted.                                                                         |
| Encrypted disaster recovery                                | Operator reports four Codespace backup artifacts copied between encrypted containers with matching sizes/checksums and a separately downloaded container hash `0753C8B6A017D09A3BEAC62BD63A59D2B696985C8CCAAF65F263F42C89FDE05B`. These are Codespace backup artifacts, not independently established as an export of hosted Staging. The payload was not inspected here; no disposable restore rehearsal has passed. | Independent-copy integrity is operator-reported; **restore acceptance remains open**. No hosted staging export or restore is accepted. Never restore over original volumes. |
| Recovery schema                                            | Earlier V16 and offline source/V8/target comparison acceptance is preserved as schema-only evidence.                                                                                                                                                                                                                                              | Do not repeat V16/schema dump/restoration. Schema equivalence does not recover application data, identities, MFA, Vault, or audit rows. |
| Database/Lovable ownership                                 | Operator reports organization Owner status and MFA on the management account, and classifies the two projects as non-production. Project-level role membership, migration authority, current application binding, and independence from Lovable were not independently verified.                                                                                           | Management-account ownership is operator-reported; project/binding evidence and separate transition approval remain outstanding. No binding or repository instruction changed. |

## New operator-supplied ownership and inventory evidence (2027-01-02)

The facts below were supplied in the operator's checkpoint. The underlying
screenshots and SQL export files were not attached to this repository for
independent inspection, and no export checksums or private identity digests were
provided. They are recorded as operator-reported or operator-summarized query
results, not as independently executed hosted verification.

| Evidence set | Operator-supplied result | Acceptance boundary |
| --- | --- | --- |
| Environment classification | Both `rxxghbklppwbvnirzfzr` (My Urban Staycation Staging, eu-central-1/Frankfurt) and `nbgyzgjkkuvhulwrxiap` (Recovery Rehearsal) are exclusively non-production; accounts are development/test only; no commercial deployment exists. | Owner-reported classification. Project ownership, current runtime binding, and isolation from every external integration still require dashboard/runtime evidence. |
| Catalog aggregates | Both projects: 24 application tables, RLS on all 24, 67 policies, same table names and per-table RLS/policy counts, zero transportation tables. A second aggregate inventory reportedly reproduced the first. | Aggregate names/counts only; not exact DDL, policy definitions, grants, constraints, default ACLs, data equivalence, or authorization behavior. |
| Staging application/Auth data | 2 Auth users, 2 identities, 1 MFA factor, 2 profiles, 1 role grant, 1 role-audit row. | Operator-supplied aggregates; no user UUIDs, row values, hashes, functional MFA/AAL2 proof, or backup-to-source mapping supplied here. |
| Recovery Rehearsal application/Auth data | 0 Auth users, 0 identities, 0 MFA factors, 0 profiles, 0 role grants, 0 role-audit rows. | This confirms an empty recovery data baseline only as reported; it is not a restored target. |
| Both projects' business/media data | 0 properties, units, bookings, payments, Storage buckets, and Storage objects. | Reconfirm immediately before any future separately approved transfer. No object-byte recovery is implied. |

The Supabase organization Owner/MFA evidence concerns the management account.
It does not establish an application user's verified TOTP factor, `aal2`
session, global owner grant, or staff permissions. The fresh synthetic owner
login and dashboard success recorded above remains separate operator-reported
application acceptance. The exact application database URL remains
environment-driven; this checkout has only `.env.example` and
`.env.local.example`, with no `.env.local`. The example names the Staging
project reference, but that does not show which environment a process loaded.
`Start-Dev.ps1` reads private `.env.local` or process values and validates
configured versus expected project references. The Codespace launcher source
pins its isolated Vite process to the local API at `127.0.0.1:54321` and passes
a publishable key only. Neither fact proves the binding of a hosted/Lovable
deployment.
The operator reports the canonical encrypted staging archive
`urban-staycation-staging-exit-verified-20261226T131743Z.dump` with SHA-256
`E452D2A46171B883795A707E7E136074E33F2490C6249DD64F1BC2784483916A`. This
archive is separate from the four-artifact Codespace backup set; neither set
has passed a disposable restoration rehearsal in this checkpoint.

## Authorization finding reconciliation

The three baseline annotations in `scripts/database-check.mjs` are deliberately
reproduced against the pre-proposal fixture, then tested after applying the
reviewed proposals in disposable PostgreSQL:

| Historical finding | Reviewed contract and test | Hosted status |
| --- | --- | --- |
| Support-finance reads | `001_access_contract.sql` replaces payment and payment-event reads with own-booking/global-manager access; its disposable check denies support reads and writes to payments, provider events, allocations, subscriber data, settings, and pending reviews. | Not confirmed applied or tested against either hosted project. |
| Non-assignee conversation transcript | Proposal 001's `access_thread()` and member-scoped conversation/message policies deny unassigned/non-assigned access. `003_support_routing.sql` adds assigned-support routing and revocation behavior. Disposable tests deny non-assignee transcript read/mutation and allow a currently assigned eligible agent. | Not confirmed applied or tested through hosted REST/RPC/Realtime. |
| Cross-property booking read | Proposal 001's `access_booking()` and policies for bookings, booking units, and booking events constrain property staff to their property; disposable tests prove another property's rows are absent. | Not confirmed applied or tested through hosted REST/RPC. |

The exact proposals are `docs/managed-proposals/001_access_contract.sql` and
`docs/managed-proposals/003_support_routing.sql`. The `003` support-routing
proposal is distinct from `003_guest_arrival.sql`. Proposal 005 is a booking
amendment contract, not evidence that these three findings are fixed on a
hosted project. Green isolated CI is not hosted security acceptance.

## Remaining operator acceptance and recovery sequence

On 2027-01-02 the operator supplied screenshot-supported evidence for a newly
registered development customer's direct `/admin/dashboard` denial and
redirection to the profile's administrator-access explanation. The original
Synthetic Preview Customer remains untested. The browser harness now adds
distinct disposable cases for a customer without MFA and an MFA-verified
ordinary customer with no global role. Both baseline and hardened browser runs
passed at 390px and 1440px in exact-head CI
[53286072099](https://github.com/geezlesocial/urban-staycation/actions/runs/53286072099)
on `ae413e5f005939748e89f4c1cecf32762ac761d7`. This synthetic CI evidence and
the operator's screenshot-supported local route evidence do not
replace direct REST/RPC tests. The three historical
support-finance, non-assignee transcript and cross-property booking findings
have disposable remediation coverage in Proposals 001/003, but their current
hosted state is unverified. No hosted query or mutation is part of this
operator checklist.

For a future actual recovery rehearsal, keep the Staging archive, Codespace
backup set, and existing source/target projects distinct. Verify the private
archive checksum and exact target identity first. Reconfirm source counts and
stable identity mappings privately; the counts reported on 2027-01-02 are not
identity-level acceptance. Use a newly named, isolated, empty target only
after separate approval. Measure encrypted storage/runtime capacity before
provisioning, including archive bytes, expanded database, object bytes
(currently reported as zero), temporary restore workspace, logs and safety
headroom. Do not invent a capacity estimate before the private manifest is
inspected by its custodian. Use provider-supported Auth, MFA and Vault
recovery; never copy hashes, MFA secrets or project encryption keys manually.
Validate Auth UUID/identity mapping, owner-role/audit linkage, application
rows, constraints, RLS and ACL denials, Storage hashes, Realtime membership,
fresh AAL2 and measured recovery time. Do not overwrite either existing
project or the original Codespace volumes.

Project membership, actual application binding, Lovable schema authority,
managed-secret custody, and approved RPO/RTO remain separate owner decisions.
Existing `AGENTS.md` governance remains unchanged.

## Accommodation capability inventory reconciliation

The detailed capability matrix remains in the [master completion roadmap](MASTER_PLATFORM_COMPLETION_ROADMAP.md), [feature status](FEATURE_STATUS.md), and [property platform audit](PROPERTY_PLATFORM_COMPLETION_AUDIT.md). Current classifications are:

| Capability group                                                                           | Classification at this checkpoint                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public website, account and booking foundation                                             | Implemented in isolated synthetic flows; hosted data and owner authorization acceptance pending.                                                                                                  |
| Admin dashboard                                                                            | Protected shell and section-specific flows exist. Operator verified owner/MFA dashboard rendering. Visible navigation is not full operational acceptance; renter-denial and hosted checks remain. |
| Property, unit, availability, pricing, booking and guest operations                        | Multiple lifecycle workflows have disposable PostgreSQL/browser coverage; settlements, hosted contracts, several exceptions, and production operations remain incomplete or gated.                |
| Pages, blog, CMS and centralized media                                                     | Named synthetic workflows exist; durable hosted records, selected CMS/media scope, provider configuration and reference-safe purge remain gated/incomplete.                                       |
| Video/media                                                                                | E.1–E.3 and F.1–F.3 are isolated-synthetic accepted at their cited commits; persistent storage/workers/providers remain closed.                                                                   |
| Private attachments                                                                        | G.1–G.4 accepted only for their documented isolated synthetic contexts, including review evidence in run 53270543872. Persistent and hosted activation remain closed.                                 |
| Messaging, support, housekeeping and maintenance                                           | Proposal-backed isolated paths exist with context-specific acceptance limits; hosted service/realtime and broader category coverage remain.                                                       |
| Vendor marketplace                                                                         | Application foundation and private vendor documents are isolated-test accepted; vendor operations and activation remain gated.                                                                    |
| Affiliates, full finance/settlement, email delivery, analytics/audit and module activation | Partially implemented or proposal-only; live delivery/settlement and full operational contracts are not accepted.                                                                                 |
| Mobile applications                                                                        | Responsive web and native build/test foundations exist; full device/accessibility parity and production acceptance are incomplete.                                                                |
| Vehicle rental                                                                             | Deferred by design until accommodation platform acceptance.                                                                                                                                       |

## Recovery procedure and dependencies

The operator-controlled encrypted backup containers and credentials remain
outside the repository. Before a future rehearsal, the operator must select and
authorize a newly created disposable recovery target, confirm isolated storage
capacity, and provide only approved target connection details through private
local mechanisms. The rehearsal must separately validate database schema/data,
Auth identity mapping, owner/role and audit history, MFA recovery, Storage
metadata/objects, Realtime publications, and provider-managed encryption/Vault
limitations. Keep the original volume/project untouched; capture checksums and
redacted aggregate acceptance; stop on ambiguity. Synthetic pg_dump/restore CI
is not actual recovery acceptance. No encrypted recovery container was mounted
or read as part of this checkpoint.

The exact application binding and business-controlled Supabase ownership
require dashboard/account evidence, migration authority and credential-custody
evidence. Do not disconnect Lovable, alter AGENTS.md, transfer credentials, or
repoint an application until recovery and ownership evidence pass and the
owner separately approves the supported transition.

## Decisions

- G.4 isolated implementation: **GO** for the documented synthetic scope at `7c669ca93fd0acf3abc82eeac73b105762ca8605` / [run 53270543872](https://github.com/geezlesocial/urban-staycation/actions/runs/53270543872). Persistent/hosted gates remain disabled.
- P0 credential/recovery security: **NO-GO**; the exposed local privileged key remains unresolved, GitHub invalidation is not independently proven, and the actual restore rehearsal remains open. One newly registered ordinary customer's local route denial is recorded, but direct REST/RPC authorization, the original Synthetic Preview Customer and hosted acceptance remain unverified.
- Staging backup custody: **operator-reported archive and checksum**, not independently inspected in this repository; Codespace backup-copy integrity is operator-reported. Actual platform recovery remains **NO-GO** until a separately authorized disposable restore passes.
- Database ownership/binding readiness: **NO-GO pending external evidence**.
- Persistent preview and hosted authorization: **NO-GO**; no hosted mutation authorized or performed.
- Commercial vendor activation, live email/payments/refunds/payouts, and production: **NO-GO**.
- Vehicle rental: **deferred**. No Milestone H work is authorized by this checkpoint.
- Transportation branch `feature/transportation-marketplace`: **not modified**; TR-1B.2B remains **NO-GO** pending the separate ownership, security, recovery and business-policy prerequisites. No cross-branch merge is authorized.

Keep `STAFF_POLICY_VERIFIED`, `MANAGED_VENDOR_APPLICATION_RPC_READY`, review
evidence, storage, scanner, and delivery gates unchanged and closed.
Keep payment, refund, payout, vendor, affiliate, transport and production
activation disabled.

## Owner actions before any broader P0 acceptance

1. Complete and record the existing renter account's private-browser direct
   admin-route denial, as described above; share no credentials.
2. Supply sanitized GitHub Security Log event names and UTC timestamps only.
   Do not include token IDs, hashes, values or recovery codes. Credential
   invalidation remains unverified without safe correlation to each exposed
   credential.
3. Obtain version-matched official guidance for retiring the exposed local
   legacy key on this CLI-managed Codespace, or separately approve a
   side-by-side migration after storage/service compatibility review. No
   existing volume may be overwritten.
4. Keep the encrypted Staging and Codespace archive manifests with their
   custodians; after confirming destination/capacity and recovery scope,
   request a separate checksum-pinned restore approval for a new isolated
   target. Do not inspect private archive contents in chat or Git.
5. Provide sanitized evidence of project-level org membership, actual hosted
   runtime project reference, Lovable/schema authority and secret custody;
   separately approve recovery objectives and any later managed transition.
