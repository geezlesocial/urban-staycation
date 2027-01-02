# Phase 8B P0 administrator access incident

**Status:** Current administrator denial is traced to the unset managed-policy
attestation in secure staging. Owner acceptance remains blocked pending managed
authorization verification. **No hosted configuration or database was
changed.**

## Root cause

The administrator status request reaches `staffAccessStatus` in
`src/lib/access.server.ts`. Before it asks Supabase for the authenticated user,
MFA claims or role, it calls `currentPolicy()` and returns
`environment_not_ready` when any shared runtime-policy error exists.

The exact current failed condition is `STAFF_POLICY_VERIFIED`: `runtimePolicy()`
in `src/lib/policy.server.ts` adds this error for secure staging or production
unless the setting is exactly `true`. The local launcher confirms the
Frankfurt staging project binding and matched publishable keys, but does not
find the policy attestation. Thus the route exits before checking this
session's identity, confirmed email, AAL2 or owner role. The profile redirect
and UI's two-factor message cannot establish those server-side facts.

A separate historical coupling bug had also made the service-role credential
a whole-workspace prerequisite. That was corrected in `bae6942`: current
`runtimePolicy()` filters the optional service credential and provider keys
from core staff authorization. The local DPAPI credential still reports
`malformed-secret-key-format`; it was neither printed nor loaded. It affects
CMS/media readiness only and is not the current dashboard denial.

## P0 recheck on 2026-12-26

The current redirect was traced end to end. `/admin` calls `getStaff()` in
`src/routes/_authenticated/admin/route.tsx`; that calls `staffRole()` and
`staffAccessStatus()` in `src/lib/access.server.ts`. `staffAccessStatus()`
calls `currentPolicy()` before `auth.getUser()`, MFA assurance checks, or the
`is_staff` / `has_role` queries. The current policy rejects secure staging
unless `STAFF_POLICY_VERIFIED` is exactly `true`.

`Start-Dev.ps1 -CheckConfiguration` loaded the project `.env.local` and
reported the approved staging project/host binding and matching browser/server
publishable keys. Its sole core administrator prerequisite was
`STAFF_POLICY_VERIFIED: managed-authorization-verification-required`. That
setting is absent from `.env.local`. The optional stored CMS credential also
failed its local format check, but it is not part of the current core access
policy and must only disable CMS/media features.

The guard was introduced by commit `06025c226d16b569afccd09f4bba10cb1c7d069b`
on 2026-12-21, before the cited `e8b045e` checkpoint. A source comparison
confirms the same `STAFF_POLICY_VERIFIED` condition existed at `e8b045e`, so
the available Git history does not support attributing today's redirect to the
later CMS/media changes. The current local secure staging configuration is
missing the attestation. The earlier local process/environment configuration
that reportedly allowed access is not preserved in the repository, so the
reason that prior run passed cannot be established from code history alone.
The service-key coupling was later removed by `bae6942`. CI uses synthetic
hosted settings that include `STAFF_POLICY_VERIFIED=true`; it does not read
`.env.local` or verify the managed staging schema.

The running app returned the launcher readiness marker on port 8082; port
8081 did not respond. The listener was left untouched. Its Node process start
time was observable, but its executable path and command line were not
available to this engineering shell, so the working directory and inherited
process environment could not be independently inspected. The readiness
marker ties the responding 8082 app to this launcher's development check, but
does not prove authenticated owner access.

No identity, email-confirmation timestamp, AAL2 claim, owner role, or managed
RLS behavior was queried because the policy gate stops first. Do not set the
attestation until the operator reviews the exact staging schema and completes
the direct denial tests in the approved managed workflow. A read-only catalog
inventory aid is available at
[`scripts/hosted-admin-access-inventory.sql`](../scripts/hosted-admin-access-inventory.sql);
it reports policy/function metadata and effective API-role grants, not
application rows, and is not itself sufficient acceptance evidence.

## Regression origin and why earlier checks missed it

- `06025c2` introduced secure-environment policy and the managed-policy
  attestation gate. The gate was already present at `e8b045e`.
