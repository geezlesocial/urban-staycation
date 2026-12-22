# Stripe

**Status:** Server-only test-mode Checkout Session create/lookup and raw-body webhook signature validation are implemented. A partial refund helper for verified PaymentIntent or charge IDs uses Stripe's idempotency header but remains behind the global refund gates and is not connected to an application route. No hosted route, webhook route, database settlement, capability discovery or genuine sandbox test exists.

- Official registration and eligibility: [Stripe](https://stripe.com/). Check business-country availability and product/currency eligibility for the actual registered entity. A Philippines registration is not assumed eligible for a particular Stripe feature.
- Official API: [Create a Checkout Session](https://docs.stripe.com/api/checkout/sessions/create), [Checkout hosted page](https://docs.stripe.com/payments/checkout), and [verify webhook signatures](https://docs.stripe.com/webhooks/signature).
- Refund API: [Create a refund](https://docs.stripe.com/api/refunds/create). Merchant country, eligible payment methods, refundability and partial-refund constraints still require account verification.
- Variables: `STRIPE_SANDBOX_ENABLED`, `STRIPE_SECRET_KEY` (must start `sk_test_`), `STRIPE_WEBHOOK_SECRET`, `STRIPE_RETURN_ORIGIN`, `STRIPE_CURRENCIES`.
- Create test-mode API credentials and endpoint signing secret in Stripe Dashboard. Put them in approved server-side secret storage. Configure Dashboard payment methods only after account eligibility and method readiness are confirmed; the helper intentionally does not claim Apple Pay, Google Pay, or card-brand availability.
- Tests use mocked JSON and synthetic signatures. No provider acceptance, refund, or settlement is verified.
- Stripe Checkout can collect payment on its hosted page. The application must still reconcile the provider event and persist settlement through the managed contract before confirming a stay.
