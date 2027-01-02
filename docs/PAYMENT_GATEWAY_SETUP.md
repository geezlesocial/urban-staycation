# Gateway setup (sandbox only)

1. Register or access the business's provider account using the official provider site. Confirm business eligibility, account country, supported currencies, payment methods, and test mode directly with that provider. No eligibility is presumed by the code.
2. Create test credentials only. Store them in the approved server-side secret manager. Do not send credentials in chat, commit them, or put them in browser-visible variables.
3. Set the provider's `*_SANDBOX_ENABLED=true`, its documented server-side test credential, a trusted HTTPS `*_RETURN_ORIGIN`, and an explicit `*_CURRENCIES` list from the merchant dashboard. Xendit also requires `XENDIT_COUNTRY`; its adapter currently allows documented ID, PH, VN, TH, SG, and MY country values and IDR, PHP, VND, THB, SGD, MYR, and USD currencies. Paystack's adapter follows the current GHS, KES, NGN, USD, and ZAR API currency list. Leave all values blank/false until verified.
4. Configure the provider sandbox webhook using the exact provider-specific secret or webhook identifier. No application webhook routes for these new providers exist yet, so do not configure a production endpoint or claim webhook acceptance from the helper tests.
5. Do not connect a provider to booking checkout until a reconciled managed settlement contract supports that provider and has passed disposable PostgreSQL plus owner-controlled staging tests.
6. Test with synthetic identities and sandbox funds. Never use production credentials or real charges/refunds in CI.

Refund transport helpers are not customer/admin functionality. Keep `PAYMENT_REFUNDS_SANDBOX_ENABLED=false` and `PAYMENT_REFUND_MANAGED_WORKFLOW_READY=false`; enabling them requires an accepted managed finance-authorized refund workflow, durable cumulative refund reservations, immutable audit/outbox events, and reconciliation. Flutterwave's existing v3 transport does not expose refund creation because the official endpoint does not document an idempotency key.

All new provider environment names are listed with empty values in the repository root `.env.example`. Detailed provider references and the current implementation boundary are in [payment architecture](PAYMENT_ARCHITECTURE.md). Provider accounts, merchant capability, and webhooks remain unverified.
