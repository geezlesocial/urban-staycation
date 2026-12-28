# Phase 9 — Booking operations implementation checkpoint

This is local synthetic implementation evidence. The managed proposals remain
unapplied to hosted databases and the feature gates below remain closed.

## Implemented managed contracts

### Guest stay requests — Proposal 022

- Verified booking owners can submit early check-in, late check-out, date
  change, stay extension, unit change, guest-count, extra-service, and
  cancellation/refund-review requests.
- Payload validation, idempotency, booking-row serialization, one-open-request
  limits, append-only history, scoped RLS, property staff MFA, and optimistic
  request versions are enforced in SQL.
- Approval is a decision for later reconciliation. It does not modify dates,
  guests, unit allocations, prices, payments, refunds, deposits, or ledger
  entries. Requests can remain `approved_pending_reconciliation` until a
  separately accepted operation completes the change.
- Renter booking detail and the administrator booking desk expose the workflow
  behind `MANAGED_GUEST_STAY_REQUEST_RPC_READY`.

### Atomic staff stay operations — Proposal 023

- The reservation state machine now models `confirmed -> checked_in ->
checked_out -> completed` and `confirmed -> no_show`, with terminal states
  enforced by a database transition guard.
- The caller-bound RPC requires an active confirmed identity, verified TOTP
  MFA/AAL2, and an owner/admin or matching-property admin/staff role. It uses a
  booking row lock and caller-supplied idempotency key.
- Check-in requires the guest-verification acknowledgement and complete,
  active unit allocations for the reservation. The acknowledgement is stored
  as a boolean; no identity document or sensitive verification detail is
  stored.
- Check-out is unavailable before the property-local departure date. It fails
  closed when the payment ledger has a pending item, a review exception, a
  currency mismatch, an inconsistent refund, or net settled payments unequal
  to the reservation total. It also waits for unresolved guest stay requests.
- A no-show can be recorded only on or after the departure date and releases
  the booking's active unit allocations. It does not create a refund or change
  payments.
- Completion is a separate post-checkout state and is blocked while stay
  requests remain unresolved. Booking events retain the transition and
  operation key atomically. Direct authenticated table writes do not perform
  these operations.
- Admin controls are wired behind the server-only
  `MANAGED_BOOKING_OPERATIONS_RPC_READY` gate. The former event-only check-in
  path is removed. The notification contract queues check-in on `checked_in`,
  check-out on `checked_out`, and an eligible review invitation on `completed`.

## Disposable PostgreSQL evidence

The repository's isolated PostgreSQL 17.6 harness applies proposals 022 and 023. Proposal 022 covers identity ownership, malformed requests, concurrent
idempotency, cross-guest RLS, direct-write denial, AAL2 review, version
conflicts, withdrawal, audit history, and no-side-effect approval.

Proposal 023 tests property-scope and AAL2 denial, required identity
verification, inventory allocation, duplicate concurrent check-in and checkout,
idempotency-key conflict, active guest-request blocking, unpaid-ledger blocking,
successful settled check-out and completion, no-show timing and inventory
release, event audit, and direct-write denial. Email foundation tests verify
that `checked_out` queues the existing checkout notice and `completed` queues
the review invitation. Proposal 024 queues deduplicated renter notices after request submission, staff information requests, approval, decline, and withdrawal. Applicant responses remain in the versioned request history and do not send a misleading second submission email. Tests verify template validation, recipient isolation, idempotent suppression, demo suppression, safe delivery claims, and exclusion of request messages from email payloads. Tests use synthetic identities and local data only.

This evidence does not authorize a hosted schema change, enable a gate, prove
hosted MFA/RLS behavior, or activate outbound delivery.

## Remaining operations work

- Housekeeping tasks, staff assignments, inspection/readiness, cleaning-time
  inventory blocks, maintenance work orders, out-of-service units, and safe
  maintenance release still need a managed proposal and dashboards. Checkout
  currently does not schedule housekeeping; inventory must not be treated as
  operationally ready until that workflow exists.
- The model has a booking deposit/down-payment but no separate security-deposit
  instrument or reconciliation lifecycle. Proposal 023 checks only the
  existing booking payment ledger against `total_minor`; it does not claim
  security-deposit settlement.
- Reservation change requests still need a reviewed quote, inventory and
  settlement reconciliation transaction. Refund requests do not issue refunds.
- The admin desk has state-aware operation controls; renter screens still need
  fuller arrival/check-out instructions and operational decision history. The
  vendor operations UI remains blocked by its existing marketplace gate.
- Proposals 016–021 provide a disabled transactional email foundation, booking
  lifecycle events, account preferences, and audited retry protections. Sender
  and domain verification, synthetic test email, signed provider webhooks,
  richer delivery diagnostics, refund events, and request/housekeeping notices
  remain open. Ambiguous provider outcomes must never be retried automatically.
- The booking transition requires settled ledger total to equal the quoted
  amount exactly. Any future fees, deposits, refunds, or credits need a
  separately accepted accounting reconciliation contract before changing that
  predicate.

## Readiness gates

- Keep `MANAGED_GUEST_STAY_REQUEST_RPC_READY` unset until proposal 022 is
  reconciled, applied through the managed workflow, and passes hosted
  ownership, RLS, AAL2, concurrency, audit, and no-side-effect checks.
- Keep `MANAGED_BOOKING_OPERATIONS_RPC_READY` unset until proposal 023 and its
  dependencies are reconciled/applied and hosted authorization, inventory,
  payment-ledger, idempotency, and state-transition checks pass.
- Keep `STAFF_POLICY_VERIFIED` and `MANAGED_VENDOR_APPLICATION_RPC_READY`
  unset until their independent acceptance requirements pass.
- No hosted database or project binding changed. Live payment, payout, and
  email delivery remain disabled. Vehicle rental remains deferred.
