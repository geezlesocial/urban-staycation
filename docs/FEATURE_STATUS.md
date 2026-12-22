# Feature status and administrative acceptance

This is a capability matrix, not a release certificate. The starting point is commit 4943a4d on draft PR #1. Hosted acceptance is still outstanding. The concrete local and CI checks and exceptions are in [release readiness](RELEASE_READINESS.md).

Phase 5 adds proposed managed authorization and owner controls plus an application path for managed conversation RPCs. These proposals do not turn read-only staff, refund, housekeeping, maintenance or notification routes into completed write workflows. See the [managed handoff](PHASE_5_MANAGED_HANDOFF.md) before classifying any of those operations as ready.

## How to read the matrix

- **COMPLETED AND VERIFIED** applies to the named test environment and specific operation.
- **IMPLEMENTED — VERIFICATION PENDING** means an application path exists without sufficient end-to-end evidence.
- **PARTIALLY IMPLEMENTED** means required functions or protections are missing.
- **BLOCKED BY EXTERNAL CONFIGURATION** means an operator, managed schema or external provider is required.
- **NOT IMPLEMENTED** means no usable path is present.

Every section requires a live verified Auth identity, server role and section check. M means global owner or admin. O adds global operations staff. S adds global support. For example M/O/S admits all four global roles. Property-only grants are denied pending scope-aware RLS. The index and all 18 sections were reviewed individually. Column entries describe source-supported operations. A dash indicates no such action. Evidence is scoped to route/permission tests, component or domain tests, disposable SQL, or CI browser scenarios. The expanded CI browser run confirmed the index redirect and all 18 section loads as administrator at 390 and 1440 pixels. Generic route checks do not establish working mutations.

| /admin path | Access | Reads and primary dependencies | Create | Update | Archive or remove | Evidence and remaining work |
| --- | --- | --- | --- | --- | --- | --- |
| / | M/O/S | Verified role, user_roles and Auth | — | Redirect to dashboard | — | Router tests. Confirm direct and expired-session navigation on hosted staging |
| dashboard | M/O/S | Exact counts for conversations, properties, bookings, units. Support only sees eligible conversation count | — | Refresh | — | Role tests. Counts include demo operations and are unsuitable for revenue |
| properties | M | properties, destinations, property_images, units | Destination, draft property, HTTPS photo | Details, cover, ordering, publication | Return to draft | Component and isolated SQL coverage. Uploads gated, cover and ordering need atomic update, no hard delete |
| units | M | Property units, beds, capacity, rates | Unit | Details and availability flag | Deactivate | SQL fixtures and form checks. Add reservation-aware lifecycle rules |
| bookings | M/O | bookings, booking_units, properties, booking_events and manager-only payments | Check-in event | Contact and requests, approve, decline, cancel, complete | Cancellation preserves record | Domain, component and SQL race tests. Guest arrival now has a proposed locked, idempotent managed RPC and app gate; hosted rollout is pending. No transactional rebooking or no-show mutation |
| calendar | M/O | units and active unit_allocations by stay | Block dates | Release a block | Release only | Date and SQL exclusion tests. Moving active reservations requires a transaction |
| customers | M | profiles and user_roles | — | Version-checked non-staff contact fields with service access | — | Guard review. Directory separation, consent history and retention requests pending |
| payments | M | payments, payment_events and booking reference | — | Compare sandbox checkout without changing ledger | — | Mock provider and SQL replay tests. Provider session comparison selects the single paid attempt from retry history. Merchant and refund paths pending |
| refunds | M | Payments with paid, refund, review or refunded states | — | — | — | Read-only triage. A paid entry is a review candidate, not a completed refund. No refund authorization workflow |
| pricing | M | Property pricing, units, rate_rules and addons | Seasonal or event rate, extra | Defaults, fees, tax, discounts, deposit, rule dates and extra availability | Confirm removal of future rule or pause extra | Quote and input tests. Historical rules read-only, active rates allow only end-date changes. Full price-change auditing still requires database work |
| promotions | M | promotions and scoped properties | Bounded paused code | Activate and pause | Pause | CI created, activated and paused a promotion, then checked database state. Validation and concurrent redemption tests. Existing terms are immutable in UI. No destructive delete |
| messages | M/O/S | Eligible conversations, messages and receipts | Staff reply | Assign, managerial takeover, release, resolve, reopen, read | Resolved filter only | CI two-client flow. Missing direct named transfer, independent staff receipts, archive and satisfaction surveys |
| reviews | M | reviews, booking link and property | Guest submission after completed stay outside desk | Publish or reject pending linked review | Reject only | Eligibility tests. Require unique completed-stay constraint and moderation log |
| notifications | M/O | Pending requests and check-in events, polling | — | Reservation actions | — | Reuses booking rules. Needs durable inbox, complete queue aggregation, retry and preferences |
| staff | M | user_roles and property scope | — | — | — | Denial tests. No grant controls until audited assignment, revocation and last-owner guards exist |
| reports | M | Real properties, units, allocations, bookings, booking_units and payments | Authorized CSV and print view | Date and property filters | — | Aggregation tests and CI browser download and print-control assertion. Need reconciled staging data and consistent ledger snapshot |
| settings | M | site_settings and announcements | Announcement | Hold duration | Withdraw announcement | Input validation. Needs configuration history, permissions and version checks |
| security | M | Global owner count, assurance, service and sandbox availability | TOTP enrollment on account profile | MFA verification and session revocation on profile | — | Staff tests. Operator recovery and audited policy changes pending |
| audit-logs | M | booking_events including actor, transition and booking reference | Booking transitions only | — | — | SQL event paths. No platform-wide tamper-resistant audit log |

