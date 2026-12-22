# Paystack

**Status:** Server-only transaction initialization, verify lookup, and both documented webhook signature styles are implemented. No route, persistent settlement, refund integration or genuine sandbox acceptance exists.

- Official registration and eligibility: [Paystack](https://paystack.com/). Verify actual business-country and currency support and enabled channels in the merchant dashboard; do not infer African market eligibility from the adapter.
- Official API: [Transaction API](https://paystack.com/docs/v2/api/transaction), [payment flow](https://paystack.com/docs/v2/payments/concepts/payment-flow), and [webhooks](https://paystack.com/docs/payments/webhooks/).
- Variables: `PAYSTACK_SANDBOX_ENABLED`, `PAYSTACK_SECRET_KEY` (must start `sk_test_`), `PAYSTACK_WEBHOOK_SECRET` (current timestamped signing secret when available), `PAYSTACK_RETURN_ORIGIN`, `PAYSTACK_CURRENCIES`. Adapter currency validation currently follows the official list GHS, KES, NGN, USD, and ZAR; actual merchant support still requires dashboard confirmation.
- Store a test secret and separate webhook signing secret on the server. The helper also verifies the documented legacy raw-body signature using the test secret for accounts that have not moved to the signing secret. Prefer the current signing-secret setup.
- Contract fixtures cover initialization, exact minor amount, verify response comparison and legacy signature. They do not prove account channels, real sandbox payments, refund behavior or settlement.
- The transaction verify API must be the source for accepted payment state; redirect success alone is not proof. Keep provider disconnected from bookings until managed settlement is extended and accepted.
