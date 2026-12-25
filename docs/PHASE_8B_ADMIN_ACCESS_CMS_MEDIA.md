# Phase 8B — administrator access, CMS and media readiness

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
| Image input                | Authorized CMS editors can enter HTTPS image URLs. Existing property media paths separately expose media metadata.                                                                                                                                          | CMS device upload, private media library, URL import/download, image processing/cropping, upload progress and deletion are not available. Property upload remains gated on verified private storage policies. |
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
- This was an environment-only launcher check. The currently running server was left untouched; a controlled shutdown and restart using the new file is still pending.

### Administrative shell

The public site header/footer are hidden only on `/admin`. Admin routes now occupy the available viewport, with a persistent collapsible desktop navigation rail and an accessible mobile drawer. Navigation remains derived from `visibleNavigation(role)`. The header exposes breadcrumbs, a public-site link, environment label, authorized message/notification links, owner/admin record search, quick access links, profile/security navigation and sign-out. No new privileged action was added.

### Current evidence and remaining blocks

| Area | Status | Evidence or remaining condition |
| --- | --- | --- |
| Operator owner access | **COMPLETED AND VERIFIED — local operator acceptance only** | Operator report and screenshot show the existing owner workspace. Hosted identity, role binding and AAL2 were not independently inspected. |
| Local Supabase configuration | **COMPLETED AND VERIFIED — configuration preflight** | Fresh PowerShell `Start-Dev.ps1 -EnvironmentOnly` loaded the ignored config and confirmed project ID/host and publishable-key equality. It did not perform an Auth or database query. |
| Controlled restart | **IMPLEMENTED — VERIFICATION PENDING** | The launcher can reuse `.env.local`; no server stop/restart was performed to protect the active operator session. |
| Admin shell | **IMPLEMENTED — VERIFICATION PENDING** | Responsive assertions were updated in the browser acceptance suite; exact-head browser CI is pending. |
| Property editor and private media | **PARTIALLY IMPLEMENTED** | Existing property fields remain. Upload, private bucket policies, processing and the integrated creation/editing media workflow remain gated by verified managed storage policies. |
| CMS pages and blog | **PARTIALLY IMPLEMENTED** | Existing typed blocks, pages, posts, categories, galleries by URL and revisions remain. Homepage/navigation management, templates, previews and private media are incomplete. |
| Video and multimedia pipeline | **NOT IMPLEMENTED** | No approved private storage/processing design, media permissions, watermark derivative, scanning or delivery service has been configured. |
| Marketplace and affiliates | **NOT IMPLEMENTED** | Vendor isolation, approval, commission ledgers and settlement require an accepted managed authorization/data contract. |
| Hosted settings and payments | **BLOCKED BY EXTERNAL CONFIGURATION** | No hosted role changes, migrations, storage provisioning, live payment activation or production deployment were performed. |

No database records or hosted settings were changed in this checkpoint.

## Latest verification

- Code commit `5fa14570d9ca69daa96f29ed4dd291f9b3467796` passed exact-head GitHub Actions run [51775026047](https://github.com/geezlesocial/urban-staycation/actions/runs/51775026047): secret scan, dependency audit, TypeScript, ESLint, unit/routing/authorization (182 tests), disposable PostgreSQL, production build, Android/iOS exports and native checks, and isolated browser acceptance.
- Browser tests used synthetic identities and disposable Supabase/PostgreSQL. They verified the customer-facing MFA-first admin denial message, synthetic staff MFA flow, CMS editing/public rendering, and responsive scenarios. This does not verify `geezlesocial@gmail.com`, the operator’s browser session, Frankfurt hosted settings, or production.
- Local workspace verification on this branch: lint passed with zero warnings/errors, TypeScript passed, and unit/routing tests passed (28 files, 182 tests). Production build passed with the approved `.env.local` binding and Stripe explicitly disabled. The launcher environment-only check passed in a fresh PowerShell process. These checks validate local configuration structure and compilation; they do not prove a live authenticated database transaction.
