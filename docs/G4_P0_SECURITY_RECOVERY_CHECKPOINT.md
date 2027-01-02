# Milestone G.4 and P0 security/recovery checkpoint

Date: 2027-01-02. Starting revision: `3b98ab8ce934d480473843b9b34f3e1e3afc1ef1`.

This checkpoint preserves G.3's isolated synthetic acceptance and records G.4
and P0 evidence without conflating local, isolated, persistent, hosted, and
production environments. G.4 passed exact-head Linux and Windows CI in
[run 53270543872](https://github.com/geezlesocial/urban-staycation/actions/runs/53270543872)
at `7c669ca93fd0acf3abc82eeac73b105762ca8605`. This accepts the documented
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
| GitHub credential containment                              | Operator reports revoking the Codespaces application authorization, no classic PAT, and deletion of a fine-grained token. Sanitized Security Log evidence was not supplied for independent review. Authorization removal/deletion is not proof that every issued credential has expired or been rejected.                                         | Containment reported; invalidation **unverified**. No unrelated Scrolith/DataFactor credential was changed.                             |
| Exposed local Supabase privileged key                      | The local privileged service-role JWT was previously disclosed. A supported non-destructive revocation/rotation was not completed or verified.                                                                                                                                                                                                    | **Open P0 blocker.** Keep it out of the app and logs; do not assume GitHub revocation affects it.                                       |
| Synthetic owner password/TOTP                              | Operator reports the isolated synthetic owner's password and TOTP were rotated and a fresh sign-in, TOTP/AAL2 step-up, dashboard render, and hard refresh succeeded.                                                                                                                                                                              | Operator-verified isolated acceptance; not hosted-owner acceptance. Do not repeat rotation.                                             |
| Anonymous administrator denial                             | Operator reports a fresh unauthenticated `/admin/dashboard` session was redirected to sign-in.                                                                                                                                                                                                                                                    | Operator-verified local isolated denial.                                                                                                |
| Ordinary renter administrator denial                       | The ordinary renter account's direct `/admin/dashboard` check was requested, but the account credentials were not retrieved and the test is not recorded as completed.                                                                                                                                                                            | **Pending operator acceptance.** Do not create an account or change roles.                                                              |
| Protected RPC/API, property, customer and vendor isolation | Disposable PostgreSQL and synthetic browser coverage exists in the cited proposal/workflow history. Proposal 047 adds its own positive and negative review-evidence cases.                                                                                                                                                                        | Isolated-only evidence; exact-hosted direct API/REST acceptance remains unverified.                                                     |
| Historical authorization findings                          | The disposable baseline intentionally reproduces support-finance reads, non-assignee transcript reads, and cross-property booking reads. Proposals 001/003 and their hardened disposable checks require denial after remediation.                                                                                                                 | Historical baseline is not evidence of current hosted state. Hosted RLS/grants and direct REST/RPC denials remain unverified.           |
| Private Storage                                            | G.1–G.3 isolated acceptance verifies direct Storage denial and scoped server delivery for the named accepted contexts. G.4 extends the same boundary for review evidence.                                                                                                                                                                         | No persistent/hosted bucket/policy/gate activation is accepted.                                                                         |
| Encrypted disaster recovery                                | Operator reports four Codespace backup artifacts copied between encrypted containers with matching sizes/checksums and a separately downloaded container hash `0753C8B6A017D09A3BEAC62BD63A59D2B696985C8CCAAF65F263F42C89FDE05B`. The backup payload was not independently inspected here. No authorized disposable restore rehearsal has passed. | Independent-copy verification is operator-reported; **restore acceptance remains open**. Never restore over original volumes.           |
| Recovery schema                                            | Earlier V16 and offline source/V8/target comparison acceptance is preserved as schema-only evidence.                                                                                                                                                                                                                                              | Do not repeat V16/schema dump/restoration. Schema equivalence does not recover application data, identities, MFA, Vault, or audit rows. |
| Database/Lovable ownership                                 | Business-controlled managed Supabase is the approved target architecture, but account/project ownership, migration authority, current application binding, and independence from Lovable were not independently verified in this checkpoint.                                                                                                      | External ownership/binding evidence and a separate transition approval are outstanding. No binding or repository instruction changed.   |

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
- P0 credential security: **NO-GO**; the exposed local privileged key remains unresolved, GitHub invalidation is not independently proven, and renter denial is pending.
- Actual platform recovery: **NO-GO**; no disposable restoration rehearsal has passed.
- Database ownership/binding readiness: **NO-GO pending external evidence**.
- Persistent preview and hosted authorization: **NO-GO**; no hosted mutation authorized or performed.
- Commercial vendor activation, live email/payments/refunds/payouts, and production: **NO-GO**.
- Vehicle rental: **deferred**. No Milestone H work is authorized by this checkpoint.

Keep `STAFF_POLICY_VERIFIED`, `MANAGED_VENDOR_APPLICATION_RPC_READY`, review
evidence, storage, scanner, and delivery gates unchanged and closed.