- `1b2d6a2` hardened local credential loading; `bae6942` later separated the
  optional service credential from core staff access.
- No inspected CMS/media change after `e8b045e` introduced the current failed
  admin condition. The current local secure configuration lacks the required
  attestation. The prior local environment cannot be reconstructed from Git.
- CI uses synthetic hosted settings that include a service-key fixture and a
  verified-policy fixture. It does not read this operator's `.env.local`, DPAPI
  file, running process environment, hosted Auth session or real managed
  authorization policies, so it could not detect this local configuration
  mismatch.

## Corrective implementation

The shared core policy no longer treats a missing or malformed server service
key, payment-provider configuration, or payment feature flag as a reason to
deny administrator login. It still requires a secure environment, exact
Supabase project/host binding, matched nonprivileged publishable keys, the
managed-policy attestation in staging/production, verified identity, confirmed
email, required TOTP and AAL2, and caller-bound database role checks.

The server credential is now checked where the dependent operation runs:
CMS reads/writes, property/CMS media and selected trusted admin writes return a
feature-level unavailable result. A missing credential cannot make an
unauthorized user staff, and the service credential is not sent to the browser.
The launcher diagnostic reports the core admin gate separately from optional
credential readiness. It does not start, stop or restart an application.

Regression coverage checks that a valid MFA owner can pass the core access
check without optional service/payment credentials, while secure staging still
rejects access until `STAFF_POLICY_VERIFIED=true`. Existing wrong-project,
browser-secret, customer-role and MFA-denial tests remain in place.

## Operator and hosted evidence

- Workspace: `E:\Development\urban-staycation`
- Branch: `feature/platform-foundation-admin`; PR #1 remains draft, targeting
  `develop`.
- Last pushed head at investigation start: `e64e84738c612b3c77a973678544aabb9cea0083`.
- The local launcher confirmed matching browser/server publishable-key
  configuration and Frankfurt project binding. This is preflight evidence,
  not a successful authenticated Supabase authorization query.
- A read-only request to the approved project's REST endpoint selected only
  `id` with `limit=0`; Supabase returned HTTP 200 and the response body was
  discarded. This confirms REST/database API reachability, not a user role,
  owner access, row visibility or managed-policy correctness.
- Port 8082 was listened to by the existing Vite/Node process. It was left
  running and untouched. No listener was found on 8081 during that check.
- The already-running Vite process was left untouched. No authenticated owner
  route acceptance was performed against it, so HMR or the running server is
  not counted as evidence that the correction is active.
- No live Auth identity, confirmed-email timestamp, AAL2 claim, `user_roles`
  row, `is_staff`/`has_role` result, owner permission scope or direct managed
  RLS/Realtime denial was independently inspected.
- No hosted SQL, migration, owner assignment, secret-store update, deployment,
  payment transaction or Lovable disconnection was performed.

## Required external security gate

Keep `STAFF_POLICY_VERIFIED` unset/false until the managed database operator
has applied and independently tested the approved authorization changes. At
minimum, verify user-role and `has_role`/`is_staff` behavior, property-scoped
data isolation, customer/support/finance separation, conversation membership,
read receipts, private Realtime authorization and audited role changes against
the actual staging project. Use the managed schema workflow documented in
`PHASE_4_BLOCKERS.md`; do not add a local migration or set the attestation from
this machine merely to make the route render.

After that gate is satisfied, use the existing owner session privately, confirm
email and TOTP/AAL2 server-side, and verify the owner role against the approved
project. Do not create or promote another account. The optional DPAPI CMS key
can be repaired separately if CMS or trusted server operations are needed; it
is not a prerequisite to enter the workspace.

## Acceptance decision

