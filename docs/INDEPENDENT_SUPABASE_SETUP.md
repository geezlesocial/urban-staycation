# Independent Supabase setup guide

This is a beginner-friendly rehearsal plan, not an instruction to move the current application. Preserve Lovable and do not export customer data or create a paid project as part of this guide. First obtain business ownership, recovery requirements and an approved managed export route.

## 1. Accounts and project ownership

The business should use an organization account it controls, with at least two named owners and MFA on their accounts. Record the recovery email and billing owner. Do not use a contractor's personal organization as the only owner. If a project is created later, begin with a separate **staging** project and synthetic records.

Supabase's current Free plan is USD 0, allows two active projects, includes 500 MB database and 1 GB Storage, and can pause projects after a week of inactivity. It does not include automatic backups. Current Pro starts at USD 25/month and lists seven-day daily database backups; compute, usage and add-ons can cost extra. Recheck [current pricing](https://supabase.com/pricing) before creating or upgrading anything. A free project is useful for a short rehearsal but is not a verified recovery plan.

## 2. Values and where they belong

In the Dashboard, record the project URL and publishable key for app configuration. The service-role/secret key and database password are confidential. Put secrets only in the hosting provider's server-side secret manager. The application uses:

- Browser-safe: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.
- Server environment: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- `SUPABASE_SERVICE_ROLE_KEY` bypasses RLS. Do not define it with a `VITE_` prefix, send it to the browser or print it in logs.

Do not replace the existing Lovable connection or credentials. A new project must use separate staging configuration and synthetic identities.

## 3. Authentication

Set the staging Site URL to the staging app origin. Add exact staging callback paths to Auth's allowed redirect URLs. Keep local development URLs separate and avoid broad production wildcards. Verify email confirmation, password reset, OAuth providers, MFA, session lifetime and SMTP behavior with synthetic users. Supabase's built-in hosted email service currently sends only to team-authorized addresses and is limited to two emails per hour when confirmation is on; plan custom SMTP or an approved mail hook before inviting real customers. The self-hosted/local stack sends mail to Mailpit. See [redirect URL configuration](https://supabase.com/docs/guides/auth/redirect-urls), [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp), and [auth flow testing](https://supabase.com/docs/guides/auth/testing-auth-flows).

Moving Auth is a separate identity migration. Supabase documents that project-to-project migration can include Auth users and password hashes through a full backup or SQL export/import. Existing access tokens remain valid only if the original signing key can be reused; a new project's key otherwise requires users to sign in again. Do not copy signing secrets or assume provider identities, MFA factors, sessions, or callback settings transfer automatically. Preserve Auth UUIDs, verify identity rows and sign-in providers, plan reauthentication, and rehearse on synthetic identities first. See [migrating Auth users between projects](https://supabase.com/kb/troubleshooting/migrating-auth-users-between-projects) and [project restore](https://supabase.com/docs/guides/platform/clone-project).

## 4. Database and schema

The checked-in database contract belongs to Lovable. Do not hand-apply the repository's `drizzle/` or `supabase/migrations/` files. First reconcile schema, triggers, functions, extensions, grants and RLS with the managed source. Apply reviewed schema changes through Lovable, regenerate types there, and test the generated contract in disposable PostgreSQL and staging. Do not restore production records into personal computers or CI.

## 5. Storage and Realtime

The current repository has no verified hosted bucket setup. Provision buckets only after policies are reviewed. Keep private customer and operational files in private buckets with operation-specific policies on `storage.objects`; public property photographs may use a separately approved public bucket. Test cross-customer denial, staff property scope, deletion, expiry and revoked access. Signed URLs are bearer links that remain usable until they expire, so use short durations and do not log them.

For private Broadcast or Presence, disable public channel access, define operation-specific policies on `realtime.messages`, and subscribe with private channels. Table RLS on Postgres Changes does not automatically grant private-topic access. Realtime caches authorization for an active connection; removing a role may not stop delivery until the token refreshes or expires. Test revocation with the deployed token lifetime. See [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization) and [Realtime settings](https://supabase.com/docs/guides/realtime/settings).

## 6. Backups and recovery

Before importing any approved data, export the source through its owner-approved path, encrypt it in controlled storage, record counts and hashes, and restore a copy into isolated staging. Database backup does not contain Storage object bytes. Inventory and verify objects separately. Measure restore time, record the recovery owner, and confirm Auth configuration, redirect URLs, Realtime, buckets, secrets and integrations separately. Do not cut over until database, Auth and object totals reconcile and a rollback rehearsal succeeds.

Supabase recommends manual CLI exports and off-site backups for Free projects. Database backups omit Storage object bytes; inventory, copy and verify those separately. Managed daily backup availability and retention depend on plan; restoring to the same project can cause downtime and replace later state. Restore-to-new-project is a paid-plan feature for eligible projects and still requires separate checks for Storage objects and project settings. See [backup guidance](https://supabase.com/docs/guides/platform/backups) and [restore to a new project](https://supabase.com/docs/guides/platform/clone-project).

## 7. Database connectivity

The current app uses Supabase Auth and Data API; it does not require a direct app `DATABASE_URL` for normal request handling. If a future server worker needs direct SQL, use the Dashboard's Connect panel, prefer TLS with certificate validation, and select a connection mode supported by the runtime. Use the shared transaction pooler for short-lived serverless connections and direct/session connections for migrations or native backup tools as documented by Supabase. Never use a production database URL in GitHub Actions.

## 8. Proceeding safely

Do not create paid infrastructure, disconnect Lovable, copy genuine customer data, replace existing credentials or enable production features without a separately authorized plan. Use [staging configuration](STAGING_CONFIGURATION.md), [staging acceptance](STAGING_ACCEPTANCE.md), and [database migration plan](DATABASE_MIGRATION_PLAN.md) before requesting any cutover.

Official references: [Auth redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls), [Storage access control](https://supabase.com/docs/guides/storage/security/access-control), [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization), [database connections](https://supabase.com/docs/guides/database/connecting-to-postgres), and [self-hosting responsibilities](https://supabase.com/docs/guides/self-hosting).
