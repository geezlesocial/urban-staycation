# Production blockers

Production is **not ready**. No production deployment, live payment, hosted database change, customer data migration or infrastructure purchase is authorized in this phase.

## Critical blockers

1. **Managed database contract:** proposal 004 and all future booking/refund/notification/security contracts require reconciliation and authorized application through Lovable. Application-level checks cannot replace database RLS and transaction enforcement.
2. **Verified backup and restore:** current source ownership, export entitlement, recovery owner, Auth configuration transfer and Storage object recovery are unverified. A database dump alone omits Storage bytes.
3. **Administrative authorization:** scoped staff duties, finance separation, final-owner controls, current-session revocation and property restrictions require managed staging acceptance.
4. **Payments:** five additional providers have mocked checkout/verification/refund transport contracts and the Payments desk shows read-only setup status, but customer routing, persistent multi-provider settlement, webhook routes, gateway CRUD, genuine sandbox credentials, merchant capability checks and end-to-end acceptance are absent. Live payment and refund paths remain disabled.
5. **Booking/refund operations:** proposals 022 and 023 define approval-only guest requests and caller-bound, MFA-protected check-in/check-out/completion/no-show operations. Both passed disposable PostgreSQL authorization, concurrency, inventory, ledger-gate, audit, and no-side-effect tests. Their hosted gates remain closed. Housekeeping, maintenance, security-deposit reconciliation, actual payment-bearing amendments, and an authorized refund workflow remain incomplete.
6. **Media:** private storage buckets and policies are unverified; customer uploads and private downloads must remain disabled.
7. **Messaging/support:** remaining staff queue, pagination, search, assignment and customer-support workflows need persisted and access-scoped acceptance.
8. **Operational records and notifications:** proposals 025–026 specify locally tested housekeeping and maintenance workflows with property-scoped roles, inventory blocks, independent inspection, and transactional task notifications. Proposals 016–024 specify booking, stay-request, vendor, support, and unread-message notices with recipient isolation, bounded retries, optional account preferences, read-before-claim checks, and audited retries only for explicit provider rejection. The managed proposals remain unapplied; provider and sender verification, delivery activation, signed webhooks, broader dead-letter management, renter/vendor operations views, and refund notices remain incomplete.
9. **Customer-facing quality:** new workflows still need authenticated mobile/desktop, accessibility, failure, empty-state and persisted-data acceptance.
10. **Delivery evidence:** final local suite, disposable PostgreSQL suite, latest commit Actions success and any actual hosted acceptance must be recorded separately.

## Release controls

- Keep PR #1 in draft until material security and operational blockers pass.
- Keep `PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY` unset unless the exact managed contract is verified in its target staging database.
- Keep `MANAGED_BOOKING_AMENDMENT_RPC_READY` unset until proposal 005 and its staging acceptance checks pass.
- Keep `MANAGED_GUEST_STAY_REQUEST_RPC_READY` unset until proposal 022 is reconciled and its exact hosted authorization, AAL2, RLS, concurrency, audit, and rollback acceptance checks pass.
- Keep `MANAGED_BOOKING_OPERATIONS_RPC_READY` unset until proposals 001, 012, 022, and 023 are reconciled and hosted role-scope/AAL2, inventory, payment-ledger, idempotency, and state-transition checks pass.
- Keep `MANAGED_UNIT_OPERATIONS_RPC_READY` unset until proposal 025 and its exact dependencies pass hosted property isolation, MFA/AAL2, checkout task creation, inspection, inventory exclusion, and check-in readiness acceptance.
- Keep `MANAGED_UNIT_ASSIGNMENT_DIRECTORY_READY` unset until proposal 027 passes hosted AAL2, confirmed-identity, property-scope, eligible-role filtering, and function ACL checks; it also requires the unit-operations gate.
- Keep uploads disabled without tested bucket policies.
- Do not use production credentials in CI or test databases.
- Do not enable live provider keys, deploy, cut over databases or transfer customer records.
- Revisit current provider pricing and backup terms before a business owner approves hosting or recovery spend.
