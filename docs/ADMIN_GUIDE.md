# Administrator guide: tax and financial documents

## Existing pricing tax field

Go to **Admin → Pricing** for the property and use **Legacy tax rate %** only after the business accountant has confirmed the rate and charge base. It applies to future quotes as one exclusive percentage. Existing bookings keep their stored amount. The field does not decide whether tax is legally due and does not issue an invoice or receipt.

## Do not issue fiscal documents from this application yet

The booking summary is not a tax invoice. A payment row is not necessarily a captured/reconciled payment. Do not rename, export or print these records as a fiscal invoice, paid receipt or credit note. No legal issuer, BIR permit, document number sequence or managed tax ledger has been configured.

## Business setup checklist before future activation

1. Have the owner and accountant confirm legal entity, TIN, BIR registration, branch, taxpayer classification, registered tax types and the exact invoice/document obligations.
2. Confirm applicable property/local taxes, taxable components, discount treatment, inclusive/exclusive display, exemptions, effective dates, currency exponent and withholding-tax fields.
3. Have the database owner reconcile proposal 007 with the currently managed schema and policies, then apply only through the approved Lovable workflow.
4. Use synthetic staging identities and sandbox payments to verify rule publication, quotes, concurrent reservations, authorization, invoices, receipts, partial payments, refunds, credit notes, sequence allocation, exports and rollback.
5. Obtain accountant sign-off on sample documents and period reconciliation. Verify any BIR registration, accreditation, Permit to Issue and structured e-invoice transmission that apply to the business.
6. Keep production and live payments disabled until release gates in [Phase 6C blockers](PHASE_6C_BLOCKERS.md) and the main [release readiness](RELEASE_READINESS.md) are complete.

See [Philippine tax readiness](PHILIPPINE_TAX_READINESS.md) for dated official sources and [tax configuration](TAX_CONFIGURATION.md) for current application behaviour.
