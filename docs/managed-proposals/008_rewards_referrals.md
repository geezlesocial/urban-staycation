# Managed proposal 008: rewards ledger and referral qualification

**Status: proposal only.** `AGENTS.md` reserves schema changes for Lovable. This file is a review contract; it is not a migration and must not be applied by editing managed migration directories. Reconcile names, existing grants, policies, auth conventions and data before implementation.

## Required records

1. `reward_program_versions`: immutable currency-specific rules, ordered tier thresholds, eligible properties/categories, earn and redemption ratios, caps, expiration policy, effective dates and publishing actor/time. New settings create a new version.
2. `reward_ledger_entries`: append-only customer, currency, integer points, entry kind (`pending`, `earned`, `redeemed`, `expired`, `refund_reversal`, `adjustment`, `recovery`), source booking/payment/refund/event, program version, unique idempotency key, effective/expiry times, actor and audit reference. Balance is derived from ledger rows or a transactionally maintained value reconciled to the ledger.
3. `referral_campaign_versions`: immutable code/rule version, date range, currency, property scope, minimum eligible spend, per-side rewards, customer cap, total budget and committed/remaining budget state.
4. `referral_attributions`: unique private code hash, authorized referrer, referred account, campaign version, capture/consent time and source. Prevent a referred account from changing attribution after reservation qualification begins.
5. `referral_claims`: one claim per campaign/referred account, qualifying booking/completion event, immutable eligible spend/currency, status/review reason, both reward ledger references, budget allocation, timestamps and idempotency key.
6. `reward_audit_events`: append-only actor, action, customer/campaign/program, before/after or source hashes, reason, request ID and timestamp. Keep secrets and unnecessary payment data out of the audit record.

Use the existing auth identity and property assignment model. Preserve all existing booking, customer, payment and refund history. Do not store a customer-controlled completion timestamp or financial total as trusted evidence. Referral codes should be high-entropy, non-enumerable and stored hashed where practical.

## Required atomic operations

- `award_booking_rewards`: accept only a server-observed completion event; lock/check the booking and approved program version; exclude demo, cancelled, refunded-ineligible and mismatched-currency bookings; derive eligible spend from immutable booking/payment data; insert a single award with a unique event idempotency key and audit/outbox event.
- `redeem_booking_rewards`: authenticate customer or authorized staff; lock the customer balance and booking quote; recalculate available points and subtotal cap; validate currency, tier/property and program version; append the debit and immutable booking discount/pricing revision in one transaction. Concurrent attempts must not overspend.
- `reverse_refunded_rewards`: lock original award and cumulative refund allocations; calculate the delta from cumulative refunded eligible spend; append only the not-yet-reversed points with a unique refund-event key; preserve history and handle points already redeemed through an owner-approved recovery policy.
- `expire_reward_lots`: expire only eligible remaining lots, idempotently and with an auditable scheduled-job identity. Expiration must not erase prior earned/redeemed history.
- `qualify_referral`: lock campaign budget and relevant referred account/booking; verify captured attribution, first completed non-demo stay, campaign dates, currency, property, spend and unused claim; insert one claim and both rewards atomically; reject duplicate/replayed events and budget overrun.
- `review_referral_or_adjust_reward`: require scoped staff permission and MFA, allowed reason, limits, before/after evidence and audit; protect the last owner and notify through the consent-aware outbox only after commit.

All operations must use server timestamps and derive actor identity from the verified session. A retry must return the prior result for the same idempotency key. No service key or direct browser write may bypass these checks.

## RLS and access

- Anonymous users cannot read private attribution, balances, ledger, campaign budget or staff review data.
- Customers may read only their own safe balance summary, program terms, referral code/status/history and their own ledger descriptions. Never expose another customer's identity, referral relationship, internal review reason or staff audit data.
- Property staff may act only for assigned properties and the relevant business responsibility. Support receives customer-safe referral status only; financial adjustment and ledger access require explicit owner-approved scope.
- Campaign/program publication, reward adjustment, dispute resolution and export require verified staff identity, MFA, narrow permissions and append-only auditing.
- Revoke broad direct mutation grants. Public campaign summaries are sanitized views with no budget or private attribution fields. Customer metadata and browser supplied role/property IDs cannot authorize access.

## Disposable PostgreSQL acceptance

Test anonymous/customer A/customer B/support/property staff/owner direct SQL and REST access; cross-customer and cross-property isolation; public code enumeration; attribution changes after reservation start; duplicate completion and refund events; concurrent award/redeem; partial then full refund; redemption followed by refund recovery; point expiry with concurrent redemption; duplicate referral claims; simultaneous claims against a limited budget; campaign version changes during qualification; property assignment revocation; stale MFA; unauthorized adjustment; audit/outbox atomicity; retry behavior; backup/restore; and cleanup of synthetic accounts. Do not weaken RLS. Run only against isolated disposable PostgreSQL, never the Lovable production database.

## Rollout gate

No award, redemption, expiry, referral code, adjustment control or notification is enabled until Lovable has reconciled and implemented the schema/functions/policies; disposable SQL, API and concurrency tests pass; intended staging identities and permissions are verified; recovery/backup and rollback procedures are exercised; and the business owner approves the rules, customer terms and accounting treatment. Do not infer production readiness from the pure application tests.
