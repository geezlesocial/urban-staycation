# Phase 8A.4 supplemental evidence and reconciliation

## Evidence classification

The project owner supplied dashboard screenshots for Supabase project `rxxghbklppwbvnirzfzr` (`eu-central-1`, Frankfurt), named **My Urban Staycation Staging**, on the Free plan. The project reference is now operator-confirmed. The screenshots are point-in-time evidence; this workspace has not authenticated to the project.

| Observation | Evidence and conclusion |
| --- | --- |
| Identity and region | Screenshot confirms the project reference, project name and Frankfurt region. Isolation and data classification remain unverified. |
| Dashboard health and utilization | Screenshot says healthy and shows utilization/request snapshots. These are not live telemetry or security acceptance. |
| Database tables | Screenshot lists 24 public tables. The project is not blank; do not run the repository's core schema as a fresh install. Exact hosted table count and definitions remain unverified. |
| Migration status | Dashboard shows no migrations. This does not establish the contents of either migration catalog or whether objects were manually provisioned/imported. |
| Authentication users | A later dashboard screenshot estimates 10 users and displays two accounts. An earlier SQL Editor screenshot for this project showed `auth_users = 0` and `role_grants = 0`. Timestamps and the differing observations are not reconciled; the current exact counts are unknown. |
| Storage | Screenshots show no buckets or policies and mention a 50 MB project upload limit. No catalog query was run; these observations do not inventory objects or Lovable Cloud assets. |
| Backups | Screenshot shows no backups. No export, backup artifact or hosted restore rehearsal exists. |
| GitHub | Screenshot shows no repository connected in Supabase. Separately, the repository's staging workflow has no configured deployment variables/secrets/environment and no deployment. |

## Verified application binding matrix

| Component | Finding |
| --- | --- |
| Local browser and server | Root `.env` sets `VITE_SUPABASE_URL` and `SUPABASE_URL` to the same Lovable Cloud proxy host. The values were inspected in redacted form and not changed. |
| Local Supabase project identifier | Root `.env` and `supabase/config.toml` agree with each other but do not match the confirmed Frankfurt reference. The frontend and server are therefore not configured for that Frankfurt project. |
| Browser Auth, database, Realtime and Storage client | The generated client uses the Vite URL and publishable key. Its Realtime and browser API traffic follows that same Lovable Cloud URL. The generated file was not modified. |
| Server database and privileged Storage adapter | Server clients use `SUPABASE_URL`; privileged operations additionally require a server-only service-role key. No service-role key or direct database URL/password is available in this workspace's root `.env` or process environment. |
| Mobile | `apps/mobile/.env` is absent; the example URL and publishable key are blank. No mobile environment is bound to Frankfurt. |
| GitHub Actions | Validation uses a disposable local Supabase/PostgreSQL target. The staging workflow is manual and currently has no configured staging variables/secrets/environment or recorded deployment. |
| Cloudflare | The workflow contains a staging Worker deployment path, but no hosted Worker deployment or credentials are configured in GitHub. |
| Lovable Cloud | Existing local application binding remains active and untouched. Its data/assets must be separately inventoried before any cutover or disconnection. |
| Direct target probe | Supabase CLI is not installed. An unauthenticated GET to the confirmed project's Auth health endpoint returned HTTP 401; no credential was sent and no database data was read. This is not a health, ownership or access verification. |

## Preliminary schema reconciliation matrix

The supplied screenshot reports the following objects. “Reported present” is screenshot evidence only; columns, constraints, indexes, dependencies, RLS, policies, grants, functions, triggers, publications and compatibility have not been queried.

| Hosted object(s) reported | Repository expectation | Compatibility and security status | Required action and preservation / order |
| --- | --- | --- | --- |
| `addons`, `announcements`, `booking_events`, `booking_units`, `bookings`, `conversations`, `destinations`, `faqs`, `messages`, `newsletter_subscribers`, `payment_events`, `payments`, `profiles`, `promotions`, `properties`, `property_images`, `rate_rules`, `reviews`, `site_settings`, `unit_allocations`, `units`, `user_roles`, `wishlists` | These 23 public tables are created by `drizzle/migrations/0000_core_booking_platform.sql`. | Presence does not prove definition parity or secure access. Booking, payment, message and role policies are especially security-sensitive. | Run catalog inventory, compare each table and dependency with the baseline and later contracts. Preserve all rows and Auth UUID references. Do not rerun the baseline against this non-empty project. |
| `role_change_audit` | Proposal `docs/managed-proposals/002_owner_controls.sql` declares this object as part of the owner-control contract. | Screenshot presence does not show whether proposal 002 is complete, partially applied, manually created or secure. | Inspect columns, constraints, RLS, policies, grants and dependent bootstrap functions before any owner workflow. Preserve audit history. No role grant or repair before review. |
| `auth.users` and `auth.mfa_factors` | Managed Supabase Auth objects; Auth user IDs are referenced by profiles and roles. | Dashboard user estimate conflicts with the earlier aggregate screenshot. Provider, confirmation and factor state are not verified. | Run only the aggregate query in `scripts/hosted-auth-aggregate.sql`; inspect provider/security settings in dashboard. Do not output personal rows. Preserve identities and UUIDs. |
| Storage catalogs and object bytes | Existing application contracts reference `property-images` and `chat-attachments`; private object bytes are separate from PostgreSQL. | Frankfurt bucket screenshot indicates none, but actual catalog and any Lovable Cloud assets remain unknown. | Inventory bucket settings and policies read-only. Separately establish whether Lovable has objects before any cutover. Never delete or recreate media during reconciliation. |
| Migration history catalogs | Repository has `drizzle/migrations/0000_core_booking_platform.sql`; proposals 001, 002 and 003 are separate managed security/owner/support contracts. | Supabase dashboard “no migrations” does not establish catalog history. No exact hosted history has been read. | Inspect migration catalogs and compare actual objects before proposing order. Never insert history rows, repair, push, reset, or apply a proposal as part of inventory. |

