# Production blockers

Production is **not ready**. No production deployment, live payment, hosted database change, customer data migration or infrastructure purchase is authorized in this phase.

## Critical blockers

1. **Managed database contract:** proposal 004 and all future booking/refund/notification/security contracts require reconciliation and authorized application through Lovable. Application-level checks cannot replace database RLS and transaction enforcement.
2. **Verified backup and restore:** current source ownership, export entitlement, recovery owner, Auth configuration transfer and Storage object recovery are unverified. A database dump alone omits Storage bytes.
3. **Administrative authorization:** scoped staff duties, finance separation, final-owner controls, current-session revocation and property restrictions require managed staging acceptance.
4. **Payments:** five additional providers have mocked checkout/verification/refund transport contracts and the Payments desk shows read-only setup status, but customer routing, persistent multi-provider settlement, webhook routes, gateway CRUD, genuine sandbox credentials, merchant capability checks and end-to-end acceptance are absent. Live payment and refund paths remain disabled.
5. **Booking/refund operations:** customer amendments and guest stay requests remain behind unset managed-RPC gates. Proposal 022 now defines an approval-only, versioned request workflow and passed disposable PostgreSQL authorization, concurrency, audit, and no-side-effect tests. Managed staging acceptance, completed reservation revisions, check-out/no-show, payment-bearing amendments, outstanding-balance collection, and the authorized refund workflow remain incomplete.
6. **Media:** private storage buckets and policies are unverified; customer uploads and private downloads must remain disabled.
7. **Messaging/support:** remaining staff queue, pagination, search, assignment and customer-support workflows need persisted and access-scoped acceptance.
8. **Operational records and notifications:** housekeeping and maintenance workflows and their role boundaries remain incomplete. Proposals 016–021 specify booking, vendor, support, and unread-message notification paths with recipient isolation, bounded retries, optional account preferences, read-before-claim checks, and audited retries only for explicit provider rejection. They remain unapplied; provider verification, delivery activation, signed webhooks, broader dead-letter management, and refund notices remain incomplete.
9. **Customer-facing quality:** new workflows still need authenticated mobile/desktop, accessibility, failure, empty-state and persisted-data acceptance.
10. **Delivery evidence:** final local suite, disposable PostgreSQL suite, latest commit Actions success and any actual hosted acceptance must be recorded separately.

## Release controls

- Keep PR #1 in draft until material security and operational blockers pass.
- Keep `PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY` unset unless the exact managed contract is verified in its target staging database.
- Keep `MANAGED_BOOKING_AMENDMENT_RPC_READY` unset until proposal 005 and its staging acceptance checks pass.
- Keep `MANAGED_GUEST_STAY_REQUEST_RPC_READY` unset until proposal 022 is reconciled and its exact hosted authorization, AAL2, RLS, concurrency, audit, and rollback acceptance checks pass.
- Keep uploads disabled without tested bucket policies.
- Do not use production credentials in CI or test databases.
- Do not enable live provider keys, deploy, cut over databases or transfer customer records.
- Revisit current provider pricing and backup terms before a business owner approves hosting or recovery spend.
