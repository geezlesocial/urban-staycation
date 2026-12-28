# Email delivery configuration readiness

The administrator settings page reports only whether server-side SMTP or supported email API
configuration is present. It never returns credential values. A configured provider is not treated
as operational delivery: `deliveryActive` stays false until an audited notification outbox, provider
authorization, retry/idempotency behavior, sender-domain checks, and acceptance tests are implemented.

For a later deployment configuration, add values through the hosting provider's server-secret
manager. Do not put them in `site_settings`, browser variables, repository files, CI output, or this
administrator page.

## SMTP variables

- `EMAIL_DELIVERY_PROVIDER=smtp`
- `SMTP_HOST`
- `SMTP_PORT`
- `SMTP_USERNAME`
- `SMTP_PASSWORD`
- `SMTP_TLS_MODE=implicit` or `starttls`
- `EMAIL_FROM`

Only a complete configuration with an explicit TLS mode is reported as configured. The readiness
check does not connect to a provider or send a message. The SMTP adapter uses explicit implicit-TLS
or mandatory STARTTLS, verifies peer certificates, applies bounded timeouts, and disables file and
URL access for messages.

## Email API variables

- `EMAIL_DELIVERY_PROVIDER=resend` or `postmark`
- `EMAIL_API_PROVIDER=resend` or `postmark`
- `EMAIL_API_KEY`
- `EMAIL_FROM`

The API readiness check confirms variable presence and a syntactically valid sender address. It
does not verify the credential with the provider or send email. When called by a future accepted
server-side outbox, Resend and Postmark use fixed HTTPS endpoints, reject redirects, bound requests,
and avoid returning provider response bodies in errors.

## Current operational boundary

Supabase Auth email delivery is configured in the Supabase project, independently from this app's
outbound notification provider. The admin readiness card does not inspect or change Supabase Auth
SMTP settings. Keep current confirmation behavior unchanged until the custom domain and authorized
provider setup are ready.

The server adapters in `src/lib/email-provider.server.ts` have no application caller. Every send
requires both an accepted-pipeline gate and a separate enabled gate; no present route can pass these
gates. The implementation supports one recipient and text/HTML bodies, not attachments or bulk mail.
It does not yet provide settings persistence, secret rotation, provider-domain verification, a test
email action, transactional outbox, delivery worker, retries, or delivery logs. Future admin-provided
SMTP hosts need a reviewed SSRF/DNS policy before they can be accepted as trusted configuration.
