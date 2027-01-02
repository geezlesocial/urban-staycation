# Release readiness

The current G.4/P0 decision and exact evidence classifications are in the
[G.4/P0 security and recovery checkpoint](G4_P0_SECURITY_RECOVERY_CHECKPOINT.md).
No persistent or hosted readiness flag is enabled by this implementation.
As of the 2027-01-02 reconciliation, operator-reported source aggregates and
an encrypted staging archive do not constitute a completed restore. A newly
registered development customer's screenshot-supported administrator-route
denial is recorded as local route evidence. Local privileged-key invalidation,
GitHub credential rejection evidence, actual restore, hosted identity/AAL2 and
direct REST/RPC authorization remain explicit blockers; no readiness flag is
enabled.

## Milestone G.4 — private review-evidence path (accepted in isolated synthetic CI, 2027-01-02)

The proposal and UI candidate reuse the private attachment service for
booking-owner evidence, malware quarantine, fresh-AAL2 global/property-scoped
moderation, sign-out-revoked session-row denial and audited archive. Supabase
time-box/inactivity expiry may leave the row present and is not covered here.
Disposable positive/negative database and browser cases passed exact-head Linux
and Windows CI in [run 53270543872](https://github.com/geezlesocial/urban-staycation/actions/runs/53270543872)
at `7c669ca93fd0acf3abc82eeac73b105762ca8605`. Persistent preview, hosted
deployment and production remain NO-GO pending separate authorization, service
configuration and recovery/security gates. See the [P0 checkpoint](G4_P0_SECURITY_RECOVERY_CHECKPOINT.md).

## Milestone G.2 — ClamAV and operational attachments (accepted in isolated synthetic CI, 2027-01-02)

Proposal 045 reuses Proposal 044. Admin Bookings/Units, renter guest-request and conversation paths use protected server delivery; browsers have no direct Storage path. Exact-head Linux/Windows CI [run 53218157973](https://github.com/geezlesocial/urban-staycation/actions/runs/53218157973) passed at `fdcea26db3ebfa1c8aee70891d52e9aaaaffc142`, including actual ClamAV 1.5.5 in pinned Bubblewrap 0.9.0 networkless isolation, signature freshness and failure checks, byte-digest verification, quarantine, direct Storage denial, and scoped browser preview/download for guest-service and unit-task/work-order evidence. Fresh AAL2, assignment and property rules were exercised for accepted parent paths. That run alone did not accept vendor-document administration, private review evidence, each further housekeeping/equipment/inspection scenario, or persistent/hosted operation. Vendor documents and review evidence have since passed their separately scoped G.3/G.4 isolated acceptance. All persistent, hosted and production gates remain closed.

ClamAV is a screening signal, not a harmlessness guarantee. A single-host `flock` is not a distributed worker limit; any persistent multi-host deployment needs an explicitly accepted replica/concurrency bound and deployment-specific isolation review.

## Milestone G.3 — communication, vendor documents and restricted evidence (accepted in isolated synthetic CI, 2027-01-02)

Proposal 014 leaves Supabase-owned `storage.objects` untouched and creates no direct vendor-document Storage policies. Proposal 046 reuses the private attachment catalog, inspection queue and protected delivery route, revokes client SELECT on the vendor parent table, and supplies applicant/admin reads through scoped RPCs. Vendor documents use the private attachment service rather than direct Storage API access. Disposable PostgreSQL tests cover applicant-only document metadata, direct Storage denial, idempotency, cross-applicant denial, fresh-AAL2 reviewer access, and review evidence tied to the pending review's booking owner. Housekeeping evidence is tested on an actual checkout-created task at `needs_inspection`; asset-linked maintenance evidence is also covered. The isolated browser test exercises real ClamAV processing and applicant/reviewer delivery through information correction, archive and replacement. Exact-head Linux and Windows browser/scanner acceptance passed in [run 53251908037](https://github.com/geezlesocial/urban-staycation/actions/runs/53251908037) on `dd661d98c81724e83d934b139731a9a0416aa082`. G.4 subsequently passed the private review moderation UI with fresh-AAL2 acceptance in run 53270543872. Server-mediated uploads expose durable lifecycle states and safe replay; cancellation after submission is withheld because a timeout may leave an ambiguous stored object. No persistent, hosted, or production gate is enabled.

## Milestone G.1 — private attachment foundation (accepted in isolated synthetic CI, 2027-01-01)

The original G.1 conversation attachment foundation passed disposable database and browser acceptance in run [53139673890](https://github.com/geezlesocial/urban-staycation/actions/runs/53139673890). G.2 later added actual ClamAV inspection and accepted named conversation, guest-service and unit-task/work-order paths in run 53218157973. Vendor documents and private review evidence were outside those earlier runs and have since passed their G.3/G.4 isolated scopes; additional operational category acceptance remains open. Persistent preview, hosted and production activation remain NO-GO.

## Milestone F.1 — secure remote media import (accepted in isolated synthetic CI, 2027-01-01)

Proposal 042 adds a proposal-only durable queue over the existing canonical media catalog. The gated `/admin/media` flow supports property, unit and CMS media-library destinations; CMS-video and unsupported ownership scopes remain unavailable. Sources are encrypted with AES-256-GCM and authenticated against both job ID and destination scope. Only source host and a separate HMAC fingerprint are stored as provenance. Terminal transitions clear encrypted source material.

The isolated worker requires a dedicated service credential, explicit schema/credential/network/egress approvals, and a non-root Linux runtime. Downloads require exact HTTPS host allowlisting on port 443, resolve every DNS answer, reject any non-public address, pin the approved address for the TLS request, verify the connected peer, disable redirects and proxy inheritance, and forward no cookies or provider credentials. Streams cap at 25 MiB; images cap at 5 MiB, 25 MP and 8192 pixels and are decoded/re-encoded by Sharp. MP4/MOV/WebM remain private and enter the existing durable video inspection queue. Durable leases are fenced, retries are capped at five and the database admits at most two active jobs. Terminal orphan cleanup validates job, bucket and scope-derived object paths before deletion.

Proposal 042 and the gated remote-import interface passed 16 focused remote-import tests, 379 repository unit/routing/authorization tests, the full disposable PostgreSQL proposal harness, TypeScript, ESLint, production build, Android and iOS exports, and mobile type/unit/config checks. The complete exact-head Linux and Windows CI passed in [run 53090812072](https://github.com/geezlesocial/urban-staycation/actions/runs/53090812072) at commit `ad2c5b0bc4a6c421b2c733130fc8f590f0fd9570`, including pinned FFmpeg/FFprobe and isolated browser acceptance of the closed import gates. Import schema and worker activation remain disabled outside disposable tests. F.2 and F.3 passed the complete exact-head Linux and Windows workflow in run [53100816370](https://github.com/geezlesocial/urban-staycation/actions/runs/53100816370) at implementation commit `7b029fb9d414093494d89854145d4118720e2090`. Persistent preview, hosted media, worker activation and production are NO-GO.

## Milestone F.2 - provider embeds and branded first-party player (accepted in isolated synthetic CI, 2027-01-01)

The accepted increment supports strict YouTube/Vimeo IDs with click-to-load provider frames and Proposal 043 for exact HTTPS origins, AAL2/property authorization, service-only configuration RPCs, audit, and optimistic concurrency. The first-party endpoint gates on published status, active property/unit and verified permanently watermarked derivatives. It returns captions/posters, native playback, no-store headers and a nonce-based CSP with exact `frame-ancestors`. No API credentials or live provider services are used. Disposable database and browser tests passed exact-head Linux/Windows CI in run [53100816370](https://github.com/geezlesocial/urban-staycation/actions/runs/53100816370).

F.3 administrative integration passed responsive/browser acceptance in exact-head run [53100816370](https://github.com/geezlesocial/urban-staycation/actions/runs/53100816370). G.2 later accepted named restricted operational attachment paths in run 53218157973; CMS video, broader operational categories and vendor/review documents remain separately scoped. Do not activate persisted media. The in-memory rate limiter is not distributed; any future activation needs a trusted proxy that strips/injects its client-IP header and edge rate limiting. Revocation blocks future embed/config access, while already fetched media cannot be recalled and published videos remain public on their ordinary property routes.

## Milestone E.3 — accepted in isolated synthetic CI (2027-01-01)

Proposal 041 and E.3 routes/UI passed required Linux and Windows exact-head Actions in [run 53075773997](https://github.com/geezlesocial/urban-staycation/actions/runs/53075773997) at `df21bbf5e0483300c4a6591418d5db47de0c32cc`. Disposable scope covers responsive playback, captions, private AAL2 preview, permanent watermarking, publication/replacement, byte-range delivery and unpublish revocation. Archive retains bytes; reference-safe permanent video purge is missing. Apple physical-device playback is not tested. Persistent preview, hosted activation, production and provider operations remain NO-GO; readiness flags remain unchanged.

## Milestone E.1 — private video intake (accepted in isolated synthetic development, 2026-12-31)

Proposal 039 extends the canonical media catalog with private property/unit originals, scoped references and a queued inspection job. The server validates bounded bytes, SHA-256 and container headers. E.1 acceptance is limited to isolated synthetic development and does not establish persistent preview or hosted readiness.

Operator-provided exact-head run `52882321241` passed E.1 at commit `b9592618f6d842753ab43dbddcb2f769b0fbdd8b`.

## Milestone E.2 — private video inspection and derivative processing (accepted in isolated synthetic CI, 2027-01-01)

Proposal 040 reuses the E.1 queue and canonical catalog. Exact-head run [53019931288](https://github.com/geezlesocial/urban-staycation/actions/runs/53019931288) passed Linux and Windows jobs at commit `cc11c0776cc73784cc368a9154c6ac34dafea2b6`. It covered pinned FFprobe/FFmpeg inspection and decoding, private WebM/JPEG derivative output and integrity, the disposable PostgreSQL contract, application/native builds, browser processing and persistence after refresh, and private-object authorization. This is isolated synthetic acceptance only. Persistent preview, hosted services and production remain NO-GO; the upload/worker gates and readiness flags remain disabled. Playback, captions, permanent watermarking and publication subsequently passed E.3 in exact-head run [53075773997](https://github.com/geezlesocial/urban-staycation/actions/runs/53075773997).

The current provider cost snapshot and exclusions are recorded in [VIDEO_MEDIA_COSTS.md](VIDEO_MEDIA_COSTS.md). Pricing is not deployment approval.

## Milestone D — unit image media

Proposal 038 and the unit gallery UI add a property-scoped, AAL2-guarded unit
image lifecycle on top of the existing canonical catalog and private bucket.
The disposable PostgreSQL suite exercises policy, concurrency, cover,
publication, cleanup and asset-reference invariants. Hardened browser
acceptance uses real synthetic PNG bytes and the disposable private Storage
stack to verify upload, reload, metadata, ordering, replacement, compatible
parent-property reuse, public rendering and canonical CMS/property/unit
reference counts. Exact-head CI [run
52771220684](https://github.com/geezlesocial/urban-staycation/actions/runs/52771220684)
passed both jobs for commit `6ca0b73aadf9c27a6feb20f88589762737148a51`.
Proposal 038 is not applied to the persistent Codespace or
hosted projects; persistent uploads/readiness gates remain unchanged. Local
synthetic development is the only intended GO. Hosted authorization, persistent
preview media activation and production remain NO-GO. E.1 private video intake
and E.2 private inspection/derivative processing are tracked above. Remote imports
remain unimplemented. G.2's named operational attachment paths are accepted.
Captions, permanent watermarking and publication passed E.3 in exact-head run
`53075773997` at commit `df21bbf5e0483300c4a6591418d5db47de0c32cc`.

## Milestone C centralized media library — image inventory increment

`/admin/media` now reads CMS and property image records and their durable references from the Proposal 011/036 canonical catalog. It provides bounded search/filter/pagination, signed private previews and per-asset reference counts; the established CMS picker remains reusable across page/post/category editing and property attachment remains property-scoped. The baseline browser fixture verifies the fail-closed schema-pending state. Hardened browser checks apply Proposal 036 only to disposable PostgreSQL and verify synthetic CMS/property references. Proposal 036 remains unapplied to persistent preview and hosted environments. Cross-scope attachment, central purge, complete global byte accounting, remote import, public video playback/publication and broader private operational evidence remain incomplete; G.2's named attachment paths were accepted in run 53218157973. Unit image scope is tracked under Milestone D above. Local synthetic image work is GO; persistent preview, hosted activation and production remain NO-GO. No hosted database or setting changed.

## Milestone C.2 centralized media library — image acceptance passed

This increment adds bulk CMS metadata editing, bounded unique-image storage accounting, and the Proposal 037 cleanup lifecycle. The summary reports catalog-known active source bytes by CMS/property scope, failure/archived/deletion states and complete references only when the bounded scan finishes. Provider storage totals are not available. CMS cleanup is available only for archived assets with a completed zero-reference scan and only behind the server-side `CMS_MEDIA_CLEANUP_ENABLED` gate; owner/admin fresh AAL2, database attachment locks, per-object retries and retained tombstones are required. Property deletion remains in Proposal 035. Exact-head CI [run 52718175697](https://github.com/geezlesocial/urban-staycation/actions/runs/52718175697) passed baseline and hardened browser acceptance using synthetic private Storage, disposable PostgreSQL lifecycle/concurrency checks, static checks, native checks, production build, and Windows validation. The browser flow covered CMS image upload/reference reuse, selection and bulk metadata updates for two distinct CMS images, archive/restore, cleanup of an archived unreferenced image, retained tombstones and private-object denial after removal. No persistent schema or gate changed. Local synthetic image-based C.2 is GO; persistent preview, hosted activation and production remain NO-GO.

## Milestone B property gallery — isolated synthetic acceptance passed

Starting from `cb71d65a6cfef5b529f6a96949c975ee72b06669`, the disposable
PostgreSQL integration harness and complete exact-head CI passed on
`c03b2a84af82cb813bee295c0ef3bca18590e5e7` in [run 52650048285](https://github.com/geezlesocial/urban-staycation/actions/runs/52650048285).
The run passed secret scanning, dependency advisories, TypeScript, ESLint,
unit/routing/authorization tests, disposable PostgreSQL integration,
production build, native exports and checks, Windows lifecycle/credential
validation, and baseline plus hardened isolated browser acceptance. The
browser scenario covered actual synthetic image bytes, metadata, cover,
ordering, preview, replacement, reference-safe removal, invalid-file rejection,
reload and public listing display. Proposal 035 remains unapplied to persistent
preview and hosted projects; private storage credentials, bucket policies and
readiness gates are unchanged. Local synthetic development is GO; persistent
preview, hosted activation and production remain NO-GO.

## Previous checkpoint before Milestone D (2026-12-30)

**C.2 implementation code:** commit `6e5c4ea3094a4678c2fa59876ae01c5af3ede8ac`; exact-head
GitHub Actions run [52718175697](https://github.com/geezlesocial/urban-staycation/actions/runs/52718175697)
passed both jobs, including secret scanning, dependency advisories, TypeScript,
ESLint, unit/routing/authorization tests, disposable PostgreSQL, production
build, native exports/type checks, baseline and hardened isolated browser
acceptance, and Windows lifecycle/credential validation. The image-based C.2
flow passed with synthetic private Storage. It does not add cross-context
property writes or change persistent media gates.
**Operator preview:** the operator reports successful fresh synthetic-owner
password and TOTP authentication, administrator dashboard rendering after hard
refresh, anonymous admin-route denial, and an empty state on the owner Bookings
view. On 2027-01-02, the operator also reported a newly registered development
customer's direct `/admin/dashboard` denial, redirect to
`/account/profile?showAdminAccess=true`, and explicit no-global-role message.
This is screenshot-supported operator evidence for one local route; the
original Synthetic Preview Customer was not tested. Exact-head CI
[53286072099](https://github.com/geezlesocial/urban-staycation/actions/runs/53286072099)
at `ae413e5f005939748e89f4c1cecf32762ac761d7` passed baseline and hardened
browser checks for no-MFA denial and MFA-verified/no-global-role denial at
390px and 1440px. These are operator-reported and synthetic CI results; they do
not prove every RPC or explain whether the empty bookings result is database-empty
or RLS-filtered. Private loopback forwarding remains in use. **Recovery:** the
independent encrypted copy is operator-reported checksum-verified; disposable
restore acceptance remains open. **Security:** the historically exposed local
privileged key still has no established safe rotation procedure for this
CLI-managed stack. **Hosted staging and production: NO-GO.** No hosted
mutations, data import, key change, provider activation, readiness-flag change,
or deployment is authorized here. See the [master platform roadmap](MASTER_PLATFORM_COMPLETION_ROADMAP.md)
for the capability inventory and sequence. Historical phase records below
retain their original evidence and are not the current checkpoint.

## Current Phase 8A.4-8A.7 gate (2026-12-25)

**NO-GO for hosted staging acceptance, managed database changes, backup/export, owner activation, Lovable disconnection and production.** The Frankfurt project reference and region are operator-confirmed, but the dashboard's `PRODUCTION` branch badge conflicts with the project name “Staging.” The local application configuration points to a different Lovable-backed project. The prompt's historical schema/Auth counts have no underlying exports in this workspace. See the [Phase 8A.5–8A.7 checkpoint](PHASE_8A_5_7_CHECKPOINT.md), [Phase 8A.4](PHASE_8A_4_HOSTED_INFRASTRUCTURE.md), its [supplemental reconciliation](PHASE_8A_4_SUPPLEMENTAL_RECONCILIATION.md), [Phase 8A.5](PHASE_8A_5_HOSTED_SECURITY_ACCEPTANCE.md), and [Phase 8A.6](PHASE_8A_6_OWNER_ACTIVATION.md). Secure runtime binding now fails closed when expected/configured project IDs are missing or do not match the standard Supabase URL reference. The hosted schema query now reports effective API-role table/schema/function privileges. No hosted query, export, backup, migration, account change or deployment was performed. Do not enable `MANAGED_SUPPORT_ROUTING_RPC_READY`, public vendor registration, private uploads or live payments. The prior exact-head CI pass is not acceptance for the current changes; rerun and verify CI on the final SHA. The three CI RLS warnings reproduce the intentionally vulnerable pre-proposal fixture; hardened disposable checks run afterward. Neither result verifies hosted RLS.

## Phase 8A.2–8A.3 current gate

**NO-GO for managed migration, hosted staging acceptance, and production.** Phase 8A.2 adds supervisor routing UI, support assignment notifications and revocation invalidation, audit/workload/priority/escalation application paths, and the proposal-only database contract in [proposal 003](managed-proposals/003_support_routing.sql). Exact-head GitHub Actions [run 51638614727](https://github.com/geezlesocial/urban-staycation/actions/runs/51638614727) passed on `e3dc15cea4432743be773c8462e22342c15a3347`: secret scan, frozen dependency install, dependency advisories, TypeScript, ESLint, 177 tests across 28 files, disposable PostgreSQL integration, production build, Android/iOS JavaScript exports, native type/unit checks, and isolated browser acceptance. Browser checks used synthetic identities at 390px and 1440px and did not access hosted projects. Local JavaScript syntax and whitespace checks passed; the local external-drive Bun dependency installation remains incomplete, so local lint, TypeScript, tests and build are unavailable. The application route remains disabled unless secure environment policy and server-only `MANAGED_SUPPORT_ROUTING_RPC_READY=true` are both set. The operator reports an independent Frankfurt Free project; its exact identity, current schema, application binding, recovery, RPC deployment and hosted REST/Realtime authorization have not been verified. CI emits warnings when reproducing these three reads against the vulnerable pre-proposal fixture; hardened disposable checks then assert their denial, while the hosted schema remains unverified. Do not set the readiness switch, apply proposal 003, activate the real owner, enable public vendor registration, or enable live payments until the staging requirements in [Phase 8A.3 readiness](PHASE_8A_3_STAGING_READINESS.md) pass.

## Phase 8A current gate

**NO-GO for hosted staging acceptance and production.** Phase 8A.1 implements the app-side assigned-thread restriction and revises managed proposal 001 to address the three historical RLS release blockers plus support access to subscriber, settings, review, and allocation rows. Exact-head CI [run 51600219914](https://github.com/geezlesocial/urban-staycation/actions/runs/51600219914) passed all static, unit, disposable PostgreSQL, build, native export, and isolated browser checks on commit `1a6b4053067d3bd502bdfc5dd8a4f786bd87f1b0`. The hosted schema is unchanged and unverified. Proposal 002 owner controls remain unapplied; no real owner was activated. Seller/vendor onboarding and private vendor documents remain disabled because the managed vendor schema, RPCs, storage controls, and hosted acceptance do not exist. Keep production and live payments disabled. See [Phase 8A security remediation](PHASE_8A_SECURITY_REMEDIATION.md).

## Phase 7A infrastructure and deployment decision

**Decision: NO-GO for production, hosted staging acceptance, and live financial processing.** Phase 7A adds an owner-controlled, manual staging delivery path and closes a production configuration gap that previously allowed sandbox provider transports to run if misconfigured. All six sandbox provider switches are now rejected in production, provider transport helpers fail closed in production, and live-processing enablement is rejected. Public Supabase configuration rejects both current `sb_secret_` keys and legacy JWTs carrying the `service_role` role.

The verified Phase 7A head is `0ee355607e9659b2ef7954e626008d21ffa58c4a`. Local evidence: 124 Vitest tests across 20 files, TypeScript, ESLint, dependency audit (558 packages with no high/critical advisories), production build, and synthetic workflow/config checks passed. [GitHub Actions #72](https://github.com/geezlesocial/urban-staycation/actions/runs/51158280744) passed on that exact commit, including secret scanning, dependency audit, TypeScript, ESLint, unit/routing/authorization tests, disposable PostgreSQL, production build, and hardened browser acceptance. Homepage checks covered 14 sizes from 320 to 1920 px; authenticated acceptance ran at 390 and 1440 px. Local PostgreSQL binaries were unavailable. The protected `staging` GitHub environment and owner-controlled Supabase/Cloudflare accounts do not exist, so no hosted deployment, hosted auth, database, storage, payment or rollback acceptance is claimed. See [Phase 7A status](PHASE_7A_STATUS.md) and the [business owner setup guide](BUSINESS_OWNER_SETUP.md).

## Phase 6C tax and financial-document decision

**Decision: NO-GO for fiscal issuance and production financial processing.** Phase 6C adds a pure deterministic integer tax calculator and quote snapshots around the existing legacy property rate. Advanced tax rules, invoices, verified receipts, credit notes and tax liability/filing reports remain gated by the managed database/ledger contract and accountant-approved business setup. Do not present a booking quote as a fiscal invoice or a payment row as a receipt. See [Phase 6C acceptance](PHASE_6C_ACCEPTANCE.md), [blockers](PHASE_6C_BLOCKERS.md), [tax rules](TAX_CALCULATION_RULES.md), [document proposal](managed-proposals/007_tax_financial_documents.md) and [Philippine tax readiness](PHILIPPINE_TAX_READINESS.md).

[CI #70](https://github.com/geezlesocial/urban-staycation/actions/runs/51137948842) passed on `b0dbb52bafef72876d90626326a70a5a48e13cf1`: secret scan, dependency audit, TypeScript, ESLint, 117 tests, disposable PostgreSQL, production build and baseline/hardened isolated browser checks. Homepage layout passed at 14 widths from 320px through 1920px; existing authenticated flows passed at 390px and 1440px. This is synthetic GitHub-hosted acceptance, not hosted business staging.

Official BIR sources checked 2026-12-23 show that RMC 123-2026 extends the applicable electronic-invoice transition period for covered taxpayers under RR 11-2025 to 2027-04-30, with mandated issuance for the subject transactions beginning 2027-05-01; the circular says registered/BIR-authorized invoices continue during the extension and RR 8-2022 pilot taxpayers remain covered. The business's category and exact obligations are unverified. Recheck official issuances before any fiscal rollout.

## Phase 6 current decision

See the [Phase 6 release readiness](PHASE_6_RELEASE_READINESS.md), [acceptance evidence](PHASE_6_ACCEPTANCE.md), [implementation checkpoint](PHASE_6_IMPLEMENTATION.md) and [remaining blockers](PHASE_6_BLOCKERS.md). [Actions #51](https://github.com/geezlesocial/urban-staycation/actions/runs/50977530475) passed on head `6493dbea80cdda947e57587b62f593550631847b`: secret scan, dependency audit, TypeScript, ESLint, 58 tests, disposable PostgreSQL, production build, and baseline plus hardened browser acceptance. Hosted database, merchant, storage and staging conditions remain unverified. Production remains **NO-GO**.

**Decision — NO-GO for production.** Keep [draft PR #1](https://github.com/geezlesocial/urban-staycation/pull/1) targeting develop. No merge, deployment, independent project, hosted migration, owner grant, credential rotation or live payment was performed. Phase 3 started at 4943a4dcf960ecddf7f7e5e09dcf559cbe577882.

**Latest application checkpoint:** [Phase 5 acceptance](PHASE_5_ACCEPTANCE.md) records [CI run #39](https://github.com/geezlesocial/urban-staycation/actions/runs/50938924746) on application source `663b6a48e67721bdcf54fb105ee003e4252afb57`: 58 passing automated tests across 14 files, successful disposable PostgreSQL authorization/owner/arrival/restore checks, and isolated browser acceptance at 390px and 1440px. CI also passed secret scanning, frozen install, dependency audit, TypeScript, ESLint and production build. The access and owner SQL remains a **managed proposal only**; the known hosted RLS exposure is still a release blocker. This section preserves the earlier Phase 3 evidence below.

## Phase 6B checkpoint

Local Windows/E: validation passes TypeScript, ESLint with zero warnings, a 91-test full run across 18 files before the final Paystack mismatch case, a 9/9 focused refund suite after that correction, and production build. CI run #68 passed all 92 tests, both disposable PostgreSQL proposals and baseline/hardened isolated browser acceptance on `07bc02a`. Five additional gateways have mocked server-side sandbox checkout/verification contracts, and five sandbox refund transport helpers now have fixture tests; no new provider or refund is connected to a customer/admin flow. Proposal 006 is not applied. Hosted staging and genuine merchant sandbox acceptance have not occurred. See [Phase 6B acceptance](PHASE_6B_ACCEPTANCE.md) and [implementation](PHASE_6B_IMPLEMENTATION.md).

## Evidence by environment

| Check                                   | Result and limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI pipeline                             | [First successful validation](https://github.com/geezlesocial/urban-staycation/actions/runs/50742741604). Read-only token, pinned actions and runtime, frozen Bun install, high-severity advisory gate, redacted Gitleaks diff scan, TypeScript, ESLint, Vitest, isolated PostgreSQL, build and a subsequent browser step. No deploy. Use the [workflow history](https://github.com/geezlesocial/urban-staycation/actions/workflows/validate.yml) and match the pull request head SHA.                                                                                                                                                                                                                                                                                                                                                                  |
| Local Windows on external drive         | Bun 1.5.0, Node 22.23.4. ESLint clean, TypeScript passed. Vitest passed 51 tests across 12 files including rate management and overlapping discount checks. The earlier 46-test suite also passed serially. Earlier cold worker startup timeouts ran no tests. No assertions removed. Local production build succeeded.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Dependencies                            | Updated the locked WebSocket dependency. High severity gate passed. Four lower severity findings were present at the original audit. Recheck at release. A PR diff scan does not cover unrelated history.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Local PostgreSQL 17                     | Disposable loopback cluster using core migration and synthetic Auth fixtures. Registration, global role checks, property CRUD, competing customers, decision races, capped coupon, cancellation versus payment, late payment after expiry cleanup, mismatch/replay, message RLS and simulated inventory extension exclusion passed. Auth stub does not model hosted Auth. Exact simultaneous expiry inside settlement and atomic rebooking remain unproven.                                                                                                                                                                                                                                                                                                                                                                                             |
| Local browser                           | Fresh Vite on loopback, headless Chrome. Home and property detail at 320, 360, 390, 412, 768, 1024, 1366, 1440 and 1920 px. No document overflow or failed loaded photos observed. Floating chat opened within bounds and minimized at every width. Guest requests for admin bookings and account messages redirected to sign-in. Search returned 12 stays at both 390 and 1440 px. The same four-night example quoted PHP 54,541.67, the date dialog closed with Escape, and checkout opened without creating a hold. The disabled webhook returned 503. Initial page requests timed out during cold builds and passed on a separate rerun. The original server recovered from HTTP 500 after Vite reloaded the unchanged configuration. The width and checkout checks passed again after reconnection. No real-device or screen-reader certification. |
| GitHub-hosted runner, isolated Supabase | [Two-client evidence](https://github.com/geezlesocial/urban-staycation/actions/runs/50757453598) on d22dd57. New empty CLI stack, random verified logins and independent browser contexts per identity. A previous working-directory startup failure was corrected. [Expanded browser evidence](https://github.com/geezlesocial/urban-staycation/actions/runs/50759560173) on 2b40df6 covers the admin redirect, 18 loaded desk sections, page overflow, a scoped promotion create/activate/pause sequence verified in SQL, and CSV download at both widths. [Additional guest scenarios](https://github.com/geezlesocial/urban-staycation/actions/runs/50763741292) at 4ea4c61 passed saved stay comparison, handbook rules and calendar download. This does not validate every administrative mutation.                                               |
| Hosted application                      | Only a read-only infrastructure assessment. No hosted customer authentication, merchant transaction, storage, private channel, managed RLS upgrade or live workflow was accepted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

## Authenticated browser acceptance

The CI script runs only on a GitHub-hosted runner. It checks the CLI loopback API, database address and empty database before loading the core migration. It uses random credentials for customer A, customer B, administrator and support, plus a signed-out visitor. The four users and synthetic grants exist only within that job. Service settings and Auth output stay outside logs. Tests run at 390 and 1440 px. A failure at any step fails the job.

| Scenario                                            | Evidence on the isolated run                                                                                                     |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1–2. Customer and admin sign-in                     | Both customer logins, administrator and support reached authenticated routes                                                     |
| 3–6. Message submit, receipt, response and realtime | Staff saw the new question. Customer received the answer in the UI and a Realtime WebSocket frame                                |
| 7–8. Read and unread                                | One unread before opening, badge cleared on reading and staff saw the read receipt                                               |
| 9–10. Network interruption and refresh              | Staff sent during customer offline state. Message appeared after reconnect and persisted on refresh. Polling may assist recovery |
| 11–12. Assignment and resolution                    | Support claimed and resolved. UI and database checks verified assignee and resolved status                                       |
| 13–14. Isolation and protected desk                 | Customer B saw no thread in the UI or direct conversation/message queries. Visitor redirected to Auth, customer to profile       |
| 15. Logout                                          | Customer signed out, local session key disappeared and protected navigation required sign-in                                     |

## Configuration before external verification

- Lovable Secrets only. Browser VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY and project ID identify the intended public endpoint. Server SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_PROJECT_ID and SUPABASE_SERVICE_ROLE_KEY must match the intended environment. Never prefix a service key, database password, payment secret or OAuth secret with VITE_. Keep demo data out of production.
- Verify email confirmation, OAuth provider and callback ownership, MFA recovery, abuse controls and SMTP. Require STAFF_REQUIRE_MFA=true for staff after isolated enrollment and recovery tests. Complete [managed authorization](SECURITY_REVIEW.md) before [first owner setup](OWNER_ONBOARDING.md).
- Leave PROPERTY_UPLOADS_ENABLED, VITE_CHAT_ATTACHMENTS and VITE_PRIVATE_TYPING off until the private buckets, membership policies, download isolation, type validation and unauthorized subscription tests pass. Verify anonymous authentication separately before offering guest messaging.
- For an approved sandbox only, supply PAYMONGO_SANDBOX_ENABLED, PAYMONGO_SECRET_KEY with test prefix, PAYMONGO_WEBHOOK_SECRET, PAYMONGO_RETURN_ORIGIN and explicit PAYMONGO_METHODS. Register /api/public/webhooks/paymongo for test paid checkout events. All merchant credentials are external. No card data is stored. No real financial traffic is required.
- The integration uses PayMongo `/v1/checkout_sessions`. Current official Hosted Checkout docs recommend `/v2` for new integrations and show `card`, `gcash` and `qrph`; the merchant's actual entitlements must still be checked. The application accepts configured `card`, `gcash` and `paymaya` only, and QR Ph remains disabled until the v2 flow and real sandbox account are verified. See [Hosted Checkout](https://docs.paymongo.com/docs/payment-channels-hosted-checkout), [e-wallet method identifiers](https://docs.paymongo.com/docs/payment-acceptance-e-wallets) and [QR Ph API](https://docs.paymongo.com/docs/payment-acceptance-qr-ph-api).
- PayPal, Xendit, Stripe, Paystack and Flutterwave have test-only hosted-checkout and verification adapter fixtures. Their settings must remain disabled until synthetic merchant sandbox acceptance and an owner-approved managed attempt/event/settlement contract are available. The admin status view is not a connection test or a gateway enable control. See [multi-gateway readiness](MULTI_GATEWAY_PAYMENTS.md) and [managed proposal 006](managed-proposals/006_multi_gateway_payment_contract.md).
- Current webhook handling requires a test signature, test-mode event, matching booking reference and a fresh provider checkout retrieval before settlement. Checkout sessions can contain multiple attempts; the parser now selects the single paid attempt and rejects multiple paid attempts. PayMongo documents separate test/live webhook endpoints and signed requests; use distinct endpoint secrets and test/live endpoint registrations. No merchant account was available for a genuine delivery. See [webhook signing and modes](https://docs.paymongo.com/docs/developer-tools-webhooks-key-concepts) and [Checkout payment attempts](https://docs.paymongo.com/docs/payment-channels-hosted-checkout).
- PayMongo's API supports full and partial refunds on paid payments, with remaining refundable amount bounded by prior refunds and method-specific windows. The application has no authorized refund creation path or cumulative transactional ledger, so that provider capability is not exposed. Verify refund outcomes in a separate sandbox after implementing concurrency and reconciliation. See [Refunds](https://docs.paymongo.com/docs/payment-acceptance-refunds).
- Validate full and deposit amounts, expiry, failed recovery, return URLs, duplicate and delayed events, reference and currency mismatch, merchant identity, and provider comparison against a test merchant. Complete transactional ledger and authorized refund workflows before any real collection. Never issue a tax document or payment receipt based solely on checkout return or a pro forma.
- Supply approved mail/SMS/WhatsApp and push credentials only after configuring consent, templates, domain verification, delivery receipts and retry processing. Confirm the legal business details and jurisdictional document configuration separately.

## Next release gates

1. Restore-test backups and resolve managed database ownership. Implement scoped grants, operator bootstrap, session revocation, audit and membership RLS. Test all denials outside the UI.
2. Require transactional booking revisions, locked arrivals and settlement, scheduled hold expiry and immutable ledger reconciliation. Verify payment and refund providers independently.
3. Test private media, multiple staff receipts, reconnect under revoked access and notification delivery. Reconcile reporting against a known ledger and inventory history.
4. Complete the [remaining module matrix](FEATURE_STATUS.md), physical device and accessibility checks, incident drills and monitored staging sign-off. Only the business owner may authorize a separate release.

## Phase 4 checkpoint

[CI run 50841781954](https://github.com/geezlesocial/urban-staycation/actions/runs/50841781954) passed 56 unit tests in 14 files, TypeScript, zero-warning ESLint, disposable PostgreSQL migration and authorization probes, production build, and isolated browser acceptance at 390px and 1440px. The local PostgreSQL backup/restore rehearsal also exited 0. The browser test uses synthetic users and local Auth; no hosted staging or genuine PayMongo merchant acceptance took place. See [Phase 4 acceptance](PHASE_4_ACCEPTANCE.md) and [external blockers](PHASE_4_BLOCKERS.md). Production remains **NO GO** while managed RLS, owner grant transaction, transactional booking revisions, private storage, payment environment tracking and hosted acceptance remain incomplete.
