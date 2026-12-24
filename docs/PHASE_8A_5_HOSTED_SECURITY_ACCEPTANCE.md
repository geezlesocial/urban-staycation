# Phase 8A.5 hosted security acceptance

**Decision: BLOCKED; hosted security acceptance is NOT RUN.** The Frankfurt reference and region are now operator-confirmed, and screenshots report a non-empty schema. The current local application binding is still Lovable Cloud, and authenticated catalog/API access was unavailable. No hosted account, database, storage or Realtime data was queried. See [supplemental reconciliation](PHASE_8A_4_SUPPLEMENTAL_RECONCILIATION.md) for evidence classification and the unresolved user-count conflict.

## Why CI reports the three RLS findings

In `scripts/database-check.mjs`, the disposable test starts from the intentionally vulnerable baseline schema. It asserts that exactly three test identities can reproduce the known baseline reads:

1. Support can read a payment row.
2. A non-assigned support agent can read a transcript.
3. Property-scoped staff can read a booking from another property.

Those assertions emit GitHub warning annotations before remediation. The test then applies proposals 001 and 003 **only to the disposable database** and requires `checkPrivileges()` to return an empty list. Later assertions cover the hardened access contract, assignment, property isolation, role revocation and Realtime table-policy parity. A failed post-proposal assertion fails the CI job.

Therefore the three warnings are **baseline vulnerability reproductions**, not post-proposal failures in the disposable schema. They remain relevant release blockers for any hosted database still at the vulnerable baseline. Disposable proposal success does not establish the hosted schema state. The baseline/hardened distinction is now explicit in the test output; findings are not suppressed.

## Acceptance matrix

| Scenario | Disposable CI | Frankfurt hosted staging |
| --- | --- | --- |
| Support finance read denied after proposals | **PASS**; proposed contract and denial checks | **BLOCKED / NOT RUN** |
| Non-assignee transcript denied after proposals | **PASS**; proposed contract and revocation checks | **BLOCKED / NOT RUN** |
| Cross-property booking denied after proposals | **PASS**; proposed contract and property checks | **BLOCKED / NOT RUN** |
| Named assignment, eligibility and concurrent reassignment | **PASS** in disposable PostgreSQL | **BLOCKED / NOT RUN** |
| Direct REST and privileged RPC denial | Synthetic contract coverage only | **BLOCKED / NOT RUN** |
| Actual Auth identities, verified email, MFA and AAL2 | Synthetic disposable identities | **BLOCKED / NOT RUN** |
| Live Supabase Realtime assignment/revocation | Simulated browser frame plus disposable table-RLS checks | **BLOCKED / NOT RUN** |
| Private Storage objects and signed-link expiry | Not a hosted acceptance result | **BLOCKED / NOT RUN** |
| Active session and token revocation behavior | Synthetic CI checks only | **BLOCKED / NOT RUN** |
| Audit history and role changes | Disposable database assertions | **BLOCKED / NOT RUN** |

Exact-head [CI run 51669469853](https://github.com/geezlesocial/urban-staycation/actions/runs/51669469853) passed on `e061e71db2c6f91c60d566abfdc1a54a3f73f3b8`: 177 tests across 28 files, disposable PostgreSQL, TypeScript, ESLint, dependency audit, secret scan, production build, Android/iOS exports, native checks and synthetic browser acceptance. It logged the three expected baseline warnings, then explicitly passed the post-proposal RLS check. Browser acceptance covered all 19 admin sections at 390px and 1440px and used synthetic identities; no hosted project was accessed.

## Release enforcement assessment

- CI fails when hardened disposable authorization assertions fail.
- CI cannot prove that the Frankfurt project has the tested policies because it has no hosted credentials or target binding.
- The staging deployment workflow has no configured repository variables/secrets, staging environment or deployment. It remains a manual deployment preparation path, not a hosted security gate.
- GitHub's branch-protection and ruleset API returned HTTP 403 with “Upgrade to GitHub Pro or make this repository public.” Required-check enforcement could not be inspected or configured for this private repository on the current plan. Repository visibility was not changed.
- PR #1 remains a draft; production release authorization and hosted migration remain NO-GO.

## Prerequisites for hosted acceptance

1. Verify the Frankfurt project reference, owner and app binding.
2. Run the read-only schema inventory and reconcile proposals 001/002/003 against current policies, grants and function definitions.
3. Establish a recovery point and complete an isolated restore rehearsal for database and private objects.
4. After separately approved exact-target migration, use dedicated synthetic customer, support, property staff, finance, admin and owner identities.
5. Test direct REST/RPC, browser, server endpoints, actual Realtime, Storage, signed URLs, role revocation and session behavior; preserve redacted evidence.
6. Keep `MANAGED_SUPPORT_ROUTING_RPC_READY` unset until all named-routing and authorization tests pass against that exact project.

## Administrative route permission inventory

`src/lib/admin.ts` declares 19 sections and the route test confirms every section resolves to the authenticated admin route. The listed role scopes below are the application policy declared by `canOpen`; these are global roles (a property-only grant is not a global desk role). They are not evidence that hosted RLS, API, or the intended Frankfurt project enforces them. The test checks that support is limited to Dashboard and Messages, and that staff cannot open Properties; hosted per-route acceptance remains **NOT RUN** for every section.

| Administrative section | Declared app scope | Frankfurt hosted acceptance |
| --- | --- | --- |
| Dashboard | Owner, admin, staff, support | **NOT RUN** |
| Properties | Owner, admin | **NOT RUN** |
| Units | Owner, admin | **NOT RUN** |
| Bookings | Owner, admin, staff | **NOT RUN** |
| Calendar | Owner, admin, staff | **NOT RUN** |
| Customers | Owner, admin | **NOT RUN** |
| Payments | Owner, admin | **NOT RUN** |
| Refunds | Owner, admin | **NOT RUN** |
| Pricing | Owner, admin | **NOT RUN** |
| Promotions | Owner, admin | **NOT RUN** |
| Messages | Owner, admin, staff, support | **NOT RUN** |
| Reviews | Owner, admin | **NOT RUN** |
| Notifications | Owner, admin, staff | **NOT RUN** |
| Staff | Owner, admin | **NOT RUN** |
| Reports | Owner, admin | **NOT RUN** |
| Settings | Owner, admin | **NOT RUN** |
| Content | Owner, admin | **NOT RUN** |
| Security | Owner, admin | **NOT RUN** |
| Audit logs | Owner, admin | **NOT RUN** |

## Phase 8B vendor marketplace preparation

The existing [proposal 010 contract](managed-proposals/010_vendor_marketplace_contract.md) was reviewed as a design contract. It is not an applied migration and there is no verified hosted marketplace schema. Public vendor registration and marketplace activation remain off. Phase 8B should deliver, in order: customer-owned application submission/withdrawal and private evidence handling; MFA-protected, version-checked review with audited least-privilege vendor membership; property/vendor tenant isolation; immutable booking commission snapshots and append-only ledger/reversal operations; independently approved payout/reconciliation controls; then a transaction-gated marketplace master switch with hosted tenant, storage, Realtime, backup/restore and rollback acceptance. Affiliate attribution and payouts stay separate under proposal 008. Vendor approval must never grant global admin rights.
