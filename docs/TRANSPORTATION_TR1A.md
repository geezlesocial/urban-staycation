# Transportation marketplace TR-1A foundation

## Scope and release state

This checkpoint contains isolated, pure TypeScript domain contracts and tests for the future `transportation_marketplace` module. The source catalog is descriptive and marks every category `unconfigured`. Nothing in this directory is imported by an application route, dashboard, authentication flow, accommodation service, background worker, provider adapter, or database layer.

This work does not create a database schema, migrations, persistent records, roles, accounts, providers, routes, navigation, browser activation, or paid services. It does not establish production availability, transactional double-booking prevention, hosted authorization, or a legal determination that any service category may operate.

## Boundaries

- `types.ts` defines category, booking mode, fulfillment, time, payment, and lifecycle vocabulary.
- `catalog.ts` lists extensible service and vehicle categories. Listing a category is not a readiness or commercial approval.
- `time.ts` resolves service-local wall times with `Intl.DateTimeFormat`, UTC conversion, explicit ambiguous-time handling, policy validation, pickup-window validation, and itinerary checks.
- `eligibility.ts` checks synthetic driver and vehicle attributes, capacity, service and region scope, commercial/self-drive authorization, fleet membership and dispatch assignment, vehicle-owner or fleet-operator association with the actual self-drive vehicle, and credentials against the complete service interval.
- `availability.ts` computes buffered half-open conflicts across requested itinerary legs and existing driver/vehicle allocations. Maintenance and rest intervals block availability; expired holds do not. Invalid clock/allocation data returns a failed check. It cannot provide database locks or atomic allocation.
- `lifecycle.ts` requires a fresh server-derived context scoped to the booking for every mutation. Offers have explicit deadlines. Provider acceptance must match the offered driver, owner or fleet and the allocated vehicle. Payment attempts bind to one booking and are accepted only inside the payment and resource-hold deadlines. Passenger verification evidence and authorized preparation/service windows gate fulfillment; scheduled times remain distinct from recorded actual arrival and start events.
- `pricing.ts` calculates itemized example quotes in integer minor units with explicit rounding for fixed and airport fees, distance, minute/hour/day duration, stops, waiting, luggage, vehicle-category and seasonal factors, discounts, tax, and estimated commission. It does not establish approved fares, tax treatment, commission terms, payment settlement, or accounting entries.
- `policies.ts` assesses supplied cancellation terms, change proposals, waiting, and no-show evidence. A reschedule is commit-ready only after customer acceptance and, for a material change, provider acceptance. It invents no policy amounts and performs no charge or refund.
- `authorization.ts` requires a fresh context marked as server-verified and a current membership revision, then limits provider, fleet, support, operations, finance and verification access to explicit booking, vehicle or case scopes. It is not an authentication implementation, role storage, MFA enforcement, RLS, or permission to call a live API.
- `ports.ts` describes future integration interfaces. No database, payment, geospatial, notification, job, or audit adapter is provided.

## Booking and prebooking model

On-demand and prebook requests use the same booking aggregate with a `mode` attribute. A service category describes the product. The fulfillment model determines whether a driver plus vehicle, fleet dispatch, or a self-drive vehicle is required. Self-drive provider acceptance can occur without assigning a driver.

The lifecycle guard distinguishes request, offer, provider acceptance, confirmation, service fulfillment, cancellation, no-show, and closure. Payment progresses separately through blocked, awaiting, processing, paid, failed, and refund states. Disputes have a separate state. A scheduled pickup window and itinerary do not imply actual arrival, rental start, completion, or billable time.

For a future prebook flow, the application adapter must validate the current version, schedule and policy; dispatch to an eligible provider; atomically accept and hold all required resources; allow checkout only after provider acceptance; verify the payment through the approved server workflow; then confirm while the resource hold remains valid. Durable jobs must recheck booking version and current state before dispatch, expiry, reminders, or reconciliation. Multi-leg commitments need an all-or-recoverable-allocation transaction.

## Timezone implementation note

The repository already includes `Intl` through its ES2022 runtime and date-fns, but date-fns alone does not resolve a local wall time to one instant in an IANA zone. TR-1A uses the built-in internationalization formatter and samples offsets around the requested wall time, then round-trips candidate UTC instants. It rejects nonexistent wall times and requires explicit `earlier` or `later` selection for repeated wall times. No timezone dependency was installed.

This is a pure application-domain conversion and still depends on the runtime's ICU/IANA timezone data. The production persistence contract must store UTC instants, the requested IANA zone, local-time intent and resolved offset or disambiguation. Hosted environments must pin and validate their timezone-data/runtime behavior before accepting customer schedules. No browser or operating-system timezone is authoritative.

## Authorization and persistence work still required

Adapters must construct actor scopes from verified server sessions, current module membership and authoritative booking/fleet assignment. Client-provided role strings or flags are not evidence. Database grants, RLS, RPCs, Storage paths, and Realtime topics must repeat object-scope enforcement. Privileged settings require the existing approved MFA assurance. Revocation, reassignment, cancellation, retention, and tracking-window closure need integration tests.

The module identifier recommendation is `transportation_marketplace`. The preferred database namespace recommendation is `transportation`, because the domain includes private drivers, fleets, transfers and mobility in addition to vehicle rental. `vehicle_rental` remains a narrower alternative. These are recommendations only; neither the namespace nor schema is approved. Before a managed schema proposal, the platform owner and Lovable-managed workflow owner must accept the namespace, then define ownership, grants, lifecycle/version records and service-to-payment ledger references. All managed schema changes remain subject to repository `AGENTS.md` and the approved Lovable workflow.

The reservation adapter must add transaction-level overlap protection for active driver and vehicle allocations, including booking mode parity, buffers, expired holds, eligibility rechecks, stale callbacks, idempotent retries, atomic multi-leg commitments, and recoverable rescheduling swaps. In-memory or pure domain checks do not establish race safety.

## TR-1A verification boundary

The focused automated suite covers category availability and disabled-by-contract status, deterministic UTC conversions, DST gaps and overlaps, future lead and horizon rules, itinerary order, conflicts within requested legs, driver/vehicle maintenance and rest intervals, expired/unknown holds and malformed allocation checks, full-interval credential eligibility, service-to-fulfillment compatibility, fleet and self-drive owner/resource assignment scope, integer quote arithmetic across minute/hour/day rates and fee factors, offer expiration, acceptance-before-payment, stale checkout attempts, payment/hold deadlines, duplicate and stale-version events, passenger verification, preparation/dispatch/service windows, cancellation, rescheduling, early-arrival waiting, no-show gating, and scoped authorization.

Passing local unit tests establishes only these domain decisions in isolated fixtures. It does not establish database transactions, provider behavior, browser/mobile behavior, actual identity verification, legal approval, persistent preview acceptance, hosted acceptance, accommodation non-regression in deployment, or production readiness. The official Vitest runner is the repository acceptance path; use the manually dispatched Validate platform workflow for full exact-head validation when local dependencies are unavailable.

## Recommended next milestone

TR-1B should remain separately authorized. Before work begins, review TR-1A and the complete prebooking requirements; close the accommodation and P0 readiness gates required by the controlling owner instruction; approve the domain naming and managed-schema process; define exact database allocation, event, idempotency and retention contracts; and establish disposable database authorization/concurrency fixtures. No application integration, database work, provider activation, or deployment follows automatically from TR-1A.
