# Engineering audit

## Scope

The checkpoint was verified against the draft feature branch at 4943a4dcf960ecddf7f7e5e09dcf559cbe577882, targeting develop. This is a source-level review of the 78 paths reported by the original three-dot diff. Paths refer to their checkpoint names before the Auth and UI export refactors. Runtime evidence is recorded separately. Review the [19-entry desk matrix](FEATURE_STATUS.md), [managed security changes](SECURITY_REVIEW.md), [ownership assessment](DATABASE_OWNERSHIP_ASSESSMENT.md), [migration plan](DATABASE_MIGRATION_PLAN.md), [owner guide](OWNER_ONBOARDING.md) and [release decision](RELEASE_READINESS.md).

## Findings in priority order

1. **Release blocker.** Broad direct RLS and missing private Realtime rules prevent safe staff activation. Application checks cannot contain a more permissive API. No property-specific staff access until database guards and assignment controls pass.
2. **Release blocker.** Releasing expired holds and recording settlement are separate calls. Check-in and review eligibility checks precede writes. Provider checkout creation and local registration are separate operations. Require locked state changes with deduplication and financial reconciliation.
3. **Financial accuracy.** Page summaries are superseded by server aggregation. Inventory history, ambiguous reversals and concurrent data changes can still affect reports. Do not use operational estimates for accounting.
4. **Completeness.** Customer booking history now pages. Booking, operational notification, audit, payment and refund lists have filters. Other lists still need consistent filters, exact next-page handling and complete nested results. Notifications can miss records when the event query reaches its API cap. Assignments still need an explicit managed transfer operation. Avoid exposing unsupported refund, role, no-show or booking edit buttons.
5. **Usability.** Keep loading, retry, confirmation and disabled states explicit. A failed send retains the draft while the inbox stays open. Closing the page does not persist offline drafts. Native confirmations remain inconsistent. Verify keyboard tab order, focus restoration, screen readers, reduced motion, touch targets and real devices before release.
6. **Operations.** Secret and dependency scans are CI gates. Confirm backup and restore, mail, anonymous rate limits, expiry scheduling, monitoring, retention and sandbox merchant access. No production deployment step is included.

## File inventory

### Tooling and operating instructions

Keep launcher and caches on external storage. CI adds deterministic runtime, pinned checks and removes stale Fast Refresh warnings. External I/O can delay cold workers. Confirm setup on a fresh checkout.

- `.gitignore`
- `.prettierignore`
- `.prettierrc`
- `README.md`
- `Start-Dev.ps1`
- `eslint.config.js`
- `roadmap.md`
- `vite.config.ts`
- `vitest.config.ts`

### Test reliability

Route guards, forms, roles, receipts, prices, environment and provider contracts have coverage. Expanded concurrent SQL and browser coverage. Missing managed policy tests, transactionally concurrent repricing and merchant calls.

- `scripts/database-check.mjs`
- `src/test/admin.test.ts`
- `src/test/desk-ui.test.tsx`
- `src/test/env.test.ts`
- `src/test/guest-actions.test.ts`
- `src/test/messages.test.ts`
- `src/test/paymongo.test.ts`
- `src/test/pricing.test.ts`

### Staff desk

Page-only search and totals were misleading for larger datasets. Added server filtering for key lists and dedicated reports. Form schemas and guards enforce actor checks. Staff creation, cross-property access and full audit logging require managed changes.

- `src/components/admin/Inventory.tsx`
- `src/components/admin/Panel.tsx`
- `src/components/admin/forms.tsx`
- `src/components/admin/values.ts`
- `src/lib/access.server.ts`
- `src/lib/admin.functions.ts`
- `src/lib/admin.server.ts`
- `src/lib/admin.ts`
- `src/routes/_authenticated/admin/$section.tsx`
- `src/routes/_authenticated/admin/index.tsx`
- `src/routes/_authenticated/admin/route.tsx`

### Shell, navigation and routing

Review public/private navigation, hidden staff links, mobile tabs, query cache and redirects. Generated route map left to framework. Session turnover requires cache cleanup. Review focus and tap targets with real assistive technology.

- `src/components/brand/Logo.tsx`
- `src/components/layout/MobileTabs.tsx`
- `src/components/layout/SiteFooter.tsx`
- `src/components/layout/SiteHeader.tsx`
- `src/routeTree.gen.ts`
- `src/router.tsx`
- `src/routes/__root.tsx`
- `src/routes/_authenticated/route.tsx`

### Messaging

Replaced fixed thread and history windows. Manual selection prevents a new arrival from silently changing the recipient. Verify membership on every operation. Read scans need a database aggregate at scale. Staff receipts are shared, lifetime offline queue and authorized private broadcast remain open.

