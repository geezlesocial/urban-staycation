# Payment architecture

## Current application boundary

`src/lib/payments/payment-types.ts` defines common attempt and checkout types. `payment-registry.server.ts` selects an explicitly named provider and reports configuration separately from settlement and refund readiness. Provider integrations are server-only and require test credentials, a sandbox switch, a validated return origin, and an explicit currency allowlist. Xendit also requires a configured operating country.

The current implementation has hosted checkout creation, provider API verification, and provider webhook-authentication helpers for PayPal, Xendit, Stripe, Paystack, and Flutterwave. PayMongo retains its existing checkout, retrieval, signature, and webhook code. None of the new provider helpers are connected to customer checkout routes, persistent attempts, webhook routes, or booking settlement.

`docs/managed-proposals/004_atomic_payment_settlement.sql` currently accepts only a verified PayMongo `checkout_session.payment.paid` event. Extending it to additional gateways requires a managed contract that stores provider attempt identity and idempotency, validates each normalized provider outcome, reconciles late payment and cancellation races, and atomically records financial events, allocations, booking state, audit history, and notification outbox records. `AGENTS.md` reserves schema changes for Lovable. No managed SQL or credentials were changed here.

No payment gateway is customer-enabled by this registry. Every provider reports merchant capabilities as unverified. The new sandbox checkout functions are available only to server code and are not wired into booking operations. A browser return URL is never settlement evidence.

## Amounts and currencies

Authoritative application amounts remain integer minor units. Conversion to provider decimal strings or provider-required decimal numbers is centralized and never uses arithmetic additions in floating point. The configured currency list is an explicit operator assertion; it does not prove provider support, merchant eligibility, settlement ability, or payment-method availability. No currency conversion or multi-currency aggregation is implemented.

The booking's PHP currency and deposit calculation remain the existing application behavior. Full/deposit schedules, outstanding balances, charge-currency selection, FX quotes, provider fees, security deposits, offline payment verification, and a balanced ledger are not part of this adapter layer.

## Provider operations

The following operations are implemented in source for the five new providers:

| Provider | Hosted checkout | Server lookup and amount/reference comparison | Webhook authenticity helper | Persistent settlement | Refund transport |
| --- | --- | --- | --- | --- | --- |
| PayMongo | Existing implementation | Existing session lookup | Existing HMAC signature | Proposal 004 only; gated | v1 full/partial request helper; gated |
| PayPal | Orders v2 sandbox order | Orders API capture/order data | PayPal verification endpoint | Not implemented | Payments v2 capture refund helper; gated |
| Xendit | Hosted Payment Session | Session plus v3 Payment Request status, amount and reference | `x-callback-token` | Not implemented | v3 refund request helper; gated, ambiguous outcomes need reconciliation |
| Stripe | Hosted Checkout Session | Session payment state, amount and reference | Timestamped raw-body HMAC | Not implemented | Refund API helper with idempotency key; gated |
| Paystack | Initialize Transaction | Verify Transaction API | Timestamped signing-secret and legacy raw-body HMAC | Not implemented | Refund API with unique reference lookup; gated |
| Flutterwave | Standard hosted checkout | Verify Transaction API | Configured `verif-hash` comparison | Not implemented | Not exposed: v3 has no documented idempotency key |

Source fixtures are contract tests with mocked provider responses, not genuine provider sandbox acceptance. Webhook helpers are not endpoints and do not persist event IDs. PayPal sandbox capture is implemented as a provider helper but is not connected to booking settlement. Refund helpers are low-level transport only, are not called by any application route, and require both `PAYMENT_REFUNDS_SANDBOX_ENABLED` and `PAYMENT_REFUND_MANAGED_WORKFLOW_READY`. Both variables default to false. No provider refund capability is enabled in the admin status view. Unsupported capture, cancellation, dispute, method discovery, reconciliation, and capability operations must remain unavailable until their provider contract and managed financial transaction are implemented.

## Routing and administration

The protected Payments desk now shows a read-only gateway setup summary: sandbox-switch state, static configuration completeness, and explicitly configured country/currency/method allowlists. It reveals no credentials and makes no provider network request. It does not provide gateway configuration CRUD, priority routing, health tracking, capability discovery, finance-role approval, or MFA-backed configuration mutation. Environment variables are development wiring only and are not a replacement for authorized managed secret management. No fallback to another provider is implemented. A future retry must first reconcile the previous attempt to a definite terminal state.

## PayMongo version note

The current PayMongo code calls `/v1/checkout_sessions`. PayMongo's current Hosted Checkout documentation describes both API versions and documents the v2 create-session flow. The existing implementation is preserved while sandbox account behavior, v2 webhook payloads, and the currently managed settlement contract are reconciled. Do not interpret existing v1 tests as verification of a v2 migration.

## Official references

- [PayMongo Hosted Checkout](https://docs.paymongo.com/docs/payment-channels-hosted-checkout)
- [PayMongo refunds](https://docs.paymongo.com/docs/payment-acceptance-refunds) and [idempotent requests](https://docs.paymongo.com/reference/idempotent-requests)
- [PayPal Orders v2](https://developer.paypal.com/api/orders/v2)
- [PayPal captured payment refunds](https://developer.paypal.com/api/payments/v2/captures-refund)
- [PayPal webhook verification](https://developer.paypal.com/api/rest/webhooks/)
- [Xendit Create a Session](https://docs.xendit.co/apidocs/create-session)
- [Xendit v3 refunds](https://docs.xendit.co/apidocs/create-a-refund)
- [Xendit session and payment webhook setup](https://docs.xendit.co/docs/payments-integration-setup)
- [Stripe Checkout Sessions](https://docs.stripe.com/api/checkout/sessions/create)
- [Stripe refunds](https://docs.stripe.com/api/refunds/create)
- [Stripe webhook signatures](https://docs.stripe.com/webhooks/signature)
- [Paystack Initialize and Verify Transaction](https://paystack.com/docs/v2/api/transaction)
- [Paystack refunds](https://paystack.com/docs/payments/refunds/)
- [Paystack webhooks](https://paystack.com/docs/payments/webhooks/)
- [Flutterwave Standard checkout](https://developer.flutterwave.com/docs/collections-inflow/flutterwave-standard)
- [Flutterwave v3 refunds](https://developer.flutterwave.com/docs/payment-operations/refunds)
- [Flutterwave webhooks](https://developer.flutterwave.com/docs/webhooks)
