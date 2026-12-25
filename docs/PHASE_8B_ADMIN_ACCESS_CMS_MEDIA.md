# Phase 8B — administrator access, CMS and media readiness

## Operator classification update and Phase 8B.2A - 2026-12-26

The project owner explicitly confirmed Supabase project `rxxghbklppwbvnirzfzr` (**My Urban Staycation Staging**) is intended exclusively for development and staging, with no live customers or live payment processing. The repository has a manually gated staging deployment workflow and no GitHub deployments; the actual production website binding, Cloudflare account state, Lovable-hosted secret values, and external payment webhook registrations remain unverified. No hosted CMS credential was available in this engineering process, and the existing guarded DPAPI setup remains the only permitted local path.

The property gallery has a staff-authorized multi-file device picker with local previews, required alt text, bounded batches, per-file queued/uploading/saved/failed status, removal, retry, and sequential uploads. Each upload now uses a one-use signed Storage URL for direct browser-to-Storage transfer. XHR reports per-file byte progress, the batch reports aggregate progress, and an in-flight transfer can be cancelled. After upload, the server checks the stored object size and binary signature before saving caller-authorized metadata. JPEG, PNG, and WebP remain limited to 5 MB. Uploads stay gated on `PROPERTY_UPLOADS_ENABLED=true` and a server-only service credential; the service-role key never reaches the browser.

