# Phase 8A.4 hosted infrastructure verification

**Decision: BLOCKED for hosted verification; NO-GO for staging migration and production.** The Frankfurt project is operator-reported and screenshot-evidenced, but the repository's current local web configuration points to Lovable Cloud. No hosted query or mutation was made.

## Redacted environment-binding matrix

| Component | Observed configuration | Result |
| --- | --- | --- |
| Local web client | Root `.env` sets `VITE_SUPABASE_URL` to a Lovable Cloud proxy host. The project reference is omitted here. The browser client uses this build-time URL. | **Verified local binding:** Lovable Cloud endpoint, not the reported Frankfurt Supabase project. |
| Local web server | Root `.env` `SUPABASE_URL` matches the Lovable Cloud proxy. `SUPABASE_PROJECT_ID` is present, but `URBAN_EXPECTED_DATABASE_PROJECT_ID` is absent. | No verified independent-staging binding or target guard. |
| Local privileged server client | No `SUPABASE_SERVICE_ROLE_KEY`, direct `DATABASE_URL`, or database password is present in the root `.env` or current process environment. | Hosted privileged inventory/access is unavailable locally. Values were not printed. |
| Supabase CLI config | `supabase/config.toml` contains a project ID matching the local `SUPABASE_PROJECT_ID`; this does not prove that the Lovable proxy resolves to the Frankfurt project. | Needs owner-side comparison to the dashboard reference. No CLI link or remote query was performed. |
| GitHub validation workflow | Validation uses `127.0.0.1:54321` and synthetic keys in a disposable CI Supabase/PostgreSQL stack. | **CI only**, not a hosted target. |
| GitHub staging workflow | Manual `workflow_dispatch`; requires explicit `authorize_staging_deploy=yes`, a protected `staging` environment, Supabase variables/secrets and Cloudflare credentials. | Repository API reports **0** repository Actions secrets, variables, environments and deployments. No staging application binding exists in this repository's GitHub configuration. |
| Cloudflare | The staging workflow builds a Worker and invokes Wrangler, but no deployment is recorded and no Cloudflare credentials are configured in repository Actions. | No deployed staging origin to inspect. |
| Mobile app | `apps/mobile/.env` is absent; `.env.example` has blank `EXPO_PUBLIC_SUPABASE_URL` and publishable-key entries. | Android/iOS exports in CI are build checks, not a mobile connection to Frankfurt. |
| Frankfurt Supabase project | Operator screenshots report **My Urban Staycation Staging**, Free plan, Frankfurt (`eu-central-1`), healthy at the time shown. | Exact reference, project owner, present health, schema and connection are not independently verified. |
| Lovable-managed backend | Present local configuration points through a Lovable Cloud proxy. | Kept untouched. It is not assumed equivalent to the separate Frankfurt project. |

The root `.env` is tracked in this private repository and contains the local Supabase URL, project identifiers and publishable key settings. No service-role key or database password was found there. It was not edited or printed. The backend identity behind its proxy URL cannot be established from the proxy hostname alone.

## What was and was not verified

- **PASS:** local configuration was inspected without displaying key values; web URL and server URL point to the same Lovable Cloud proxy.
- **PASS:** GitHub Actions configuration inventory found no staging variables, secrets, environment or deployment.
- **PASS:** the repository workflow's test target is a disposable local endpoint, and CI did not access hosted projects.
- **BLOCKED:** Frankfurt project reference and project ownership/access.
- **BLOCKED:** actual deployed staging application binding (no deployment is configured).
- **NOT RUN:** hosted database connection, Auth/REST/Realtime/Storage health, migration history, schema inventory or RLS inspection.
- **NOT RUN:** any hosted SQL, migration, owner grant, backup, account lookup or live API authorization probe.

## CI evidence for the tooling and checkpoint commit

[CI run 51669469853](https://github.com/geezlesocial/urban-staycation/actions/runs/51669469853) passed on `e061e71db2c6f91c60d566abfdc1a54a3f73f3b8`: 177 tests across 28 files, TypeScript, ESLint, dependency audit, secret scan, disposable PostgreSQL, production build, Android/iOS exports, native checks and synthetic browser acceptance. The run emitted the three expected baseline-vulnerability annotations, then passed the hardened post-proposal RLS assertion. Hosted Supabase was not accessed.

## Safe read-only inventory

[`scripts/hosted-schema-inventory.sql`](../scripts/hosted-schema-inventory.sql) is a catalog-only SQL inventory. It opens a read-only transaction and reads PostgreSQL metadata, policies, grants, function security/search-path metadata, trigger-definition hashes, publication membership, storage bucket settings, and migration identifiers/timestamps. Column defaults and function/trigger definitions are hashed rather than emitted; it does not select application records or object paths. It was **not run** because the exact Frankfurt project and read-only operator access are not yet verified. Auth provider, email-confirmation and MFA settings must be inspected in the dashboard, not inferred from database metadata.

## Local dependency installation blocker

**Attempted, failed on the external FAT32 filesystem.** The workspace has about 12.2 GB free and Bun 1.5.0 is available on E:. I ran the repository-supported frozen install with caches on E: and `--backend=copyfile`. Bun emitted `EISDIR: Is a directory: failed to symlink dependencies` for the `apps/mobile` workspace and numerous packages. This confirms the issue is workspace/package directory-link creation on FAT32; the copyfile backend does not remove all required directory links. The install was stopped after the repeatable errors. No tracked source, lockfile, `.env`, or database files were changed, and no dependency cleanup was performed. Local lint/type/test/build are therefore not claimed. The clean GitHub Actions runner remains authoritative. For local checks, use an existing NTFS workspace or another authorized NTFS volume; do not format or convert the current external drive and do not move/delete its project as part of this phase.

## Operator check needed to resume

In Supabase, open **My Urban Staycation Staging → Project Settings → General** and provide only:

1. The project reference shown there.
2. The region shown there.
3. Confirmation that the account currently signed in owns or is authorized to administer this project.

Do not send a database password, API key, access token, service-role key, MFA code or recovery code. Once the reference is confirmed, compare it locally to the app's configured URL and run the read-only inventory. Do not repoint the local app automatically; the existing Lovable binding is preserved until a separately reviewed staging configuration is prepared.
