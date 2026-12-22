# Xendit

**Status:** Server-only sandbox Payment Session creation and session lookup comparison are implemented, along with callback-token verification. No customer route, webhook endpoint, persistent settlement, refunds or genuine sandbox run exists.

- Official registration and eligibility: [Xendit](https://www.xendit.co/). Check the business's approved operating country, currency and enabled channels in its account. The configured country/currency list is not proof of availability.
- Official API: [Create a Session](https://docs.xendit.co/apidocs/create-session), [payment integration setup](https://docs.xendit.co/docs/payments-integration-setup), and [webhook notification](https://docs.xendit.co/apidocs/payment-webhook-notification).
- The helper uses `POST /sessions` in `PAYMENT_LINK` mode and restricts the test checkout URL to documented staging hosts. A completed session must include a Payment Request ID; the helper then checks the current v3 Payment Request state, reference, amount and currency. Webhook setup and persistent settlement remain unconnected. The adapter follows the currently documented country list ID/PH/VN/TH/SG/MY and currency list IDR/PHP/VND/THB/SGD/MYR/USD, subject to the actual merchant's enabled capabilities.
- Variables: `XENDIT_SANDBOX_ENABLED`, `XENDIT_SECRET_KEY`, `XENDIT_WEBHOOK_TOKEN`, `XENDIT_RETURN_ORIGIN`, `XENDIT_CURRENCIES`, `XENDIT_COUNTRY`.
- Create a test-mode API key and webhook verification token, store both server-side, configure the current account's permitted country and currencies, and verify webhook delivery in a safe staging endpoint once that route exists.
- Mocked fixtures are not a merchant sandbox transaction. Partial/full refunds and channel support are not implemented or asserted. Keep bookings disconnected from this adapter.
