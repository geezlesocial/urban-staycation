# Payment integration test evidence

`src/test/multi-gateway.test.ts` and `src/test/payment-refunds.test.ts` use synthetic credentials, mocked HTTP responses, and deterministic local signatures. They check hosted checkout request shape and URL validation, amount/reference/currency matching, refund request identity, idempotency/reference headers, sandbox and managed-workflow gates, signature freshness, and invalid tokens. This is provider contract-fixture coverage only.

No genuine PayPal, Xendit, Stripe, Paystack, Flutterwave, or PayMongo merchant sandbox transaction or refund has been run. No live credentials or production payment service are used in CI. Passing fixtures do not establish merchant-country eligibility, account method capability, provider-side webhook registration, settlement, refund behavior, bank settlement, or hosted staging acceptance. Flutterwave v3 refund creation is intentionally omitted because the documented secret-key endpoint does not provide request idempotency; it needs a reviewed reconciliation strategy or an independently implemented and accepted API version before use.

Before acceptance, run a provider-specific synthetic sandbox flow in owner-controlled staging. Capture provider event IDs and transaction references (redacted), verify the server transaction lookup, confirm the exact requested amount/currency/reference, exercise invalid and repeated webhook delivery, and confirm the managed database result. Use synthetic customer identities and test money only. Record each provider result independently.

Disposable PostgreSQL currently validates proposal 004's PayMongo settlement and proposal 005's booking amendment contract. It does not exercise any of the five new adapters against a provider or a multi-provider settlement schema.
