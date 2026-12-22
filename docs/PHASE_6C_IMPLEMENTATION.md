# Phase 6C implementation checkpoint

Phase 6C adds a deterministic quote-time tax calculation foundation while retaining the existing property `tax_bps` behaviour. It does not claim Philippine tax compliance or provide fiscal invoicing. The managed database remains Lovable-owned under `AGENTS.md`; database proposals here are review materials only.

## Implemented in this checkpoint

- Added `src/lib/tax-engine.ts`, a pure integer-minor-unit calculator with fixed and percentage rules, component scopes, effective dates, tax classifications, explicit exemptions, inclusive or exclusive percentage treatment, compound ordering, configured minimum/maximum amounts and versioned quote snapshots.
- Preserved current quote totals by translating `properties.tax_bps` into one legacy exclusive percentage rule. Existing quotes continue to use their stored line totals. Quotes created after this change carry `taxSnapshot` version 1 inside the existing booking JSON snapshot.
- Booking price views show the saved tax-rule names and amounts when the new snapshot is present. Older saved bookings without a tax snapshot keep their original generic tax line.
- Renamed the existing admin field to **Legacy tax rate %** and added a note that it affects future quotes, does not establish tax status or issue fiscal documents, and does not reprice saved bookings.
- Added deterministic unit coverage in `src/test/tax-engine.test.ts` and a legacy integration assertion in `src/test/pricing.test.ts`.
- Extended server-side, all-page Reports aggregation with **tax in confirmed quote snapshots** and a separate count of confirmed bookings whose historical tax detail is missing. The value is filtered by arrival date, property and currency, exported through the existing formula-protected CSV, and labelled as neither collected tax nor filing liability.

## Deliberate limits

- The engine is not an admin tax-rule database. Only the existing single property rate is connected to booking quotes. No exemptions, jurisdiction tables, customer certificates, versioned admin CRUD or tax-liability reporting are configured. The quote summary is not a tax ledger.
- Inclusive tax is supported only for one noncompound percentage rule on a component. Ambiguous inclusive combinations fail closed until the business-approved jurisdiction policy is represented and tested.
- Fixed taxes are expressed in the property currency's minor units. The application currently has a provider currency exponent allowlist; tax rule setup must use that same currency definition. Currency conversion is not performed.
- Tax snapshot persistence relies on the current booking quote JSON. Existing records cannot be backfilled with legal classifications or taxable bases. They must not be recalculated from current settings.
- Payment adapters do not consume or allocate the tax snapshot transactionally. Existing payment flows remain governed by the Phase 6B managed settlement blockers.
- No numbered invoice registry, fiscal receipt, credit note, tax ledger or filing export was created.

## Managed owner review

See [managed proposal 007](managed-proposals/007_tax_financial_documents.md) for the exact schema, atomic RPC, authorization, append-only history and disposable acceptance contract required before tax rules, documents, refunds or accounting exports can be activated. No schema, credentials, hosted records or live payment settings were changed.

## External facts and business decisions

Current official BIR references and limits are recorded in [Philippine tax readiness](PHILIPPINE_TAX_READINESS.md). The registered business, its accountant and the relevant BIR office must confirm the applicable taxpayer category, tax registration, charges, exemptions, invoice type, numbering and electronic issuance requirements before any fiscal document is issued.
