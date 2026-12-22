# Managed contract proposal 006: multi-gateway payments

**Status: design handoff only. No SQL has been applied or added to Lovable-managed migration directories.** Reconcile this contract with the actual schema and apply it only through the managed owner workflow in isolated staging.

## Goal

Extend proposal 004's PayMongo-only settlement boundary without weakening inventory, payment-event, or customer authorization protections. The five new provider adapters in this repository are not eligible to settle a booking until this contract is implemented and accepted.

## Required records

1. **Gateway configuration:** provider ID, enabled flag, sandbox/live environment, primary flag, priority, eligible countries/currencies/methods, amount bounds, capabilities, masked credential-presence state, last verification and health timestamps. No secret value is stored in application tables; use approved server-side secret management. Live configuration must be rejected by the Phase 6B application policy.
2. **Payment attempt:** booking ID, provider, unique internal attempt reference, provider session/order/reference IDs, idempotency key, amount in integer minor units, ISO currency, reservation payment purpose (`deposit`, `balance`, or `full`), requested method, status, creation/expiry, request/response redacted metadata and immutable linkage.
3. **Provider event:** unique `(provider,event_id)` constraint, provider event type, verified environment, received/processed timestamps, normalized status, attempt/payment linkage, safe redacted evidence and outcome. Duplicate deliveries must return the original outcome and never repeat allocation or notification work.
4. **Payment allocation and ledger:** immutable collection/refund/fee/adjustment events with amount and currency, booking/payment links, unique idempotency identity, and balanced debit/credit representation. Refundable security deposits are liabilities separate from accommodation revenue.
5. **Refund request and provider refund:** immutable requested amount, currency, original captured payment, customer/finance actor, reason, approval/MFA evidence, unique idempotency reference, provider refund reference and verified lifecycle state. Concurrent reservations of refundable funds must not exceed captured eligible funds.
6. **Outbox and reconciliation:** durable booking/payment notifications plus provider reconciliation exceptions, retry timing, operator assignment, notes, and immutable audit trail.

## Atomic settlement function

Use one service-role-only `SECURITY DEFINER` function with a fixed empty search path, strict input schema, and no direct client grants. Provider authenticity and server-side provider retrieval are required before calling it. The function must:

- Lock booking, payment attempt, payment and active allocations in a documented stable order; then use the database clock after lock waits.
- Match provider, event ID, provider reference, internal attempt reference, booking, amount, currency, environment, and method/merchant identity when that provider returns it.
- Require an unpaid, non-terminal payment attempt and exactly the expected active allocations to the booking; recheck expiry and exclusion conflicts.
- Allocate a deposit only for the deposit amount. Keep total confirmed reservation value distinct from money collected and outstanding balance.
- For a valid timely payment, write event, payment state, allocation, ledger, booking transition, audit and outbox atomically.
- For duplicate, mismatch, late, canceled, expired, ambiguous, or inventory-conflicted payment evidence, preserve the event and put it into a manual-review/reconciliation state. Never confirm unavailable inventory and never discard evidence of a verified payment.
- Prevent a provider failure/timeout or browser callback from being treated as verified payment. Never automatically retry an uncertain attempt through a second provider.

## Security and RLS

- Customers may read their own booking/payment/refund state but cannot edit provider, amount, currency, status, timestamps, event IDs or ledger entries.
- Staff access is limited to explicitly assigned property and financial duties; customer support cannot read payment credentials or unrestricted financial data.
- Only the backend settlement worker can insert provider events or ledger entries; only an MFA-verified finance role may approve eligible refunds/configuration changes.
- Private webhook payloads, provider credentials and sensitive customer data must not be copied to client-visible JSON or broad audit logs. Store minimal redacted evidence.
- Gateway configuration has no direct browser write grant. Every sensitive change records actor, MFA assurance, old/new non-secret values and time.
- Revoke or protect direct table mutations so triggers/RLS cannot be bypassed through ordinary authenticated clients.

## Isolated acceptance matrix

Build disposable PostgreSQL tests for each provider adapter contract and the common settlement function. At minimum cover: valid exact settlement; unsupported currency/method; amount/reference/merchant/environment mismatch; forged, stale, replayed, duplicate and out-of-order webhooks; timeout/unknown outcome; concurrent identical events; concurrent attempts on one booking; duplicate cross-provider attempts; payment after expiry/cancellation/reallocation; partial/deposit allocation; late successful payment; refund amount reservation and concurrent refunds; notification outbox rollback; and property/customer isolation. Assert every persisted row and balance after both commit and rollback. Run browser acceptance with synthetic identities only.

The current database-check harness verifies proposal 004's PayMongo settlement and booking amendment proposal 005 only. Add a separate proposal 006 fixture suite before calling this contract validated. Then reconcile and apply the final managed equivalent in business-controlled staging. The source adapters' mocked HTTP tests do not substitute for these database or provider acceptance results.
