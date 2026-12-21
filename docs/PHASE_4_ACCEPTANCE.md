# Phase 4 acceptance record

The initial SHA is 20e11ab866ccc2745eec4d7fd19596117e7e49f1. See the latest branch SHA and CI run on draft pull request #1 for the current evidence. A failed CI run is not acceptance. Tests below use synthetic data.

| Scenario | Environment | Result | Limit |
| --- | --- | --- | --- |
| 56 automated tests | Local | COMPLETED AND VERIFIED | 14 files pass. Current GitHub Actions rerun is pending. |
| TypeScript, ESLint and build | Local | COMPLETED AND VERIFIED | Zero errors and zero ESLint warnings on the current tree. Final GitHub Actions run is pending. |
| Isolated backup and restore | Local disposable PostgreSQL and CI | COMPLETED AND VERIFIED | pg_dump and pg_restore retained Auth UUIDs, tables, row hashes, grants, policies, functions, triggers, constraints, publication and payment totals. Source unchanged. No customer data. |
| Two holds for one unit | Disposable PostgreSQL | COMPLETED AND VERIFIED | Exactly one incompatible hold succeeded. |
| Approval, coupon, expiration and cancellation races | Disposable PostgreSQL | COMPLETED AND VERIFIED | Existing tests cover competing decisions and redemption, expiry cleanup then late settlement, cancellation versus payment and inventory exclusion during a simulated extension. Same-instant expiry during settlement and production scheduling need work. |
| Customer isolation and visitor denial | Disposable PostgreSQL and previous browser CI | COMPLETED AND VERIFIED | Direct SQL and independent contexts passed for the tested tables. Full hosted RLS remains unverified. |
| Support finance and unassigned transcript denial | Disposable PostgreSQL | BLOCKED BY EXTERNAL CONFIGURATION | Direct SQL exposed both. Application server restricts staff routes, but direct database access remains broad. |
| Property-scoped booking denial | Disposable PostgreSQL | BLOCKED BY EXTERNAL CONFIGURATION | A scoped grant could read unrelated booking data. |
| MFA and grant revocation | Unit tests and updated browser CI | IN PROGRESS | Browser run must finish on the final commit. Existing account enrollment UI uses TOTP. |
| Refund limits and financial reporting | Local unit tests | IMPLEMENTED — VERIFICATION PENDING | Mismatch and currency cases tested. Hosted financial reconciliation and provider callbacks are pending. |
| PayMongo provider contract | Isolated fixtures | IMPLEMENTED — VERIFICATION PENDING | Signature, retrieved paid checkout, amount, currency and reference tested. No genuine merchant acceptance or actual refund. |
| Admin routes, messaging and responsive views | Prior successful GitHub Actions | COMPLETED AND VERIFIED | All 19 admin paths at 390px and 1440px, selected mutations and two-client chat. Full CRUD and all mobile devices remain open. The print report control has a new isolated browser assertion awaiting CI. |

## Browser and viewport evidence

Phase 3 measured home and property detail at 320, 360, 390, 412, 768, 1024, 1366, 1440 and 1920 pixels, with no document overflow, loaded-image failures or chat boundary violations. Search reached checkout at 390px and 1440px with the same quoted total. Phase 4 rechecked 1366x768, 1280x720 and 390x740: the primary search box remained in the initial viewport without horizontal overflow. The Phase 4 CI browser adds MFA enrollment, denial before verification and staff grant revocation. Local Firefox and WebKit were not installed on the limited internal drives. Their coverage remains pending.

## Evidence boundaries

The disposable migration uses the checked-in core SQL as a fixture. It does not prove the live Lovable database matches that fixture, that Auth identities can be exported or that private storage is portable. The PayMongo contract tests use isolated responses. No provider transaction or production payment was submitted.
