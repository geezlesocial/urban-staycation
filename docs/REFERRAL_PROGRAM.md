# Referral program status and operating contract

**Current status: PARTIALLY IMPLEMENTED — deterministic qualification rules only.** Pure validation and evaluation code has synthetic unit coverage. The application has no referral screens, code issuance, tracking persistence, reward issuance, customer history or operational campaign controls. No customer has received a referral reward.

## Implemented application rules

- A versioned campaign has explicit dates, currency, eligible properties, minimum spend, per-customer cap and total budget.
- Qualification requires a trusted completion event for a completed, non-demo first stay by the referred account, matching the booking customer, campaign window, currency, property and spend rules.
- Self-referrals, repeat qualifying stays, prior claims, over-cap referrals and budget-exceeding claims are rejected.
- The pure evaluator returns separate referrer and referred reward amounts and deterministic idempotency keys. It does not issue or reserve rewards.
- No IP address, household, device or shared-network rule is used. Shared networks are not grounds to deny a referral.

## Required managed data and operations

See [managed proposal 008](managed-proposals/008_rewards_referrals.md). The managed implementation must create private unique codes, bind attribution before the qualifying reservation, store immutable campaign versions, and make the first-completed-stay decision, referral claim, budget reservation and both reward ledger entries atomic. Enforce one qualifying claim per referred account/campaign and protect the campaign budget under concurrent claims. Recheck all customer/property/booking relationships server-side and audit staff review/adjustments.

Manual review must use documented evidence and an appeal path. Do not infer abuse solely from a shared household, address, device or network. Referral notifications require the relevant customer consent and configured delivery channel. User supplied customer IDs, completion timestamps, spend, budget totals or referral counts are never authoritative.

## Activation gates

Keep code issuance, rewards, dashboard controls and customer notices unavailable until the managed transaction and RLS are reviewed and disposable PostgreSQL tests pass for duplicate claims, concurrent budget use, account isolation and role boundaries. The owner must approve campaign terms, local promotion/consumer requirements, reward accounting and the consent-aware notification policy before hosted staging acceptance.
