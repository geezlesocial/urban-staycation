# Staging acceptance checklist

## Phase 8A.4-8A.6 checkpoint (2026-12-25)

**Hosted acceptance: NOT RUN.** Local web/server configuration points to the Lovable Cloud proxy, not a verified Frankfurt project. The exact project reference, owner, schema state, recovery artifact and deployed staging origin are missing. The GitHub repository currently has no configured Actions secrets, variables, protected staging environment or recorded deployment. [CI run 51669469853](https://github.com/geezlesocial/urban-staycation/actions/runs/51669469853) is disposable-only and does not satisfy hosted identity, direct REST/RPC, Realtime, Storage, backup or restore acceptance. The SQL catalog inventory is prepared at [`scripts/hosted-schema-inventory.sql`](../scripts/hosted-schema-inventory.sql) and must only be run after confirming the exact project and authorized read access.

The manual delivery workflow in `.github/workflows/staging-deploy.yml` is preparation only until an owner-controlled Supabase project and protected GitHub/Cloudflare staging environments exist. A successful workflow smoke test is not hosted business acceptance; record the database, Auth, RLS, Storage, Realtime, payment, backup, restore and rollback cases below separately.

**State:** Not run. The operator reports an independent Frankfurt Supabase Free staging project was created. Its exact project reference, owner identity, application binding, current schema, recovery evidence, and synthetic acceptance identities have not been verified in this checkpoint. No hosted security acceptance has been performed.

Record the staging project identifier (not secret values), app commit, schema proposal IDs, operator, timestamp and cleanup evidence in the restricted release record. Never place customer records, access tokens, password hashes or signed URLs here.

## Identity and permissions

- [ ] Synthetic customer A/B sign-in, email verification and password recovery work.
- [ ] Owner and support representative use MFA; unverified or lower-assurance sessions cannot perform privileged actions.
- [ ] Customer A cannot query, mutate, subscribe to or download Customer B records, messages, payment data or private objects.
- [ ] Support can access only assigned/approved support data and cannot read finance records.
- [ ] Property manager cannot access unrelated property records.
- [ ] Staff suspension/revocation blocks new API, storage and Realtime operations; active-session behavior is measured.
- [ ] Last-owner protection, role assignment audit and session revocation pass under concurrent requests.

## Booking and payment integrity

- [ ] Two synthetic customers cannot reserve the same unit/date range concurrently.
- [ ] Exact payment amount, currency, booking reference, provider identity and test/live mode are checked.
- [ ] Expired and released inventory never becomes confirmed by a late provider event.
- [ ] Payment vs cleanup, cancellation, second payment and duplicate delivery races leave one consistent booking, allocation and ledger state.
- [ ] Failed provider verification is retryable and does not create a paid record.
- [ ] Unknown or exceptional verified events persist for authorized manual review.
- [ ] Rollback test leaves no partial event, paid status, booking confirmation, inventory transition or notification row.
- [ ] Refund and balance limits pass concurrency checks before those controls are enabled.

## Storage, Realtime and messaging

- [ ] Private object upload, read, list, delete and signed-link expiry are tested for member, non-member and staff scopes.
- [ ] Public property imagery contains no private customer documents.
- [ ] Private Realtime topic access denies non-members and is retested after role revocation.
- [ ] Customer/staff message submission, pagination, unread totals, assignment and resolution persist after refresh.
- [ ] Reconnection and duplicate message delivery do not fabricate delivery state.
- [ ] Mobile browser views preserve booking, chat and admin control access without horizontal overflow.

## Recovery and operational controls

- [ ] Approved backup completes and is restored to an isolated project.
- [ ] Database rows, Auth identities/UUIDs, Storage objects, RLS, functions, Realtime policies and configuration reconcile.
- [ ] Mail/SMS messages are captured or sent only to synthetic test recipients.
- [ ] Provider capability checks use the actual sandbox merchant account; every exposed payment method completes a test journey.
- [ ] GitHub Actions uses no staging/production credentials, and the successful run matches the reviewed commit.
- [ ] Rollback owner, decision point, event replay, database writer and measured recovery time are recorded.

Only mark a check complete with persisted evidence and the exact environment. Local mocks and disposable PostgreSQL tests do not count as hosted staging acceptance.