## Customer and operational coverage

| Capability | Classification | Boundary |
| --- | --- | --- |
| Original routes, role rules, calendar math and pricing regression suites | COMPLETED AND VERIFIED | Local automation only |
| CI customer/support exchange and cross-customer isolation | COMPLETED AND VERIFIED | Disposable stack and synthetic users only |
| Booking holds, approval, decline, cancellation, history, expiry, check-in and completion | PARTIALLY IMPLEMENTED | Existing RPCs, refreshed status and desk actions. Proposed guest arrival RPC checks owner, verified account, property-local date and locked active inventory; secure app path is disabled pending managed verification. No transactional reservation revision, no-show or checkout mutation |
| Change, extension, extra guest, early or late arrival and cancellation inquiries | PARTIALLY IMPLEMENTED | Verified owner can message a booking-linked request. Sending does not change terms, inventory or charges |
| Calendar file and printable pro forma | IMPLEMENTED — VERIFICATION PENDING | Calendar encoding and download tested. Confirm actual calendar import and printing. No fiscal issuance |
| Verified receipts, refund documents, separate cancellation and payment confirmations | NOT IMPLEMENTED | Require authoritative ledger and business document configuration |
| Search, wishlist, offers, FAQ, responsive navigation and metadata | PARTIALLY IMPLEMENTED | Existing customer surfaces. Durable saved and recent searches remain open |
| Wishlist comparison and booking handbook | IMPLEMENTED — VERIFICATION PENDING | Disposable CI verified comparison, handbook and calendar at 390 and 1440 px. Compare two or three saved published properties with current active rates, capacity, cancellation, accessibility and amenities. New bookings snapshot rules, older bookings label current guidance. Hosted data acceptance pending |
| Verified reviews and guest arrival | PARTIALLY IMPLEMENTED | Submission, moderation and host confirmation. No autonomous checkout |
| Operational notifications and communication | PARTIALLY IMPLEMENTED | Shared templates for in-app booking, arrival and departure, payment and refund summaries, tab-scoped message alerts, work queue and unread counts. No durable outbox or delivery evidence |
| Mail, SMS, approved WhatsApp, web push | BLOCKED BY EXTERNAL CONFIGURATION | Providers, consent, templates, worker and retries required |
| Property and chat media | BLOCKED BY EXTERNAL CONFIGURATION | Private buckets, membership tests and file pipeline required. Uploads disabled |
| Review, housekeeping and maintenance media | NOT IMPLEMENTED | No approved bucket, work-order model or file lifecycle |
| Independent database ownership, owner bootstrap and property-specific administration | BLOCKED BY EXTERNAL CONFIGURATION | Managed operator changes required. See security review |
| PayMongo hosted checkout and reconciliation | PARTIALLY IMPLEMENTED | Test-only opt-in, provider-authenticated comparison, no verified merchant acceptance |
| Refund creation, partial captures, remaining balances and security deposits | NOT IMPLEMENTED | Require ledger and provider contract. No live transaction |
| Loyalty, referrals, dedicated tickets, housekeeping, maintenance, geographic map, blog, destination guides and CMS beyond announcements | NOT IMPLEMENTED | No complete managed workflows |
| Internationalization, exchange-rate conversion, XML sitemap and installable offline PWA | NOT IMPLEMENTED | Current currency formatting preserves source currencies. No conversion or offline guarantees |
