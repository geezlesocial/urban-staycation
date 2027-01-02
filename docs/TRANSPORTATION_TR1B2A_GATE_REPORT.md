# Transportation TR-1B.2A ownership, recovery and security gate

**Assessment date:** 2027-01-02

**Decision:** **NO-GO** for TR-1B.2B. The required ownership, restoration, credential and hosted authorization evidence is incomplete.
**Scope:** Repository and public Git ref inspection only. No hosted project, private recovery artifact, credential, live account, database, or Agent 1 worktree was accessed or changed.

## Checkpoint and workstream boundary

| Item | Observed state |
| --- | --- |
| Transportation branch | `feature/transportation-marketplace`, local `HEAD` `a83c8137bbc2f711576754b5832cf1f1f0a6e6e5`; remote branch matched at inspection. |
| Transportation worktree | Clean before this report was created. |
| Accommodation branch | Remote `feature/platform-foundation-admin` at `3b98ab8ce934d480473843b9b34f3e1e3afc1ef1`. It was inspected by ref only; no branch or worktree changes were made. |
| Approved target direction | Business-controlled managed Supabase, modular monolith, module `transportation_marketplace`, candidate namespace `transportation`. This is an architectural decision, not proof of project control or permission to change bindings or schemas. |
| TR-1B.2B | Not started. No SQL fixtures, database instance, container, volume, application code, migration, or generated type was created or changed. |

The latest accommodation branch evidence recorded in the prior transportation checkpoint is G.3 vendor-document foundation work: applicant-owned document metadata, private server-mediated delivery, ClamAV scanning and synthetic applicant/reviewer isolation. The branch-head Validate run recorded there is `53253567170` on `3b98ab8ce934d480473843b9b34f3e1e3afc1ef1` (401 tests across 67 files plus type, lint, disposable DB, build, native and browser checks). This is accommodation-only synthetic evidence. It does not establish transport document policy, hosted Auth/MFA, transport fleet isolation or complete reviewer UI AAL2 acceptance. No Agent 1 source or worktree was changed.

The prior `Validate platform` run `53254112101` passed on `849a2674084ce5a5d21478fb2da6b9b2f51a56c8`, the preceding TR-1B.0 documentation checkpoint. It is not validation of the current starting SHA or this report. No staging or production workflow was triggered. Exact-head validation for the completed report is recorded in the delivery message.

## Database ownership and binding evidence

Evidence classes are kept separate because a matching project identifier or a successful unauthenticated endpoint request does not establish organization control, schema state, or an application binding.

| Class | Evidence and conclusion |
| --- | --- |
| Checked-in repository contract | `AGENTS.md` assigns schema changes, migrations, generated database files, and secrets to Lovable-managed workflows. The repository contains a managed migration baseline and proposal SQL, but these files do not prove which objects are present in a hosted database. No independent migration authority has superseded the existing rule. |
| Operator-reported hosted configuration | The candidate was identified as organization “My Urban Staycation,” project “My Urban Staycation Staging,” ref `rxxghbklppwbvnirzfzr`, region Frankfurt (`eu-central-1`). Existing records also note a dashboard label of `PRODUCTION` on the selected `main` branch despite the project name saying “Staging.” Treat environment classification and control as unresolved until the authorized owner verifies them. |
| Independently verified hosted configuration | None in this checkpoint. No Supabase organization membership, billing/admin access, DB configuration, Auth settings, Storage administration, backup controls, migration role, audit/security records, or current hosted schema were inspected. No authenticated hosted connection was made. |
| Application binding | Existing repository records say checked-in local configuration identifies a different Lovable-backed project. A later browser request reached the candidate project's public PostgREST endpoint with a zero-row query; that proves public API reachability only. The active server runtime, authenticated app binding, and equivalence of Auth/REST/Storage/Realtime targets are not verified. No binding was changed. |
| Proposed future state | Business-controlled managed Supabase remains the approved target architecture. Project ownership, production/staging classification, two-custodian recovery, binding, schema custody, and cutover/rollback are still unverified. |

**Database change authority:** The repository's present authority contract remains Lovable-managed. The owner has approved business-controlled managed Supabase as the intended architecture, but the present hosted project's actual schema custodian and an approved transition/change authority are not verified. A single-authority governance decision is required before any persistent schema work. Do not let Lovable and a separate migration pipeline both modify the same database.

