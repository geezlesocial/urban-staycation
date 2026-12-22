# Payment integration test evidence

`src/test/multi-gateway.test.ts` uses synthetic credentials, mocked HTTP responses, and deterministic local signatures. It checks hosted checkout request shape and URL validation, amount/reference/currency matching, sandbox key rejection, signature freshness and invalid tokens. It is provider contract-fixture coverage only.

No genuine PayPal, Xendit, Stripe, Paystack, Flutterwave, or PayMongo merchant sandbox transaction has been run. No live credentials or production payment service are used in CI. Passing fixtures do not establish merchant-country eligibility, account method capability, provider-side webhook registration, settlement, refund behavior, bank settlement, or hosted staging acceptance.

Before acceptance, run a provider-specific synthetic sandbox flow in owner-controlled staging. Capture provider event IDs and transaction references (redacted), verify the server transaction lookup, confirm the exact requested amount/currency/reference, exercise invalid and repeated webhook delivery, and confirm the managed database result. Use synthetic customer identities and test money only. Record each provider result independently.

Disposable PostgreSQL currently validates proposal 004's PayMongo settlement and proposal 005's booking amendment contract. It does not exercise any of the five new adapters against a provider or a multi-provider settlement schema.
