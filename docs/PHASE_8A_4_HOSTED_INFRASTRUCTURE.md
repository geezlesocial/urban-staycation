# Phase 8A.4 hosted infrastructure verification

**Decision: BLOCKED for hosted verification; NO-GO for staging migration and production.** The owner has now confirmed the Frankfurt project's identity from dashboard evidence. The local application remains bound to Lovable Cloud, and this workspace has no authenticated database access. No hosted inventory or mutation was made. The supplemental evidence and object-by-object reconciliation checklist are in [Phase 8A.4 supplemental reconciliation](PHASE_8A_4_SUPPLEMENTAL_RECONCILIATION.md).

## Operator-confirmed project identity

The supplied Supabase dashboard screenshots identify project `rxxghbklppwbvnirzfzr` at `https://rxxghbklppwbvnirzfzr.supabase.co`, region `eu-central-1` (Frankfurt), Free plan, project name **My Urban Staycation Staging**, branch `main`. These are accepted as operator-provided identity evidence. They do not establish isolation, data classification, current access, schema state, or a connection from the application. Dashboard health and utilization are point-in-time screenshots, not independently verified telemetry.

## Redacted environment-binding matrix

| Component | Observed configuration | Result |
| --- | --- | --- |
| Local web client | Root `.env` sets `VITE_SUPABASE_URL` to a Lovable Cloud proxy host. The project reference is omitted here. The browser client uses this build-time URL. | **Verified local binding:** Lovable Cloud endpoint, not the reported Frankfurt Supabase project. |
| Local web server | Root `.env` `SUPABASE_URL` matches the Lovable Cloud proxy. `SUPABASE_PROJECT_ID` is present, but `URBAN_EXPECTED_DATABASE_PROJECT_ID` is absent. | No verified independent-staging binding or target guard. |
| Local privileged server client | No `SUPABASE_SERVICE_ROLE_KEY`, direct `DATABASE_URL`, or database password is present in the root `.env` or current process environment. | Hosted privileged inventory/access is unavailable locally. Values were not printed. |
| Supabase CLI config | `supabase/config.toml` and root `.env` project ID agree with each other, but both differ from the operator-confirmed Frankfurt project reference. | **Verified mismatch.** No files or application bindings were changed. |
| GitHub validation workflow | Validation uses `127.0.0.1:54321` and synthetic keys in a disposable CI Supabase/PostgreSQL stack. | **CI only**, not a hosted target. |
| GitHub staging workflow | Manual `workflow_dispatch`; requires explicit `authorize_staging_deploy=yes`, a protected `staging` environment, Supabase variables/secrets and Cloudflare credentials. | Repository API reports **0** repository Actions secrets, variables, environments and deployments. No staging application binding exists in this repository's GitHub configuration. |
| Cloudflare | The staging workflow builds a Worker and invokes Wrangler, but no deployment is recorded and no Cloudflare credentials are configured in repository Actions. | No deployed staging origin to inspect. |
| Mobile app | `apps/mobile/.env` is absent; `.env.example` has blank `EXPO_PUBLIC_SUPABASE_URL` and publishable-key entries. | Android/iOS exports in CI are build checks, not a mobile connection to Frankfurt. |
| Frankfurt Supabase project | Operator screenshots report **My Urban Staycation Staging**, Free plan, Frankfurt (`eu-central-1`), with the reference above and a healthy dashboard snapshot. | Identity is operator-confirmed; current health, isolation, schema and application connection remain unverified. |
| Lovable-managed backend | Present local configuration points through a Lovable Cloud proxy. | Kept untouched. It is not assumed equivalent to the separate Frankfurt project. |

The root `.env` is tracked in this private repository and contains the local Supabase URL, project identifiers and publishable key settings. No service-role key or database password was found there. It was not edited or printed. The backend identity behind its proxy URL cannot be established from the proxy hostname alone.

## What was and was not verified

