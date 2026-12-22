# Tax calculation rules implemented in the application

## Monetary precision

All quote inputs and tax results are nonnegative integer minor units. Percentage multiplication uses integer ratios and rounds positive half-minor results half up. No floating-point value is used as tax authority. The property currency is preserved and currencies are never combined or converted.

## Current legacy rule

The existing property setting is basis points (`tax_bps`, 100 basis points = one percent). It is translated into one exclusive percentage rule. Its base is the current combined amount after accommodation discounts: accommodation + extra guest charges - discounts + add-ons + cleaning + service. `taxMinor` is added to the booking total. This documents current code behaviour; it does not assert that all listed charges are legally taxable.

## Tax-rule calculator capabilities

| Rule input               | Calculation                                                                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Percentage / exclusive   | Half-up rounded rate against the selected component amount. A compound rule also includes prior tax on that component.                    |
| Percentage / inclusive   | Embedded amount is extracted as `gross × rate / (10,000 + rate)`, half up. Only one noncompound inclusive rule may apply to a component.  |
| Fixed                    | Configured minor amount times reservation, unit, night, guest, adult, guest-night or unit-night count. Fixed inclusive rules fail closed. |
| Scope                    | Only components whose keys are listed on the active rule are included.                                                                    |
| Effective date           | Start and end dates are inclusive and compared with quote evaluation date.                                                                |
| Exemption/classification | Explicitly exempt, exempt, zero-rated and out-of-scope rules generate no tax, but preserve distinct classification in the snapshot. `unverified` preserves the legacy calculation without asserting legal classification. |
| Bounds                   | Optional minimum/maximum tax amounts are applied per matching component. Invalid bounds fail validation.                                  |
| Ordering                 | Rules sort by ascending priority, then stable rule identifier.                                                                            |

## Discount ordering and edge conditions

The existing quote engine applies stay and promotional discounts to accommodation before it computes the existing combined tax base. It does not have a configurable rule for allocating discounts among tax components. A future rule system must define discount allocation, tax-on-tax and rounding per jurisdiction before it can replace this behaviour.

An inclusive rule mixed with another active rule on a component is rejected because the correct reverse calculation and order depend on configured jurisdiction policy. A rule total outside supported booking integer bounds fails instead of overflowing. Invalid dates, duplicate keys, malformed rates and unsupported fixed-inclusive rules fail closed.

## Illustrative calculation only

For testing, a single 12% inclusive percentage rule applied to a gross amount of PHP 11,200.00 extracts PHP 1,200.00 tax and PHP 10,000.00 base. This is a mathematical example only, not a statement that 12% applies to this business or any particular stay.
