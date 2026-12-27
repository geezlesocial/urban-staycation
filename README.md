# Urban Staycation

For current implementation status and release gates see the [Phase 7A status](docs/PHASE_7A_STATUS.md), [modular platform architecture](docs/MODULAR_PLATFORM_ARCHITECTURE.md), [advanced feature rollout](docs/ADVANCED_FEATURES.md), [currency conversion](docs/CURRENCY_CONVERSION.md), [business owner staging setup](docs/BUSINESS_OWNER_SETUP.md), [administrative acceptance matrix](docs/FEATURE_STATUS.md), [Phase 6 acceptance](docs/PHASE_6_ACCEPTANCE.md) and [release readiness](docs/RELEASE_READINESS.md). The original product brief below describes the intended scope.

Build My Urban Staycation, a full-stack premium direct-booking accommodation platform with future multi-host ownership. Start implementation now; complete working features end-to-end, no decorative buttons, browser-only records, fake transactions, claims, reviews or agent presence. Use Lovable TypeScript React Tailwind shadcn stack, managed PostgreSQL, migrations, Auth, RLS, Realtime, private storage, server functions, jobs & outbox. Use free resources only, no paid provisioning, live payments or public deployment until verified. Keep a feature checklist, run tests and report evidence and blockers. Continue independent tasks without secrets.
Design original mobile-first editorial hospitality brand. Custom skyline/window monogram, wordmark and icons. Ivory #FAF9F6, navy #102A43, teal #087F78, champagne #C8A66A accents. Playfair Display and Manrope. Clean sticky nav over a wide cinematic licensed luxury condo photo at dusk, warm living room and skyline. “Discover Your Perfect Urban Escape” and “Your City Escape, Your Perfect Stay.” Prominent white destination autocomplete, date range, guest (adults/children/infants) and unit search, teal Search. Spacious photo-led featured listings, category/destination collections, special offers, verified reviews, why stay, how it works, searchable FAQ, consent newsletter, footer. Manage announcements and all content. Responsive drawer and mobile Explore/Wishlist/Bookings/Messages/Profile tabs. WCAG 2.2 AA keyboard, reduced motion, error/loading/empty states. Seed 12+ diverse properties with distinct images, unit availability, prices, promotions, reservations, users, support and tasks ONLY in labeled isolated dev/staging; PHP & Asia/Manila for examples only. Production empty until configured.
Build real search with shareable URLs, dates/availability, bounds, prices, beds, capacity, amenities, accessibility, cancellation, type, ratings, discounts, sorting, saved/recent, pagination, map/grid/list, suggestions. Detail gallery swipe/zoom, tours, approximate map, policies, amenities, beds, reviews, similar, save/share/report/message. Sticky reservation panel/mobile bar with live itemized totals.
Implement server quotes in minor units, nights property-local [arrival,departure), capacity, lead/min/max/turnover blocks, weekend/season/occupancy, weekly/monthly, event pricing, add-ons, fees, taxes, deposits, limited atomic coupons, snapshot. Guest & account checkout, instant and request-to-book, multi-unit holds configurable 15min expiry and cleanup, DB exclusion constraint on active unit allocations incl blocks, pooled nightly capacity transactions. Atomic confirmation, separate enforced payment/booking histories, modifications, extensions, cancellation/refunds, special requests, references, PDF invoices/receipts, ICS. Prioritize sandbox hosted PayMongo adapter cards/GCash/Maya where eligible, modular additional providers. Server-only secrets, authenticated signed webhook, replay/idempotency, verify amount/currency/merchant, late event review/refund, ledger, reconciliation, deposits, partial/balance, refunds, disputes. Never trust redirects, hide unconfigured methods. No credentials requested in chat.
Implement persistent authenticated realtime property/booking and support inbox, membership enforced for subscriptions/messages/private attachments, unread, receipts, typing, presence, reply/search, mute/archive, retry/reconnect dedup, emoji and uploads. Floating bottom-right live chat above mobile controls, minimize, badge, welcome, quick actions, secure anonymous session, offline ticket intake. Staff queue, assignment, notes, saved replies, transfer, escalation, resolution, satisfaction and timing reports. Optional AI disabled unless configured with approved sources, authorised live APIs, human handoff.
Auth signup verification login reset, OAuth when available, staff MFA, profile/privacy/sessions/export/deletion. Customer stays dashboard, payments, refunds, wishlist, rewards/referrals, digital check-in/out, agreements, restricted timed instructions, one verified review per completed stay, moderation. Transactional in-app and configurable email/SMS/push/WhatsApp with retries. Protected staff roles per property and audit logs, secure owner bootstrap. Admin property/unit/media publishing, calendar and iCal sync conflicts, bookings, customers, finance, promotions, staff, housekeeping and maintenance, CMS/blog/legal drafts revisions, settings/integrations, real occupancy ADR RevPAR revenue support reports with exports. Localized currencies and language, consent analytics, SEO metadata/sitemap, PWA safe offline.
Run build/typecheck/tests, desktop/mobile interaction QA, authorization, concurrent holds, expired/duplicate payments, chat isolation. Include setup, API, environment example, admin, backup, recovery, Docker, protected CI, rollback, testing and release documentation. No production claims without evidence.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/3af33c23-a32c-499f-81bc-28adc13c4535).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

