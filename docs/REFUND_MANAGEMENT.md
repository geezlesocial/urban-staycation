# Refund management readiness

Provider refund request helpers and an authorized refund workflow are not implemented. The current ledger utilities calculate refundable bounds from application rows, but there is no transaction that locks payments and pending refunds, enforces cumulative limits, records provider operation identity, or reconciles provider completion.

Before a refund button is exposed, the managed contract must reserve the requested amount atomically against collected eligible funds, require an authorized finance actor and recent MFA, write an immutable approval/audit event, and persist the provider request reference. The refund must remain pending until provider lookup/webhook evidence confirms its final state. Retries need a stable idempotency key and cannot create a second refund.

The owner must confirm provider-specific partial/full refund eligibility and merchant balance. No refunds, sandbox or live, have been submitted by this implementation. Live refunds remain disabled.
