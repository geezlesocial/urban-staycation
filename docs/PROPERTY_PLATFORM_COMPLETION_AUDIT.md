# Property platform completion audit

## Milestone G.2 — ClamAV-inspected operational private attachments (accepted in isolated synthetic CI, 2027-01-02)

Proposal 045 extends Proposal 044. Actual ClamAV 1.5.5 and pinned Bubblewrap 0.9.0 execution, stored-byte SHA-256 checks, quarantine/fail-closed cases, direct Storage denial and scoped browser preview/download passed exact-head Linux/Windows CI [run 53218157973](https://github.com/geezlesocial/urban-staycation/actions/runs/53218157973) at `fdcea26db3ebfa1c8aee70891d52e9aaaaffc142`. The accepted parent scopes are guest-service requests and unit operational tasks/work orders, with fresh AAL2 and existing assignment/property authorization. This run did not independently accept vendor document workflows, private review-moderation evidence, each housekeeping/equipment/inspection category, or persistent/hosted activation. All persistent/hosted/vendor/production gates remain closed.

Scanning is defense in depth, not a guarantee that content is harmless. The local `flock` limits concurrency on one worker host only; persistent deployments need an explicit cross-host replica limit and separately reviewed worker credential, storage, retention and monitoring controls.

## Milestone G.3 — communication, vendor documents and restricted evidence (local implementation verified; exact-head CI pending)

Proposal 046 reuses the accepted private catalog and inspection worker. Its disposable PostgreSQL acceptance covers restricted vendor document metadata, applicant-only access, direct Storage denial, fresh-AAL2 review, idempotency, and booking-owner/pending-only review-evidence access. A checkout-created housekeeping task is advanced to `needs_inspection` before evidence is attached; an asset-linked maintenance task is also covered. Browser acceptance is prepared for actual ClamAV inspection, applicant/reviewer preview, information correction, archive and replacement, but remains unaccepted until exact-head CI passes. Review evidence stays default-off because the existing moderation path has not passed fresh-AAL2 UI acceptance. Persistent, hosted and production gates remain closed.

## Milestone G.1 — private conversation attachments (accepted in isolated synthetic CI, 2027-01-01)

Proposal 044 and the Messages attachment flow passed disposable database and browser CI in [run 53139673890](https://github.com/geezlesocial/urban-staycation/actions/runs/53139673890). G.2 later added actual ClamAV inspection and accepted named conversation, guest-service and unit-task/work-order paths in run 53218157973. Vendor documents, private review evidence and broader operational category acceptance remain open. Persistent preview, hosted and production activation remain NO-GO.

## Milestone F.1 — secure remote media import (accepted in isolated synthetic CI, 2027-01-01)

Proposal 042 adds a proposal-only durable queue over the existing canonical media catalog. The gated `/admin/media` flow supports property, unit and CMS media-library destinations; CMS-video and unsupported ownership scopes remain unavailable. Sources are encrypted with AES-256-GCM and authenticated against both job ID and destination scope. Only source host and a separate HMAC fingerprint are stored as provenance. Terminal transitions clear encrypted source material.

The isolated worker requires a dedicated service credential, explicit schema/credential/network/egress approvals, and a non-root Linux runtime. Downloads require exact HTTPS host allowlisting on port 443, resolve every DNS answer, reject any non-public address, pin the approved address for the TLS request, verify the connected peer, disable redirects and proxy inheritance, and forward no cookies or provider credentials. Streams cap at 25 MiB; images cap at 5 MiB, 25 MP and 8192 pixels and are decoded/re-encoded by Sharp. MP4/MOV/WebM remain private and enter the existing durable video inspection queue. Durable leases are fenced, retries are capped at five and the database admits at most two active jobs. Terminal orphan cleanup validates job, bucket and scope-derived object paths before deletion.

Proposal 042 and the gated remote-import interface passed 16 focused remote-import tests, 379 repository unit/routing/authorization tests, the full disposable PostgreSQL proposal harness, TypeScript, ESLint, production build, Android and iOS exports, and mobile type/unit/config checks. The complete exact-head Linux and Windows CI passed in [run 53090812072](https://github.com/geezlesocial/urban-staycation/actions/runs/53090812072) at commit `ad2c5b0bc4a6c421b2c733130fc8f590f0fd9570`, including pinned FFmpeg/FFprobe and isolated browser acceptance of the closed import gates. Import schema and worker activation remain disabled outside disposable tests. F.2 and F.3 passed the complete exact-head Linux and Windows workflow in run [53100816370](https://github.com/geezlesocial/urban-staycation/actions/runs/53100816370) at implementation commit `7b029fb9d414093494d89854145d4118720e2090`. Persistent preview, hosted media, worker activation and production are NO-GO.
## Milestone F.2 - external embeds and first-party branded video player (accepted in isolated synthetic CI, 2027-01-01)

Proposal 043 adds a disabled-by-default, per-video external embedding contract. Exact HTTPS frame origins are stored outside direct client access; fresh-AAL2 property staff configure them through optimistic, audited RPCs. The first-party player serves the existing verified watermarked WebM derivative, poster and captions only while the property, unit and publication state are eligible. CSP `frame-ancestors` is specific to that response, and nonces cover both inline script and style. A user click is required before YouTube/Vimeo provider content is contacted; those third-party videos are not watermarked by this service. Disposable PostgreSQL and isolated browser acceptance passed exact-head run 53100816370; no persistent/hosted activation occurred.

## Milestone F.3 - admin media integration (accepted in isolated synthetic CI, 2027-01-01)

Existing property/unit video controls and `/admin/media` now surface embed configuration, copy and preview. CMS is explicitly limited to the accepted image contract; G.2 later accepted named operational attachment paths, while broader category evidence remains unavailable. Persistent deployment must provide verified trusted-proxy client-IP handling and a distributed edge rate limit. The current process-local limiter is only a defense-in-depth bound for a single process. Revocation prevents new embed-document/config access but cannot withdraw bytes already downloaded or change the normal public route for a published property video. Responsive/browser CI passed in exact-head run 53100816370.

## Milestone E.3 — publication and playback (accepted in isolated synthetic CI, 2027-01-01)

Proposal 041 and the E.3 application code reuse the canonical media catalog. Admin property/unit editors and `/admin/media` expose processed private preview, watermark status, caption add/replace/remove, publication status and atomic replacement. Public routes serve only explicitly published, property/unit-authorized verified derivatives from private Storage, with byte ranges and no-store headers. Caption input is plain-text UTF-8 WebVTT with language, cue-count, timing and duration checks. Publication requires fresh AAL2 staff authorization, a published property, an active unit, current versions, canonical references and verified watermark metadata. Multiple decoded frames are checked for landscape and portrait. Disposable PostgreSQL, actual synthetic video processing, private/public playback and seek, caption delivery, atomic replacement, unpublish revocation, property/unit media browser flows, production build and native checks passed Linux and Windows exact-head CI [run 53075773997](https://github.com/geezlesocial/urban-staycation/actions/runs/53075773997) at `df21bbf5e0483300c4a6591418d5db47de0c32cc`. Archive revokes publication but does not delete media; safe reference-aware physical purge is not implemented. Persistent/hosted environments remain unchanged.

## Milestone E.1 — private video intake (accepted in isolated synthetic development, 2026-12-31)

The accepted starting checkpoint is `b9592618f6d842753ab43dbddcb2f769b0fbdd8b` (operator-provided exact-head CI run `52882321241`). Proposal 039 extends the canonical property/unit media model with a closed-by-default, staff/AAL2-guarded 25 MiB private upload, streamed size/hash and MP4/MOV/WebM header checks, private draft asset, scoped reference and idempotent inspection job. No hosted or persistent upload activation is implied.

## Milestone E.2 — private video inspection and processing (accepted in isolated synthetic CI, 2027-01-01)

Proposal 040 reuses Proposal 039's queue and catalog. Implementation includes actual FFprobe container/codec/stream/duration/dimension/frame-rate/orientation inspection, decode and WebM/JPEG derivative generation, byte/hash verification, lease fencing, bounded retries, persisted status and cleanup reconciliation. Disposable PostgreSQL, actual pinned FFmpeg processing, production build, native checks and browser acceptance passed both Linux and Windows jobs in exact-head run [53019931288](https://github.com/geezlesocial/urban-staycation/actions/runs/53019931288) at `cc11c0776cc73784cc368a9154c6ac34dafea2b6`. The synthetic browser flow verified private source and derivative reads, ready state after refresh, and an anonymous-read denial. Worker/upload gates, persistent and hosted storage, and production remain disabled. The later E.3 implementation passed playback, caption tracks, permanent watermarking and publication controls in run [53075773997](https://github.com/geezlesocial/urban-staycation/actions/runs/53075773997).

Provider cost comparisons and their workload assumptions are in [VIDEO_MEDIA_COSTS.md](VIDEO_MEDIA_COSTS.md). No production vendor is selected.

## Milestone D — unit-specific image galleries (2026-12-30)

Proposal 038 reuses the accepted canonical asset catalog, upload sessions,
audit events and private property image bucket. The unit RPC contract and
disposable PostgreSQL coverage include property-scoped staff and AAL2 checks,
direct-reference-write denial, cross-property denial, shared-asset reuse,
duplicate prevention, stale/concurrent ordering, cover protection, safe
detachment, expired-upload cleanup, draft privacy, publication sync and
inactive-unit denial. The administrator editor mounts only after a unit is
saved and exposes camera/image selection, upload progress/cancel/retry,
metadata, preview, ordering, replacement, cover selection and detachment.
Public stay details, unit selection and renter booking views consume only
published unit photos, with a labeled property-level fallback. Proposal 038
remains proposal-only outside disposable CI; no persistent database, storage
configuration, application binding or readiness gate changed. Exact-head run
[52771220684](https://github.com/geezlesocial/urban-staycation/actions/runs/52771220684)
passed both jobs at `6ca0b73aadf9c27a6feb20f88589762737148a51`. Hardened browser
acceptance used actual synthetic image bytes in disposable private Storage and
verified upload persistence, public routing, same-property reuse, unit/property
reference accounting, and CMS/property regression flows. At D acceptance, video
and remote URL media were deferred. E.1 now implements gated private video
intake; processing, public playback and remote imports remain unaccepted.

## Milestone B gallery acceptance update — 2026-12-30

The saved-property gallery implementation and Proposal 035 pass the complete
disposable PostgreSQL integration harness and exact-head CI run 52650048285.
Baseline and hardened browser acceptance covered real synthetic storage bytes,
property-scoped authorization, metadata, cover, ordering, preview, replacement,
reference-safe removal, invalid-file rejection, reload and public listing
display. Managed schema and persistent storage activation are still NO-GO; no
hosted or Codespace database was changed.

## Milestone C centralized media-library delta — 2026-12-30

The protected `/admin/media` page reads CMS/property image metadata and durable usage references from the Proposal 011/036 catalog, with bounded search/filter/pagination and signed private previews. CMS assets are reused within CMS contexts; property and unit media remain scoped to their owning property. Proposal 036 remains unapplied outside disposable CI. F.1 remote imports and G.2 named restricted attachment paths are accepted in isolated synthetic CI. G.3 vendor document database tests pass locally; actual scanner/browser acceptance remains pending exact-head CI. E.2 private processing is accepted only in isolated synthetic CI under Proposal 040; persistent/hosted activation and production remain NO-GO.

## Milestone C.2 centralized media library — image acceptance passed

The current increment adds bulk CMS metadata updates with optimistic versions and item-level results; a bounded unique-image inventory for active/archived, failed, referenced/unreferenced, and CMS/property scope; and metadata-derived source-byte totals that explicitly exclude deletion-pending/deleted objects and do not claim provider usage. Incomplete scans show lower bounds and withhold reference totals. A refresh control is provided; concurrent changes during separate catalog reads may shift the displayed result.

Proposal 037 defines CMS-only reference-safe deletion with per-object jobs, lock-serialized attachments, partial retries, final reference rechecks, and retained tombstones. The protected UI only exposes cleanup for archived zero-reference CMS images while the new schema exists and a server-side feature gate is enabled; the gate remains off for persistent environments. Proposal 035 remains authoritative for property purge and property ownership. Exact-head CI run [52718175697](https://github.com/geezlesocial/urban-staycation/actions/runs/52718175697) passed the baseline and hardened browser flows using actual synthetic private Storage, plus PostgreSQL lifecycle/concurrency tests. Browser checks covered upload persistence, compatible CMS reference reuse, selection and bulk metadata updates for two distinct CMS images, archive/restore, reference-safe cleanup, retained tombstones and denial of private-object download after removal. Catalog-derived source-byte totals passed the synthetic summary checks; provider-reported totals and untracked orphan discovery are not claimed. No hosted or persistent schema, bucket, setting, readiness flag, or binding changed.

**Checkpoint:** 2026-12-30, branch `feature/platform-foundation-admin`.

**Last accepted checkpoint before Milestone D:** `6e5c4ea3094a4678c2fa59876ae01c5af3ede8ac`; exact-head CI run
[`52718175697`](https://github.com/geezlesocial/urban-staycation/actions/runs/52718175697) passed both jobs. The property editor links to the shared inventory; asset edits still route through the existing CMS or property-scoped manager. The operator also reports that Windows Start/Status
verification passed with both private loopback forwards, the public home,
authentication route, and Auth health returning HTTP 200; the existing Vite
server and eight Supabase services were healthy, and the original two volumes
and aggregate Auth/profile/owner/audit/Storage counts were unchanged. This is
operator-supplied live acceptance for the isolated preview, not hosted or
production evidence. See the [master completion roadmap](MASTER_PLATFORM_COMPLETION_ROADMAP.md)
for the consolidated current gates and phase sequence.

This repository audit classifies delivered code and test evidence. “Verified”
means the named local or disposable CI scenario passed; it does not imply
hosted staging or production acceptance. The accepted P0 schema equivalence is
preserved and is not repeated here.

## Readiness summary

**Operator-reported local administrator acceptance (2026-12-30):** in a fresh
private browser session, anonymous administrator access redirected to sign-in;
fresh synthetic-owner password authentication required TOTP step-up; TOTP
verification then granted administrator access; and the dashboard remained
rendered after a hard refresh. The Security page reportedly showed the verified
global-owner role and MFA. The 19-section navigation was observed/rendered, not
functionally accepted section by section. The owner-session Bookings page
showed an empty state; query health and the cause of that empty state remain
unverified. The operator also reports that an ordinary renter’s direct
`/admin/dashboard` visit was denied or redirected. This is one route check, not
acceptance of every protected API/RPC or admin action. These are operator-
supplied local observations, not hosted acceptance.

**Disposable CI browser acceptance:** run 52434140976 on commit
096618caf274ed3bbc0653ddefbfd48afebfeb7b passed. It confirmed visitor and
ordinary-user denial at /admin/dashboard, owner route access, and responsive
dashboard, bookings, and settings layouts at nine viewport widths. This is
synthetic environment evidence, not hosted acceptance.

| Area                                              | Repository status                                                                                                          | Release boundary                                                                                                                             |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Public property discovery and quote/booking flows | Implemented; disposable tests cover core rules                                                                             | Hosted service, inventory race, and payment acceptance remain separate                                                                       |
| Administrator shell and common operations         | Implemented; browser and route coverage exists in disposable CI                                                            | Owner/staff authorization and managed RPCs remain blocked by hosted acceptance                                                               |
| Renter account surfaces                           | Implemented in part; bookings, payments, profile, wishlist, messaging, updates, and gated unit readiness/service requests exist | Renter history omits free-text status-event notes, formats status timestamps and categorizes upcoming/active stays using property-local dates. Overdue checked-in stays remain Active. Proposal 033 is not hosted-applied; checkout/no-show, financial settlement and hosted authorization remain open. |
| Vendor applications                               | Foundation implemented and locally tested; managed proposal 014 exists                                                     | Hosted schema, owner AAL2 review, and tenant acceptance are pending; marketplace operations remain incomplete                                |
| Pages, blog, categories, publication              | Implemented and disposable browser-tested                                                                                  | Hosted service credential, dedicated durable schema/audit, private uploads, and owner acceptance remain open                                 |
| Property and unit media | E.1–E.3/F.1–F.3 and G.2 accepted in isolated synthetic CI | G.2 acceptance in run 53218157973 covers actual ClamAV, private delivery, guest-service and unit-task/work-order evidence. Vendor documentation, private review evidence, parent-specific housekeeping/equipment/inspection scenarios, CMS video, provider totals, orphan discovery and safe physical video purge remain open. Persistent/hosted gates remain closed. |
| Payments                                          | Quote and provider adapter groundwork exists; admin status is read-only                                                    | Merchant verification, settlement, refunds, deposits, gateway activation, and payouts are not release-ready                                  |
| Email/notifications                               | Proposals 016–021 and disposable PostgreSQL tests cover booking, vendor, support, and unread-message notices, recipient scoping, leased claims, bounded retries, redacted history, optional account preferences, and audited retry for explicit provider rejections | Managed schema is not applied; real delivery remains gated. Provider verification/test mail, sender-domain checks, signed webhooks, broader dead-letter handling, guest-request decisions, and confirmed refund events remain open |
| Platform modules/add-ons                          | Architecture and fail-closed activation contract documented                                                                | No registry UI/RPC; vehicle rental remains deferred and absent from customer routes                                                          |

## Feature inventory

| Capability                                                              | Classification                                      | Evidence and remaining work                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email/password and Google sign-in, reset, protected account routes      | Implemented; awaiting hosted acceptance             | `src/routes/auth.tsx`; hosted Auth configuration and verified owner/AAL2 behavior are not inferred from local tests.                                                                                                                                            |
| Automatic profile provisioning                                          | Implemented; awaiting managed schema acceptance     | Proposal 015 preserves Auth UUID mapping, existing profiles, RLS, and direct-execution denial; disposable PostgreSQL negative and positive tests pass. It is not hosted-applied.                                                                                |
| Global/property authorization and server session checks                 | Implemented; awaiting hosted acceptance             | Proposals 001/002/005/012 and local security tests exist. Owner identity, current AAL2, hosted ACL/RLS, direct RPC denial, and staff revocation are not yet accepted.                                                                                           |
| Admin navigation (19 sections), route guards, operational counts/search | Implemented and disposable-tested                   | The shell is not evidence that each section has complete operational write APIs or owner-hosted authorization.                                                                                                                                                  |
| Property and unit management | Partially implemented; unit image scope passed disposable CI | Admin forms and server operations exist. Proposal 038 adds unit-scoped images, metadata, cover, reuse, replacement and reference-safe detach. Owner-hosted media/storage acceptance, broader bulk operations and complete property lifecycle acceptance remain outstanding. |
| Availability calendar and reservation blocks                            | Implemented; disposable-tested                      | Core unit allocation/exclusion behavior is tested. Moving live reservations and hosted concurrency acceptance remain gated.                                                                                                                                     |
| Pricing, seasonal/event rules, fees, discounts, promotions              | Partially implemented                               | Quote rules and promotion lifecycle have tests; advanced tax/fee policy management, effective-dated settings, and accountant acceptance are incomplete.                                                                                                         |
| Booking creation, holds, decisions and status history                   | Implemented in part; disposable-tested              | Existing booking operations and Proposals 016–018/022–026 cover the tested lifecycle and transactional notices. Proposal 033 synchronizes check-in/out to operational status and checks readiness on check-in. Hosted booking and payment acceptance, no-show/exception completeness, and any unimplemented amendment settlement remain open. |
| Customer management                                                     | Partially implemented                               | Profile/role summaries and selected contact updates exist; full consent history, retention requests, and hosted scope acceptance remain open.                                                                                                                   |
| Admin payments and gateway settings                                     | Partially implemented                               | Gateway readiness and payment ledger are read-only. Credential configuration, activation/deactivation, merchant verification, webhooks and settlement acceptance are missing.                                                                                   |
| Refunds, deposits, commissions and payouts                              | Not implemented as complete financial workflows     | Transport helpers or policy notes do not provide idempotent ledger-backed authorization, provider reconciliation, or payout controls. Live transactions remain disabled.                                                                                        |
| Messaging, assignments, support routing and read state                  | Implemented; disposable-tested                      | Dedicated support-ticket lifecycle, hosted Realtime/RLS acceptance, and full attachment acceptance remain open.                                                                                                                                                 |
| Guest check-in request and staff arrival operations                     | Partially implemented; proposal 022 locally tested  | Structured renter requests, scoped AAL2 review, version conflicts, and no-side-effect approval are tested. The gate stays unset until managed acceptance; checkout/no-show and balance reconciliation remain open.                                            |
| Reviews and moderation                                                  | Partially implemented                               | Eligibility and moderation paths exist; durable moderation/audit and hosted workflow acceptance remain open.                                                                                                                                                    |
| Pages, blog posts/categories, SEO metadata, scheduling, revisions       | Implemented and disposable browser-tested           | Current records use a namespaced `site_settings` contract; dedicated tables, durable audit, uploaded CMS media, and hosted acceptance remain outstanding.                                                                                                       |
| Listing galleries and media library | E.1–E.3, F.1–F.3 and G.2 accepted in isolated synthetic CI | G.2 accepts the named conversation, guest-service and unit-task/work-order private attachment paths in run 53218157973. CMS video, vendor documentation, review evidence, further operational parent/category coverage, provider totals, orphan discovery and safe physical video purge remain open. Persistent/hosted activation remains NO-GO. |
| Email provider settings                                                 | Partially implemented                               | Versioned owner/AAL2 sender/provider/template RPC contract and server-only SMTP/Resend/Postmark adapters are locally tested. Credentials remain hosting-secret-managed. Provider verification UI, test-email flow, domain checks and real delivery acceptance remain open. |
| Durable notifications and delivery logs                                 | Partially implemented                               | Proposals 016–021 define transactional booking, vendor, support, and unread-message outbox events, recipient isolation, event dedupe, worker leases, bounded retry state, redacted history, optional preferences, and audited retry for explicit provider rejections; disposable tests exercise the proposed contracts. No hosted schema application, signed webhooks, broader dead-letter resolution, or refund notification flow exists. |
| Financial reports, tax, receipts and invoices                           | Partially implemented                               | Quote tax calculations, aggregate reports and ledger exports exist. Tax liability/filing, issuer-approved fiscal documents, immutable invoice registry and credit notes remain incomplete.                                                                      |
| Staff/security administration and audit                                 | Partially implemented; hosted authorization pending | Local owner/bootstrap/revocation tests and role audit contracts exist. No accepted hosted owner policy, complete security audit console, or recovery-operational dashboard exists.                                                                              |
| Housekeeping, work orders, assets and guest service requests                | Implemented proposal-only; disposable PostgreSQL tested | Proposals 025–027, 033 and 034 extend one task system with property-scoped assignment/inspection, multi-unit fail-closed readiness, privacy-safe guest history, work-order metadata and controls, scheduling conflict checks, request conversion and retained equipment history. Admin queue, due/overdue and inspection filters, workload, work-order controls and asset operations are hidden behind the advanced managed gate. Renter request history is allowlisted. Hosted proposal, vendor operations, automated preventive-task scheduling, storage-backed attachment access and managed authorization acceptance remain open. |
| Affiliate lifecycle and commissions                                     | Not implemented                                     | Referral calculation primitives do not provide applications, attribution persistence, ledger, reversal, settlements or payouts.                                                                                                                                 |
| Vendor application and review foundation                                | Implemented; awaiting hosted acceptance             | Proposals 010/014, protected applicant/review surfaces, disposable concurrency/tenant/RPC tests exist. Hosted database and owner AAL2 acceptance are pending.                                                                                                   |
| Vendor property/inventory/reservation/finance dashboard                 | Not implemented                                     | Vendor-owned listing CRUD, staff memberships, scoped inventory/pricing, booking actions, earnings, commissions, payout and reporting UI remain.                                                                                                                 |
| Module & Add-ons administration                                         | Architecture only                                   | `docs/MODULAR_PLATFORM_ARCHITECTURE.md` defines server-owned readiness, dependencies, audited activation and fail-closed state; no registry or activation surface is live.                                                                                      |
| Responsive web and native app foundations                               | Implemented in part; CI-tested                      | Web browser and native export/type checks exist. Native renter/vendor/admin feature parity and complete accessibility acceptance remain open.                                                                                                                   |
| Map/list view, sitemap, localization and installable offline PWA        | Not implemented or incomplete                       | Destination search exists; map presentation and the listed discoverability/locale/offline features are not release-ready.                                                                                                                                       |
| Vehicle rental                                                          | Deferred                                            | No operational vehicle schema, route, reservation logic or customer-facing placeholder is authorized.                                                                                                                                                           |

## Milestone B — enterprise property gallery

The property editor retains the existing draft contract and offers a guided
continuation to the saved property's Gallery. The saved-property editor reuses
`property_images`, the existing signed upload-ticket foundation, and the media
asset infrastructure; it does not add a second storage system. Proposal 035
adds the managed database lifecycle contract but remains unapplied outside a
disposable test database.

The editor provides device and camera input, drag/drop, previews, accessible
title/description/caption/category metadata, cover selection, drag and keyboard
ordering, replacement, individual and bulk removal with confirmation, progress,
cancellation and retry. Server processing checks the actual image signature,
decodes and re-encodes with resource limits and strips source metadata. Finalized
bytes and metadata are verified against storage. Upload finalization, audited
gallery RPCs, publication synchronization and cleanup are property-scoped and
fail closed unless their separate server configuration is present. Public
serving uses the existing publication check; draft previews are staff scoped.

Disposable PostgreSQL acceptance covers RLS policy reconciliation, direct-DML
denial, AAL2 and property scope, concurrent/stale changes, upload claim and
replay behavior, cover/order, replacement, reference-safe deletion, and
publication state. CI browser acceptance uses synthetic images and verifies
actual stored bytes, metadata, refresh persistence, invalid-file rejection and
public listing display. No persistent preview upload or hosted storage setting
was changed.

| Scope | Evidence-backed status | Remaining gate |
| --- | --- | --- |
| Draft continuation and property gallery | Implemented for the existing saved-property model | Hosted owner authorization and the proposal 035 managed-schema review remain pending |
| Private image upload lifecycle | Isolated synthetic flow exercises storage bytes, server re-encoding, finalization, replacement and cleanup | Accept a private bucket and exact policies, separately scoped production credential and environment config before enabling any persistent environment |
| External media | F.1 import accepted; provider references and first-party player accepted in isolated synthetic CI | Remote imports create validated canonical assets through Proposal 042's isolated queue; external references are not called imports. YouTube/Vimeo use strict IDs and click-to-load frames. Proposal 043's player is limited to published, active property/unit videos with verified watermarked derivatives. Persistent activation remains gated; CMS video is unavailable |
| Unit and centralized media | Image library and E.1–E.3/F.1–F.3/G.2 accepted in isolated synthetic CI | Existing unit operations and the shared private attachment catalog are reused. Proposal 045's guest-request and unit-task/work-order evidence passed actual scanner/browser and exact-head CI in run 53218157973. Persistent/hosted activation remains gated |
| Video inspection, derivatives and E.3 playback | E.2/E.3 accepted in isolated synthetic CI | Real inspection/transcoding, WebM/JPEG derivatives, hashes, worker lease/retry/cleanup and private access passed. E.3 watermark verification, captions, publication, atomic replacement, responsive playback, range seeking and unpublish revocation passed run `53075773997`. Apple-device compatibility and physical purge remain unverified/unavailable; persistent/hosted activation remains blocked. |
| Restricted operational attachments | G.2 accepted for named synthetic contexts; activation disabled | Guest-service and unit-task/work-order scope, AAL2/property/assignment access, requester/staff visibility, ClamAV inspection and audit passed run 53218157973. Additional housekeeping/equipment/inspection parent scenarios, support and vendor evidence, persistent storage and hosted activation remain gated or unaccepted |

Keep `PROPERTY_UPLOADS_ENABLED`, `PROPERTY_GALLERY_MANAGED_RPC_READY`, and
all hosted readiness flags unchanged. No bucket creation, hosted SQL, production
activation, or live-provider delivery is included in Milestone B.

## Administrator route inventory

The 19 routes below are the current src/lib/admin.ts navigation sections.
Statuses describe the checked-in implementation and local evidence, not
production readiness.

| Administrator route | Classification | Current boundary |
| --- | --- | --- |
| Dashboard | Implemented; operator UI acceptance recorded | Synthetic owner dashboard rendered after interactive MFA; hosted identity and metrics acceptance remain separate. |
| Properties | Property gallery implemented for isolated synthetic use; hosted activation blocked | Property drafts preserve their existing save contract and link to the saved Gallery. The gallery manages private image upload/re-encoding, metadata, cover, order, replacement, reference-safe removal, cleanup and public rendering in disposable synthetic tests. Proposal 035, hosted storage policies/credentials, and tenant/owner hosted acceptance remain outstanding. |
| Units | Partially implemented; advanced operations proposal locally tested | `/admin/units` and `/admin/bookings` include property-scoped task/request queues. Proposals 025–027, 033 and 034 add checkout turnover, assignment/inspection, six readiness states, sanitized renter history, work-order priority/severity, property-local scheduling, audited cancel/reopen, request conversion, retained equipment history, overdue/inspection filters and workload views. Proposals remain unapplied; lifecycle and advanced gates stay closed pending managed acceptance. Object storage and vendor operations remain gated. |
| Bookings | Partially implemented; operations foundation locally tested | Existing reservation transitions remain in place; checkout synchronizes readiness and creates turnover work under the proposed contracts. No-show and exception behavior has disposable SQL coverage. Full amendments/settlement, security-deposit accounting, hosted concurrency and readiness acceptance remain open. |
| Availability calendar | Implemented; awaiting hosted backend acceptance | Core availability and block behavior has disposable tests; hosted concurrency and full operations remain unverified. |
| Customers | Partially implemented | Scoped customer summaries and selected edits exist; consent, retention, and complete case management are incomplete. |
| Payments | Partially implemented | Read-only payment and ledger summaries exist; gateway administration and confirmed settlement operations are disabled. |
| Refunds | Partially implemented; external provider acceptance blocked | Review and reconciliation foundations are tested; live refund execution remains disabled. |
| Pricing | Partially implemented | Quote and effective-date rule foundations exist; complete tax, fee, and accounting controls remain open. |
| Promotions | Implemented; awaiting business acceptance | Promotion lifecycle and validation have disposable tests; live campaign accounting is not accepted. |
| Messages | Implemented; awaiting hosted Realtime acceptance | Membership, support routing, and browser flows have local/disposable coverage; hosted Realtime and attachment access remain open. |
| Reviews | Partially implemented | Eligibility and moderation foundations exist; complete durable moderation and audit workflow remain open. |
| Notifications | Implemented; delivery blocked | Outbox, deduplication, and retry contracts are tested; provider delivery, signed webhook, and broader dead-letter controls remain disabled. |
| Staff | Partially implemented; hosted authorization blocked | Role and revocation contracts exist; managed owner/MFA/RLS acceptance remains required. |
| Reports | Partially implemented | Aggregate reports and exports exist; full financial, tax, and operational reporting is incomplete. |
| Settings | Partially implemented; external integrations blocked | Local settings exist; provider verification and real email/payment activation remain disabled. |
| Website content | Partially implemented; durable media backend blocked | Pages, posts, categories, scheduling, and revisions exist; durable schema, private uploads, and hosted acceptance remain open. |
| Security | Partially implemented; hosted acceptance blocked | Fail-closed controls and security surfaces exist; hosted owner/staff and policy acceptance remain outstanding. |
| Audit logs | Partially implemented | Role-change audit contracts exist; complete administrator-wide immutable audit coverage and operational console remain open. |

The separate owner/admin vendor-application review route is implemented behind
MANAGED_VENDOR_APPLICATION_RPC_READY; marketplace activation remains blocked.
No route in this inventory authorizes live email, payments, refunds, or payouts.

## Managed schema workflow options

1. **Resume the existing Lovable workflow (recommended for this repository).**
   The connected workspace is Free and the project currently reports
   `needs_attention` / `out_of_credits`. The Free plan lists five daily build
   credits capped at 30 per month; normal daily credits resume at the next
   monthly reset. Cost is $0 if the existing Free allowance is sufficient.
   Prerequisites are restored workspace credit availability, owner access, and
   review of proposal 015 in Lovable. This keeps the database workflow within
   repository governance. It does not itself authorize execution on staging or
   the quarantined recovery project.
2. **Supabase CLI migration workflow.** The CLI is free and supports
   local-first migrations plus explicit `--remote=<project-ref>` targeting.
   The repo currently directs managed database changes through Lovable and has
   no approved Supabase migration directory, so this option first requires an
   explicit governance/workflow decision and a reviewed migration package.
   It requires owner-controlled Supabase project access, an approved CLI and
   private database/platform credentials. A mistaken remote target can mutate
   the wrong project; every command must pin and verify the reference. A
   `--dry-run` helps review pending files but does not replace approval or
   independent hosted acceptance. No CLI migration was run.
3. **New hosted disposable Supabase project.** Free currently permits two
   active projects per owner/admin account. Staging and the recovery project
   appear to consume those slots, so a third active Free project is not
   available unless an existing project is paused (not proposed). Paid
   additional-project pricing starts around $10/month; a Pro organization has
   a separate plan cost and usage charges. No subscription or resource was
   purchased or created. Reusing the quarantined recovery project would
   contaminate P0 evidence, so it is not recommended as a disposable test
   target without a separate reclassification and approval.

The existing local PostgreSQL 17.6 harness is available at no hosted-resource
cost and already tests the profile proposal. It cannot prove Supabase Auth,
Vault, Realtime, or provider behavior. A local full Supabase stack uses Docker;
it was not started because Docker/image/storage changes remain outside the
current authorization.

## Notification implementation boundary

Managed proposals 016–021 and the disposable integration harness cover payment
confirmation, reservation amendment/cancellation/confirmation, check-in/out,
due reminders, review invitations, vendor application events, support status
updates, and unread messages. Proposal 020 enables optional opt-outs for review
invitations and unread-message emails while core booking and support notices
remain enabled. Proposal-only code is not hosted delivery.
Proposal 021 adds at most three owner/AAL2 retry cycles for an explicit provider
rejection with no message ID. Ambiguous transport failures remain non-replayable.
Provider credentials remain server-side hosting secrets; there is no provider
test-send, DNS/domain verification, or signed webhook. Broader dead-letter
resolution remains incomplete. Refund notices remain blocked on an authorized
refund lifecycle and event contract. Do not expose a live send action or claim
delivery before those gates pass.

## Release decisions

- **Local development:** GO for synthetic implementation and disposable tests.
- **Recovery project data import:** NO-GO pending provider-supported Auth/import guidance that avoids trigger suppression and prohibited encryption-key transfer.
- **Hosted administrator authorization:** NO-GO pending verified owner identity, fresh AAL2 and the full positive/negative hosted authorization suite.
- **Vendor marketplace activation:** NO-GO; keep `MANAGED_VENDOR_APPLICATION_RPC_READY` unset.
- **Live email/payment/payout:** NO-GO pending provider configuration and acceptance.
- **Production and vehicle rental:** NO-GO / deferred.
