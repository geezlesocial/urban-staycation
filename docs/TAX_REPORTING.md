# Tax reporting status and target definitions

## Current status

The Reports route summarizes booking value, payment-ledger amounts, occupancy and related operational measures. Phase 6C adds **tax in confirmed quote snapshots**, grouped by property/currency and filtered by arrival date, plus a count of confirmed bookings without a detailed snapshot. It is aggregated server-side across all fetched pages and included in the existing formula-protected CSV. It does not produce a tax return, filing schedule, jurisdiction liability, output-tax ledger or reconciled tax export. The existing `payments` records and booking totals do not by themselves prove tax collection or filing liability.

New quote snapshots include tax lines, but older records may not. The current quote metric counts a booking without a valid detailed snapshot separately; it never infers historical tax from today's property rate. Reports must exclude demo properties and demo bookings, match currency, use a defined tax point/period, and preserve source booking/payment/refund references.

## Required definitions before implementation

| Metric                        | Proposed source and definition                                                                                                                                                                 |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tax charged in booking quotes | Current report: sum of immutable quote tax snapshots for confirmed/completed reservations by arrival date. Not the amount collected. Future tax periods need an accountant-approved tax point. |
| Tax collected                 | Tax portion allocated to authoritative captured payment entries under a managed allocation rule. Do not prorate by pagination or use a browser return.                                         |
| Tax reversed                  | Approved credit-note/refund tax allocation recorded atomically against the source charge. Refund request alone is not a reversal.                                                              |
| Net tax movement              | Collected tax less posted reversals for the selected tax point and currency, shown by jurisdiction and classification.                                                                         |
| Unallocated payment           | Confirmed funds without an unambiguous booking/tax allocation; show as a reconciliation exception, not tax collected.                                                                          |

The business accountant must choose the applicable tax point, filing period, tax classifications and withholding treatment. Do not mix currencies. Any later conversion must be an explicitly configured, sourced and auditable business policy.

## Export controls

Future CSV exports must be role- and property-authorized, generated from a stable server-side ledger snapshot, include filters and generation time, and neutralize spreadsheet formulas in text cells. Keep guest personal data to the minimum required for the approved report. No tax return export is currently available.
