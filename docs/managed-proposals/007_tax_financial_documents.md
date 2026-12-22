# Managed proposal 007: versioned tax and financial documents

**Status: proposal only.** `AGENTS.md` reserves managed schema changes for Lovable. This document is a review contract, not an applied migration. Reconcile it against the current schema, existing grants, policy names and data before an operator prepares the managed change.

## Required entities

1. `tax_jurisdictions`: stable jurisdiction identity, country/region/locality codes, timezone and active state. No country-wide rate is implied.
2. `tax_rule_versions`: immutable rule revisions scoped to legal entity/property/category and currency; inclusive effective dates; percentage/fixed basis; component scope; inclusive/exclusive mode; priority/compound policy; minimum/maximum; classification; accountant approval/ticket; created/approved actor and timestamp. Publish a new version instead of editing a revision used by a booking.
3. `tax_exemption_evidence`: customer/entity link, jurisdiction, certificate/verification state, permitted tax rules, validity dates, evidence reference with restricted access, verified actor/time, revocation and audit. Never authorize from customer metadata.
4. `booking_tax_snapshots`: immutable booking/amendment revision, quote evaluation/tax-point policy, currency/exponent, ordered rule-version references, per-component taxable bases, discounts, classification, per-rule amounts and deterministic rounding/version metadata. Use the existing quote JSON only as display evidence; retain a queryable managed record for accounting and integrity checks.
5. `financial_documents` and `financial_document_lines`: immutable booking/customer/property/legal-issuer identity snapshot, document kind, status, original invoice/credit-note linkage, currency, tax snapshot, source payment/refund/adjustment and content hash. No update/delete path for issued records; corrections append linked events/documents.
6. `document_sequences`: scope sequence by legal issuer, branch, document type and approved series. Allocate while holding a database lock in the same transaction as issuance; enforce unique number and never reuse a committed number.
7. `financial_ledger_entries` and allocations: append-only capture, obligation, refund, chargeback, tax and correction entries with unique source idempotency keys, currency, booking, provider event/payment, document and rule snapshot references. Reconcile totals from entries, not a current page of rows.
8. `financial_audit_events` / transactional outbox: append-only actor, action, before/after or event hashes, approval context, request ID, notification event and delivery state. Do not put secrets or full payment instruments in evidence.

Exact table and column names remain subject to catalog reconciliation. Preserve existing customer IDs and booking/payment history; do not overwrite old JSON or infer missing tax facts.

## Required atomic server functions

- `quote_booking_with_tax`: authenticate/authorize, lock or version-check property/rule inputs, validate property/category/date/currency/guests/discounts/exemptions, calculate the deterministic snapshot, and return a signed/versioned quote token. The hold operation must verify the same snapshot/rule versions and reserve inventory in the same transaction.
- `amend_booking_with_tax`: re-check availability and all business rules, payment obligations and rule versions, write a new immutable pricing/tax revision and inventory changes atomically, and append before/after audit and notification outbox rows.
- `settle_payment_event`: extend the existing verified settlement boundary with provider event idempotency, merchant/payment/reference/currency/amount checks, tax allocation, booking obligation allocation, inventory/status changes, audit and outbox. It must reconcile late, duplicate and mismatched events instead of discarding them.
- `issue_financial_document`: require verified legal staff identity and required MFA/finance role, customer/property authorization, approved issuer configuration and document permissions; lock sequence; validate source booking/payment/tax snapshot; append immutable document and audit in one transaction. Fiscal issuance must reject until the issuer's applicable BIR authorization and configuration are verified.
- `post_refund_or_adjustment`: lock captured funds and source tax allocations, enforce cumulative refundable limits, append provider evidence and tax/document reversal with idempotency, and create a credit note only where the accountant-approved policy requires it.
- `report_financial_period`: return server-aggregated ledger and tax totals by property, jurisdiction, currency, classification and approved tax point, with exception counts and stable snapshot ID. It must not accept client totals.

## RLS and least privilege

- Anonymous users receive no access to tax rules, exemptions, payment allocations, documents or ledger rows.
- Customers may read only their own booking documents and customer-safe fields. They cannot select staff-only tax evidence or mutate issued documents.
- Property staff are scoped through verified role assignments to their property and responsibility. Support receives minimum customer-safe data and no ledger, tax evidence or payment details without an explicit finance assignment.
- Finance writes require appropriate global/property finance role, verified identity and MFA. Rule publication and issuer/sequence configuration should require owner or separately approved tax-administrator scope plus an audit event.
- Service functions validate `auth.uid()`/server actor and do not trust caller-supplied actor, timestamps, tax totals, payment states or exemption claims. Revoke broad direct write grants; protect private realtime topics and outbox/ledger data.
- Keep last-owner protection and existing authorization contract intact. Avoid service-role bypasses without equivalent server checks and audit.

## Disposable acceptance tests before managed rollout

Test direct anonymous/customer/support/property-staff/finance/owner SQL and REST access; property and customer isolation; revoked role and stale MFA; valid and expired exemption; immutable rule version; effective-date edges; fixed/percentage/inclusive/compound/zero-rated/exempt values; deterministic minor rounding and currency separation; discount allocation; two concurrent quote/hold requests; rule publication during quote; simultaneous amendment and payment; replay/late/mismatched gateway event; concurrent partial refunds; number allocation under concurrency; duplicate document request; refund versus credit note; append-only enforcement; period close/reopen correction; CSV formula injection; backup/restore of documents and evidence; and cleanup of synthetic records.

Run only on disposable PostgreSQL with synthetic users. Never weaken RLS or run on production to satisfy tests. Hosted staging requires the exact policy/RPC fingerprint, a verified backup/restore and operator sign-off.

## Activation gate

Do not enable advanced rule selection, customer exemption, invoice/receipt/credit-note issuance, tax reporting or live financial processing until the managed contract is reviewed/applied, direct API denials and race tests pass in the intended staging environment, business tax setup is verified, and the accountant approves the document/report outputs. Lovable remains connected until the business owner approves an independently controlled migration and rollback plan.