The disposable browser harness provisions or validates a private `property-images` bucket only in its freshly started local Supabase instance. First exact-head run [51853984975](https://github.com/geezlesocial/urban-staycation/actions/runs/51853984975) exposed that the new confirmation flow treated an empty `maybeSingle()` result as a missing-record error. The code now accepts an empty result for a first upload while continuing to reject actual database errors. Exact-head run [51855356962](https://github.com/geezlesocial/urban-staycation/actions/runs/51855356962) passed on `d8e7676bd76fe283986d25226ab7077c3f40c315`, including isolated browser acceptance of two device-selected images, authenticated signed direct upload, private object bytes, metadata persistence, refresh persistence, and rejection of a disguised executable. The same run passed the 19-section admin route checks at 390px and 1440px, responsive checks, messaging and RLS isolation, disposable PostgreSQL, 191 tests, lint, TypeScript, production build, native checks, secret scanning, dependency audit and Windows DPAPI validation. This is disposable local Supabase CI evidence, not hosted staging Storage acceptance. Shared media library, resumable uploads, per-unit media, CMS/appearance device uploads, image processing and video handling remain incomplete.

Supabase's official documentation, checked 2026-12-26, lists a Free-plan global upload ceiling of 50 MB and 1 GB of object storage; bucket limits must be at or below the global cap. Its TUS documentation recommends resumable uploads for files above 6 MB, unstable networks, and real progress reporting. These are plan-level limits only; the Frankfurt project's currently configured global limit, bucket limits, usage, and lifecycle settings have not been inspected. The current property path intentionally keeps a 5 MB image ceiling. Video work needs resumable uploads and a separately verified storage/processing budget. Sources: [upload limits](https://supabase.com/docs/guides/storage/uploads/file-limits), [storage pricing](https://supabase.com/docs/guides/storage/pricing), [resumable uploads](https://supabase.com/docs/guides/storage/uploads/resumable-uploads).

## Administrator redirect diagnosis

The protected `/admin` route calls the server-side `getStaff()` guard. That guard admits an account only after the current server environment, verified Auth identity, confirmed email, required TOTP/AAL2 assurance, global staff role, and managed `is_staff`/`has_role` checks pass. A normal customer signup does not create a staff role. Before this phase, every failed gate redirected to `/account/profile` without saying which gate failed.

The redirect now carries a non-sensitive diagnostic flag. The authenticated profile calls a read-only server function and shows one of these outcomes: environment not ready, identity not verified, email confirmation required, authenticator required, MFA step-up required, role not assigned, role check unavailable, or authorized. Identity, email, and MFA checks intentionally run before the database role lookup. An `authenticator_required` result therefore means the role has not yet been checked; it does not prove that the account has or lacks an admin role. The existing authorization gate remains fail-closed. The status endpoint returns no role grant and changes no data. A customer cannot promote themselves through this flow.

This is an application-level diagnosis, not a hosted identity check. No hosted Auth user, role, MFA state, owner count, or database policy was inspected or changed in this phase. The intended owner must still use the approved audited bootstrap/role process after the managed authorization contract and the exact account identity are verified. A status of `role_not_assigned` means the account needs that separately authorized role workflow; it does not authorize an operator to grant a role based on an email string alone.

## Existing CMS and media capabilities

| Capability                 | Current repository implementation                                                                                                                                                                                                                           | Remaining acceptance or blocker                                                                                                                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Administrative workspace  | The existing 19 routes retain their role guards. This checkpoint adds a full-height collapsible desktop rail, role-filtered mobile drawer, dedicated admin top bar, breadcrumbs, global search, messages/notification shortcuts, environment status, account actions and a safe public-site link. | Browser interaction for the redesigned shell is queued for the exact-head CI run. The shell does not add new permissions or backend operations. |
| Admin integration          | Existing `content` section creates and edits pages, blog categories and posts; schedules, archives, restores by save, keeps up to 30 revisions and checks stale versions.                                                                                   | Hosted owner write/read acceptance remains unverified. The settings-store JSON record is a starter store, not a high-volume CMS schema.                                                                       |
| Public pages and blog      | Published page and post routes read server-side CMS records. Text, summary, SEO fields, featured image URL, image gallery URL/alt pairs, and typed heading, paragraph, callout, image and validated link blocks are implemented. | Isolated browser acceptance passed on the code commit listed below. Homepage sections, navigation and footer remain hardcoded. Reusable templates, approval workflow and preview are incomplete. |
| Image input                | Authorized CMS editors can enter HTTPS image URLs. The property gallery supports private signed direct upload, byte progress, batch progress, cancellation and server-side signature/size verification. | CMS device upload, shared private media library, URL import/download, image processing/cropping and authorized object deletion are not available. Hosted property bucket and access acceptance remains pending. |
| Video/audio/documents      | No complete CMS video, audio or document pipeline.                                                                                                                                                                                                          | No transcoding workers, codec validation, HLS/DASH delivery, permanent watermark derivative, external embed policy, document scanning, signed downloads or CDN have been verified or provisioned.             |
| Marketplace and affiliates | No operational vendor or affiliate lifecycle/commission settlement workflow.                                                                                                                                                                                | Managed tenant isolation, application review, scoped access, booking attribution, accounting ledger, settlement and notifications are required.                                                               |
| Settings and appearance    | Existing admin settings cover supported application controls; payment processing remains sandbox/restricted.                                                                                                                                                | A full appearance designer, theme token editor, navigation manager and provider activation flow are not complete.                                                                                             |

## Safe implementation sequence

1. Complete owner authentication and audited global role activation against a classified, approved environment. Verify the signed-in identity, confirmed email, enrolled TOTP and AAL2 session. Keep owner bootstrap unavailable if the managed SQL contract is absent or unverified.
2. Complete acceptance for the typed safe blocks, then extend CMS-driven homepage sections, navigation, revisions/preview and appearance settings with explicit schemas and escaping rules.
3. Obtain an approved private storage bucket and managed authorization policies before enabling upload. Then implement a shared media record and lifecycle for property and CMS images with MIME/size checks, private access, expiring URLs, retry, and reference-safe deletion.
4. Select and validate a video processing/storage design only after capacity, costs, retention, legal rights, watermark requirements and provider credentials are approved. Keep original and derived assets private until processing passes.
5. Implement vendor onboarding and affiliate operations only after tenant-scoped database authorization, audit records, commission rules and settlement accounting are accepted.

No migration, bucket, paid service, provider credential, hosted user role, live payment or production setting was changed for this phase. Synthetic CI is not owner-hosted or production acceptance.

## Phase 8B.1 checkpoint

### Administrator access

The operator reports a successful local login to the existing owner account and a visible `STAFF DESK · OWNER` interface, including the property workspace. This is accepted as operator-reported local access for the demonstrated session. It does not establish the account's current hosted role row, email confirmation state, AAL2 assurance, all backend policies, or production authorization. No owner was created or promoted by this change.

### Local environment recovery

- The existing local app at `127.0.0.1:8081` returned the expected My Urban Staycation homepage and a client module bound to the operator-approved project. The browser publishable key was read from that public client module without printing it and saved only in ignored `.env.local`; the matching server/browser key values and exact approved host/project IDs passed the launcher's environment-only check in a fresh PowerShell process.
- The old `.env` file in the branch referenced another project. It is now removed from version control and ignored; the local file remains on disk. `.env.local.example` and `docs/LOCAL_DEVELOPMENT_CONFIGURATION.md` document the approved binding and safe payment defaults.
- `Start-Dev.ps1` now reads `.env.local`, validates server and browser project IDs, URL host, HTTPS origin, key equality and key role, and clears Stripe credentials from the child process whenever sandbox mode is off. No live payment credentials were added.
- The environment-only check did not stop the operator's existing 8081 server. A controlled launcher-owned startup, Ctrl+C shutdown, cleanup and restart was subsequently verified twice on port 8082; the 8081 server was left untouched. The Bun/Vite child reported exit code 1 on Ctrl+C, and the launcher propagated that child status while confirming its owned process was gone and the port was free.

### Administrative shell

The public site header/footer are hidden only on `/admin`. Admin routes now occupy the available viewport, with a persistent collapsible desktop navigation rail and an accessible mobile drawer. Navigation remains derived from `visibleNavigation(role)`. The header exposes breadcrumbs, a public-site link, environment label, authorized message/notification links, owner/admin record search, quick access links, profile/security navigation and sign-out. No new privileged action was added.

### Current evidence and remaining blocks

| Area | Status | Evidence or remaining condition |
| --- | --- | --- |
| Operator owner access | **COMPLETED AND VERIFIED — local operator acceptance only** | Operator report and screenshot show the existing owner workspace. Hosted identity, role binding and AAL2 were not independently inspected. |
| Local Supabase configuration | **COMPLETED AND VERIFIED — configuration preflight** | Fresh PowerShell `Start-Dev.ps1 -EnvironmentOnly` loaded the ignored config and confirmed project ID/host and publishable-key equality. It did not perform an Auth or database query. |
| Controlled restart | **COMPLETED AND VERIFIED — isolated local launcher process** | Port 8082 completed two controlled start/shutdown/restart cycles and was released. The operator's 8081 process was left untouched. Ctrl+C propagated child exit code 1. |
| Admin shell | **COMPLETED AND VERIFIED — implementation + synthetic CI** | The shell change passed exact-head workflow run 51786213935, including isolated browser acceptance. Operator screenshot acceptance predates this shell change. |
| Property editor and private media | **PARTIALLY IMPLEMENTED** | Property details, units, URL media, cover selection and gallery sort fields exist. Private file upload is disabled unless storage configuration is verified. New-property media is attached after the draft record exists; per-unit galleries, private media library, image optimization and processing are incomplete. |
| CMS pages and blog | **PARTIALLY IMPLEMENTED** | Existing typed blocks, pages, posts, categories, galleries by URL and revisions remain. Homepage/navigation management, templates, previews and private media are incomplete. |
| Video and multimedia pipeline | **NOT IMPLEMENTED** | No approved private storage/processing design, media permissions, watermark derivative, scanning or delivery service has been configured. |
| Marketplace and affiliates | **NOT IMPLEMENTED** | Vendor isolation, approval, commission ledgers and settlement require an accepted managed authorization/data contract. |
| Hosted settings and payments | **BLOCKED BY EXTERNAL CONFIGURATION** | No hosted role changes, migrations, storage provisioning, live payment activation or production deployment were performed. |

No database records or hosted settings were changed in this checkpoint.

## Latest verification

- Code commit `5fa14570d9ca69daa96f29ed4dd291f9b3467796` passed exact-head GitHub Actions run [51775026047](https://github.com/geezlesocial/urban-staycation/actions/runs/51775026047): secret scan, dependency audit, TypeScript, ESLint, unit/routing/authorization (182 tests), disposable PostgreSQL, production build, Android/iOS exports and native checks, and isolated browser acceptance.
- Browser tests used synthetic identities and disposable Supabase/PostgreSQL. They verified the customer-facing MFA-first admin denial message, synthetic staff MFA flow, CMS editing/public rendering, and responsive scenarios. This does not verify `geezlesocial@gmail.com`, the operator’s browser session, Frankfurt hosted settings, or production.
- Local workspace verification on this branch: lint passed with zero warnings/errors, TypeScript passed, and unit/routing tests passed (28 files, 182 tests). Production build passed with the approved `.env.local` binding and Stripe explicitly disabled. The launcher environment-only check passed in a fresh PowerShell process. These checks validate local configuration structure and compilation; they do not prove a live authenticated database transaction.

## Phase 8B.2 checkpoint — CMS read-failure handling

### Operator acceptance and prior exact-head CI

- The operator reports that the existing `geezlesocial@gmail.com` owner account opened the local administrator workspace, displayed `STAFF DESK · OWNER`, and could reach the property management interface at `http://127.0.0.1:8081/`. This is accepted as successful operator acceptance of that demonstrated local workflow. It does not independently establish hosted identity, role-table binding, MFA/AAL2, or production authorization.
- No owner account or role was recreated, promoted, or changed.
- The previous admin-shell head `a4c578464dc217e6058dae013ba16d42e020fa51` passed exact-head GitHub Actions run [51786213935](https://github.com/geezlesocial/urban-staycation/actions/runs/51786213935), including isolated browser acceptance. This result applies to that head; the CMS reliability changes in Phase 8B.2 require their own exact-head run.
- The operator's approved Frankfurt project remains the configured project. No hosted schema, storage, role, payment, or production setting changed.

### CMS reliability change

Public page and blog reads now fail visibly when the CMS settings store is unconfigured or a database read fails. They no longer turn an infrastructure error into an empty story list or a misleading “not found” page. The public error panel offers a retry and does not reveal database/provider details. The administrator CMS now distinguishes missing server configuration from a failed content query and says that no content was changed.

Automated regression coverage confirms that an unconfigured content store rejects list and slug reads rather than reporting an empty site. It does not simulate a hosted database outage or authorize a hosted write.

### Phase 8B.2 verification

- `bun run lint`: passed, zero errors and warnings.
- `bunx tsc --noEmit`: passed.
- `bun run test`: passed, 29 files and 183 tests.
- `bun run build`: passed with payment processing explicitly disabled in the build process. The first invocation correctly failed closed on a rejected inherited Stripe setting; no credential value was printed or added to the repository.
- `git diff --check`: passed.
- Exact-head GitHub Actions run [51789081598](https://github.com/geezlesocial/urban-staycation/actions/runs/51789081598) passed on `2dc70e51b64ab75359bc349f992380c6d4b1d79c`, including isolated browser acceptance, disposable PostgreSQL integration, unit/routing/authorization checks, lint, TypeScript, production build, secret scan, dependency audit and native checks.
- Phase 8B.2 local smoke check: `/` returned HTTP 200 with the homepage marker. `/blog` and a page route returned HTTP 500 with the explicit CMS-unavailable error panel rendered. Phase 8B.3 below records the confirmed local credential/RLS cause and corrects these public error responses to HTTP 503. Authenticated hosted reads remain unverified.

## Phase 8B.3 checkpoint — CMS backend diagnosis and truthful HTTP status

### Root cause and safe boundary

- The local trusted server environment has no `SUPABASE_SERVICE_ROLE_KEY` (or Supabase server secret equivalent). `.env.local` has the public project binding and publishable key only. The client key must not read private `site_settings` CMS records.
- A read-only request to the approved project’s `site_settings` endpoint using the publishable key returned HTTP 401 / `42501 permission denied for table site_settings`. No row contents were requested. This confirms the existing RLS/grant boundary is doing its job. No anonymous policy or grant was changed.
- The Supabase dashboard displayed the project’s `main` branch with a production badge. Until the operator confirms the project classification, a server-only credential must not be configured locally. The public CMS is therefore genuinely unavailable in this workspace; a successful empty blog or missing-page response cannot be claimed.
- Historical checkpoint note: the original launcher stored an encrypted envelope but did not validate key type before claiming success. The current implementation validates modern secret/legacy service-role formats, checks a DPAPI round trip, writes atomically under `%LOCALAPPDATA%` with a restricted ACL, and reports sanitized failure categories. Ordinary startup leaves the privileged key unloaded. Use is gated by `-UseCmsCredentialForStaging` and `URBAN_ENV=staging`; this repository's local configuration does not currently declare that environment, and no remote authentication was tested.

### Corrected public error behavior

The server function returns a typed unavailable result, and the route renders the accessible retry panel. The SSR response wrapper upgrades only marked unavailable `/blog`, `/blog/*`, and `/pages/*` HTML to HTTP 503 with `Cache-Control: no-store`. It leaves successful empty content, unrelated routes and not-found behavior alone. This prevents an unavailable backend from being reported as HTTP 200 or a false empty state.

### Local runtime evidence (port 8083, isolated from the operator session)

- `/`: HTTP 200.
- `/blog`: HTTP 503; HTML includes the temporary-unavailability message and retry control; `Cache-Control: no-store`.
- `/pages/phase-8b-probe`: HTTP 503 for the same unavailable backend; this is not a not-found result because the CMS cannot establish whether that page exists.
- `Start-Dev.ps1 -EnvironmentOnly`: passed project binding validation for the configured Frankfurt project; it explicitly reported the CMS server credential is not configured. Port 8081 was left untouched.
- Hosted published-content reads, actual empty-state behavior, article/page persistence, and authenticated admin content writes remain blocked pending a classified non-production target and approved server-only credential. No hosted schema, role, storage, payment, or production setting changed.
- Final local verification: `bun run lint` passed with zero warnings/errors; `bunx tsc --noEmit` passed; `bun run test` passed with 29 files and 185 tests; `bun run build` passed with Stripe values blanked and live processing disabled in that build process; `git diff --check` passed. GitHub exact-head CI is pending publication of this checkpoint.

### Scope still incomplete

This checkpoint does not implement a media library, direct CMS upload, an asynchronous video processor, permanent watermarking, an appearance editor, reusable page templates, or complete property/unit galleries. Those need accepted private-storage policies and processing infrastructure. Existing URL-based CMS galleries and property media paths remain as previously documented; they are not equivalent to the full Phase 8B.2–8B.6 specification.

Property uploads remain gated on verified private storage configuration. Property captions, protected media library, image re-encoding/optimization, video processing and CMS device uploads remain incomplete. Marketplace onboarding, scoped ownership, commissions, payout accounting and affiliate settlement remain blocked on an accepted managed schema and authorization contract. Local owner acceptance is not hosted staging or production acceptance.

## P0 local credential and launcher follow-up

The launcher credential path was hardened after the historical CMS failure above. Modern `sb_secret_` and legacy service-role JWT formats are checked; publishable keys, `sbp_` personal access tokens, anonymous JWTs, other roles, whitespace and malformed values are rejected. The encrypted envelope is DPAPI round-trip checked and atomically persisted under LocalAppData with a verified current-user/SYSTEM-only ACL. Project and host binding failures have separate sanitized categories. A failed replacement preserves the old envelope. The old project-local encrypted envelope remains a read-only compatibility fallback.

The launcher now clears inherited server secrets and rejects privileged Supabase keys in `.env.local`. It derives a blank expected host from the configured project ID. Credential configuration and loading both require an explicit `URBAN_ENV=staging` assertion. The current local configuration has no such assertion, and the dashboard's `PRODUCTION` badge remains unresolved, so no privileged key was loaded and no remote authentication was attempted. This keeps the CMS's truthful unavailable status in effect.

Verification on Windows PowerShell 5.1 used synthetic values only: 19 credential checks passed, including a separate PowerShell process DPAPI load, storage ACL validation, project/host mismatch rejection and preservation of the prior encrypted envelope after an invalid replacement. Environment-only preflight passed. Three launcher start/stop cycles on isolated port 8083 each returned the homepage with HTTP 200 and released the port. With no privileged credential, `/blog` returned HTTP 503 with `Cache-Control: no-store`. The existing operator homepage at port 8082 returned HTTP 200.

TypeScript validation passed. Vitest passed 185 tests in 29 files. ESLint passed with no reported warnings or errors on retry. The production build passed after blanking inherited Stripe variables for that build process. Exact-head run [51827709095](https://github.com/geezlesocial/urban-staycation/actions/runs/51827709095) passed on the credential-hardening commit after a same-SHA retry; its initial browser attempt intermittently failed to render a staff reply despite database persistence and a Realtime INSERT. Follow-up run [51831451522](https://github.com/geezlesocial/urban-staycation/actions/runs/51831451522) reproduced the desktop failure after a foreground/resume refresh was added. Diagnostics showed the customer subject row remained but the selected message log disappeared. Commit `1266ffa9934a3119d299fc432a2ab04296586c7a` retains the customer-selected conversation through transient inbox-list omissions and relies on server-side membership checks for history and send access; successful sends also retain selection while the list catches up. Exact-head CI [run 51833502240](https://github.com/geezlesocial/urban-staycation/actions/runs/51833502240) passed all checks, including both 390px and 1440px two-client messaging suites, after this fix. Hosted CMS acceptance remains blocked by environment classification and managed database policy.
