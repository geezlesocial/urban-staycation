# Email delivery configuration and readiness

Email configuration is split between safe application settings and provider
credentials. The admin surface can select SMTP, Resend, or Postmark and edit
sender details and versioned templates through owner/AAL2 managed RPCs. Provider
credentials stay in the server hosting secret manager; they are never returned
to a browser or stored in `site_settings`. SMTP hosts and API credentials are
not editable through the application. SMTP host allowlisting and DNS/SSRF
checks are required before any future operator-supplied host could be trusted.

The transactional notification schema and worker contract are represented by
managed proposals 016–021. Proposal 018 extends the booking outbox for
confirmation, accepted amendments, check-in/out events, due-time reminders, and
eligible review invitations. Proposal 019 adds recipient-scoped vendor
application, support status, and unread-message notices. Business events,
outbox insertion, and event-key deduplication share their database transaction.
Proposal 020 adds account-scoped, versioned opt-outs for review invitations and
unread-message email. Booking and operational notices remain mandatory and are
not disabled by these optional preferences.
Proposal 021 adds an audited, owner/AAL2 manual retry for an explicit provider
rejection. Transport timeouts are excluded because the provider may already
have accepted the message; retries keep the original deduplicated outbox event.
The proposals are exercised only in disposable PostgreSQL tests; none is a
hosted deployment approval. Demo bookings and demo properties are suppressed.

## Provider configuration

For a later synthetic or approved deployment, provider secrets belong in the
hosting secret manager and are read only on the server:

- SMTP: `EMAIL_DELIVERY_PROVIDER=smtp`, `SMTP_HOST`, `SMTP_PORT`,
  `SMTP_USERNAME`, `SMTP_PASSWORD`, explicit `SMTP_TLS_MODE`, and `EMAIL_FROM`.
- Resend/Postmark: `EMAIL_DELIVERY_PROVIDER` and `EMAIL_API_PROVIDER` set to
  the same provider, `EMAIL_API_KEY`, and `EMAIL_FROM`.
- Postmark inbound delivery callbacks use a separate Basic Auth credential pair
  (`POSTMARK_WEBHOOK_BASIC_USERNAME` and `POSTMARK_WEBHOOK_BASIC_PASSWORD`) with
  an optional previous pair during rotation. These values are server-only and
  are not the Postmark sending API token.

The SMTP adapter requires implicit TLS or mandatory STARTTLS, verifies peer
certificates, bounds requests, and disables file and URL access for message
content. Resend and Postmark use fixed HTTPS endpoints, reject redirects, and
bound requests. Readiness checks confirm configuration shape only: they do not
verify a credential with the provider, verify a sender domain, or send email.

## Implemented local contract

- Provider, sender, and template settings use optimistic versions, audit hashes,
  and an owner/AAL2 authorization check in the proposed database contract.
- Template placeholders are event-specific and validated before save/render.
- The outbox uses event keys for deduplication and worker leases with
  `SKIP LOCKED`; retries are bounded to eight attempts with backoff. Exhausted
  rows are marked failed and appear in redacted delivery history.
- On an otherwise eligible worker run, the server first invokes the
  service-role-only due-reminder scheduler, then claims the bounded delivery
  batch. A scheduler error stops that run before any row is claimed. Reminder
  queueing remains covered by proposal 018 and therefore is not active until
  that managed proposal is accepted and installed.
- Worker delivery requires both the pipeline acceptance and enabled gates.
  Both default closed. Local tests use synthetic provider responses only.
- Worker history omits recipient addresses and message content.

## Still incomplete or externally gated

- The admin editor offers a deterministic synthetic email check that validates and renders an event template with fixed example values. It has no recipient, provider, network request, delivery record, or external side effect. It does not verify provider credentials or sender-domain ownership.
- Sender-domain/DNS verification and provider credential verification are not
  implemented. Resend callbacks use their Svix HMAC signature. Postmark does
  not support HMAC-signed webhooks; its callback uses HTTPS Basic Auth, strict
  event normalization, and stable trace-key deduplication. Proposal 031 adds
  least-privilege normalized event storage. The Postmark endpoint and proposal
  remain disabled/unapplied pending separate hosted acceptance. IP filtering
  must be configured at a trusted hosting edge; forwarded client headers are
  not accepted as proof of origin.
- Proposal 030 adds the proposal-only refund authorization/settlement contract
  and settlement-only notice. No live or sandbox provider refund was sent.
- Manual retry is intentionally limited to explicit provider rejection; broader
  dead-letter resolution and administrative suppression remain incomplete.
- Real outbound delivery stays disabled until managed proposals are approved,
  provider configuration is reviewed, sender domain is verified, and synthetic
  then explicitly approved delivery acceptance passes.

Proposal 030 adds `booking.refund_settled` to the event/template contract. The
refund notice is queued only in the same transaction that records an exact,
provider-confirmed completed refund. It contains the booking reference and
formatted settled amount only. A reserved, processing, failed, or review refund
does not queue a success notice. Provider invocation and callback authenticity
remain server-side responsibilities; the synthetic database test does not send
email, and the existing worker gates stay closed.

Supabase Auth confirmation and recovery mail use the Supabase project's own
mail configuration, independent from this application's transactional outbox.
Keep that configuration unchanged until the custom domain and its separate
operator acceptance are ready.
