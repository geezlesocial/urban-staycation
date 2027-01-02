# Phase 8A.3 staging readiness

**Decision: NO-GO for managed migration and hosted security acceptance.** The application work can continue locally and in CI. The missing evidence is the exact authorized project/schema identity and a redacted read-only inventory from that project. Do not infer that the Lovable-connected backend and the separate Supabase project are the same environment.

The operator has reported and shown dashboard screenshots of a separate Frankfurt Supabase Free project. This is useful setup evidence, but does not establish the project reference, current database state, application binding, or recovery readiness. Exact-head CI [run 51638614727](https://github.com/geezlesocial/urban-staycation/actions/runs/51638614727) passed the proposed support-routing contract in disposable PostgreSQL and synthetic browser scenarios. CI did not connect to or modify the Frankfurt project.

## Evidence available

- The operator created an independent Supabase organization and a project named **My Urban Staycation Staging** on the Free plan. The dashboard screenshot showed Frankfurt (`eu-central-1`), Nano compute, healthy status, no GitHub repository connection, and at that time no migrations or backups.
- The operator selected Frankfurt as staging and saved local authentication URL settings for loopback development, including `127.0.0.1:8080`, `localhost:8080`, the app callback scheme, and later port 8081. These are dashboard screenshots, not a live configuration readback.
- The operator reported applying the existing access proposal to a Supabase SQL Editor and showed `Success. No rows returned`, then showed a read-only readiness query with the expected access objects present and zero role grants at that point. This is operator-provided evidence only; the target project reference and current schema have not been independently confirmed in this checkpoint.
- The email provider and TOTP MFA pages were shown enabled. Google OAuth remained disabled in the provider list. Custom SMTP was intentionally cancelled pending the business domain.
- A regular customer registration was subsequently reported. Its current project identity, confirmation state, MFA state, and user UUID have not been inspected here.

## Not verified

- Exact project reference, project-owner identity, the project the local server currently uses, or the current `URBAN_EXPECTED_DATABASE_PROJECT_ID` binding.
- Current schema fingerprint and migration history, full current RLS/policy/function definitions, whether proposal 001 was applied to this exact project, or whether the app's backend points there.
- Realtime publication contents and authorization behavior, storage buckets/policies, server-only service credentials, backup/restore evidence, production isolation, or payment sandbox isolation.
- Current Auth user inventory, current AAL/MFA enrollment for synthetic identities, or successful hosted sign-in/OAuth callback.

The project screen's prior “No backups” state means there is no backup evidence in this record. Obtain and verify a recovery point before any further managed mutation. Do not treat a free-plan project as having an adequate recovery plan without checking the current Supabase dashboard and plan terms.

## Required before applying proposal 003

The exact reviewed proposal checksum is `34bf0eca054d4ae3536555baaa20ddcbb580520a38432ca4ec5d38d0911520d10`. The detailed ordered migration and recovery plan is in [DATABASE_MIGRATION_PLAN.md](DATABASE_MIGRATION_PLAN.md). Recompute the checksum from the copy being reviewed and stop if it differs.

1. Confirm the full staging project reference from **Project Settings → General** and verify that the logged-in Supabase organization owner owns this project. Do not share any key or password.
2. Confirm that the local staging server's server-only `SUPABASE_URL`, `SUPABASE_PROJECT_ID`, and expected project ID resolve to that same project. Redact values in shared evidence; the project reference itself is sufficient to compare.
3. In SQL Editor, run only read-only inventory queries for current migration history, functions, policies, grants, publication members, columns, and triggers. Export/hash the result as the pre-migration schema fingerprint.
4. Verify a current backup/export and a tested restore/recovery path for this project.
5. Review proposal 003 prerequisites and checksum from the repository against the project. Preserve a copy of the reviewed SQL outside the SQL editor.
6. Obtain explicit operator authorization for **that exact project reference and exact checksum**. Apply proposal 003 once, then verify schema, grants, RLS, RPC denial cases, assignment audit, and Realtime behavior with dedicated synthetic identities.
7. Only after all checks pass, configure server-side `MANAGED_SUPPORT_ROUTING_RPC_READY=true` in that staging deployment and verify the app uses the same project. Keep production unset.

## Current verification boundary

| Area | State |
| --- | --- |
| Independent Frankfurt project | Operator-reported and screenshot-evidenced; exact reference and ownership not independently verified |
| Proposal 001 | Operator reported running an access proposal and a readiness query; current exact target and resulting schema are not verified |
| Proposal 002 owner controls | Not confirmed applied to the authorized staging project |
| Proposal 003 support routing | Not applied to a confirmed hosted project; disposable PostgreSQL CI passed |
| Hosted Auth, direct REST/RPC, RLS, Storage and Realtime | Not tested against the project |
| Backup and restore | No verified recovery evidence in this checkpoint |
| Synthetic hosted support/owner identities | Not established or tested |
| Owner activation | Not performed; identity, MFA/AAL2, exact UUID and authorized bootstrap are still required |
| Vendor onboarding | Must remain disabled until schema, private storage and hosted authorization acceptance pass |

The [exact-head CI run](https://github.com/geezlesocial/urban-staycation/actions/runs/51638614727) passed 177 automated tests, disposable PostgreSQL integration, type/lint/build checks, native JavaScript exports and isolated browser acceptance. Those results establish application and disposable-database behavior only; they do not satisfy the hosted checklist in [staging acceptance](STAGING_ACCEPTANCE.md).

The local project may be used for frontend work with the new routing controls disabled. No hosted proposal 003 migration or owner-role grant was performed by this change. The real owner account remains unactivated. The intended owner still needs verified email ownership, password rotation, TOTP enrollment, fresh AAL2, exact UUID confirmation, and a separately authorized staging bootstrap after the necessary managed owner proposal is verified.

## Recovery and environment plan

Keep the Lovable-managed project and its credentials/settings untouched. Treat the independent Frankfurt project as staging only. Its region cannot be changed in place; select a separate region-specific project later if Singapore is required. Keep the Vite/browser publishable key distinct from server-only service-role credentials, and never print or commit either value. Do not enable production payments, public vendor onboarding, or owner bootstrap during staging setup.

## Phase 8A.4-8A.6 evidence update (2026-12-25)

The local root `.env` was inspected without printing values. Both web and server Supabase URLs resolve to a Lovable Cloud proxy; this does not prove which managed project is behind it and is not the operator-created Frankfurt project binding. `URBAN_EXPECTED_DATABASE_PROJECT_ID` and staging deployment variables are absent. The repository is private and `.env` is tracked; it contains endpoint/project identifiers and publishable client configuration, but no service-role key or direct database password was found. The file was not changed. Mobile Supabase values remain blank in `apps/mobile/.env.example` and no `apps/mobile/.env` is present.

GitHub confirms PR #1 is open and draft on `feature/platform-foundation-admin` targeting `develop`. Exact-head [CI run 51669469853](https://github.com/geezlesocial/urban-staycation/actions/runs/51669469853) passed at `e061e71`; it verified the baseline/hardened RLS distinction and all configured checks. Three RLS warnings are expected baseline reproductions; the disposable test separately fails if proposals 001/003 do not remove those reads. Hosted project identity, schema, backups, app deployment and authorization remain unverified. See [Phase 8A.4](PHASE_8A_4_HOSTED_INFRASTRUCTURE.md), [Phase 8A.5](PHASE_8A_5_HOSTED_SECURITY_ACCEPTANCE.md), [Phase 8A.6](PHASE_8A_6_OWNER_ACTIVATION.md), and [disaster recovery](DISASTER_RECOVERY.md).
