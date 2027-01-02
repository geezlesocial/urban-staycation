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

### Housekeeping and maintenance — Proposals 025 and 026

- A committed check-out event creates one pending turnover task per allocated
  unit in the same transaction and moves the unit to `turnover`.
- A second staff operation cannot check a reservation in while any allocated
  unit is not ready or has an active maintenance block covering the local
  arrival date.
- Managers with AAL2 can assign property-scoped staff/housekeeping users.
  A worker can start and finish the assigned task; a different manager/staff
  identity must record the inspection result. Failed inspections require a
  reason and reopen the work. A passing inspection marks the unit ready only
  when no other applicable work or inventory block remains.
- Maintenance work orders and their `unit_allocations` block are created
  atomically. The existing exclusion constraint rejects overlap with a
  reservation or another block. The block is released only after an inspected
  maintenance completion. Direct task/status writes are denied; task history
  is append-only to application roles.
- Proposal 025 passes disposable PostgreSQL checks for transactional checkout
  task creation, the check-in readiness guard, property-scoped RLS, AAL2,
  assignment, inspection/rework, idempotency, stale versions, maintenance
  overlap rejection, and concurrent duplicate suppression. The proposal is
  not applied to a hosted database. The protected administrator queue and
  controls are implemented behind the managed readiness gate.
- Proposal 026 queues deduplicated notices in the same transaction as
  housekeeping task creation, assignment, inspection readiness, rework, and
  successful inspection. Recipients are property scoped, demo stays are
  suppressed, and private work notes are excluded from email payloads. The
  email worker remains disabled unless its existing delivery gates pass.
- The administrator queue displays append-only task history and staff notes
  under the same property-scoped RLS contract.
- Proposal 029 adds a disabled-by-default email outbox event for a committed
  `no_show` booking event. The notice is deduplicated by booking, suppresses
  demo bookings/properties, and states that payment/refund information is
  separate pending reconciliation. It never creates or changes a financial
  record. Disposable PostgreSQL checks cover the authorized transition,
  idempotent replay, and demo suppression.
- The administrator bookings view includes caller-scoped arrival and
  departure schedules for the next 14 property-local days. It shows confirmed
  arrivals not already checked in and active stays awaiting departure. Guest
  contact details are not selected for this read path. Booking decisions
  remain protected by proposal 023 and its separate managed readiness gate.
- Proposal 027 adds a property-scoped, read-only eligible assignee directory.
  The directory requires a confirmed identity and AAL2, returns only IDs,
  display names and scoped roles, and grants execution only to `authenticated`.
  The admin UI can assign or reassign work to eligible team members when its
  separate readiness gate is accepted; otherwise the existing assign-to-self
  control remains in use.
- Disposable PostgreSQL tests verify task event/outbox transaction coupling,
  recipient property isolation, idempotent assignment notices, property-scoped
  history reads, directory MFA and tenant isolation, directory ACLs, and each
  task decision event. No provider delivery is attempted.

### Resend provider delivery diagnostics — Proposal 028

- A disabled-by-default callback contract verifies Resend's Svix signature
  against the exact bounded request bytes, allows current/previous secret
  rotation, and rejects stale, future-dated, malformed, or altered requests.
- Only normalized event metadata and a body digest are persisted. Event IDs
  are idempotent; reusing an ID with changed contents fails. Callbacks update
  diagnostic history only and cannot change booking, payment, refund, outbox
  retry, or preference state.
- The callback writer uses a service-only RPC with no direct table access.
  AAL2 global managers can read normalized event history; worker and
  ordinary-user reads are denied. Proposal 028 is local-only and unapplied.
- Postmark callback intake remains unimplemented because it needs a separate
  HTTPS, Basic Auth, ingress IP allowlist, and replay-protection design.
- Synthetic signature, rotation, tampering, timestamp, payload normalization,
  duplicate, conflict, unsupported-event, and SQL ACL checks use local
  fixtures only. No email is sent.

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

