# Phase 6B transactional booking amendments

## Current state

`docs/managed-proposals/005_transactional_booking_amendments.sql` is a reviewable
proposal. It has not been applied to Lovable or any hosted database. No
customer-facing amendment control is enabled and no application server call is
connected to the proposed RPC. The proposal is not an operational feature until
the managed owner reconciles it against the live catalog, applies it through
Lovable, and completes the staging checks below.

## Proposed transaction contract

The service-role-only `amend_confirmed_booking` function accepts a booking ID,
the authenticated actor ID, the `bookings.updated_at` value read before quoting,
new dates, guest counts, unit and add-on IDs, promotion ID, a server-produced
immutable quote snapshot, its pricing context, and an audit reason. A stale
`updated_at` is rejected so simultaneous changes cannot silently overwrite one
another.

The function:

- Requires a confirmed booking and a verified, non-anonymous Auth identity.
- Allows the booking customer, a global owner/admin, or staff assigned to that
  booking's property. Support and unrelated property staff are denied.
- Locks the booking, its payment rows, its active allocations, then the pricing
  tables. A booking with any payment other than a failed attempt is held for
  payment/refund review.
- Rechecks date bounds, property-local lead time, minimum/maximum stay, unit
  ownership and activity, guest capacity, add-on eligibility, promotion limits,
  and that every current allocation matches the confirmed booking.
- Compares the quote's pricing context with the current locked property, unit,
  rate-rule, add-on, and promotion rows. Exclusion constraints remain the final
  defense against concurrent inventory conflicts.
- Changes booking dates, guest counts, selected units, allocations, promotion
  redemption counts, total, deposit, and quote in one transaction.
- Appends before/after booking and price snapshots to `booking_amendments`.
  Customers can read their own history; owners/admins and assigned property
  staff can read only their authorized property's history. There is no direct
  insert/update/delete grant for application roles.

## Pricing context contract

The trusted server must build this deterministic JSON object from the same
database rows used by the quote calculation. Arrays are sorted by UUID:

```json
{
  "version": 1,
  "property": {
    "currency": "PHP",
    "timezone": "Asia/Manila",
    "baseOccupancy": 2,
    "extraGuestFeeMinor": 0,
    "cleaningFeeMinor": 0,
    "serviceFeeBps": 0,
    "taxBps": 0,
    "depositBps": 10000,
    "weekendBps": 0,
    "weeklyDiscountBps": 0,
    "monthlyDiscountBps": 0,
    "minNights": 1,
    "maxNights": 60,
    "leadDays": 0
  },
  "units": [],
  "rateRules": [],
  "addons": [],
  "promotion": null
}
```

Each unit object contains `id`, `name`, `basePriceMinor`, `maxGuests`, and
`isActive`. Rate rules contain `id`, `label`, `kind`, `startsOn`, `endsOn`, and
`adjustBps`. Add-ons contain `id`, `name`, `priceMinor`, `chargePer`, and
`isActive`. A promotion contains `id`, `code`, `label`, `kind`, `value`,
`minNights`, `maxRedemptions`, `startsOn`, `endsOn`, `propertyId`, `isDemo`,
and `isActive`. The full context must appear both as the RPC parameter and at
`p_quote.pricingContext`; the database compares both against current rows.

The server must authorize the current Supabase identity before using its
service-role client, load the booking and its current `updated_at`, compute the
new quote with the shared `computeQuote` engine, and include the quote's
currency, nights, guest count, total, deposit, balance, and promotion code in
`p_quote.quote`. Never accept these values or the context directly from browser
input. The service-role key remains server-only. A failed or stale transaction
must prompt the server to reload and quote again; the client must never retry
with a changed price without presenting it to the customer.

The current application has no amendment server function or user interface.
That work must add an availability query which ignores only this booking's own
allocations, preserve current add-ons and promotion selection, compare payment
obligations, call the RPC only after the managed readiness gate is verified,
and invalidate booking/account queries after success. Until then, mutations
remain unavailable.

## Disposable PostgreSQL verification

The repository integration harness should apply this proposal only to its
isolated ephemeral PostgreSQL database and cover:

- A verified owner-customer amendment with changed dates/units/guest count,
  current allocation replacement, updated quote, and immutable before/after
  audit snapshots.
- Rejection for unverified identity, another customer, unrelated property
  staff, invalid capacity, invalid unit/add-on/promotion, and stale quote
  context.
- Rejection when a payment is pending, paid, refunded, or under review.
- Rollback when the requested unit conflicts with another active allocation.
- Concurrent amendments using the same `updated_at` where exactly one succeeds.
- Concurrent amendments of separate bookings to one overlapping unit where one
  succeeds and the other is rejected by inventory protection.
- Promotion count changes and rollback if inventory or validation fails.

Passing disposable PostgreSQL checks proves the proposal against the checked-in
baseline only. It does not verify the live Lovable schema, hosted RLS, or staging
behavior.
