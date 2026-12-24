# My Urban Staycation — feature checklist

[x] = unit tests pass · [~] = built, not yet checked in the running app · [ ] = not started

- [x] Quote engine in minor units (nights, weekend/season/event, weekly/monthly, extras, fees, tax, deposit, coupons) — 9 tests
- [x] Demo data hidden on the published site (host check) — 2 tests
- [x] PayMongo test signature, replay window, provider comparison and configuration guards
- [~] Brand, homepage, offers, help, searchable FAQ, consent newsletter, announcements bar
- [~] Search with shareable URLs, availability, filters, sorting, pagination, grid/list
- [~] Stay page: gallery, units, amenities, policies, reviews, similar, save, share, live itemised total
- [~] Checkout: guest or account, 15-minute hold, database rule against double-booking, request-to-book, guest cancel
- [~] Sign-in (email, Google), password reset, account bookings, wishlist, profile
- [~] PayMongo sandbox checkout, webhook and read-only reconciliation; explicit opt-in and sandbox acceptance required
- [~] Staff desk, inventory, pricing, reservation decisions, calendars, guest contacts, event history and reports; no owner grant or hosted acceptance
- [x] Local concurrent holds, approval, decline, cancellation, role and message isolation tests
- [~] Desktop/mobile storefront and signed-out route checks; authenticated browser QA pending
- [ ] Map view, saved/recent searches, tours, report listing
- [~] Contact and request edits, printable pro forma PDF, refund review queue; no funds movement
- [~] Member inboxes, chat widget, read receipts, assignment, resolution and gated private uploads/typing
- [~] Arrival requests, staff check-in/checkout, verified stay reviews, moderation and in-app booking status updates
- [ ] Managed policy hardening, verified owner onboarding, private storage, hosted two-client chat acceptance
- [ ] Refund execution, security deposits, balance collection, fiscal receipts, date/unit changes, ICS, rewards
- [~] Blog posts/categories and Pages CMS create/edit/publish/archive with version checks; hosted verification, private uploads and full-site block editing pending
- [ ] Vendor marketplace and affiliate attribution/commission/payout lifecycle (managed schema and tenant RLS required)
- [ ] Admin payment API settings and gateway method activation (managed configuration contract and verified merchant capabilities required)
- [ ] Emails/SMS/push, staff MFA, audit log, iCal sync, housekeeping, finance reports
- [ ] Languages/currencies, sitemap, installable app, setup/admin/backup/release documentation
