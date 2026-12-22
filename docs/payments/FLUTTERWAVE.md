# Flutterwave

**Status:** Server-only Standard hosted checkout, transaction lookup comparison, and configured `verif-hash` check are implemented. No webhook endpoint, persistent settlement, refund integration or genuine merchant sandbox acceptance exists.

- Official registration and eligibility: [Flutterwave](https://flutterwave.com/). Confirm the merchant's approved country, currency and channel availability in the account; no eligibility is assumed.
- Official API: [Standard checkout](https://developer.flutterwave.com/docs/collections-inflow/flutterwave-standard), [webhooks](https://developer.flutterwave.com/docs/webhooks), and [transaction refunds](https://developer.flutterwave.com/docs/payment-operations/refunds).
- Variables: `FLUTTERWAVE_SANDBOX_ENABLED`, `FLUTTERWAVE_SECRET_KEY` (must start `FLWSECK_TEST-`), `FLUTTERWAVE_WEBHOOK_SECRET`, `FLUTTERWAVE_RETURN_ORIGIN`, `FLUTTERWAVE_CURRENCIES`.
- Obtain test keys and configure the webhook secret hash in the provider dashboard. Keep credentials in approved server-side secret storage. The helper compares the `verif-hash` header exactly, then a future webhook route must refetch and validate transaction ID, reference, amount and currency before the managed settlement function.
- Mocked contract tests do not verify merchant acceptance, available methods, actual refunds, reconciliation or hosted webhook delivery.
- Keep the adapter unconnected to customer booking checkout until persistent idempotent settlement and staging evidence are available.
