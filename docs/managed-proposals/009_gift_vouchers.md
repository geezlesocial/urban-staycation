# Managed proposal 009: digital gift vouchers and liability ledger

**Status: proposal only.** `AGENTS.md` reserves schema changes for Lovable. This is a managed review contract, not an applied migration. Reconcile it with the live catalog, provider-settlement functions, grants, RLS, property and booking models before implementation.

## Required records

1. `gift_voucher_policy_versions`: immutable currency, preset and custom value bounds, participating properties, approved terms/version, publishing actor and effective dates. Purchased-voucher expiry must remain unset until an owner and qualified local adviser approve a lawful policy.
2. `gift_vouchers`: non-enumerable ID, unique SHA-256 code hash, policy version, purchaser and protected recipient fields, original amount, currency, remaining amount, state, verified source payment/event, issue and activation timestamps, cancellation/refund references, and audit identifiers. Never store the plaintext redemption code in this row.
3. `gift_voucher_ledger_entries`: append-only purchase liability, activation, redemption allocation, refund, reversal and authorized adjustment records. Each entry has voucher, booking/payment/refund source, amount, currency, resulting balance, actor, timestamp and unique idempotency key. Reconcile the voucher balance from these entries; do not delete or rewrite historical entries.
4. `gift_voucher_redemptions`: unique request idempotency key, voucher, booking/payment obligation, amount, currency, actor, state and committed ledger-entry reference. Enforce one committed result for a retried request.
5. `gift_voucher_delivery_outbox`: recipient, scheduled delivery and persistent status/retry data. Do not place plaintext voucher codes in logs or ordinary outbox fields. If delayed delivery needs secret retention, encrypt the payload with an approved managed key and restrict its one-time worker access.
6. `gift_voucher_audit_events`: append-only staff/owner activity, reason, request ID, source event, before/after or hash references and server timestamp. Keep personal messages and payment secrets out of audit metadata.

## Atomic server operations

- `create_pending_gift_voucher`: validate an approved immutable policy and amount; create a pending liability candidate and payment attempt in the existing sandbox/approved payment boundary; never activate from browser confirmation. Return plaintext code only after an approved safe issuance flow is committed.
- `activate_paid_gift_voucher`: accept only a verified provider event; validate event identity, merchant, payment state, exact amount and currency, voucher/payment association and idempotency; atomically activate once and append liability/audit/outbox records. Duplicate and late notifications must reconcile to the original state.
- `redeem_gift_voucher`: authorize the caller/recipient or booking flow; resolve the submitted secret to a code hash without exposing the hash; lock the voucher and booking obligation; verify active state, currency, available balance, property/terms, and idempotency; atomically append redemption, reduce remaining liability and allocate value to the booking/payment obligation. Concurrent requests must not over-redeem.
- `cancel_or_refund_gift_voucher`: require verified MFA and narrow finance/owner permission; recheck captured payment, prior redemptions, balance and provider refund state; write a compensating ledger event and audit/outbox event in one transaction. Never claim a provider refund completed before confirmation.
- `read_customer_gift_vouchers`: return only safe fields to an authorized purchaser/recipient. Do not return code hashes. Code re-display or re-delivery needs a deliberate identity verification and protected secret-delivery design.
- `read_admin_gift_vouchers`: require scoped staff authorization and MFA; mask code and personal information by default, audit sensitive access and restrict exports.

Use database-generated timestamps and verified `auth.uid()`/server actor values. Revoke broad direct client writes. Keep purchased vouchers separate from promotional coupons and separate their liability/accounting from booking revenue and loyalty points.

## RLS and abuse protection

- Anonymous users cannot enumerate voucher IDs, code hashes, balances, recipient records or delivery status.
- Customers read only safe details for their own authorized purchase/recipient relationship. A customer cannot read the code hash or mutate balance, state, payment evidence or ledger.
- Staff can access only their approved responsibility and property scope. Refunds, cancellation, adjustment, personal data and exports require narrow explicit roles, MFA and audit.
- Rate-limit code lookup and genericize public errors to avoid revealing whether a code exists. Store high-entropy code hashes and enforce uniqueness. Do not put codes in URLs, analytics, logs or exception messages.
- Preserve last-owner protection and consent checks. No invitations or delivery to third parties without appropriate authorization.

## Disposable PostgreSQL acceptance

Test anonymous/purchaser/recipient/other-customer/support/property-staff/finance/owner access by SQL and REST; cross-customer/property denial; code enumeration and rate limits; duplicate code collision handling; activation before/after verified payment; wrong merchant, amount, currency, reference and event; duplicate/late payment events; two simultaneous redemptions; retries with the same key; partial and exact-balance redemption; redemption during cancellation/refund; refund after partial use; concurrent cancellation; stale MFA/revoked assignment; audit/outbox rollback; backup and restore; and synthetic-record cleanup. Never weaken RLS. Use isolated disposable PostgreSQL and synthetic identities only.

## Activation gate

Keep all public purchase, code delivery, activation, redemption and refund routes disabled until Lovable has reviewed and implemented the managed contract, legal/accounting terms are approved, disposable SQL/API/race tests pass, code custody is reviewed, and intended hosted staging is verified. Do not apply this proposal by editing `drizzle/` or `supabase/migrations/`.