The native Android and iOS foundation, auth setup boundary and build verification are documented in [docs/NATIVE_MOBILE_FOUNDATION.md](docs/NATIVE_MOBILE_FOUNDATION.md).

Use Node.js and Bun with the existing `bun.lock`. Do not create an npm lockfile. On the Windows USB workspace run the following in the repository:

```powershell
.\Start-Dev.ps1
```

The launcher derives the external drive from its own path, discovers the portable Bun executable, keeps Bun/npm/temp caches on that drive and starts Vite at `http://127.0.0.1:8080/`. It leaves an already-running My Urban Staycation server untouched and reports a conflict if the requested port serves another process. Startup waits for a development-only readiness marker and has a bounded 180-second timeout for cold Windows starts. Vite receives the selected IPv4/IPv6 loopback address and a strict port. `-Port`, `-BindAddress`, and `-StartupTimeoutSeconds` are configurable; the bind address must remain loopback-only.

Supported commands:

- Start the server: .\Start-Dev.ps1
- Configure the shell without starting or stopping a server: .\Start-Dev.ps1 -EnvironmentOnly
- Use a different port: .\Start-Dev.ps1 -Port 8081
- Configure a hidden-input DPAPI-protected CMS key: .\Start-Dev.ps1 -ConfigureCmsCredential
- Load that key only for a confirmed non-production staging target (`URBAN_ENV=staging`): .\Start-Dev.ps1 -Port 8081 -UseCmsCredentialForStaging
- Remove the local and legacy encrypted CMS credential files: .\Start-Dev.ps1 -RemoveCmsCredential
- Run the synthetic Windows DPAPI/credential tests: .\scripts\test-cms-credential.ps1
- Select IPv4 loopback explicitly: .\Start-Dev.ps1 -BindAddress 127.0.0.1
- Allow a slower cold start: .\Start-Dev.ps1 -StartupTimeoutSeconds 240

BindAddress accepts 127.0.0.1, localhost or ::1; public bind addresses are rejected. Use -Install only when dependencies need restoration. The launcher checks drive space and runs the frozen copyfile install. Password-recovery, email-verification and OAuth redirects use the current page origin. Add local origins to hosted Auth allowlists through the managed dashboard when needed; the launcher does not change hosted settings. Windows builds use .output-windows to avoid contention with existing .output artifacts. On other systems use bun install --frozen-lockfile and bun run dev.

Run checks sequentially on USB. Avoid concurrent builds, browser launches and database initialization.

```powershell
.\Start-Dev.ps1 -EnvironmentOnly
bun run lint
bunx --no-install tsc --noEmit
bun run test
bun run build
```

Optional integration check: provide PostgreSQL 17 tools on PATH or set `$env:PG_BIN` to their directory, then run `node scripts/database-check.mjs` as a non-root user. This starts a loopback-only temporary cluster, stubs Supabase Auth identities and roles, applies the existing core migration there, tests RLS and transactional workflows and shuts down and removes its own temporary data. It does not use a project connection string or test hosted Auth, Storage or Realtime.

## Staff desk and first owner

