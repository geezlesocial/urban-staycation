# Phase 8A.10–8A.11 environment and security reconciliation

## Current result

## Operator classification update - 2026-12-26

The project owner explicitly confirmed Supabase project `rxxghbklppwbvnirzfzr` (**My Urban Staycation Staging**) is intended exclusively for development and staging and is not serving live customers or processing live payments. This resolves the operator classification gate for guarded staging development and server-only credential setup; it does not independently verify external deployment bindings or alter the dashboard's `main` branch `PRODUCTION` label.

Repository inventory found only `validate.yml` and a manually gated GitHub `staging` deployment workflow. GitHub reported no deployments. `.lovable/project.json` identifies the Lovable-managed TanStack template but contains no deployment binding. Mobile CI uses loopback test values and `apps/mobile/.env` is absent. Payment callback origins and provider secrets are externally configured; no provider dashboard or webhook registration was inspected. The production website host, effective production Supabase binding, Cloudflare account configuration, Lovable-hosted secret values, and external payment webhook destinations remain unverified.

The owner authorized secure server-only CMS credential configuration and validation. No trusted CMS/service credential is present in this engineering process, so CMS access remains unavailable until the owner configures it using the existing DPAPI-protected launcher path. No credential was requested in chat, loaded, logged, or added to the repository. The owner also authorized preparation and isolated validation of storage infrastructure and policy requirements; repository rules still prohibit hand-editing managed migrations, and no hosted bucket, policy, schema, or data has been changed.

The approved independent Supabase project is the Frankfurt project with reference `rxxghbklppwbvnirzfzr`. The operator previously showed the local Vite client using that reference and a read-only zero-row PostgREST request returning HTTP 200. That proves one browser-side public endpoint was reachable at that time. It does not verify the server process binding, authenticated access, authorization, Realtime, Storage, webhooks, or any hosted mutation.

The project dashboard identifies the project as “My Urban Staycation Staging,” while its `main` branch carries a `PRODUCTION` label. The operator also reported 24 public tables and existing records. Project name, branch label, and screenshots do not establish what traffic or identities depend on it. Treat the project as protected and possibly production-bearing until its owner classifies it. No new hosted query, export, migration, mutation, owner change, or deployment was performed in this phase.

The repository root `.env` has a different Lovable endpoint from the Frankfurt project. Only variable names and endpoint hosts were inspected; no credential value was printed. The active PowerShell session used by the operator is separate from this engineering process, so its server-side values cannot be inferred from the root dotenv file. Do not copy, replace, or disclose credentials to reconcile the two environments.

## Runtime map and precedence

| Surface | Configuration source | Phase 8A.10 finding |
| --- | --- | --- |
| Browser web client | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and optional `VITE_SUPABASE_PROJECT_ID`; Vite injects these at build/dev-server time | The operator's prior read-only request reached the Frankfurt API. A current authenticated browser session was not observed by this process. |
| TanStack Start and server functions | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PROJECT_ID`; server admin operations additionally use server-only `SUPABASE_SERVICE_ROLE_KEY` | App source reads these from `process.env`. The live operator Vite/SSR process environment was not accessible here, so server-to-Frankfurt binding remains unverified. |
| Vite configuration | Vite dotenv files are loaded for the selected mode; inherited process/shell values take precedence. Validation checks the merged effective values before Vite resolves the app configuration. | Partial or mismatched client/server bindings and privileged browser/mobile variable names fail with variable names only. No credential is emitted in the error. |
| `Start-Dev.ps1` | Required settings are read from the PowerShell process environment; the launcher preflights project ref, endpoint, publishable-key equality and browser key role before launching Bun/Vite. | Keep settings in the intended PowerShell process. Vite can also load dotenv values, so the Vite config checks the merged environment. |
| Supabase Auth and PostgREST | Public endpoint/key in browser; user session and managed RLS provide user access | Public PostgREST zero-row reachability was reported. Signup, login, role, direct denial, email, and recovery flows against the independent project are not certified by that probe. |
| Realtime and Storage | Same project plus managed publication/channel and bucket policies | Not verified. Private uploads and support routing must remain gated. |
| Payment/webhook services | Provider-specific server variables and callbacks; never `VITE_*` or `EXPO_PUBLIC_*` secrets | Sandbox adapters have synthetic tests. No provider account capability, callback, merchant binding, or live transaction was verified. Live processing stays disabled. |
| Android/iOS | Expo `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `EXPO_PUBLIC_SUPABASE_PROJECT_ID` are build-time public config | The mobile package's start, Android/iOS, config-check, and export scripts run the shared value-redacting Bun preflight before invoking Expo. Direct Expo CLI invocation bypasses this repository wrapper. No native binary was bound to or authenticated against Frankfurt. CI exports are synthetic configuration checks only. Never place service-role, signing, webhook, SMTP, or provider secret values in Expo public variables. |
| CI | `validate.yml` uses loopback disposable Supabase; protected deploy workflow is manually gated and reads a GitHub `staging` environment | Validation is isolated. The staging workflow has not run against Frankfurt and no staging deployment is claimed. |

