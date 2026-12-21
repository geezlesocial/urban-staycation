# Phase 4 acceptance record

The initial SHA is 20e11ab866ccc2745eec4d7fd19596117e7e49f1. The implementation commit fc5f6ec260bb67181360be7c32a527a44fe55a77 passed [CI run 50841781954](https://github.com/geezlesocial/urban-staycation/actions/runs/50841781954). The draft pull request links the final documentation commit's validation. A failed CI run is not acceptance. Tests below use synthetic data.

| Scenario | Environment | Result | Limit |
| --- | --- | --- | --- |
| 56 automated tests | Local and isolated CI | COMPLETED AND VERIFIED | 14 files pass on both. The local final rerun used `--maxWorkers=2` after a default-parallel run completed 46 tests but timed out starting two workers on the external drive; CI passed with default parallelism. |
| TypeScript, ESLint and build | Local and isolated CI | COMPLETED AND VERIFIED | Zero TypeScript and ESLint errors, zero ESLint warnings; production build passed. |
| Isolated backup and restore | Local disposable PostgreSQL and CI | COMPLETED AND VERIFIED | pg_dump and pg_restore retained Auth UUIDs, tables, row hashes, grants, policies, functions, triggers, constraints, publication and payment totals. Source unchanged. No customer data. |
| Two holds for one unit | Disposable PostgreSQL | COMPLETED AND VERIFIED | Exactly one incompatible hold succeeded. |
| Approval, coupon, expiration and cancellation races | Disposable PostgreSQL | COMPLETED AND VERIFIED | Existing tests cover competing decisions and redemption, expiry cleanup then late settlement, cancellation versus payment and inventory exclusion during a simulated extension. Same-instant expiry during settlement and production scheduling need work. |
| Customer isolation and visitor denial | Disposable PostgreSQL and previous browser CI | COMPLETED AND VERIFIED | Direct SQL and independent contexts passed for the tested tables. Full hosted RLS remains unverified. |
| Support finance and unassigned transcript denial | Disposable PostgreSQL | BLOCKED BY EXTERNAL CONFIGURATION | Direct SQL exposed both. Application server restricts staff routes, but direct database access remains broad. |
| Property-scoped booking denial | Disposable PostgreSQL | BLOCKED BY EXTERNAL CONFIGURATION | A scoped grant could read unrelated booking data. |
| MFA and grant revocation | Isolated browser CI at 390px and 1440px | COMPLETED AND VERIFIED | Enrollment, code verification, denial before aal2 and revocation after removal of a synthetic staff grant passed. Hosted Auth and global session revocation remain unverified. |
| Refund limits and financial reporting | Local unit tests | IMPLEMENTED — VERIFICATION PENDING | Mismatch and currency cases tested. Hosted financial reconciliation and provider callbacks are pending. |
| PayMongo provider contract | Isolated fixtures | IMPLEMENTED — VERIFICATION PENDING | Signature, retrieved paid checkout, amount, currency and reference tested. No genuine merchant acceptance or actual refund. |
| Admin routes, messaging and responsive views | Isolated CI run 50841781954 | COMPLETED AND VERIFIED | All 19 admin paths at 390px and 1440px, selected persisted mutations, CSV and print control, two-client chat, unread receipts, reconnection, isolation and logout passed. Full CRUD and all mobile devices remain open. |

## Browser and viewport evidence

Phase 3 measured home and property detail at 320, 360, 390, 412, 768, 1024, 1366, 1440 and 1920 pixels, with no document overflow, loaded-image failures or chat boundary violations. Search reached checkout at 390px and 1440px with the same quoted total. Phase 4 rechecked 1366x768, 1280x720 and 390x740: the primary search box remained in the initial viewport without horizontal overflow. The Phase 4 CI browser passed MFA enrollment, denial before verification, staff grant revocation and report printing control at 390px and 1440px. Local Firefox and WebKit were not installed on the limited internal drives. Their coverage remains pending.

## Evidence boundaries

The disposable migration uses the checked-in core SQL as a fixture. It does not prove the live Lovable database matches that fixture, that Auth identities can be exported or that private storage is portable. The PayMongo contract tests use isolated responses. No provider transaction or production payment was submitted.
