# Managed proposal 010: vendor marketplace, affiliate operations and activation gates

This is a review contract, not an applied migration. The managed database owner must implement and review equivalent schema, policies, functions and tests. Never apply it to the Lovable database or a production database without an approved backup, tested rollback and explicit owner sign-off.

## Vendor and tenant records

1. `vendor_applications`: applicant Auth user, minimum business/contact/property information, status, optimistic version, submission and decision timestamps, reviewer, and redacted decision reason. Permit one open application per user. Keep identity documents in private storage with separate access policy; do not put file contents or public URLs in JSON. Do not collect government identifiers unless a documented legal requirement needs them.
2. `marketplace_settings`: singleton versioned master switch, onboarding mode, commission defaults, allowed countries/currencies and activation evidence. Only an MFA-verified global owner may change it. Enabling is rejected unless all readiness predicates pass.
3. `vendors`: stable ID, legal/display names, verified contact and business status, allowed currencies, review state, created/updated actor and timestamps. Store only the minimum business data required.
4. `vendor_memberships`: vendor/user/role, state, grantor, revocation, and audit history. Never derive vendor authorization from user-controlled profile metadata.
5. `property_vendor_assignments`: property/vendor, assignment version, effective dates and approval state. Every assigned property must belong to exactly one active vendor for marketplace settlement; existing first-party properties remain first-party.
6. `commission_versions`: immutable percent/fixed schedule, currency, property/vendor scope, effective period, cap/minimum, refund behavior and approver. A reservation snapshots the exact schedule at acceptance.
7. `vendor_booking_allocations`: immutable booking amount/currency, commission amount, vendor net, booking reference, policy version and idempotency identity. Never calculate historical commission from the current setting.
8. `vendor_ledger_entries` and `vendor_payouts`: append-only collection/commission/refund/adjustment/liability entries, approved payout requests, provider references, reconciliation state and idempotency keys. No customer-controlled balance or payout status.
9. `marketplace_audit_events`: actor, verified role/scope, MFA assurance, operation, target, redacted before/after, reason and database timestamp. Security-relevant mutations and their audit row must commit atomically.

## Required transactional operations

- `submit_vendor_application`: authenticated customer submits a validated application for their own Auth identity. Verify the Auth user still exists, require confirmed email, rate-limit and make retries idempotent. Reject a second open application. Ignore client-supplied status, reviewer, timestamps and applicant identity.
- `withdraw_vendor_application`: applicant may withdraw only their own open application. Preserve the record and append an audit event.
- `request_vendor_application_information`: MFA-verified global owner/admin changes an eligible application to `needs_information`, with a bounded request and database timestamp. Do not expose private documents to unrelated staff or support.
- `respond_vendor_application`: applicant may respond only to an open request on their own application; the server advances its version and returns it to `under_review`.
- `review_vendor_application`: MFA-verified global owner/admin makes a version-checked rejection or approval with a reason. Approval creates the vendor and least-privilege vendor membership in the same database transaction as the decision and audit event. A concurrent or repeated approval must not create duplicate vendors or memberships.
- `create_vendor_and_owner`: owner-only, verifies an existing authenticated identity and issues only a least-privilege vendor membership.
- `assign_property_to_vendor`: owner/admin with explicit property scope; locks the property, validates status and active bookings, preserves existing owner data, audits the assignment version.
- `snapshot_booking_commission`: called in the reservation transaction, locks the assignment and schedule, snapshots currency and integer minor-unit allocation, and refuses an inactive or incomplete vendor.
- `reverse_marketplace_allocation`: idempotently reverses eligible amounts after cancellation/refund without rewriting original entries or allowing negative/overpaid vendor balances.
- `request/approve/execute/reconcile_vendor_payout`: separates request, MFA-verified approval and provider execution; provider timeout becomes reconciliation, not a second payment attempt.
- `set_marketplace_enabled`: checks database, RLS, owner MFA, payment capability, support, vendor review, outbox, reconciliation and rollback readiness in the same transaction as the switch and audit event.

## Authorization outcomes

- Customers retain current booking and payment visibility only.
- Applicants may read their own application and submit/withdraw/respond through RPCs. They cannot select or enumerate other applications, set status, assign reviewers, create vendors or grant memberships. A regular registration never creates a vendor role.
- Global owner/admin can list and review applications only with the required verified identity and MFA. Application review does not grant access to unrelated customer records or payout credentials.
- Vendors can access only their active membership, assigned properties, safe booking fields, their immutable allocations and their own payout state.
- Property-specific staff are filtered by explicit assignment in both `USING` and `WITH CHECK`; a vendor cannot change tenant IDs, commission snapshots, payment state or another vendor's data.
- Support receives customer-safe operational details without vendor financials, payout credentials or unrelated customer data.
- Global owner/admin actions require verified Auth identity and policy-required MFA. Revoked memberships and sessions must lose access immediately.
- Realtime topics and storage objects must authorize on the same vendor/property scope. A client-supplied channel name is never authorization.

## Affiliate connection

Use managed proposal 008 for referral attribution, campaign versioning, reward ledger and qualification. Add `affiliate_partners`, `affiliate_campaign_versions`, private code hashes, immutable booking attribution, commission allocation, refund reversal, approval/payout records and audit linkage. An affiliate is not a vendor and receives no property or customer access. Commission qualification must exclude demo bookings and occur only after the approved booking/payment/completion rule. Store no plaintext secret in public profiles.

## Activation and verification

The application form and review queue must remain unavailable until the managed schema, applicant-only access, review RPCs, audit transaction and private-document policy pass independent PostgreSQL tests. Application approval is not a marketplace activation: it may create a reviewed vendor membership while the marketplace switch remains off. Vendor properties, bookings, commissions and payouts stay inaccessible until the rest of this contract is accepted.

Marketplace remains disabled until disposable PostgreSQL concurrency/RLS tests cover tenant isolation, role revocation, property reassignment, concurrent booking allocation, version changes, full/partial cancellation, refund reversals, duplicate events, payout races, audit rollback, realtime isolation, backup/restore and feature-switch rollback. Validate synthetic vendor/customer/admin identities on hosted staging before enabling the flag. A staging pass does not authorize production activation.

Payment credentials remain server-side environment/vault secrets. Reconcile this contract with proposal 006 (provider settlement), proposal 008 (rewards/referrals), the existing application authorization model and the managed schema before implementation. No credentials, provider callbacks or live payouts are enabled by this proposal.
