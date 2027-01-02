# PayPal

**Status:** Orders v2 sandbox order creation, order lookup comparison, capture helper, and webhook-signature verification through PayPal's REST endpoint are implemented as server-only helpers. A partial/full captured-payment refund helper now uses Payments v2 and `PayPal-Request-Id`, but is behind the global refund gates and has no application route. Booking persistence, webhook route and genuine sandbox acceptance are not implemented.

- Official registration and eligibility: [PayPal Developer](https://developer.paypal.com/). Confirm the merchant account, countries, currencies, checkout methods and sandbox app in its dashboard; no automatic eligibility claim is made.
- Official API: [Orders v2](https://developer.paypal.com/api/orders/v2) and [Orders integration](https://developer.paypal.com/api/rest/integration/orders-api). Current helper uses the sandbox API host, `CAPTURE` intent, and the current `payment_source.paypal.experience_context` hosted approval fields.
- Refund API: [Refund captured payment](https://developer.paypal.com/api/payments/v2/captures-refund). Refund using the capture ID from the verified completed order; provider response remains pending until durable refund reconciliation is implemented.
- Webhook verification: [PayPal Webhooks](https://developer.paypal.com/api/rest/webhooks/). The helper calls PayPal's verify-webhook-signature endpoint with the stored webhook ID and original event/header details.
- Variables: `PAYPAL_SANDBOX_ENABLED`, `PAYPAL_ENVIRONMENT=sandbox`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_RETURN_ORIGIN`, `PAYPAL_CURRENCIES`.
- Create a sandbox REST app, place its client ID/secret in server-side secret storage, configure the sandbox webhook and save its ID. Never expose the secret in browser code.
- Run synthetic fixture tests locally. A real sandbox order, approval, capture, webhook, refund and reconciliation have not been tested.
- Production requires a separate eligibility review and implementation of a managed provider settlement and refund contract. Keep this adapter unconnected to booking checkout.
