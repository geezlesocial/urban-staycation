# Multi-gateway payment readiness

The application now has server-side sandbox adapter code for the six requested providers. Five new adapters create hosted checkout sessions and verify provider-side transaction state; the existing PayMongo adapter is preserved. All adapters are unconfigured in the committed example environment. The new adapters are not called by the customer checkout, do not record attempts, do not accept webhooks at application endpoints, and cannot settle a booking.

The protected Payments desk includes a server-read-only gateway setup view. It exposes only booleans and configured country/currency/method allowlists, never credentials. It does not test provider connectivity, establish actual merchant capability, or allow configuration changes. It is an operational status view, not gateway administration or customer payment availability.

| Provider | Adapter code | Contract fixtures | Genuine sandbox | Admin configuration | Production |
| --- | --- | --- | --- | --- | --- |
| PayMongo | Existing v1 checkout, verification, and signature code | Existing tests | Not run | Read-only status only | Disabled pending managed contract |
| PayPal | Orders v2 create, capture, lookup comparison, webhook postback verification | New mocked fixtures | Not run | Read-only status only | Disabled |
| Xendit | Hosted Payment Session create/lookup, v3 Payment Request comparison, callback-token verification | New mocked fixtures | Not run | Read-only status only | Disabled |
| Stripe | Checkout Session create/lookup, raw-body signature verification | New mocked fixtures | Not run | Read-only status only | Disabled |
| Paystack | Transaction initialize/verify, webhook signature verification | New mocked fixtures | Not run | Read-only status only | Disabled |
| Flutterwave | Standard hosted checkout, transaction verify, webhook hash check | New mocked fixtures | Not run | Read-only status only | Disabled |

The owner-managed database contract remains PayMongo-only. Before enabling any additional provider, add and independently test its persistent attempt/event mapping and a single atomic settlement function that records the verified provider outcome with inventory, booking state, payment allocation, audit data, and notification outbox. Keep hosted checkout entry points disabled until the managed contract is accepted in owner-controlled staging. Paystack and Xendit also restrict adapter currencies to current official API lists; the explicit merchant allowlist narrows that set further. Five providers now have sandbox-only refund transport helpers, but no route invokes them and both refund gates default false because database-enforced authorization, cumulative concurrent refund limits, audit, ledger and reconciliation are absent. Flutterwave v3 refunds remain unimplemented because the documented endpoint does not provide idempotency. No adapter fixture is a provider sandbox acceptance result.

The provider-specific API choices and current limitations are recorded in [payment architecture](PAYMENT_ARCHITECTURE.md), [security](PAYMENT_SECURITY.md), [test evidence](PAYMENT_TESTING.md), [reconciliation](PAYMENT_RECONCILIATION.md), [refunds](REFUND_MANAGEMENT.md), [security deposits](SECURITY_DEPOSITS.md), and [gateway setup](PAYMENT_GATEWAY_SETUP.md).