**Inventory still required through a separately approved, read-only procedure:** exact project/environment identity; organization members and project roles; database/schema/extensions/migration history; effective grants and RLS; RPC execute grants and `search_path`; Auth providers and assurance settings; Storage buckets, object counts and policies; Realtime settings/publications; secret-setting ownership; backup/retention configuration; and the currently bound application endpoints. Do not return personal rows or secret values. The repository's catalog-only inventory scripts are proposals for safe inspection, not evidence that an inventory has run.

## Recovery and credential gate

| Requirement | Evidence on record | Gate result and missing acceptance |
| --- | --- | --- |
| Database backup and independent copy | P0 records report checksum-verified encrypted staging archive/copy. A later Codespace record documents a 2026-12-29 local-preview PostgreSQL dump, two volume archives, and reported encrypted copies with matching hashes. Private artifact manifests remain outside Git. | **Not a restore pass.** Scope and completeness of the staging archive are not independently verified. The Codespace record says no restore was performed. Do not access or copy artifacts in this checkpoint. |
| Storage bytes/configuration | Older staging inventory records report zero buckets/objects; actual current counts and any object-byte backup are not independently verified. PostgreSQL dumps alone do not contain Storage object bytes. | **Not accepted.** Reconfirm aggregate counts and demonstrate a separate object/configuration recovery path if nonzero. |
| Auth identity, owner, MFA/AAL2 and audit | Repository plans call for preserving exact Auth UUID mappings, owner role/audit relationships and supported MFA recovery. No accepted restore of real staging identities or proof of usable MFA/AAL2 is recorded. Fresh hosted owner AAL2 is not verified. | **Not accepted.** A restored MFA-factor row or schema-only rehearsal is insufficient. Require supported identity recovery, owner/audit integrity checks, and a fresh owner MFA/AAL2 session in an authorized isolated target. |
| Disposable restoration rehearsal | A synthetic-schema comparison/rehearsal is reported as passed for a separate recovery project. It did not restore the actual accommodation database, Auth state, owner/audit records, or Storage objects. The local-preview backup has not been restored. | **Not accepted.** Require an approved, isolated, disposable restore with redacted integrity/count evidence and timings. Preserve all source projects and volumes. |
| Recovery runbook and operators | Recovery plans exist, but current RPO/RTO, named restoration operator and independent verifier, recurring schedule, and accepted complete-platform restoration evidence are not established by the reviewed records. | **Open.** Platform owner and recovery operator must approve responsibilities, objectives, artifact scope, retention and acceptance. |
| GitHub credential containment | Codespace security record reports Security Log `oauth_authorization.destroy` and three `personal_access_token.destroy` events, but exact timestamps were not visible and the record says it does not independently prove both originally exposed credentials unusable. | **Unverified.** Credential owner/security reviewer must provide sanitized revocation or non-usability evidence. No token values or hashes are requested. |
| Local privileged Supabase credential | The Codespace report says an exposed local service-role JWT remains an open issue; its launcher does not pass it to Vite. The report also says no supported non-destructive rotation path was established, and no key was rotated or rejection-tested. | **Open security blocker.** Security and database operators must agree on a supported containment/replacement procedure and demonstrate rejection at a replacement disposable endpoint. No key, signing secret, config or volume was changed here. |
| Other account credential | Prior platform records say a password was shared in chat and must be rotated before privileged use. No current proof of rotation was found in this checkpoint's reviewed records. | **Unverified.** Credential owner must confirm rotation through a secure channel without sharing the value. |

Checksum agreement proves copy integrity for the reported copies only. It does not prove database completeness, Auth/MFA portability, Storage recovery, or a successful restoration. Synthetic transportation restore testing, if later authorized, cannot substitute for the accommodation platform's actual recovery acceptance.

## Existing platform authorization and security gate

The three CI warning annotations are **baseline vulnerability reproductions** in a disposable database: support-finance read, non-assignee transcript read, and cross-property booking read. The recorded test then applies proposal contracts to disposable PostgreSQL and verifies hardened denials. That is useful synthetic evidence, but does not show that the candidate hosted project contains those proposals or denies the same requests.

