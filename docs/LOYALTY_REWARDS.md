# Urban Rewards status and operating contract

**Current status: PARTIALLY IMPLEMENTED — deterministic rules only.** The repository contains pure TypeScript validation and calculation functions with synthetic unit tests. There is no customer/admin screen, persisted program, points ledger, scheduled expiry, database transaction, RLS policy, or live award/redemption operation. The calculations are not evidence that points have been issued.

## Implemented application rules

- Programs are versioned and currency-specific. Tier thresholds must be ordered and define at least one tier.
- Points are calculated only from a trusted `booking_completed` event for a completed, non-demo booking with an eligible property/category and currency. The function returns a deterministic idempotency key; it does not write a ledger.
- Membership tier selection uses both completed-stay and lifetime-spend thresholds in the program currency.
- Redemption calculation previews available-point, minimum/maximum, currency, subtotal cap and integer-value limits. It never reserves or deducts points.
- Refund reversal uses cumulative refunded value so a full refund reverses the exact original points. The caller must supply a trusted immutable award snapshot.
- Promotion multipliers are bounded and all monetary/point arithmetic uses integer values.

## Required managed data and operations

See [managed proposal 008](managed-proposals/008_rewards_referrals.md). Before activation, Lovable must reconcile it against the existing catalog and provide an append-only ledger, immutable program versions, expiry/reversal rows, idempotency constraints, RLS, audit and atomic server functions. Customer and staff identity, property assignment, booking completion, refund and eligible-spend values must come from authorized server/database records, not browser input.

The database must atomically recheck a booking's currency, program version, available balance, property eligibility and redemption cap while inserting the reservation pricing snapshot and ledger debit. Award, refund reversal, expiry and adjustment operations require unique source keys. Concurrent duplicate completion events or redemption requests must have one committed effect. Reversal may create a negative/recovery balance when already-spent points are later refunded; policy for recovery and customer communication requires owner approval.

## Activation gates

Keep awards, redemption, adjustment, expiry and admin controls unavailable until the managed schema, direct API denials, race tests, MFA/role scope, audit events, backup/restore and owner-approved terms are verified in isolated staging. Do not include demo bookings in genuine reports. Do not combine balances or thresholds across currencies without an explicitly approved conversion snapshot and accounting policy.
