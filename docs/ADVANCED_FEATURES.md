# Advanced feature rollout

Advanced capabilities are separate from the direct-booking release. Server-side flags control optional integrations; a disabled integration must not block existing search, quotes, reservations or payment flows. Flags are not a substitute for role checks or database policies.

## Phase 7B status

| Capability               | Current classification | Activation boundary                                                                                                           |
| ------------------------ | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| AI hospitality assistant | NOT IMPLEMENTED        | Lovable AI gateway and approved business knowledge are required.                                                              |
| Urban Rewards            | NOT IMPLEMENTED        | Persistent, idempotent points ledger and approved rules are required.                                                         |
| Referral program         | NOT IMPLEMENTED        | Persistent qualification and abuse review are required.                                                                       |
| Digital gift vouchers    | NOT IMPLEMENTED        | Liability ledger, transactional redemption and legal/accounting review are required.                                          |
| Currency conversion      | PARTIALLY IMPLEMENTED  | 7B.1 implements free reference-rate estimates and synthetic CI browser acceptance; owner-hosted staging, durable snapshots and staging configuration remain. |
| Native Android           | NOT IMPLEMENTED        | No Expo workspace or remote build has been created.                                                                           |
| Native iOS               | NOT IMPLEMENTED        | No Expo workspace or Apple build has been created.                                                                            |
| Smart locks              | NOT IMPLEMENTED        | No provider account or physical-device operation is authorized.                                                               |
| Channel management       | NOT IMPLEMENTED        | Safe iCalendar synchronization and transactional inventory contract remain.                                                   |
| Multi-host marketplace   | NOT IMPLEMENTED        | Tenant RLS, onboarding, commission ledger and marketplace payouts remain.                                                     |
| Marketing automation     | NOT IMPLEMENTED        | Consent-aware outbox and approved sender infrastructure remain.                                                               |
| Business forecasting     | NOT IMPLEMENTED        | Reliable historical ledger/inventory data and backtests remain.                                                               |

See [currency conversion](CURRENCY_CONVERSION.md) for the current application implementation and its exact limitations. Do not infer availability from this rollout table or from an adapter alone.
