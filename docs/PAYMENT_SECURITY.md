# Payment security status

## Implemented safeguards

- Provider calls are server-only and use fixed provider API hosts with redirects disabled and bounded request timeouts.
- New provider adapters require explicit sandbox switches and provider test-key formats (PayPal also requires `PAYPAL_ENVIRONMENT=sandbox`). No production API base URL is used by the new integrations.
- Currency availability is an explicit configuration allowlist. Requests outside it fail closed.
- Amounts originate as positive safe integer minor units and are checked again against provider responses.
- Provider checkout URLs are HTTPS and host-allowlisted before returning them.
- Stripe and Paystack timestamped signatures check freshness; all implemented webhook checks compare signatures/secrets safely and return booleans instead of logging request material.
- No card numbers, security codes, provider secrets, or raw webhook payloads are stored by these new helpers.
- Sandbox refund transport validates provider payment IDs, exact amounts and currencies. It is guarded by two false-by-default environment switches and is not called from an application route. Provider idempotency is used where documented; Xendit ambiguous outcomes require reconciliation, and Flutterwave v3 refund creation is not exposed.

## Required before any provider is enabled in an application flow

- Use a verified provider account and confirm its test/live mode, merchant identity, country, currency, methods, transaction bounds, and settlement path.
- Store credentials in the approved server-side secret manager; never add them to `.env.example`, Git, browser bundles, or CI output.
- Build a webhook endpoint that enforces body limits, verifies the provider's event and environment, deduplicates durable event IDs, refetches transaction state where required, and writes only through the reviewed atomic managed settlement contract.
- Persist attempts before redirect and reconcile ambiguous timeouts before retrying another provider.
- Add finance-scoped authorization, recent MFA, audit history, concurrency limits, idempotency and durable refund/ledger transactions before sensitive administration.
- Keep `PAYMENT_REFUNDS_SANDBOX_ENABLED` and `PAYMENT_REFUND_MANAGED_WORKFLOW_READY` false until the owner-managed refund reservation, audit, ledger, outbox, and reconciliation contract is deployed and accepted in staging.
- Independently assess PCI DSS and relevant legal obligations. This repository does not claim compliance or certification.

PayPal verification uses its sandbox REST verification endpoint and stored webhook ID. Xendit uses its callback token. Stripe verifies timestamped HMAC over the raw body. Paystack supports its timestamped webhook signing secret and the legacy raw-body signature. Flutterwave checks the configured `verif-hash` secret hash. Confirm the exact current provider account's webhook mode and setup in its dashboard before any acceptance test.

The new webhook functions are helpers only. There are no new webhook routes, durable event records, replay event uniqueness constraints, booking settlement, refund processing, or production operations for the five new providers.
