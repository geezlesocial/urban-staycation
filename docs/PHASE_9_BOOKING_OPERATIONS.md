# Phase 9 — Booking operations implementation checkpoint

This checkpoint adds the first managed, transaction-tested stay-request workflow.
The managed proposal is not applied to any hosted database. Customer and staff
screens only expose it when the server-only
`MANAGED_GUEST_STAY_REQUEST_RPC_READY=true` gate is set and the existing secure
environment policy allows the operation. Leave the gate unset until the managed
schema owner accepts and verifies proposal 022 against the intended project.

## Implemented in this increment

- Guests with a confirmed email can submit early check-in, late check-out, date
  change, stay extension, unit change, guest count, additional service, and
  cancellation/refund review requests from a booking they own.
- Database validation rejects malformed request payloads. Requests are
  idempotent by caller-supplied request key, serialize against the booking row,
  and enforce one open request per booking and request type.
- Scoped staff can request more information, record a decline, or approve a
  request for later reconciliation. The database requires verified staff MFA
  and optimistic request versions. Guest responses and withdrawals are also
  versioned.
- Request and decision history is append-only for application roles. Guest and
  property-scoped staff reads are protected by RLS.
- An approval does not alter booking dates, guests, units, availability,
  payment, refund, deposit, or ledger entries. Requests that need a new quote or
  inventory check remain `approved_pending_reconciliation` until a separately
  accepted transaction handles them.
- The renter booking page and administrator booking desk are wired behind the
  closed readiness gate. Booking views refresh periodically so a request
  decision becomes visible. No outbound email is queued by this proposal.

## Disposable PostgreSQL evidence

The repository's existing isolated PostgreSQL 17.6 integration harness applied
proposal 022 and exercised the complete request path. It passed ownership and
email-verification checks, malformed-payload rejection, idempotent and
concurrent duplicate submission, cross-guest RLS isolation, denied direct
table writes, AAL2 staff review, information request/response, stale-version
rejection, withdrawal, concurrent decision conflict, event history, and the
assertion that approval leaves reservation, inventory, and payment rows
unchanged. Missing unit/service arrays are rejected explicitly, avoiding SQL
NULL becoming a valid request through three-valued boolean logic.

This test is local synthetic evidence. It does not approve hosted schema
changes, enable the gate, send notifications, or prove hosted MFA, RLS,
Realtime, or Supabase Auth behavior.

## Remaining operations work

- The base booking state machine still has `completed` as its check-out state;
  it does not yet distinguish checked-out, no-show, and post-stay completion.
- Check-in is recorded in booking events, but a managed atomic staff RPC and
  duplicate-proof check-in/check-out/no-show lifecycle are still needed.
- Outstanding-balance and security-deposit reconciliation must be derived from
  an approved settlement ledger before check-out can be marked complete.
- Housekeeping tasks, inspections, staff assignment, maintenance work orders,
  out-of-service inventory, and safe maintenance release are not implemented.
- Request status is available in renter/admin views, but lifecycle email
  notifications require a separately reviewed outbox/template proposal.
- Confirmed full/partial refund events and guest-request decision notices are
  not part of the email event contract yet. Existing delivery is synthetic and
  remains disabled for real recipients.
- Actual quote recalculation and inventory replacement remain handled only by
  the existing amendment contract and its payment-obligation gate. Approval of
  a guest request cannot invoke it without a newly quoted, authorized action.
- Vendor reservations and unit operations must remain property-tenant scoped;
  marketplace readiness remains gated.

## Next implementation sequence

1. Define managed staff check-in, checked-out, and no-show RPCs with booking
   locks, event deduplication, local property-time rules, settlement checks,
   and post-checkout housekeeping creation. Test conflicts and rollback in the
   disposable database before changing the admin actions.
2. Add housekeeping and maintenance records with property-scoped RLS,
   assignment/revocation, readiness, inventory blocking, and safe release.
3. Add a separate transactional email contract for stay-request decisions and
   operational work items. Preserve delivery-off defaults and the existing
   ambiguous-provider-outcome protections.
4. Extend vendor operational views only after the vendor application security
   gate and property membership contract are accepted.

No hosted project or binding was changed in this increment. The recovery
acceptance remains preserved. `STAFF_POLICY_VERIFIED`,
`MANAGED_VENDOR_APPLICATION_RPC_READY`, and
`MANAGED_GUEST_STAY_REQUEST_RPC_READY` remain unset.
