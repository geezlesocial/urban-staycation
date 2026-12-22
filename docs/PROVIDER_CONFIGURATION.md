# Provider configuration guide

## PayMongo sandbox

PayMongo is currently sandbox-only. The application uses the existing v1 Hosted Checkout API. This Phase 6B change does not migrate the endpoint or claim that any payment method is enabled for the merchant. PayMongo's current Checkout webhook carries the complete session and payment, and event deliveries are at-least-once; the application retains event-ID idempotency. The endpoint also performs a short server-side session lookup to verify that the configured test key can retrieve matching provider state. A provider timeout returns a retryable error.

Configure these names only in an approved server-side secret/configuration store. Never paste values into Git, CI output, support tickets or chat.

| Variable | Purpose | Safe condition |
| --- | --- | --- |
| `PAYMONGO_SANDBOX_ENABLED` | Explicit sandbox opt-in | `true` only in a controlled sandbox environment. |
| `PAYMONGO_SECRET_KEY` | Server-to-PayMongo API authentication | Test key beginning `sk_test_`; never expose to browser. |
| `PAYMONGO_WEBHOOK_SECRET` | HMAC verification of raw webhook bytes | Secret for the test-mode endpoint. Use a separate endpoint and secret per mode. |
| `PAYMONGO_ORGANIZATION_ID` | Expected selling organization from the signed webhook | Must match the test merchant account. Missing/mismatched event identity is sent to manual review and cannot confirm a booking. |
| `PAYMONGO_RETURN_ORIGIN` | Checkout return URL origin | Exact HTTPS origin; HTTP is accepted only for localhost development. |
| `PAYMONGO_METHODS` | Requested hosted checkout methods | Comma-separated configured values such as `card,gcash,paymaya`; merchant capability is still unverified. |
| `PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY` | Application fail-closed switch | Keep unset/false until managed proposal 004 is applied and accepted against the intended staging database. |

The sandbox flag, organization ID and atomic-settlement readiness flag are required. Never reuse the test endpoint or key for live processing. Live payments and refunds are not implemented or enabled.

## Supabase server configuration

The application expects `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SERVICE_ROLE_KEY` for the server integration. Browser build configuration uses `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Publishable values are intended for browser use; `SUPABASE_SERVICE_ROLE_KEY` bypasses RLS and must remain server-only. This guide names variables only; it does not request or store values.

## Manual checks before a sandbox test

1. Confirm the operator controls the merchant account and test-mode webhook endpoint.
2. Confirm the selected methods are enabled for that merchant. A method shown by the app is not proof the account can accept it.
3. Apply and verify the atomic database contract in isolated staging; then set the readiness flag only in that environment.
4. Use synthetic reservation and customer data. Confirm the exact currency and amount in the provider dashboard and database event records.
5. Verify webhook signature, duplicate delivery behavior, failed and expired cases, and reconciliation notifications.
6. Keep live keys, live endpoints and real financial transactions out of this workflow.

PayMongo documentation: [Hosted Checkout](https://docs.paymongo.com/docs/payment-channels-hosted-checkout), [webhook events](https://docs.paymongo.com/docs/developer-tools-webhooks-events), [signature setup](https://docs.paymongo.com/docs/developer-tools-webhook-setup-management), and [webhook best practices](https://docs.paymongo.com/docs/developer-tools-best-practices).
