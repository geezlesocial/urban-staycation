# Phase 8A.5–8A.7 security, recovery, and independence checkpoint

**Checkpoint date:** 2026-12-25

**Decision:** NO-GO for hosted schema changes, backup/export, owner activation, Lovable disconnection, or production. Continue repository-only work.

## Repository and evidence boundary

- Branch: `feature/platform-foundation-admin`; draft PR #1 targets `develop`.
- Starting head: `06908fa4a4e340fd92e71815ee4fc6fcc6da7ee0`. The implementation at `bc7a08ff155d3da0c4d0e0ed3754890faffda088` passed exact-head CI run [51701788891](https://github.com/geezlesocial/urban-staycation/actions/runs/51701788891). The documentation checkpoint at `de779727fe659fc64e9e7fa94e17d4ed072e18c8` also passed exact-head run [51703753040](https://github.com/geezlesocial/urban-staycation/actions/runs/51703753040), including browser acceptance. PR #1 carries the latest branch-head result.
- Repository working tree was clean at the start of this checkpoint.
- The Frankfurt Supabase reference and region were previously confirmed by operator screenshots. One screenshot labels the selected `main` branch **PRODUCTION** while the project name says **My Urban Staycation Staging**. Environment classification is unresolved; treat the project as potentially production and do not write to it.
- The workspace `.env` and `supabase/config.toml` still identify a different Lovable-backed project. Server and browser URLs match each other, but neither is the confirmed Frankfurt project. No service-role key or direct database URL/password is configured in this workspace. The browser screenshots do not establish which backend the already-running development process used.
- The external E: volume is FAT32 with 11.32 GB free at inspection. `supabase`, `pg_dump`, and `psql` executables are unavailable. No authenticated database connection or approved encrypted backup destination is configured.

The Phase 8A.5–8A.7 request contains historical inventory assertions: 24 public tables, 67 RLS policies, 219 functions, 236 columns, 83 constraints, 58 valid indexes, 10 enabled noninternal triggers, 6 default privilege entries, 5 enum values, 2 Realtime publication entries, 2 Auth accounts, 2 profiles, one global owner and one verified TOTP factor, plus no Storage buckets/policies. The underlying exports and their capture time are not in the repository or workspace. These values remain **historical, user-provided assertions**, not current verified results.

The request also reports an existing legitimate global owner with verified email and TOTP. Preserve that identity, its UUID, role, MFA, and audit history. No Auth lookup, bootstrap, grant, account change, or session revocation was performed. The account identity and current AAL2 session have not been verified here.

## Repository-level correction

Secure runtime configuration now requires both `SUPABASE_PROJECT_ID` and `URBAN_EXPECTED_DATABASE_PROJECT_ID`, requires them to match, and checks the project reference embedded in standard `*.supabase.co` hosts. This closes a configuration path where an otherwise internally consistent host could point to a different Supabase project while the configured expected project ID was absent or mismatched. Development remains usable without production binding variables. Regression coverage rejects a wrong Supabase host and a missing expected project ID.

The hosted schema inventory query now reports effective browser-role privileges, including privileges inherited through role membership or `PUBLIC`, for `anon` and `authenticated`; schema `CREATE`; and effective function execution, including `SECURITY DEFINER` metadata. It checks PostgreSQL 17 `MAINTAIN` only when the server supports that privilege. This is query preparation only; it has not been executed against Frankfurt or Lovable.

No managed database migration or generated Supabase file was edited. `AGENTS.md` assigns database and generated files to Lovable-managed workflows. Existing managed proposals 001–003 remain proposals and are not evidence that any hosted change was applied.

## Phase 8A.5 — recovery

Supabase's current provider documentation says the Free plan has no automatic daily database backups and recommends regular manual CLI exports with off-site backups. Supabase CLI dumps also require separate treatment for data and custom roles; managed `auth`, `storage`, and extension schemas are excluded by default, and database dumps do not contain Storage object bytes. Restoring can inherit target default privileges, so a restore needs a privilege review as well as schema/data validation. See the [backup guide](https://supabase.com/docs/guides/platform/backups), [Free backup FAQ](https://supabase.com/kb/faqs/platform/free-plan-backups), and [CLI dump reference](https://supabase.com/docs/reference/cli/supabase-config#supabase-db-dump), checked 2026-12-25.

No backup was taken: target classification conflicts, no CLI/connection credential is available, and there is no approved encrypted destination. Do not place an export on the FAT32 project drive, in the repository, CI artifacts, or chat. Before recovery is accepted, the owner must approve two custodians, an encrypted off-site destination, retention, and RTO/RPO. Then perform separate approved exports for application data, schema/privileges, supported Auth identity material, and private object bytes/settings; hash and manifest them without exposing records; and restore into a separately verified isolated project with email callbacks and live payment disabled. Never rehearse over Frankfurt, Lovable, or production.

The existing CI restore rehearsal is synthetic and disposable. It is not a backup or recovery test of the owner's projects. No recovery objective is claimed until an isolated hosted restore is measured.

## Phase 8A.6 — security reconciliation

| Area | Repository/synthetic status | Hosted status and remaining evidence |
| --- | --- | --- |
| Global owner and last-owner protection | Proposal 002 and disposable owner/concurrency checks exist. | **NOT VERIFIED**. Preserve the reported current owner. Reconcile actual role row, MFA, audit trigger, authorization rows and revocation behavior before any owner flow. |
| Table and schema privileges | Inventory query now includes effective `SELECT/INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER`, PostgreSQL 17 `MAINTAIN`, schema `CREATE`, and effective function execution. | **NOT RUN**. The historical excessive-grant claim needs actual sanitized query output. Do not revoke or grant broadly without object owners, current grants, default ACLs, dependencies and workflow impact. |
| Customer/property/finance isolation | Proposals 001 and tests cover representative booking, payment, message and property access boundaries in disposable PostgreSQL. | **NOT RUN** on the hosted project; all resource classes, privileged RPCs and server routes still need exact-target tests. |
| Support assignment and revocation | Proposal 003 and synthetic assignment, role revocation, and routing checks exist. | **NOT RUN**. Keep `MANAGED_SUPPORT_ROUTING_RPC_READY` unset. Verify Realtime topic authorization and already-open session behavior. |
| Role audit | Proposal 002 records changes transactionally and restricts application reads. | Hosted state unknown. A database table is not tamper-proof against privileged database owners; external immutable audit retention is still a business control decision. |
| Booking/payment/promotion concurrency | Existing synthetic PostgreSQL suite tests the implemented contracts. | Hosted transaction state and provider delivery are unverified. Live processing remains off. |
| Storage | Upload code and private-access plans exist; no hosted bucket/policy was verified. | **NOT RUN**. Keep upload-dependent switches off; database exports do not include object bytes. |
| Realtime | Disposable/synthetic authorization checks exist. | **NOT RUN**. Real member, nonmember, reassignment, revocation, reconnect, and cross-device acceptance is outstanding. |

The historical counts do not provide object definitions or proof of current authorization. Resolve policy, grant, function, trigger, migration-history and default-privilege differences from the read-only inventory before preparing any managed change. An application permission check does not substitute for RLS and RPC authorization.

## Phase 8A.7 — independence inventory

| Dependency | Current purpose and evidence | Independent replacement / gate |
| --- | --- | --- |
| Supabase JS clients (`src/integrations/supabase`) | Database, Auth, Storage, and Realtime calls use the configured Supabase URL and publishable key. Current workspace binding is not Frankfurt. | Separate development/staging/production URLs and keys; validate actual destinations, project IDs, redirects, RLS, Storage, and Realtime before switching. Never expose service-role credentials to browser/mobile. |
| `@lovable.dev/cloud-auth-js` (`src/integrations/lovable`, used by `/auth`) | Runtime dependency for Google OAuth. It is not interchangeable with Supabase's provider flow. | Configure Google OAuth in the independent Supabase project, replace or isolate this runtime integration, verify callback/identity linking and MFA, then test both auth modes. Not cut over. |
| `@lovable.dev/vite-tanstack-config` (`vite.config.ts`) | Build/development plugin supplies Vite/TanStack/Nitro configuration; this is build-time coupling. | Replace only after an independent config produces equivalent web and Worker/node-hosted builds and the complete route/browser suite passes. |
| Lovable project metadata (`.lovable/project.json`) | Editor association metadata. | Development-only; removing it is not required for independent runtime. Keep until the owner intentionally disconnects the editor. |
| Lovable Cloud/proxy values in root `.env` | Current local endpoints/IDs resolve to a separate Lovable-backed project. | Stage in a separate protected deployment with exact host/project guard. Preserve existing `.env` and Lovable behavior during preparation. |
| Lovable AI gateway | No active runtime gateway call was located in the inspected application search; AI hospitality assistant remains documented as not implemented. | No replacement is needed for current app behavior. Any future AI feature needs a separately approved provider, server-only secret, data policy and fallback. |
| Lovable deployment, secrets, domain and managed edge functions | No independent deployed application or verified Cloudflare credentials/deployment are recorded. | Manual staging workflow is prepared but unconfigured. Verify a compatible runtime, independent secrets, HTTPS/Auth redirects, Worker or Node hosting, smoke and authenticated acceptance before cutover. |
| Mobile app | Native app foundation exists; no independent mobile Supabase environment is configured. | Add environment-specific public URL/key only after the same staging security acceptance; never package privileged secrets. |
| Media/assets | Storage object inventory for Lovable or Frankfurt has not been supplied. | Inventory object counts/metadata and rights first; migrate bytes with hashes and access checks. No objects were copied or deleted. |

Cloudflare Worker output has been built in prior CI, but no hosted deployment or compatibility acceptance exists. If runtime APIs used by the application are incompatible with Workers, use an independently controlled Node-compatible host. GitHub Actions, source control, React Native/Expo, and the current Supabase SDK are already present but do not prove that the platform runs independently.

## Verification and immediate next action

Exact-head CI run [51701788891](https://github.com/geezlesocial/urban-staycation/actions/runs/51701788891) passed on `bc7a08ff155d3da0c4d0e0ed3754890faffda088`: secret scan, frozen Bun install, dependency advisory audit, TypeScript, ESLint, 177 tests, disposable PostgreSQL integration (including this read-only inventory query), production build, Android/iOS exports, native checks, and isolated browser acceptance. Documentation checkpoint commit `de779727fe659fc64e9e7fa94e17d4ed072e18c8` passed the same checks in run [51703753040](https://github.com/geezlesocial/urban-staycation/actions/runs/51703753040). Three annotations in both runs are expected reproductions against the intentionally vulnerable disposable baseline (cross-property booking read, non-assignee transcript read, and support finance read); hardened disposable checks passed afterward. The hosted project was not accessed. CI identities and PostgreSQL are synthetic/disposable and do not constitute hosted acceptance.

The owner/operator should first resolve whether the Frankfurt project is intentionally a production project or a staging project; the dashboard's `PRODUCTION` branch label makes that distinction material. If it is the intended read-only inspection target, run `scripts/hosted-schema-inventory.sql` and then `scripts/hosted-auth-aggregate.sql` in the dashboard whose breadcrumb shows the exact confirmed project reference. Return sanitized catalog output and aggregate counts only. Do not run a migration, export Auth rows, change provider settings, create buckets, grant roles, or paste credentials/MFA codes. If the original inventory exports exist outside this workspace, provide only a sanitized copy of the structural output and its capture timestamp.

After that, classify the data and obtain an approved recovery destination before any backup/export. Only then can security proposals be reconciled and a disposable hosted restore/security rehearsal be planned. Production, migration, owner activation, and Lovable cutover remain **NO-GO**.
