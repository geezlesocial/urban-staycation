# Modular platform architecture and future vehicle add-on contract

## Status and scope

This document establishes architecture decisions for My Urban Staycation. Accommodation booking remains the only operational product priority. Vehicle rental is a future add-on design only: this document does not add customer routes, fleet data, vehicle booking logic, provider configuration, hosted schema, or activation switches.

The recovery project remains quarantined pending the separately approved P0 read-only verification. Existing staff authorization, MFA, RLS, application bindings, and fail-closed readiness flags remain authoritative. No module is considered production-ready because a UI route or environment variable exists.

## Architecture decisions

### 1. Start with a modular monolith

Keep one deployable application and the existing managed PostgreSQL platform. Split code by business capability and enforce boundaries through typed server contracts, database ownership, RLS, and integration tests. Do not introduce microservices, duplicate Auth, or a generalized booking engine before scale and operational evidence justify them.

The initial accommodation module continues to own property, unit, availability, quote, reservation, guest-arrival, and accommodation lifecycle rules. Existing booking behavior should be extended through reviewed contracts instead of rewritten to fit a future vehicle abstraction.

### 2. Share platform capabilities; separate product rules

Authentication, identity, verified profiles, authorization primitives, provider adapters, the financial ledger, notification delivery, support, messaging, CMS/media, analytics, audit, and platform settings are shared capabilities. A capability may be reused only through a contract that supplies a verified actor, module, tenant/resource scope, idempotency identity, and audit context.

Accommodation and future vehicle rental retain separate inventory, pricing, constraints, reservation state machines, legal agreements, and operational workflows. A shared payment adapter does not make deposits, rental fees, nightly rates, commissions, refunds, or settlement rules interchangeable.

### 3. Treat modules as server-owned capabilities

The proposed module registry is server-owned. A client-visible feature flag is presentation only and never grants data access. Every operation also checks the existing identity, role, MFA/assurance, tenant membership, resource scope, and database policy.

Each module manifest should contain:

| Field                                             | Purpose                                                                           |
| ------------------------------------------------- | --------------------------------------------------------------------------------- |
| Stable module ID and manifest version             | Namespaced identity and compatibility checks                                      |
| Lifecycle state                                   | `planned`, `implemented`, `ready_disabled`, `enabled`, `paused`, or `retired`     |
| Required modules and shared capabilities          | Dependency graph; cycles are rejected                                             |
| Required schema and migration versions            | Confirms the accepted database contract is present                                |
| Readiness predicates                              | Security, provider, operational, backup, and test gates                           |
| Configuration schema                              | Typed, server-side, secret references only; no secret values in browser responses |
| Permission capabilities                           | Exact actions and resource scopes the module may request                          |
| Routes, jobs, storage buckets and Realtime topics | Inventory of surfaces that must be protected or absent                            |
| Activation version, actor and audit reference     | Concurrency control and attributable state changes                                |

`enabled` is valid only when every dependency is enabled and every readiness predicate passes. Any missing, stale, unknown, or errored predicate resolves to disabled. A module can be paused without deleting its records. Retirement is a separately reviewed lifecycle, not a cascade delete.

### 4. Activation is an audited transaction

The future Modules & Add-ons area belongs under the administrator's existing Platform settings section. It should show, per module, lifecycle state, dependency status, permission scope, configuration completeness, readiness evidence, activation state, last change, and audit reference.

Only an MFA-verified global owner may activate or pause a module. Admins may inspect readiness and manage only explicitly delegated non-security settings. Every mutation must use a server RPC that:

1. Revalidates the caller's confirmed identity, required AAL, global owner grant, and module-specific permission.
2. Locks the registry row and checks an expected version.
3. Re-evaluates dependencies and readiness in the same transaction as the state change.
4. Writes the state and a redacted audit event atomically.
5. Rejects stale, repeated, or partially configured requests without changing state.

Until that managed registry contract and hosted authorization are accepted, the settings area is an architecture/readiness plan only. Do not render a misleading live toggle or infer hosted state from repository constants.