| Capability                   | Decision                  | Evidence / remaining work                                                                         |
| ---------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------- |
| Local server process         | **GO, preserved**         | Existing process remained untouched; this does not validate the new source.                       |
| Core environment binding     | **GO for preflight only** | Project reference and public key pairing matched; remote auth request not verified.               |
| Administrator authentication | **PENDING**               | Must inspect existing operator session's verified user/email through the app.                     |
| Administrator MFA            | **PENDING**               | UI says 2FA active; server-side verified factor and AAL2 were not observed here.                  |
| Administrator authorization  | **NO-GO**                 | Managed policy attestation remains unverified; no role query was accepted as evidence.            |
| Administrator dashboard      | **NO-GO / not accepted**  | The external gate remains and no authenticated owner route acceptance was performed.              |
| CMS                          | **PARTIAL**               | CMS content path needs a valid server credential; local encrypted value failed format validation. |
| Hosted media uploads         | **NOT VERIFIED**          | Bucket, private access policies and real staging upload were not tested.                          |
| Hosted staging               | **NO-GO**                 | No authenticated hosted role/RLS/realtime or backup-restore acceptance.                           |
| Production                   | **NO-GO**                 | No production authorization, recovery, operational, payment or release acceptance.                |

## Local validation checkpoint

- `bun run lint`: passed.
- `bun x tsc --noEmit`: passed.
- `bun run test`: 34 files and 202 tests passed.
- `bun run build`: passed. The process-only `STRIPE_SECRET_KEY` and
  `STRIPE_WEBHOOK_SECRET` variables were unset for this build; no payment
  credentials were loaded or used.
- Prettier check for changed TypeScript, JavaScript and Markdown files: passed.
- PowerShell parser and the existing synthetic CMS credential test (19 checks):
  passed; neither validates hosted authentication.
- Exact-head CI run `51885270843` on `d2e6dde50b84134e39a876caaf66dc8631cff6d5`
  failed the isolated browser assertion because a published CMS image did not
  reach the media library's “In use” state. The current source awaits a
  successful CMS mutation and then refreshes media usage; content archive uses
  the same explicit refresh. This change preserves the assertion and awaits a
  new exact-head CI result.
- A read-only hosted administrator-access catalog inventory was added. It has
  not been run against Supabase; no hosted schema or data was changed.
- Local owner authentication, hosted admin acceptance, real-time messaging,
  responsive browser acceptance and authenticated staging uploads remain
  unverified.

## Follow-up evidence from the P0 instruction

- The new instruction's requested root-cause checks confirm the exact current
  fail-closed condition: `runtimePolicy()` in `src/lib/policy.server.ts`
  rejects secure staging when `STAFF_POLICY_VERIFIED` is not exactly `true`.
  `staffAccessStatus()` returns `environment_not_ready` before calling
  `auth.getUser()`, reading MFA assurance, or checking `is_staff` / `has_role`.
- A fresh `Start-Dev.ps1 -CheckConfiguration` again confirmed the Frankfurt
  project binding and matching browser/server publishable-key configuration.
  It reported the policy attestation as the only core administrator
  prerequisite. The optional DPAPI CMS credential still fails its format
  check; it remains a separate CMS/media readiness issue.
- The development readiness endpoint
  `http://127.0.0.1:8082/__urban-staycation-dev-ready` returned the expected
  marker. Port 8081 did not respond. The existing server was not restarted or
  stopped. Its effective process environment, working directory and command
  line were not available for independent inspection, so authenticated
  acceptance against the current source is still unproven.
