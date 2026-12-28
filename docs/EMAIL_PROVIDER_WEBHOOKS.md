# Provider webhook security and event handling

Provider callbacks remain disabled until the email schema, callback handler,
provider configuration, deployment ingress and acceptance gates pass. No live
email or webhook endpoint is enabled by this proposal.

## Resend

The local server handler verifies the raw request bytes with the `svix-id`,
`svix-timestamp`, and `svix-signature` headers using a five-minute timestamp
window. Current and previous signing secrets can overlap during provider secret
rotation. A successfully authenticated event is normalized and passed to the
service-only `record_notification_provider_event` RPC. The provider event ID is
unique, so delivery retries are acknowledged without duplicate records. A
reused ID with different event data fails closed.

Only the provider event ID/type, provider message ID, normalized delivery
state, event time, receive time, and SHA-256 of the raw body are persisted. The
raw body, recipient, subject, provider secrets, and arbitrary event fields are
not stored. These callbacks update delivery diagnostics only; they do not
change reservations, payments, refunds, user preferences, or outbox retry
eligibility.

`EMAIL_PROVIDER_WEBHOOKS_ENABLED` and
`EMAIL_PROVIDER_WEBHOOK_RPC_READY` are independent server-side gates and both
default to off. The latter must remain off until Proposal 028 is reviewed and
accepted through the managed workflow. Test signatures and payloads use local
synthetic fixtures only.

## Postmark

Postmark does not provide HMAC-signed webhooks. Its documented controls are an
HTTPS endpoint with HTTP Basic Authentication and an ingress IP allowlist, plus
idempotent event processing. The local endpoint uses Basic Auth with a
current/previous server-secret pair for rotation, bounds the body, accepts only
delivery, bounce, and spam-complaint shapes, and persists normalized facts via
a separate service-role RPC in Proposal 031. It hashes the Postmark trace ID,
or a normalized fallback tuple when the trace header is absent, into the event
key. Recipient, subject, raw body, and provider credentials are never stored.
It must not reuse the Resend signature-verification path. The application does
not trust forwarded client-IP headers; IP filtering must be configured at a
trusted hosting edge.

`POSTMARK_WEBHOOKS_ENABLED` and `POSTMARK_WEBHOOK_RPC_READY` are independent
server-side gates and both
default off. Proposal 031 remains proposal-only; no Postmark webhook is
activated until the managed schema, hosting ingress allowlist, secret rotation
and callback acceptance are reviewed and approved.

## Verification and activation

- Verify current and previous Resend signing secrets stay server-only and are
  never returned to administrator forms or logs.
- Exercise valid, malformed, stale, future-dated, tampered, and rotated-secret
  signatures with local synthetic bodies.
- Verify duplicate delivery is idempotent and a provider event ID reused with
  changed contents raises a conflict.
- Verify Postmark Basic Auth rotation, body validation, trace-key/fallback-key
  deduplication, event conflict handling, and service-only RPC access with
  synthetic payloads.
- Verify only a global MFA/AAL2 manager can read normalized diagnostics and
  unauthenticated, anonymous, ordinary authenticated, and service-role direct
  table reads are denied.
- Keep both callback gates off until hosted managed-schema and deployment
  acceptance are independently completed.
