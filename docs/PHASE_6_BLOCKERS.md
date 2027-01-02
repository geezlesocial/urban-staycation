# Phase 6 external blockers and remaining work

This list separates code work from configuration that requires the managed project operator, business owner, or provider. No live settings were altered to bypass these gates.

## Managed database and identity

- Obtain an authorized, read-only current catalog/policy inspection and an approved synthetic export/restore path from the Lovable project operator. The existing inventory is historical, not a verified live snapshot.
- Reconcile and review proposals `001_access_contract.sql`, `002_owner_controls.sql`, and `003_guest_arrival.sql` against the currently managed schema. Apply through Lovable's supported ownership workflow only after operator review.
- Supply independent evidence for direct REST denial, property and finance scoping, message membership/authorship/receipts, Realtime private topics, storage policy denial, role audit and session revocation. Keep `STAFF_POLICY_VERIFIED` unset until required managed checks pass.
- Do not grant a real owner. Verify the intended person's email and MFA identity out of band, check for an existing global owner, then use the managed and audited procedure after controls are live.
- Establish whether the business has direct project membership, export rights, backup downloads, and access to the relevant Supabase Management API. A Lovable-mediated SQL session does not establish these rights.

## Hosted services and release controls

- No hosted independent staging project or runtime was authorized or provisioned. Confirm runtime support, callback origins, required secret names, monitoring and rollback with the business before staging.
- No merchant account or PayMongo sandbox credentials were available for provider acceptance. Keep live payment and refund operations disabled. Verify supported methods and signed webhook behavior with a test merchant before enabling sandbox checkout.
- No private Storage buckets or corresponding managed access policies were verified. Keep upload-dependent features disabled until provisioned and tested with multiple synthetic users. Property photo delivery via existing public URLs does not verify private upload safety.
- Transactional notification providers, sender domains, templates and consent are not configured. Do not send genuine email, SMS or WhatsApp from automated checks.
- No live owner-approved backup/export or recovery target was available. Local synthetic backup/restore is not hosted disaster-recovery evidence.

## Engineering still required

- Make all booking changes transactional across locked inventory, re-quoted immutable prices, payment obligations and durable booking events; add live-equivalent concurrency integration coverage in disposable PostgreSQL.
- Finish refund and settlement ledger operations, scheduled hold expiry, late-payment handling and reconciliation; keep unsupported payment methods and operations hidden.
- Finish admin write/archive/assignment workflows and role/property-level controls. The 19-route inventory in [FEATURE_STATUS.md](FEATURE_STATUS.md) remains authoritative; a rendered route does not count as complete CRUD.
- Complete persistent housekeeping, maintenance, notification outbox/retry, authenticated guest arrival, private media lifecycle and supported provider integrations.
- Finish physical-device accessibility and performance measurements, SEO and field-metric verification. CI layout assertions are not those results.

## External configuration names (names only)

Potential deployment configuration includes `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, server-only `SUPABASE_SERVICE_ROLE_KEY` (or the provider-supported secret-key equivalent after an approved migration), `SUPABASE_PROJECT_ID`, `URBAN_ENV`, `URBAN_EXPECTED_DATABASE_HOST`, `STAFF_POLICY_VERIFIED`, `STAFF_REQUIRE_MFA`, callback origins, `PROPERTY_UPLOADS_ENABLED`, `VITE_CHAT_ATTACHMENTS`, `VITE_PRIVATE_TYPING`, PayMongo sandbox variables, and approved notification-provider credentials. No values belong in this document or Git. Validate each environment independently and fail closed on mixed project endpoints.
