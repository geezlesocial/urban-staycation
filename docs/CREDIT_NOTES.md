# Credit notes and tax reversals

No credit-note workflow exists. The application has no immutable issued-invoice register, approved adjustment reasons, original-document linkage, credit-note numbering, tax reversal ledger or atomic refund/document transaction.

A future credit note must reference the original issued invoice and customer/property, preserve its original currency and tax-rule snapshot, store the approved reason and affected lines, and record the linked refund/adjustment. It must never mutate or delete the original invoice. Partial corrections require deterministic line/tax allocation and cumulative limits. Document issuance and the corresponding financial ledger adjustment must be atomic and idempotent.

Whether a correction requires a credit note, debit note, replacement invoice or another document is a business/accountant decision under the applicable jurisdiction. A gateway refund request is not a credit note and a credit note is not proof that a refund reached the customer.

The managed proposal and required concurrency tests are in [proposal 007](managed-proposals/007_tax_financial_documents.md). No fiscal document or refund was created in this phase.