## Shared service contracts

| Shared capability                                    | Contract boundary                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth and profiles                                    | Auth user ID is the identity key. Email confirmation, anonymous status, account state, and session assurance are verified server-side. Modules never authorize from editable profile metadata.                                                                                                        |
| Authorization and tenants                            | Compose global roles, module capability, active membership, and resource scope. Database RLS and RPC checks remain final. Revocation takes effect immediately for queries, Storage, and Realtime.                                                                                                     |
| Vendors                                              | Reuse identity and vendor onboarding primitives, but store module-scoped memberships and assignments. Approval for one module grants no access to another module's inventory, bookings, finance, or credentials.                                                                                      |
| Payments                                             | Shared provider adapters accept a module-owned, server-priced obligation with currency, amount in integer minor units, idempotency key, and source reference. A redirect or client claim never proves payment.                                                                                        |
| Financial ledger, refunds, commissions and payouts   | Append-only, currency-specific entries with source module, source object, policy version, provider reference, and idempotency identity. Historical allocation snapshots never depend on today's commission setting. Payout execution and refund settlement use separate approvals and reconciliation. |
| SMTP, email APIs, SMS, push and in-app notifications | Shared delivery outbox with module-owned templates, consent/purpose, recipient authorization, retry/deduplication, provider status, and redacted audit. Delivery failure is visible and does not mutate a booking.                                                                                    |
| Messaging and support                                | Shared conversation membership and staff routing. Every message or attachment keeps its module and resource scope; cross-module lookup is denied by default. Presence and Realtime topics are not authorization.                                                                                      |
| Promotions, loyalty and affiliate                    | Shared campaign/attribution primitives may apply only to explicitly eligible modules. Each product snapshots its own price and reward policy. A vendor, affiliate, customer, and driver are distinct capabilities.                                                                                    |
| CMS and media                                        | Shared private media lifecycle, processing, usage references, and publication controls. A module receives scoped object references; public URLs do not grant access to private uploads.                                                                                                               |
| Analytics, reporting, audit and settings             | Shared aggregation and audit infrastructure with module/source identifiers. Reports preserve original currency and avoid leaking cross-tenant rows. Security settings require owner-level controls and immutable audit context.                                                                       |

Cross-module events should use a versioned outbox envelope containing `event_id`, `source_module`, `schema_version`, `tenant_id` when applicable, `source_id`, `occurred_at`, and an idempotency key. Payloads carry the minimum necessary data; secrets, authentication tokens, payment credentials, and unnecessary personal data are prohibited. Consumers must tolerate retries and out-of-order delivery.

## Future vehicle rental bounded context

When property-platform acceptance is complete, vehicle rental should be implemented as an independently tested add-on. The proposed database namespace is `vehicle_rental`; it is not to be created or applied now. A first design should include:

- **Fleet and inventory:** vehicles, vendor/fleet ownership, vehicle class and capacity, registration/operating status, service schedule, maintenance blocks, and verified availability. A vehicle is not an accommodation unit.
- **Driver eligibility:** driver identity and licence verification state, jurisdiction/expiry requirements, age and policy eligibility. Minimize retained identity documents, use private storage and documented retention/deletion, and integrate an approved verification provider before collecting sensitive evidence.
- **Vehicle-specific reservations:** a vehicle reservation and allocation model with its own overlap/exclusion constraints, quote snapshot, pickup/return locations and times, extensions, late return, cancellations, no-show, and dispute lifecycle. Do not reuse accommodation booking enums or unit inventory constraints.
- **Pricing:** time-based rental rates, duration bands, mileage allowances, excess mileage, fuel, taxes, optional equipment, location fees, and vehicle-specific discounts. Store a versioned quote and accepted terms; calculate on the server.
- **Agreements and insurance:** immutable agreement and coverage-option versions attached to the accepted reservation, with clear eligibility, exclusions, jurisdiction, and customer acknowledgment. Insurance provider integration and legal review are release gates.
- **Pickup, return and condition:** verified handover/return actor, timestamp and location; odometer and fuel readings; vehicle condition checklist; private, integrity-checked damage photographs; customer acknowledgment; and dispute/audit records.
- **Deposits and damage claims:** distinguish authorization/hold from captured funds, rental charge from security deposit, and estimate from finalized damage claim. Release, capture, partial refund, and dispute workflows require an approved provider capability and immutable ledger entries.
- **Maintenance and availability:** confirmed maintenance blocks prevent new allocations. An active rental cannot be silently reassigned. Conflicts require a version-checked operational resolution and customer notification.

