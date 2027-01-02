# Phase 4 blockers and owner actions

## Managed authorization

Read-only Lovable inspection found 23 public tables, 67 policies, no disabled public RLS, 22 foreign keys, six triggers, an enabled exclusion extension, one messages publication, no storage buckets, no private Realtime policies, no role grants and one hold setting. These are point-in-time values. They do not establish data ownership or backup rights.

The synthetic SQL policy test produced three direct-access release blockers.

1. A support role could read payment data.
2. A support role could read a conversation assigned to someone else.
3. A property-scoped admin could read an unrelated property's booking.

**Required managed change request.** In the Lovable schema workflow, replace broad is_staff and has_role based read predicates with operation-specific responsibility checks. Restrict payments and payment_events to business owners or explicitly authorized finance roles. Define an assignee, owner or authorized manager predicate for conversation and message reads, writes and receipts. Restrict scoped staff to assigned property data, including bookings, booking_units, allocations, reviews and profiles through approved projections. Remove broad policies before adding narrower ones, because permissive policies combine. Make the identity check derive from verified Auth and MFA assurance. Implement operator-only transactional owner bootstrap and audited role changes with last-owner protection and session version revocation. Add locked booking revision, expiry, checkout registration and payment capture functions before enabling those actions. Require separate private Realtime and media policies. Regenerate managed types and test direct REST, SQL and Realtime denial on staging. See [SECURITY_REVIEW.md](SECURITY_REVIEW.md) for per-table details.

The application rejects privileged production access when its environment or MFA conditions are missing. A configuration value cannot repair a database policy. Do not mark STAFF_POLICY_VERIFIED=true until the managed update has been independently tested.

## Database independence

The app's public URL and publishable key do not provide ownership of the existing Lovable Supabase project. The business owner needs a sanctioned dashboard account, recovery contact, direct export procedure and restored backup demonstration. No hosted export access has been independently verified. The disposable rehearsal is complete, while hosted transfer remains BLOCKED BY EXTERNAL CONFIGURATION. Keep the current system connected. See [DATABASE_OWNERSHIP_ASSESSMENT.md](DATABASE_OWNERSHIP_ASSESSMENT.md) and [DATABASE_MIGRATION_PLAN.md](DATABASE_MIGRATION_PLAN.md).

## Operator procedure for the business owner

1. In Lovable, identify the person who controls the project and verify their recovery email through an independent business channel. Do not send a password or secret in chat.
2. Request the managed security changes above and a staging clone. Ask the operator for a direct export and restore demonstration, private storage bucket setup and MFA recovery procedure.
3. Sign up as a normal customer with a business-controlled email. Verify the email. Enroll an authenticator through Profile. Wait for the operator-only bootstrap transaction and staging denial tests before any owner grant.
4. In the authorized secrets screen, configure the approved environment hostname and corresponding public/server project settings. Set STAFF_POLICY_VERIFIED only after the audit evidence is reviewed. Keep server keys outside browser variables.
5. In a separate PayMongo test merchant account, confirm the enabled methods and test webhook. Enter the test key and webhook secret directly in the approved secret manager. Do not share their values here. Ask for a genuine sandbox transaction and refund test before considering collection.
6. Confirm mail and private media providers, domain controls and delivery consent. Arrange backup retention, restore tests and responsible operators.

## Payment environment marker

The current ledger has no immutable sandbox-versus-live field. Reports conservatively omit every `paymongo` provider row, and notices label that provider as sandbox. Before any live activation, the managed payment transaction must record a trusted immutable environment or merchant account identifier, backfill and reconcile existing rows, and update report and notice filters to use that field. Provider name alone cannot distinguish test money from real money. Live payments remain disabled.

## Operational gaps

| Capability | State | Requirement |
| --- | --- | --- |
| Owner invite, grants, suspension and last-owner control | BLOCKED BY EXTERNAL CONFIGURATION | Managed transaction, durable audit and session revocation |
| Reservation revisions and no-show | BLOCKED BY EXTERNAL CONFIGURATION | Atomic inventory and immutable quote history |
| Refund issuance, balance collection, security deposits | BLOCKED BY EXTERNAL CONFIGURATION | Merchant capability plus transactional ledger and audit |
| Private files, work orders, housekeeping and maintenance | BLOCKED BY EXTERNAL CONFIGURATION | Private buckets or managed tables, responsible staff scope and event persistence |
| Email, SMS, WhatsApp and push | BLOCKED BY EXTERNAL CONFIGURATION | Approved provider, consent, durable outbox and delivery records |
| Hosted Auth transfer and database migration | BLOCKED BY EXTERNAL CONFIGURATION | Ownership, export and restore rights |
| Historical occupancy denominator | BLOCKED BY EXTERNAL CONFIGURATION | Historical active inventory snapshots and atomic reporting reads |
| Advanced content, loyalty and AI assistant | NOT IMPLEMENTED | Authorized persistent data and business approval |

No live owner, hosted schema mutation, production migration, deployment or payment was performed.
