# My Urban Staycation — feature checklist

[x] = unit tests pass · [~] = built, not yet checked in the running app · [ ] = not started

- [x] Quote engine in minor units (nights, weekend/season/event, weekly/monthly, extras, fees, tax, deposit, coupons) — 9 tests
- [x] Demo data hidden on the published site (host check) — 2 tests
- [x] PayMongo webhook signature and replay-window check — 2 tests
- [~] Brand, homepage, offers, help, searchable FAQ, consent newsletter, announcements bar
- [~] Search with shareable URLs, availability, filters, sorting, pagination, grid/list
- [~] Stay page: gallery, units, amenities, policies, reviews, similar, save, share, live itemised total
- [~] Checkout: guest or account, 15-minute hold, database rule against double-booking, request-to-book, guest cancel
- [~] Sign-in (email, Google), password reset, account bookings, wishlist, profile
- [~] PayMongo hosted checkout + webhook (inactive until PAYMONGO_SECRET_KEY and PAYMONGO_WEBHOOK_SECRET are added)
- [ ] Messages inbox and staff desk (database ready; screens not built; no owner account granted yet)
- [ ] Browser QA on desktop/mobile, concurrent-hold test, authorization tests
- [ ] Map view, saved/recent searches, tours, report listing
- [ ] Refunds, modifications, invoices/receipts (PDF), calendar files (ICS), reconciliation
- [ ] Live chat widget, attachments, typing/presence, staff reports
- [ ] Reviews submission and moderation, rewards, digital check-in
- [ ] Emails/SMS/push, staff MFA, audit log, iCal sync, housekeeping, CMS/blog, finance reports
- [ ] Languages/currencies, sitemap, installable app, setup/admin/backup/release documentation
