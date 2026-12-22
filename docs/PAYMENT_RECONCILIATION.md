# Payment reconciliation

The current `payments` and `payment_events` contract plus proposal 004 reconcile PayMongo provider events only. Provider API lookup helpers for five additional providers compare a retrieved transaction with the supplied reference, integer minor-unit amount, and currency. These helpers do not persist a reconciliation record and do not change booking state.

For any provider, a browser return is an untrusted hint. A server must retrieve provider state, compare reference, amount, currency, test/live mode, and merchant identity where available, then submit the verified event to a durable idempotent transaction. Ambiguous provider timeouts must be reconciled before another checkout is created. A late verified payment after hold expiry must remain recorded and enter review/refund handling; it must never create an unavailable reservation.

Required managed additions include generic provider identity constraints, provider attempt identity, uniqueness/idempotency, webhook event identity and payload redaction, provider-specific normalized state, settlement allocation, outbox, exception queue, and authorized reconciliation audit. Reconcile these against the Lovable schema and AGENTS.md workflow before implementation or rollout. No live database changes were made.

Reports must keep reservation value, collected payments, refunds, fees, security-deposit liabilities, and settlement differences distinct. Do not combine currency totals without a documented and timestamped exchange-rate record.
