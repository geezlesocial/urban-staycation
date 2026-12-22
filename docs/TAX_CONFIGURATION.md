# Tax configuration guide

## What administrators can change today

The property pricing editor exposes one **Legacy tax rate %** field. It is a basis-point percentage applied exclusively to the current quote base: accommodation plus extra-guest charges, add-ons, minus discounts, plus cleaning and service fees. It affects future quotes. A saved booking snapshot and total remain unchanged.

This field has no jurisdiction selection, effective-date version, exemption handling, approval workflow, tax registration validation or separate tax report. It must not be treated as a determination of tax due. Confirm the applicable rate, base and treatment with the business's accountant before changing it.

## Advanced rule definition (not yet persisted)

The application calculator accepts a versioned rule with jurisdiction, component scope, kind, basis, rate/fixed amount, inclusive/exclusive treatment, compound priority, effective dates, classification and optional minimum/maximum. It also accepts explicit exemption rule IDs. No administrator screen or managed table currently stores these rules.

Do not encode real registrations or customer exemption data in a browser setting, `site_settings` JSON, hardcoded defaults, or customer-controlled metadata. Use the audited managed schema and RPC described in [proposal 007](managed-proposals/007_tax_financial_documents.md).

## Before changing the legacy rate

1. Confirm the property and legal entity that will issue the document.
2. Ask the accountant which charges are in scope, whether displayed rates are inclusive, the applicable dates and any lawful exemption/zero-rated treatment.
3. Record the decision outside this application under the business's approved accounting change-control process.
4. Have an authorized global owner change the legacy rate. Preview and verify a fresh quote for a synthetic stay.
5. Confirm previously saved bookings retain their original totals and quote lines.

No sample rate in tests or documentation is a recommended or preconfigured business tax rate.
