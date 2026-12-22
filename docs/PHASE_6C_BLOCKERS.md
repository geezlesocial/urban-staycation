# Phase 6C blockers and next work

## Managed schema and finance contract

- Reconcile and approve [proposal 007](managed-proposals/007_tax_financial_documents.md) against the current Lovable-managed database before adding rule CRUD or financial document issuance.
- Confirm exact schema and RLS for booking, quote JSON, payment attempts/events, refunds, profiles, roles and audit records. The repository's generated database types and historical proposals are not a current hosted catalog.
- The application must fail closed when quote calculation uses a rule set that differs from the locked managed rule versions. Add transaction and concurrency acceptance before enabling customer checkout using tax details.

## Business and tax configuration

- Obtain accountant-approved legal entity details, BIR registration and tax types, taxpayer category, property/local jurisdiction, invoice issuer information, exempt/zero-rated qualification process, withholding-tax handling and receipt/invoice sequence policy.
- Verify whether this business is covered by electronic invoicing rules, its registration/permit requirements and any local accommodation or tourism taxes. Do not infer a VAT rate from the property country or sample data.
- Define the supported currency/exponent table and decide which taxes are included in displayed property prices. No FX conversion exists.

## Customer and staff workflows

- Add managed tax-rule CRUD, jurisdiction and property scope, review/approval, preview calculations, effective-date history and audited archive operations. Existing settings must not silently become a tax engine.
- Add accessible tax breakdown and exemption decision UI after backend rule versions and privacy policies are available.
- Add transactional invoice, verified receipt and credit-note services with immutable documents and business-approved templates. A print page alone is not issuance.
- Add tax-period report, tax liability ledger, payment/refund allocation, reconciled exports and property/currency filters after authoritative ledger operations exist.

## Acceptance required

- Disposable PostgreSQL tests for concurrent rule publication, quote snapshot selection, booking amendment, payment capture, partial payment, cancellation/refund, credit-note creation, number allocation, replay, duplicate webhook, concurrent refund limits, tax period close and CSV formula protection.
- Hosted staging acceptance with synthetic identities, business-approved sandbox gateways and the exact managed policy fingerprint. No real customer or production transaction.
- Accountant review of invoice content, numbering, applicable tax classifications and retention/export requirements. This checkpoint does not provide legal advice or proof of compliance.