| Security requirement | Current classification |
| --- | --- |
| Support-finance read | Hardened denial passes in the documented disposable test; hosted status is unknown and remains a release blocker. |
| Non-assignee transcript read | Hardened denial passes in the documented disposable test; hosted membership, direct API, Realtime and revocation behavior remain unverified. |
| Cross-property booking read | Hardened denial passes in the documented disposable test; hosted RLS/RPC isolation remains unverified. |
| Fresh owner MFA/AAL2; ordinary renter admin denial | Synthetic architecture/test evidence exists. Intended hosted owner identity, current assurance, protected route/RPC denial, and role revocation are not accepted. |
| Staff/finance scope and privileged RPCs | Application and disposable contracts exist; hosted effective grants, function execution, `search_path`, direct API access and audit behavior are not verified. |
| Private document Storage | Accommodation G.3 provides isolated vendor-document evidence. It does not establish transport fleet/driver policies or hosted object isolation. Reviewer UI fresh-AAL2 acceptance is separately documented as incomplete. |
| Hosted Auth, Storage and Realtime | Not accepted. Existing records say no exact-target authenticated acceptance has been completed. |

Classification of each baseline finding: **resolved in the documented disposable proposal test; unverified on hosted databases; open for release gating until accepted exact-target evidence exists.** This report does not claim the hosted defects are present or fixed.

## Business decisions still required

No commercial, legal or operational values are approved by this checkpoint. The platform owner must obtain the relevant operations, legal, finance, privacy and support decisions before using these values for a prototype policy profile or runtime service.

| Decision | Required business answer |
| --- | --- |
| Initial categories and modes | Which private-driver, chauffeur, vehicle-rental, airport-transfer, on-demand and prebooked services are in the first scope; which are excluded. |
| Operating regions | Initial cities/areas, service boundaries, local operating hours, timezone and any cross-border limits. |
| Driver eligibility | Identity and licence verification, experience, background checks, work authorization, training, accessibility and renewal/suspension rules. |
| Vehicle and insurance | Ownership/registration, age/type/capacity/accessibility, inspections, commercial insurance coverage/exclusions, expiry and incident responsibility. |
| Fleet membership and assignments | Fleet onboarding, authorized representatives, dispatcher scope, driver/vehicle assignment, transfer and revocation rules. |
| Prebooking | Minimum lead time, maximum booking horizon, offer expiry and temporary hold duration; treatment of multi-leg trips. |
| Cancellation, rescheduling and service failures | Customer/provider cancellation windows, fees, refund eligibility, change approval, waiting time, no-show and dispute rules. |
| Pricing, compensation and commission | Quote components, taxes/fees, commission basis, driver compensation, tips, currency, rounding, adjustments and finance approval. |
| Payments and refunds | Merchant of record, methods, authorization/capture timing, callback verification, refund authority, chargeback handling and reconciliation owner. |
| Driver/fleet payout | Eligibility, settlement schedule, reserves, deductions, payout provider, approvals, tax reporting and reconciliation controls. |
| GPS consent and retention | Collection purposes, opt-in/opt-out, precision, active-trip window, access, retention/deletion and incident/legal hold rules. |
| Emergency and customer support | Emergency escalation, 24/7 coverage, dispatch responsibility, safety incident response, customer support hours and accountable operator. |

Synthetic fixtures may use explicitly labeled test-only values after the owner accepts the fixture profile. Those values must never be presented as approved commercial policy or used to activate services.

## TR-1B.2A gate matrix