The validator checks both endpoints, normalized origin equality, HTTPS outside loopback development/test, expected host/project identity, server/expected/browser project IDs, publishable-key equality and role, service-key role, privileged public variable names, and known live-payment key patterns in every mode. Values are never included in diagnostics. Server-only keys are not placed in Vite's public environment. Automated policy tests cover matching, mismatch, partial/missing settings, invalid endpoint, wrong key role, known live provider credentials, and public browser/mobile secret names.

## Classification still required for Frankfurt

| Question | Evidence available | Decision |
| --- | --- | --- |
| Exact ref and region | Operator dashboard screenshots identify the Frankfurt ref and region | Operator-reported; verify again in project settings before any operation |
| Project organization owner | Organization/project screenshots | Ownership and recovery custodians not independently verified |
| Branch designation | `main` shows `PRODUCTION` in dashboard | Provider designation is visible; actual workload classification remains unknown |
| Connected applications and traffic | No approved dependency inventory or authenticated usage review supplied | Unknown; assume production-bearing |
| Auth identities, application data, MFA | Operator reported existing records; no approved identity inventory here | Non-empty; do not use for synthetic tests |
| Storage buckets/objects and policies | No catalog result supplied | Unknown; do not upload, enumerate objects, or change access |
| Realtime and deployment dependencies | No hosted acceptance or workflow execution supplied | Unknown |
| Destructive/synthetic test authorization | None for this target | Not authorized; use disposable infrastructure only |

Before changing classification, the owner should confirm exact project reference, organization ownership, connected deployments and callers, Auth/data usage, storage and Realtime dependencies, backup/restore ability, and whether existing identities or bookings are real. A sanitized read-only catalog inventory can be run only after the operator confirms the target in the SQL Editor. It must not be used as permission to mutate the project.

## Managed database decision

Existing proposal 001 plus proposal 003 and disposable PostgreSQL acceptance already address the three recorded application authorization findings: cross-property booking reads, non-assignee transcript reads, and support financial reads. Proposal 002 covers owner controls. Their repository checksums are recorded in `docs/DATABASE_MIGRATION_PLAN.md`. They remain managed proposals until their exact installed definitions and target project are independently reconciled.

The existing catalog query includes effective `TRUNCATE`/`TRIGGER` privileges and default ACLs, but the repository evidence explicitly records that hosted inventory was **not run**. No sanitized grant output, owning roles, default ACL results, or compatibility evidence is available. Therefore no additional revoke SQL was created: the historical claim is not enough to justify changing all public tables or default ACLs, and an unapplied package cannot honestly include an observed hosted schema fingerprint. The next package must be conditioned on the approved read-only inventory, object-owner/default-ACL review, disposable compatibility test, exact schema signature, and owner-managed approval. Existing application roles, service-role access, provider-managed grants, and business behavior must not be changed by guesswork.

## Identity and owner status

The intended account remains the previously recorded business owner. No credentials, TOTP code, recovery code, Auth session, or identity export was requested or read. The real identity, confirmed-email state, verified TOTP factor, current AAL2 session, role row, managed proposal deployment, and successful hosted owner operations were not verified in this phase. Preserve the existing owner and last-owner protection. Synthetic CI owner tests are not hosted owner acceptance.

## Operator actions for a later hosted gate

1. Keep project ID and all key values private; compare only endpoint/project identifiers and key-role results.
2. In a fresh PowerShell window, use the approved project's settings and run the existing launcher preflight. Do not paste environment commands or values into chat.
3. Confirm the browser origin, server runtime, Auth and PostgREST all name the same Frankfurt ref; verify authenticated requests are made as an approved synthetic identity, not service role.
4. Do not run `scripts/hosted-schema-inventory.sql` until the project owner reconfirms the exact target; share only reviewed and redacted catalog output.
5. Keep the manually gated staging workflow, private media, support-routing readiness, vendor activation, affiliate activation, and live payment processing disabled until their specific hosted checks pass.

## Local validation checkpoint

| Check | Result |
| --- | --- |
| Focused environment policy tests | **PASS**, 7/7 |
| Full web/unit/routing/authorization suite | **PASS**, 181/181 tests across 28 files |
| ESLint | **PASS**, zero errors or warnings |
| Root TypeScript | **PASS** |
| Production build | **PASS** using a temporary synthetic project binding; no live service was contacted |
| Build against inherited local environment | **BLOCKED BY GUARD**, because the inherited and dotenv project identities disagree and a Stripe key matches the live-key pattern; no credential value was emitted |
| Native mobile unit tests and synthetic environment preflight | **PASS**, 8/8 tests; local preflight passed |
| Native local typecheck/Expo config/export CLI | **BLOCKED**, the FAT32 workspace lacks the Expo workspace packages/CLI; no reinstall was attempted |
| Local PostgreSQL integration | **NOT RUN**, PostgreSQL server tools are absent from this host |
| Hosted Auth/AAL2, Realtime, Storage, owner actions, and backup restore | **NOT VERIFIED**; no hosted operation was performed |
| Exact-head GitHub Actions | **PENDING** for the commit containing these changes |

The inherited-environment build rejection is expected fail-closed behavior, not a successful hosted connectivity result. Before local hosted-project development, reconcile `SUPABASE_PROJECT_ID`, `URBAN_EXPECTED_DATABASE_PROJECT_ID`, and both endpoint/key pairs in the same PowerShell process. Keep live provider credentials out of development environments. CI will run native checks and disposable PostgreSQL against the pushed commit; it will not connect to Frankfurt.