Vehicle reservation lifecycle must be explicitly designed and versioned, for example `draft → quoted → held → awaiting_payment → confirmed → picked_up → returned → inspection_pending → completed`, with separately specified `cancelled`, `expired`, `declined`, `disputed`, and exception transitions. The exact states require business and legal review before implementation. Do not force the rental lifecycle into the accommodation state machine.

Vehicle tables, RLS policies, RPCs, Realtime topics, Storage paths, and test fixtures must be separately namespaced and independently accepted. Shared service access is through narrowly scoped contracts, not broad grants between schemas. Fleet vendors receive only active vehicle-rental memberships and assigned fleet resources; accommodation vendor memberships do not imply fleet access.

## Modules & Add-ons administration roadmap

The future settings section should be delivered in these stages:

1. **Read-only registry:** list module manifests and explain dependency/readiness blockers. Do not claim that repository metadata proves a hosted module is installed or enabled.
2. **Configuration:** expose typed nonsecret settings with server validation, version checks, secret-manager references, and audit. Mask secret status; never return secret values.
3. **Readiness evidence:** show the exact schema version, policy/test evidence, provider capability, backup/restore evidence, and acceptance record required by each module.
4. **Owner activation controls:** add only after the transactional registry RPC, MFA enforcement, rollback behavior, audit, and denial tests pass in a disposable database and approved hosted staging.
5. **Pause and retirement:** support safe pause, in-flight work handling, data retention/export, and versioned retirement. Deactivation must not delete reservations or financial history.

## Delivery order and release gates

1. Complete P0 recovery verification and retain the existing quarantine and authorization gates until independent hosted evidence passes.
2. Finish and accept the accommodation platform's administrator, renter, and vendor workflows. Resolve managed-schema and policy prerequisites through the authorized managed workflow; do not claim a UI is operational while its backend gate is unset.
3. Accept accommodation payment, ledger, refunds, customer support, media, backup/restore, tenant isolation, responsive accessibility, and operational runbooks.
4. Implement and test the module registry and fail-closed activation mechanism for the property module without changing existing booking semantics.
5. Only after an explicit accommodation release acceptance, approve the vehicle domain contract, business/legal rules, vendor/driver policies, provider capabilities, data-retention plan, backup design, and disposable test matrix.
6. Build the vehicle add-on behind a disabled module state. Test independent inventory races, pricing, lifecycle, tenant/driver access, provider idempotency, deposit/release/refund, maintenance, agreement snapshots, and audit before any staging enablement.

No vehicle route, nav link, schema, live provider, or customer-facing placeholder should appear before its independently approved implementation exists. Local synthetic design and contract tests may be added after the property platform reaches its acceptance gate.

## Acceptance checklist for a future add-on

- Dependency graph is acyclic, version-pinned, and missing dependencies fail closed.
- Unauthorized, non-MFA owner, stale-version, disabled-module, cross-tenant, revoked-membership, direct REST, Storage, Realtime, and RPC requests are denied.
- Positive access works only for the intended module capability and tenant/resource scope.
- Concurrent activation, approval, allocation, refund, and duplicate event requests are idempotent and transactional.
- Provider secrets remain server-side; tests use synthetic credentials and no real transactions.
- Module state changes, security actions, and financial changes have append-only, redacted audit evidence.
- Pause, rollback, recovery, backup/restore, data retention, and customer communication are rehearsed.
- Desktop/mobile accessibility and browser acceptance pass on the exact commit.
- Hosted staging acceptance is separately reviewed; no production deployment or live activation follows automatically.