- Proposals 025–027 define property-scoped housekeeping and maintenance
  operations, transactional task notices, eligible staff assignment, and the protected administrator
  queue. The admin actions remain gated pending managed acceptance. Renter
  operational decision history, vendor operations screens, inventory calendars
  beyond the existing unit allocation calendar, and hosted acceptance remain
  open.
- Proposal 030 is locally verified as a proposal-only refund boundary. It
  covers customer request and withdrawal, manager AAL2 review, the booked
  cancellation-policy snapshot, captured amount and concurrent cumulative
  reservations, one service claim, exact provider-result reconciliation, and
  a deduplicated notice only after provider-confirmed completion. Renter booking
  details now expose request/history/withdrawal controls and the administrator
  Refunds view exposes a global-manager AAL2 review queue behind the separate
  `MANAGED_REFUND_RECONCILIATION_RPC_READY` gate. Approval only reserves a
  provider reconciliation item; no provider call is made by the dashboard. No
  live or sandbox provider refund was sent. The booked policy is evaluated at the
  recorded terminal booking event, not at a later administrator review time.
  Security-deposit lifecycle/accounting remains separate work.
- Proposal 025 uses scheduled maintenance inventory blocks and a `maintenance`
  state for units out of service; it does not model work-order parts, vendor
  invoices, or repair-cost accounting.
- The model has a booking deposit/down-payment but no separate security-deposit
  instrument or reconciliation lifecycle. Proposal 023 checks only the
  existing booking payment ledger against `total_minor`; it does not claim
  security-deposit settlement.
- Reservation change requests still need a reviewed quote, inventory and
  settlement reconciliation transaction. Proposal 030's refund boundary is
  described above and remains proposal-only; the administrator queue can review
  a request but cannot settle a refund. Security-deposit collection/release/
  forfeit accounting remains a separate missing instrument.
- The admin desk has state-aware operation controls. Renter booking cards now
  include property-local check-in/check-out times and the latest status event;
  full request history and host-provided arrival/access instructions still need
  a dedicated booking-detail flow. The vendor operations UI remains blocked by
  its existing marketplace gate.
- Proposals 016–021 and 024–031 provide a disabled transactional email
  foundation, booking and stay-request events, account preferences, audited
  retry protections, operational task notices, and disabled Resend delivery
  diagnostics. The Postmark callback now has a strict parser, HTTPS Basic Auth,
  and normalized idempotent storage proposal; Postmark does not support HMAC
  signatures. Sender/domain verification, provider credential verification,
  trusted-edge IP filtering, an authorized synthetic test-email workflow, and
  hosted callback acceptance remain open. Proposal 030 adds a refund-settled
  template and queue event, but provider delivery and hosted activation remain gated.
  Ambiguous provider outcomes must never be retried automatically.
- The booking transition requires settled ledger total to equal the quoted
  amount exactly. Any future fees, deposits, refunds, or credits need a
  separately accepted accounting reconciliation contract before changing that
  predicate. Provider claims and provider-result recording remain service-role
  operations and are not exposed through either dashboard.

## Readiness gates

- Keep `MANAGED_GUEST_STAY_REQUEST_RPC_READY` unset until proposal 022 is
  reconciled, applied through the managed workflow, and passes hosted
  ownership, RLS, AAL2, concurrency, audit, and no-side-effect checks.
- Keep `MANAGED_BOOKING_OPERATIONS_RPC_READY` unset until proposal 023 and its
  dependencies are reconciled/applied and hosted authorization, inventory,
  payment-ledger, idempotency, and state-transition checks pass.
- Keep `MANAGED_UNIT_OPERATIONS_RPC_READY` unset until proposal 025 and its
  dependencies are reconciled/applied and hosted tenant isolation, AAL2,
  concurrent inventory exclusion, turnover, inspection, and recovery checks
  pass.
- Keep `STAFF_POLICY_VERIFIED` and `MANAGED_VENDOR_APPLICATION_RPC_READY`
  unset until their independent acceptance requirements pass.
- No hosted database or project binding changed. Live payment, payout, and
  email delivery remain disabled. Vehicle rental remains deferred.
