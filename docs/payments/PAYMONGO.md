# PayMongo

**Status:** Existing sandbox-only implementation preserved. Current integration calls the `/v1/checkout_sessions` API; current official Hosted Checkout material also documents `/v2`. A v2 migration and real account acceptance remain pending.

- Official merchant setup and eligibility: [PayMongo](https://www.paymongo.com/) and the merchant dashboard. Confirm business approval, account country, each payment channel and currency there; the code does not infer eligibility.
- Official checkout: [Hosted Checkout](https://docs.paymongo.com/docs/payment-channels-hosted-checkout) and [quick start](https://docs.paymongo.com/docs/payment-channels-hosted-checkout-quick-start).
- API currently used: `/v1/checkout_sessions`; configured methods are `card`, `gcash`, or `paymaya`. Provider dashboard access may differ. QR Ph and online-banking availability are not asserted by the application.
- Local variable names: `PAYMONGO_SANDBOX_ENABLED`, `PAYMONGO_SECRET_KEY`, `PAYMONGO_WEBHOOK_SECRET`, `PAYMONGO_ORGANIZATION_ID`, `PAYMONGO_RETURN_ORIGIN`, `PAYMONGO_METHODS`. Booking settlement also requires `PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY=true` after managed staging acceptance; keep it false until then.
- Store a test-mode secret key and webhook secret only in the server secret manager. Configure webhook subscription for `checkout_session.payment.paid`; implementation verifies the signature, organization and provider session before calling the gated managed settlement RPC.
- Existing fixture tests cover signature, event shape, amount, currency, reference, and provider verification. No merchant test payment/refund was made. Refund operations and provider capability discovery are not implemented.
- Verify retries and late events in an authorized disposable/staging environment. Keep live payment disabled.
