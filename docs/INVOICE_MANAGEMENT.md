# Invoice management

## Current state

No invoice register, immutable number sequence, invoice issuance event, registered issuer identity, BIR permit link, tax line record or fiscal PDF exists. The booking page shows a stored price summary. The existing printable pro-forma/booking view is not a sales invoice, BIR-approved electronic invoice or proof of payment.

The application must not present a booking confirmation or quote as an invoice. It must not create fiscal invoice numbers or claim BIR registration/approval.

## Required before implementation

- Accountant-approved legal entity and branch identity, BIR registration and registered tax types.
- Applicable invoice type, mandatory fields, sequential numbering policy, date/tax-point policy, withholding fields, tax-classification wording, corrections and retention requirements.
- Managed immutable invoice/line/sequence tables and an atomic, authorized issuance RPC. Number allocation and document state must commit with the underlying booking/financial event.
- A BIR-approved/registered issuance configuration where required, including the applicable Permit to Issue electronic invoice and structured-data transmission setup.
- Customer authorization and property/staff scoping, tamper-evident document storage, regeneration/verification policy, and tests for concurrent sequence allocation and replay.

See [Philippine tax readiness](PHILIPPINE_TAX_READINESS.md) and [managed proposal 007](managed-proposals/007_tax_financial_documents.md). Until these conditions pass in the intended staging environment, show only the saved booking price summary.