- Exact-head CI run
  [51891574806](https://github.com/geezlesocial/urban-staycation/actions/runs/51891574806)
  on `4c7c18bde070b42183c719e6e09f07ae3a03313b` failed in isolated browser
  acceptance after a 45-second CMS page-create/public-rendering wait; Windows
  credential validation passed. The diagnostic-only checkpoint in
  `ecd9b8911627c2673c0c56ba8f334af9b42ac4d4` split that flow into phases.
  Exact-head CI run
  [51893171044](https://github.com/geezlesocial/urban-staycation/actions/runs/51893171044)
  then pinpointed the 45-second timeout to “wait for saved record in admin
  list.” That result means the saved page was not visible in the admin UI; it
  did not establish whether the database insert failed or list refresh/parsing
  failed. The next browser diagnostic checks the disposable DB row count,
  invalid form controls and visible messages, without changing application
  behavior. Detailed log download failed because the runner log endpoint could
  not be reached from this shell.
- The protected staging deploy has no repository `staging` Actions environment,
  and the required repository-level staging variable/secret names were absent
  in a read-only GitHub metadata check. No attempt was made to create an
  environment, add values or deploy. Hosted staging remains unconfigured.
- CI run
  [51894202846](https://github.com/geezlesocial/urban-staycation/actions/runs/51894202846)
  on `50c8d85e81a15f4e031352fdc1a397a46c965ffd` passed its security, type,
  lint, unit/authorization, disposable PostgreSQL, production build and native
  app checks, then failed the browser CMS page-list assertion. Its bounded
  diagnostic found zero matching disposable DB rows, zero invalid form
  controls, and no messages still visible at timeout. That does not distinguish
  a submit handler that never ran from a rejected request whose notice expired.
  CI run
  [51895231224](https://github.com/geezlesocial/urban-staycation/actions/runs/51895231224)
  on `9ac70fa7641e97f1282bf7a834000257db19f2d7` then confirmed that the submit
  event fired and same-origin mutation/list requests returned HTTP 200, while
  the matching row count remained zero. A 200 from the framework server
  function is not proof that the mutation succeeded. The test retained the
  short-lived Sonner toast text, distinguishing the rate-limit error from a
  swallowed or serialized server-function error. It did not capture request
  bodies or record contents.
- Exact-head CI run
  [51896032133](https://github.com/geezlesocial/urban-staycation/actions/runs/51896032133)
  on `83a76eb2bed7e14e8f1316d3daa59643a41afcb8` captured the toast
  “Too many requests. Wait a minute and try again.” The rate limiter keyed all
  `mutation` actions only by area and actor, so unrelated admin, media, CMS and
  onboarding operations consumed the same 30-request bucket used by
  `saveContent`. The page create was rejected by that shared budget before its
  insert. The code now supports named per-feature buckets and gives CMS
  content, CMS media, property media, booking amendments, owner bootstrap and
  owner-role changes their existing limits independently. The broader admin
  mutation budget remains. A targeted regression test checks that a named
  bucket still enforces its cap while unrelated scopes and actors have
  independent budgets.
- Local validation of the scoped-budget correction completed: ESLint passed,
  TypeScript passed, 34 Vitest files / 203 tests passed, and the production
  build passed after removing inherited Stripe variables from the temporary
  build shell. No payment credentials were used. The first build attempt
  correctly failed closed on an inherited `STRIPE_SECRET_KEY` variable; its
  value was not displayed. These results do not replace the isolated browser
  or hosted administrator acceptance checks.
- Exact-head CI run
  [51899507445](https://github.com/geezlesocial/urban-staycation/actions/runs/51899507445)
  on `4a545f8b6d0ee2816370900a7fd3e5d867fda7bb` completed successfully. The
  Windows credential check, secret scan, dependency audit, TypeScript, ESLint,
  unit/routing/authorization tests, disposable PostgreSQL tests, production
  build and native app checks all passed. Isolated browser acceptance passed
  the CMS category/post/page/gallery/publishing/edit/archive flow at mobile
  and desktop sizes. It also logged acceptance for 19 admin sections,
  messaging/realtime/read receipts and isolation, MFA and role revocation,
  caller-bound owner bootstrap, uploads to disposable private storage, and
  responsive layouts. These tests used synthetic identities and an isolated
  disposable database; they do not prove the operator's hosted project,
  existing owner session or production permissions.
- The PR remains open and draft. No owner was created or promoted; no hosted
  SQL, migration, policy attestation, secret, deployment, live payment, or
  running-server state was changed.

The incident is not resolved for the operator until managed authorization
verification is complete, the required policy attestation is set through the
approved configuration path, and the existing owner session passes server-side
identity, verified-factor/AAL2 and role checks. Exact-head CI must also pass;
exact-head CI now passes, but this does not clear the external
managed-authorization gate. No bypass or privilege change is authorized by
this diagnosis.
