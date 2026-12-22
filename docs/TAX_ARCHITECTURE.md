# Tax calculation and persistence architecture

## Current application path

`src/lib/pricing.ts` calculates all quote amounts in integer currency minor units. It now calls the pure `calculateTax` function in `src/lib/tax-engine.ts` after accommodation discounts, add-ons, cleaning and service fees have been calculated. The existing `properties.tax_bps` value is translated to one exclusive percentage rule on the combined current tax base. Its snapshot is labelled unverified because the legacy field has no accountant-approved jurisdiction or tax classification. This preserves the old arithmetic and makes the quote snapshot explicit.

The resulting `taxSnapshot` contains schema version, quote evaluation date, currency, total tax and tax lines with rule ID/version, label, jurisdiction label, rate or fixed amount, treatment, compound flag, classification, taxable base, tax amount and exemption flag. It is stored in the already existing booking quote JSON, so a later property-rate edit does not rewrite earlier booking documents.

Old booking JSON may not contain `taxSnapshot`. The customer view falls back to its stored original quote lines. It must never recalculate historical tax from current property settings.

## Calculation boundary

- Inputs and outputs are integer minor units. Percentage multiplication uses `BigInt` and half-up rounding.
- A tax rule applies only to listed quote component keys and its effective date interval.
- Fixed rules multiply their configured minor amount by the configured reservation/unit/night/guest/adult/guest-night/unit-night count.
- Compound rules add earlier calculated tax to the later rule's base in deterministic priority and ID order.
- Explicit exemption IDs and `exempt`, `zero_rated` and `out_of_scope` classifications suppress tax while retaining their distinct reporting meaning.
- Inclusive percentage extraction is supported for one noncompound percentage rule on a component. Ambiguous inclusive combinations throw an error rather than infer a jurisdiction's ordering.
- Minimum and maximum amounts are applied per matching component. No unsupported default cap is silently applied; an out-of-range result fails.
- Currency conversion is not performed. Fixed amounts must be configured in the booking currency's minor unit.

## Persistence and authorization boundary

The calculator is pure and does not load rules, grant access or provide database consistency. The current rule source remains the legacy property field and the existing owner-protected property update path. Advanced rules, immutable revisions, approvals and financial ledgers require the managed contract in [proposal 007](managed-proposals/007_tax_financial_documents.md).

The quote JSON snapshot is useful historical evidence but is not an accounting ledger. It is not a signed fiscal document and does not prove payment. The booking hold RPC currently accepts an application-calculated total. Tax rule selection and reservation inventory must be verified together inside the managed transaction before the advanced rule system can be enabled.
