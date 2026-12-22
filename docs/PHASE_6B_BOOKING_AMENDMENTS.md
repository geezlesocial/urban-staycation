# Phase 6B transactional booking amendments

## Current state

The customer amendment interface and server quote/accept path are implemented.
They remain hidden and reject writes unless the server-only
`MANAGED_BOOKING_AMENDMENT_RPC_READY=true` flag is set after the managed owner
reconciles and applies proposal 005 through Lovable and verifies it in staging.
Proposal 005 has not been applied to Lovable or any hosted database. The
application path has passed local static, unit and production-build checks, but
has not yet passed its full disposable PostgreSQL workflow or hosted acceptance.

The currently exposed path is limited to the authenticated, verified customer
who owns a confirmed reservation with no payment rows except failed attempts.
Staff mutation UI and balance collection are not connected. The page explicitly
states that it takes no payment and any balance must be arranged with the team.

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
  booking's property. Non-customer staff need a verified MFA factor; support
  and unrelated property staff are denied. Staff session assurance must also
  be checked by the application before any future staff interface calls it.
- Locks the booking, its payment rows, active allocations, pricing tables, and
  all current/target units in stable UUID order. Promotions use a
  `SHARE ROW EXCLUSIVE` table lock before unit acquisition so concurrent
  amendments cannot both hold compatible `SHARE` locks and deadlock while
  upgrading to update redemption counts. A booking with any payment other
  than a failed attempt is held for payment/refund review.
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
- Appends a customer-visible `booking_events` history entry and a durable
  `booking.amended` notification-outbox event in the same transaction. Delivery
  workers and delivery status are still outstanding.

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

The server authorizes the current verified Supabase identity before using its
service-role client, loads the booking and its current `updated_at`, computes
the new quote with the shared `computeQuote` engine, and includes the quote's
currency, nights, guest count, total, deposit, balance, and promotion code in
`p_quote.quote`. Never accept these values or the context directly from browser
input. The service-role key remains server-only. A failed or stale transaction
must prompt the server to reload and quote again; the client must never retry
with a changed price without presenting it to the customer.

The customer interface supports date, guest-count and unit changes, preserves
existing add-ons and promotions, checks availability while excluding only this
booking's own allocations, displays a server-calculated total, and requires an
explicit accept action. The final server call recomputes the quote, verifies
the accepted total and booking revision, then calls the transactional RPC.
Booking queries are invalidated after success. The managed readiness gate is
still unset, so the application is not currently operational against the
managed database. Payment-bearing reservations remain routed to staff review;
refunds and outstanding-balance collection are future work.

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

Run #65 passed proposal 005 in disposable PostgreSQL after sorted unit locks
were added. A second competing-promotion schedule in run #66 reproduced a
promotion table-lock upgrade deadlock. Proposal 005 now takes a
`SHARE ROW EXCLUSIVE` lock on promotions before locking affected units, which
serializes writers while preserving table locks that prevent pricing phantoms.
The correction passed proposal 005 in disposable PostgreSQL in run #67.
Passing disposable PostgreSQL checks validates the proposal against the checked-in baseline only;
it does not verify the live Lovable schema, hosted RLS, or staging behavior.