1. Have the business owner create a normal account and verify their email. Registration grants **no** staff privileges. Independently verify the person's business authorization, the exact Auth user UUID and confirmed email in the managed environment. Do not trust profile names, browser claims or an email supplied in chat.
2. Before granting roles, address the managed security requirements below. Have a trusted project operator check existing global owners in Lovable. Only if there is no owner, use the managed editor to grant that verified UUID one global `owner` row in `user_roles` with `property_id` null. Record the approver, target, timestamp and reason outside the app. If an owner exists, use the existing owner's approval process instead. Never place a service key in a browser or use a first-registrant bootstrap.
3. Sign in again, verify the Staff desk link and confirm an unrelated customer cannot access the desk, server mutations or protected rows. Revoke the exact grant through the same managed process if validation fails. Never grant roles to anonymous accounts.

The application checks the active verified user, a global grant, `is_staff` and `has_role` on the server. Owner/admin can use all 18 sections; staff can use dashboard, messages, bookings, calendar and notifications; support has dashboard and messages only. Scoped-only grants and housekeeping do not unlock the desk. These application checks do **not** narrow direct database access by themselves.

Start at `/admin`. Create a destination and draft in Properties, add a priced active unit, set discounts and policies, add a photo and select a cover, then publish. Demo destinations create demo inventory. The calendar uses local half-open nights. Only requests can be approved or declined. Check-in is an event while confirmed; checkout completes a checked-in stay. Neither a host decision nor the checkout redirect marks a payment paid. Decision notes are guest-visible. Contact corrections exclude staff, account roles, email and marketing consent. Audit logs currently show booking events, not every edit.

## Configuration and release gates

Use Lovable Secrets or a private local process environment. Never commit secrets. The existing public Supabase configuration supports catalog reads. The server-only `SUPABASE_SERVICE_ROLE_KEY` is required for privileged booking operations, guest actions, contact corrections, media and payment processing. Without it the calendar falls back to quote-time availability. Authenticated text messaging uses the caller's token and RLS.

- **Managed database:** use Lovable only for schema, policies and generated types. The existing role helpers ignore property scope and staff policies expose more data than the app, including to support. Restrict direct reads and writes before granting operational access. Enforce booking ownership on conversations, protect assignment and each side's receipts, validate sender timestamps and secure private broadcasts. Require transaction-level rechecks for decisions, check-in, expired holds, promotion counts, late payments and prior review states. Add durable idempotency and audit coverage for non-booking changes. Do not merge an unreviewed draft or run local SQL against the hosted project.
- **Messaging:** enable anonymous Supabase sign-in only with abuse controls. Enable `VITE_PRIVATE_TYPING=true` only with membership-bound Realtime send/receive policies on `typing:<conversation UUID>`. Confirm `messages` is published and RLS limits subscriptions. Inbox counts use paged metadata across eligible threads. Message search and earlier history use a timestamp and ID cursor. Realtime insert refreshes are backed by polling. No staff availability is inferred.
- **Storage:** provision private `property-images` and `chat-attachments` buckets through Lovable. Deny direct public listing and writes, set 5 MB and JPEG/PNG/WebP limits, and verify access with two distinct accounts. Set server `PROPERTY_UPLOADS_ENABLED=true` for uploads and `VITE_CHAT_ATTACHMENTS=true` on both server and client for chat images only after verification. Draft previews and downloads use short-lived signed links; the public photo route verifies publication. Hosted HTTPS photos remain supported. Rebuild after changing public flags.
- **Sandbox only:** leave `PAYMONGO_SANDBOX_ENABLED` unset by default. Require explicit `true`, a server `PAYMONGO_SECRET_KEY` with the test prefix, `PAYMONGO_WEBHOOK_SECRET`, and `PAYMONGO_RETURN_ORIGIN` equal to the trusted HTTPS origin without a trailing slash (HTTP only on localhost/127.0.0.1). Set `PAYMONGO_METHODS` to a comma-separated subset of `card,gcash,paymaya` actually enabled for the test merchant. Omission disables checkout. Configure only the paid checkout event at `/api/public/webhooks/paymongo`. Verify signed test events, provider retrieval, amount, currency, reference, mismatch, expiry and replay against actual sandbox payloads before acceptance. Reconciliation is comparison only. Live keys, disbursements, automated refunds, security deposits and balance collection are not enabled. The printable pro forma is not a tax invoice or proof of payment.
- **Acceptance:** test with isolated owner, staff, support, customer and guest accounts including direct API denials, two-browser chat, upload/download isolation, simultaneous decisions and payment races. Arrange backups and verify restore, expiry scheduling, staff MFA, and notification delivery before release. No production deployment is part of this branch.