- **PASS:** local configuration was inspected without displaying key values; web URL and server URL point to the same Lovable Cloud proxy.
- **PASS:** GitHub Actions configuration inventory found no staging variables, secrets, environment or deployment.
- **PASS:** the repository workflow's test target is a disposable local endpoint, and CI did not access hosted projects.
- **PASS (operator evidence):** Frankfurt project reference, region and dashboard ownership context supplied by the project owner.
- **BLOCKED:** authenticated read-only database access. The Supabase CLI is not installed in this workspace. An unauthenticated request to the project's Auth health endpoint returned HTTP 401; no body or user data was read. This does not verify project health or database access.
- **BLOCKED:** project isolation and whether existing data is synthetic, staging or production/customer data.
- **BLOCKED:** actual deployed staging application binding (no deployment is configured).
- **NOT RUN:** authenticated hosted database connection, Auth/REST/Realtime/Storage configuration, migration history, schema inventory or RLS inspection.
- **NOT RUN:** any hosted SQL, migration, owner grant, backup, account lookup or live API authorization probe.

## CI evidence for the tooling and checkpoint commit

[Prior checkpoint CI run 51671426436](https://github.com/geezlesocial/urban-staycation/actions/runs/51671426436) passed on `ba82c34a1bcec124fcba35d25aafc406a80750c5`: 177 tests across 28 files, TypeScript, ESLint, dependency audit, secret scan, disposable PostgreSQL, production build, Android/iOS exports, native checks and synthetic browser acceptance. The run emitted the three expected baseline-vulnerability annotations, then passed the hardened post-proposal RLS assertion. Hosted Supabase was not accessed. The documentation changes in this continuation require a fresh exact-head run before they can be called verified.

## Safe read-only inventory

[`scripts/hosted-schema-inventory.sql`](../scripts/hosted-schema-inventory.sql) is a catalog-only SQL inventory. It opens a read-only transaction and reads PostgreSQL metadata, policies, grants, function security/search-path metadata, trigger-definition hashes, publication membership, storage bucket settings, and migration identifiers/timestamps. Column defaults and function/trigger definitions are hashed rather than emitted; it does not select application records or object paths. It has **not** been run: the target identity is now operator-confirmed, but authenticated read-only database access is unavailable in this workspace. [`scripts/hosted-auth-aggregate.sql`](../scripts/hosted-auth-aggregate.sql) separately reports only aggregate Auth/profile/role/MFA counts and no personal identifiers. Auth provider settings must still be inspected in the dashboard.

## Local dependency installation blocker

**Attempted, failed on the external FAT32 filesystem.** The workspace has about 12.2 GB free and Bun 1.5.0 is available on E:. I ran the repository-supported frozen install with caches on E: and `--backend=copyfile`. Bun emitted `EISDIR: Is a directory: failed to symlink dependencies` for the `apps/mobile` workspace and numerous packages. This confirms the issue is workspace/package directory-link creation on FAT32; the copyfile backend does not remove all required directory links. The install was stopped after the repeatable errors. No tracked source, lockfile, `.env`, or database files were changed, and no dependency cleanup was performed. Local lint/type/test/build are therefore not claimed. The clean GitHub Actions runner remains authoritative. For local checks, use an existing NTFS workspace or another authorized NTFS volume; do not format or convert the current external drive and do not move/delete its project as part of this phase.

## Next operator action

In the confirmed project's SQL Editor, run the two read-only scripts from this repository: first `scripts/hosted-schema-inventory.sql`, then `scripts/hosted-auth-aggregate.sql`. Confirm the SQL Editor breadcrumb/reference is `rxxghbklppwbvnirzfzr` before each run. Share the structural results and aggregate counts only; redact organization/member names if shown. Do not paste credentials, personal account rows, API keys, passwords, MFA codes or recovery codes. Do not run any migration, repair, reset, insert, update, delete or other write. Do not repoint the local app; preserve the Lovable binding until a separately reviewed staging configuration is prepared.
