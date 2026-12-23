# Advanced feature rollout

Advanced capabilities are separate from the direct-booking release. Server-side flags control optional integrations; a disabled integration must not block existing search, quotes, reservations or payment flows. Flags are not a substitute for role checks or database policies.

## Phase 7B status

| Capability               | Current classification | Activation boundary                                                                                                           |
| ------------------------ | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| AI hospitality assistant | NOT IMPLEMENTED        | Lovable AI gateway and approved business knowledge are required.                                                              |
| Urban Rewards            | PARTIALLY IMPLEMENTED  | 7B.2 adds deterministic, currency-specific earn/tier/redemption-preview/refund-reversal rules and unit tests. No UI or persistence exists; an approved atomic ledger/RLS and staging tests are required. |
| Referral program         | PARTIALLY IMPLEMENTED  | 7B.2 adds campaign validation and side-effect-free qualification rules with unit tests. No code issuance, tracking, reward persistence or review UI exists; approved atomic budget/claim/RLS operations and staging tests are required. |
| Digital gift vouchers    | PARTIALLY IMPLEMENTED  | 7B.3 adds currency-specific purchase validation, redemption previews and secure code material. No issuance, payment activation, persistence or redemption is enabled; managed liability ledger/RLS and legal/accounting approval remain required. |
| Currency conversion      | PARTIALLY IMPLEMENTED  | 7B.1 implements free reference-rate estimates and synthetic CI browser acceptance; owner-hosted staging, durable snapshots and staging configuration remain. |
| Native Android           | NOT IMPLEMENTED        | No Expo workspace or remote build has been created.                                                                           |
| Native iOS               | NOT IMPLEMENTED        | No Expo workspace or Apple build has been created.                                                                            |
| Smart locks              | NOT IMPLEMENTED        | No provider account or physical-device operation is authorized.                                                               |
| Channel management       | NOT IMPLEMENTED        | Safe iCalendar synchronization and transactional inventory contract remain.                                                   |
| Multi-host marketplace   | NOT IMPLEMENTED        | Tenant RLS, onboarding, commission ledger and marketplace payouts remain.                                                     |
| Marketing automation     | NOT IMPLEMENTED        | Consent-aware outbox and approved sender infrastructure remain.                                                               |
| Business forecasting     | NOT IMPLEMENTED        | Reliable historical ledger/inventory data and backtests remain.                                                               |

See [currency conversion](CURRENCY_CONVERSION.md), [Urban Rewards](LOYALTY_REWARDS.md), the [referral program](REFERRAL_PROGRAM.md) and [gift vouchers](GIFT_VOUCHERS.md) for exact implementation limits. Managed database requirements are in [proposal 008](managed-proposals/008_rewards_referrals.md) and [proposal 009](managed-proposals/009_gift_vouchers.md). Do not infer availability from this rollout table or from an adapter alone.
