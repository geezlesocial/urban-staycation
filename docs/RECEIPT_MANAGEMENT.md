# Receipt management

## Current state

The booking page displays payment rows, but it does not issue a verified customer receipt. A pending payment, provider redirect, checkout return URL or sandbox fixture is not proof that funds were collected. The current multi-gateway adapters are not wired to customer checkout/settlement, and their merchant capabilities are unverified.

## Receipt acceptance requirements

An application receipt may be generated only from an authoritative, successfully reconciled payment ledger entry with matching booking reference, merchant, currency and amount. Partial payment must show only the captured amount and remaining due. Refund requests must not appear as completed refunds. A receipt must reference its source payment, issuer, timestamp and immutable document ID.

Whether a receipt is a supplementary payment proof or a fiscal invoice must be set by the business accountant and local requirements. This repository currently has no BIR-compliant receipt issuance configuration; no generated document should claim fiscal status.

Before enabling issuance, apply and verify the managed payment/financial document contract, sandbox provider capability and webhook authenticity, immutable document storage, permission policy, idempotent retry and customer isolation tests. Keep live transactions disabled.