| Gate | Decision | Evidence required to close |
| --- | --- | --- |
| Approved target architecture | **GO — target direction only** | Already approved direction: business-controlled managed Supabase and modular monolith. This does not approve project migration, application rebinding or schema execution. |
| Verified organization/project ownership | **NO-GO** | Owner-verified organization/project administration, billing and recovery control, named custodians, environment classification, Auth/Storage/database/security access and sanitized evidence. |
| Approved database change authority | **NO-GO** | One written authority for the actual target and schema lifecycle. Resolve current Lovable-managed rule versus future independent business-managed workflow through a separate reviewed governance change. |
| Existing schema governance and application binding | **NO-GO** | Authorized read-only inventory of current hosted schema/migrations/policies plus exact browser/server/Auth/Storage/Realtime binding reconciliation. |
| Existing platform recovery | **NO-GO** | Accepted isolated restore of the actual approved accommodation recovery scope, including database, supported Auth/owner/audit state, Storage bytes/configuration where present, authorization behavior, and measured recovery objectives. |
| Credential containment | **NO-GO** | Sanitized confirmation that exposed GitHub credentials are unusable, open local privileged credential is handled through a supported approved path, and the previously shared account password is rotated. |
| Existing authorization security | **NO-GO** | Exact-target positive/negative acceptance for the three baseline findings, ordinary renter/admin separation, owner MFA/AAL2, staff/finance scope, RPC/RLS, document Storage and Auth/Realtime revocation. |
| Business policy for prototype | **NO-GO** | Owner-approved first-scope categories/regions and a clearly separated test-only fixture profile; documented operating, payment, privacy, emergency and support decisions. |
| Disposable isolation | **NO-GO — not created** | Separate approved database/data directory and storage, loopback-only connectivity, synthetic identities, no hosted connection or reused credential, with a target identity/process preflight. |
| Permission for disposable SQL fixtures | **NO-GO — not issued** | Platform owner acceptance of this TR-1B.2A report after blockers close and separate explicit TR-1B.2B authorization. |

## Dependencies, responsible owners and safe closure

| Owner | Outstanding action and evidence |
| --- | --- |
| Platform owner | Confirm the intended project's environment and business ownership; designate the single database/schema authority; accept the recovery/security gate and this report; separately authorize any later TR-1B.2B work. |
| Authorized Supabase/project operator | Through an approved read-only procedure, return redacted ownership/configuration and catalog/Auth aggregate evidence. Confirm project reference before every operation. Do not provide credentials or personal rows. |
| Recovery operator and independent verifier | Define artifact scope, custodians, retention and RPO/RTO; obtain separate authority for a disposable target; restore only into that target; record redacted integrity, identity, Storage and security evidence. Never overwrite a source. |
| Security/credential owners | Close GitHub token and local service-role exposure with a supported path; verify privileged account credential rotation; provide sanitized evidence without values, hashes or recovery factors. |
| Platform security owner | Accept exact-target authorization tests and current owner AAL2 evidence. Any hosted remediation needs its own change approval and recovery plan. |
| Business operations, legal, finance and privacy owners | Decide the service scope, regions, eligibility, booking/payment/payout rules, cancellation, location, emergency and support policies listed above. |
| Coding Agent 1 / accommodation workstream | No action required for this documentation checkpoint. Future shared Auth, staff/AAL2, module registry, ledger, Storage, messaging, audit and migration work needs an agreed owner and integration order; do not infer transport authorization from accommodation roles. |

## TR-1B.2B disposition and next milestone

TR-1B.2B has not started. No transportation database model, RLS, concurrency test, prebooking transaction, synthetic payment flow, multi-leg allocation, rescheduling logic, audit fixture or transport restore result exists as a consequence of this checkpoint. The accommodation's isolated vendor-document tests and the prior transportation pure-domain tests do not satisfy those database acceptance requirements.

The safe next milestone is **TR-1B.2A evidence closure and platform-owner acceptance**. Close the ownership, recovery, security, credential and business-policy blockers above first. Then the owner may separately authorize a strictly disposable PostgreSQL prototype with synthetic fixtures. No persistent preview, hosted schema, shared application integration, commercial service, or deployment is authorized by this report.

## Final readiness decisions

| Scope | Decision |
| --- | --- |
| Governance and ownership readiness | **NO-GO** |
| Existing platform recovery | **NO-GO** |
| Existing platform security acceptance | **NO-GO** |
| Disposable transportation database prototype | **NO-GO; not started** |
| Persistent preview | **NO-GO** |
| Hosted schema implementation | **NO-GO** |
| Shared application integration | **NO-GO** |
| Commercial service activation | **NO-GO** |
| Production deployment | **NO-GO** |

Stop here and await explicit platform-owner acceptance after the mandatory evidence is supplied. No TR-2 or runtime work may begin on the basis of this report alone.