- `src/components/messages/Chat.tsx`
- `src/components/messages/Inbox.tsx`
- `src/hooks/use-threads.ts`
- `src/lib/messages.functions.ts`
- `src/lib/messages.server.ts`
- `src/lib/messages.ts`
- `src/routes/_authenticated/account/messages.tsx`

### Reservations

Server recomputes quote. Reject normalized dates, stale extras, duplicates and out-of-range totals. Calendar dates are local with exclusive departure. Holds use database exclusion. Arrival and review still need atomic uniqueness. No date or unit rewrite outside one transaction.

- `src/components/stays/BookingPanel.tsx`
- `src/components/stays/GuestActions.tsx`
- `src/components/stays/fields.tsx`
- `src/lib/availability.ts`
- `src/lib/booking.functions.ts`
- `src/lib/booking.server.ts`
- `src/lib/guest-actions.ts`
- `src/lib/pricing.ts`
- `src/routes/_authenticated/account/bookings.tsx`
- `src/routes/booking/$reference.tsx`
- `src/routes/checkout.tsx`

### Catalog and customer controls

Review server loaders, query invalidation, date and capacity controls, cards, FAQ, newsletter and offers. Verify publish and promo changes in a second browser. No evidence of external email delivery. Check offline/error and empty-search recovery with representative data.

- `src/components/stays/FaqList.tsx`
- `src/components/stays/Newsletter.tsx`
- `src/components/stays/SearchBar.tsx`
- `src/components/stays/StayCard.tsx`
- `src/lib/catalog.functions.ts`
- `src/lib/catalog.server.ts`
- `src/lib/format.ts`
- `src/lib/queries.ts`
- `src/lib/search-params.ts`
- `src/routes/help.tsx`
- `src/routes/index.tsx`
- `src/routes/offers.tsx`
- `src/routes/search.tsx`
- `src/routes/stays/$slug.tsx`

### Accounts and recovery

Current identity, confirmed email and assurance gates added. Profile supports MFA setup. Wishlist and password recovery depend on session and provider configuration. Anonymous chat sessions cannot enter protected routes. Verify SMTP and redirects independently.

- `src/hooks/use-auth.tsx`
- `src/lib/supabase-public.server.ts`
- `src/routes/_authenticated/account/profile.tsx`
- `src/routes/_authenticated/account/wishlist.tsx`
- `src/routes/auth.tsx`
- `src/routes/reset-password.tsx`

### Media

Gate private upload by configuration, size, signature and MIME. Validate path and publication before proxying. Signed access tests need real buckets. Image decoding, resumable progress, safe deletion and orphan reconciliation pending.

- `src/lib/media.server.ts`
- `src/routes/api/public/photos/$propertyId/$name.ts`

### Money and webhooks

Allowlisted test merchant configuration, reference, amount and authenticated retrieval checks. Reject ambiguous signature labels. Payment registration, transition and hold expiration still need one managed transaction. No evidence of live funds or external event acceptance.

- `src/lib/payments/paymongo.server.ts`
- `src/routes/api/public/webhooks/paymongo.ts`

## Reporting definitions

- Server-side reads traverse ordered pages, detect changed counts or duplicate IDs, and reject incomplete results. Separate REST reads have no shared transaction snapshot. Dates are property stay dates, from inclusive to until exclusive, with at most 366 nights. No currency conversion. Exclude demo properties and bookings, all PayMongo entries on this sandbox-only branch and providers named test, sandbox or demo.
- Group by property and currency. Financial figures follow bookings arriving in the window, including their associated payment history regardless of payment date. A cash-flow statement needs payment-date accounting. Gross booking value is confirmed plus completed total, including charges. Count and trend those arrivals by month. Average booking value and average duration divide their total and stay nights by that count. Cancellation rate divides cancellations by cancellations plus confirmed and completed arrivals. Repeat share is registered guests with multiple committed bookings divided by distinct registered guests in the cohort.
- Collected is paid or subsequently refunded non-refund entries. Completed refunds prefer explicit paid/refunded refund entries, falling back to refunded original entries to avoid counting them twice. Net equals collected less completed refunds. Pending money and pending refunds use pending rows grouped by kind. Outstanding sums the positive remainder on each committed booking after net payments. Review, currency and conflicting refund exceptions require reconciliation and suppress outstanding. No positive denominator means unavailable.
- Occupancy uses overlapping sold unit-nights over current active inventory since creation less blocked nights. ADR uses prorated snapshot accommodation after discounts divided by sold unit-nights. Revenue per available unit-night uses the same numerator divided by available unit-nights. Incomplete pricing, unavailable inventory or oversold supply suppress dependent indicators. Historical active inventory and authoritative nightly allocation are still required. CSV exports use minor units and guard spreadsheet formulas.
