# International display currency estimates — Phase 7B.1

## Status

**Classification: PARTIALLY IMPLEMENTED.** The application display flow, server rate adapter, configuration, admin health panel and local automated coverage are implemented. Isolated hosted browser acceptance is pending the next Actions run; durable snapshots, cross-instance caching and owner staging configuration remain unavailable.

The application has an optional server-side Frankfurter v2 reference-rate adapter, a six-hour per-server-process cache, one retry for network/429/5xx failures, last-known in-process fallback, historical-date lookup support, a currency preference selector, and non-binding estimates on property cards, property details and booking quote lines. The initial configured list is PHP, USD, EUR, GBP, NGN, AED, SGD, AUD, CAD, GHS, KES, ZAR, SAR, MYR, JPY, INR, CNY, HKD, KRW, THB, IDR, VND, NZD, CHF, QAR, KWD, BHD, OMR, EGP and MAD. Additional three-letter codes can be added through server-only `CURRENCY_SUPPORTED_CODES`, subject to provider coverage.

This is **not** a conversion of the reservation, tax basis, payment, refund, accounting ledger or settlement. Every converted figure is labeled an estimate, retains the source amount, and may be absent if the requested pair has no current rate or the service is unavailable. Checkout remains denominated in the property currency.

## Provider contract

The adapter uses `GET /v2/rates?base=...&quotes=...`; default blended rates are retained. Historical lookups add `date=YYYY-MM-DD`. Rates are validated for positive finite values, a valid observation date, and the expected base/quote. The API is queried from the server, has no mandatory API key, and accepts an HTTPS self-hosted API base through `FRANKFURTER_API_BASE_URL`. The reference service provides rates from official sources but is not a guaranteed payment or settlement quote. See [Frankfurter v2](https://frankfurter.dev/), its [currency catalogue](https://frankfurter.dev/currencies/), [API source](https://github.com/lineofflight/frankfurter), and [self-hosting guide](https://frankfurter.dev/).

## Configuration

| Variable                      | Purpose                                      | Default / rule                                                                      |
| ----------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------- |
| `CURRENCY_CONVERSION_ENABLED` | Server-authoritative display estimate switch | Must equal `true`; otherwise server rate calls fail closed.                         |
| `CURRENCY_DEFAULT`            | Fallback display selection                   | `PHP`; it does not change property, accounting or transaction currencies.           |
| `CURRENCY_SUPPORTED_CODES`    | Additional configured currency codes         | Comma-separated three-letter codes. Provider coverage is checked when rates arrive. |
| `CURRENCY_RATE_CACHE_SECONDS` | Process cache refresh interval               | 21,600 seconds; valid range is 60–86,400.                                           |
| `FRANKFURTER_API_BASE_URL`    | Public or owner-hosted API base              | `https://api.frankfurter.dev`; HTTPS required in staging/production.                |

Customer preference is selected from the saved browser preference, then a browser locale region, then the configured default. No IP geolocation is used. A signed-in account preference is not persisted because the current user profile contract has no approved currency field.

## Precision and failure behavior

Conversion uses the browser/server ISO currency fraction digits and integer minor-unit arithmetic with half-up rounding. Rates are fetched in one batch per base currency and reused through React Query; prices do not cause a request per card. Failed requests retry once for transient conditions. A previous valid value from the same warm server process may be returned with a stale marker. A cold server process with no rate data falls back to displaying only the original amount.

The present cache is process-local and is lost on cold start or across Worker isolates. There is no durable rate table, scheduled refresh job, cross-instance cache, or immutable financial quote snapshot. Admin refresh is authenticated and refreshes the current server process cache only. These are managed-database/operations follow-ups, so rate health and historical support are not production-grade storage.

## Acceptance and costs

Automated tests cover PHP→NGN, PHP→USD, USD→PHP, cross-currency precision, zero- and three-decimal currencies, invalid/missing/stale rates, retry, history-date requests, outage fallback, endpoint validation and explicit feature disablement. CI browser acceptance verifies desktop and mobile selectors, saved preference, visible original and estimate, and authenticated administrative rate refresh. Payment and booking persistence remain in the property currency.

Frankfurter’s public API currently requires no API key or mandatory subscription. Public service availability and fair-use constraints can change; avoid polling on render, keep caching, and allow the feature to be disabled. A self-hosted instance requires owner-managed hosting and operations and may incur infrastructure cost. No paid service is provisioned by this implementation.
