# Financial reconciliation boundary

## Current evidence

Booking totals and quote JSON represent reservation pricing. Payment rows represent application/provider states. Existing report helpers use the payment status ledger model and flag some exceptions, but there is no comprehensive append-only double-entry general ledger or tax collection allocation. The six payment adapters are not all connected to authoritative persisted settlement. Therefore booking gross, collected cash, refunds and tax liability must remain separate figures.

## Required reconciliation model

1. Preserve every authenticated provider event with unique provider/event identity and verified environment.
2. Reconcile provider reference, merchant, amount, currency, booking and provider payment state server-side.
3. Atomically record payment capture, allocation to booking obligations, tax allocation, booking state, audit evidence and notification outbox.
4. Record refunds as separate immutable reversals linked to the captured payment, with concurrency-safe refundable balance and provider confirmation.
5. Reconcile unmatched, late, duplicate, mismatched and ambiguous events into a restricted manual-review queue. Do not discard their evidence or automatically retry through another gateway.
6. Close reporting periods from a stable ledger snapshot; any later correction is a linked adjustment, not historical overwrite.

These functions require the database boundary in [proposal 006](managed-proposals/006_multi_gateway_payment_contract.md) and document/tax additions in [proposal 007](managed-proposals/007_tax_financial_documents.md). All remain unverified against hosted managed infrastructure. Live payments stay disabled.
