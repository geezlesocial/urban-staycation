# Digital gift vouchers — Phase 7B.3 status

**Current status: PARTIALLY IMPLEMENTED — validation, previews and secure code material only.** The application has no voucher routes, persistence, payment activation, delivery, account history or administrator workflow. No voucher has been sold, issued, activated, redeemed, cancelled or refunded.

## Implemented application rules

- Versioned, currency-specific policies validate unique preset values and optional custom amount bounds using integer minor units.
- Purchase validation checks configured amount, exact currency, recipient-name and message length, and disallows control characters. It creates no record and accepts no payment.
- Personalization is plain text. Any future email, web or PDF renderer must escape it as text and keep it out of logs and analytics.
- Redemption previews support partial and exact-balance use, reject inactive vouchers, mismatched currencies and requests above the current balance, and return a stable request idempotency key. A managed transaction must re-lock and re-check the balance before applying any change.
- Purchased vouchers have no automatic expiry in these rules. A promotional discount is not a purchased voucher and must use a separate product and policy.
- Server-only code material uses 160 bits from Web Crypto and hashes normalized codes with SHA-256 for lookup. The plaintext code must not be logged or stored. A database uniqueness constraint is still required to detect the extraordinarily unlikely collision.

## Required activation work

See [managed proposal 009](managed-proposals/009_gift_vouchers.md). A verified payment event must activate a pending voucher only after amount, currency, merchant, payment state and event identity are checked. Redemption must atomically update the remaining voucher balance, append the liability ledger event, and allocate value to the reservation/payment obligation. Retries must return the original result; concurrent requests must never spend the same balance twice.

Before customer routes are added, the managed project needs the voucher registry and append-only liability ledger, private code-hash lookup, scoped RLS, server functions, audit/outbox and disposable PostgreSQL concurrency tests. A delivery worker must not expose plaintext codes in logs or analytics; if delivery requires retaining a code temporarily, use an approved encrypted secret store and narrow access.

## Not enabled

Purchase, activation, scheduled delivery, printable certificates, redemption, cancellation, refunds, balance adjustments and administrative/customer screens remain unavailable. No law-specific expiry, refund, tax, accounting or consumer-rights conclusion is made here. The owner and qualified local advisers must approve those policies before real voucher sales. Do not issue fiscal receipts from these rules.