Repository proposal hashes (not proof of hosted state):

- Proposal 001: `b95392d42cb6a313685c8e0bc0644f70ba3df0663feafb3eeb8817af4b37f2b3`
- Proposal 002: `5420df1eb83fc7d3b17325f174c6798d5a7a93664ff955d809d7f5737d17b030`
- Proposal 003: `34bf0eca054d4ae3536555baaa20ddcbb580520a38432ca4ec5d38d0911520d10`

All current hosted compatibility entries remain **unknown** until the read-only inventory is run. Future change execution order is: classify target data; capture and integrity-check an approved backup/export; rehearse restore in an isolated project; review the schema diff and exact checksums; obtain explicit project-specific approval; apply one reviewed change set; run direct API/RLS/Realtime/owner acceptance; record rollback or forward-recovery evidence. No current hosted migration is approved.

## Read-only inventory and operator handling

[`scripts/hosted-schema-inventory.sql`](../scripts/hosted-schema-inventory.sql) uses `SET TRANSACTION READ ONLY`, reads catalog/configuration metadata, hashes function/trigger/default definitions, and does not select application rows. [`scripts/hosted-auth-aggregate.sql`](../scripts/hosted-auth-aggregate.sql) emits only aggregate account, confirmation, provider, MFA-factor, profile and role-scope counts. It does not return emails, UUIDs, tokens or MFA secrets.

Run both only in the SQL Editor whose project breadcrumb/reference is `rxxghbklppwbvnirzfzr`. Return structural results and aggregate counts, not Auth user rows or credentials. If a query errors because an object differs, preserve the error text after removing project/member identifiers; do not try to repair the schema. No SQL mutation is authorized by this report.

## Storage architecture proposal (not provisioned)

Keep the existing names and contracts where the application already expects them:

| Use | Proposed bucket/access |
| --- | --- |
| Property photographs and galleries | `property-images`; private by default. Serve published images through an authorized application endpoint; give staff short-lived signed previews for drafts. Existing code limits uploads to 5 MiB and checks image signatures against declared MIME. |
| Message attachments | `chat-attachments`; private, conversation and sender-scoped paths; verify membership on every download and use the current short-lived signed-link flow. |
| CMS drafts and branding | A future `site-media` bucket; private drafts, with only explicitly published media delivered through an application-controlled public route. |
| Customer avatars | A future `user-avatars` bucket; users can replace only their own avatar. |
| Booking and financial documents | Separate future `booking-documents` and `financial-documents` buckets; private, owner/customer/finance scoped, audited access. |
| Vendor and identity evidence | Separate future `vendor-verification-documents` and `identity-verification` buckets; private, restricted reviewer access, retention/deletion policy, and access audit. |
| Support, housekeeping and maintenance evidence | Future `support-attachments` and `property-operations-media` buckets; assignment/property scoped, never public. |

For every future bucket: prohibit public listing and direct browser writes, use generated opaque filenames and non-overwrite uploads, validate size/type/signature on the server, add safe image decode/re-encode and malware screening, bind access to verified identity plus customer/property/assignment scope, issue expiring signed URLs only after authorization, audit upload/download/delete, define retention and orphan cleanup, and back up object bytes separately from PostgreSQL. The screenshot's stated 50 MB project upload ceiling is not an application allowance; existing 5 MiB checks should remain the stricter per-image limit. Do not create buckets or policies until target inventory and explicit approval are complete.

## Gate decision

- **Hosted schema/security acceptance:** BLOCKED; no authenticated inventory or direct API/RLS tests.
- **Owner activation:** NO-GO; no verified account identity, confirmed email, enrolled TOTP/AAL2 or single-use bootstrap authorization.
- **Staging application:** NO-GO; no deployed staging app is bound to the confirmed Frankfurt project, and data isolation/recovery are unverified.
- **Production:** NO-GO; hosted security, backup/restore, financial and operational release gates remain open.
