# Release readiness

**Decision — NO-GO for production.** Keep [draft PR #1](https://github.com/geezlesocial/urban-staycation/pull/1) targeting develop. No merge, deployment, independent project, hosted migration, owner grant, credential rotation or live payment was performed. Phase 3 started at 4943a4dcf960ecddf7f7e5e09dcf559cbe577882.

**Latest checkpoint:** [Phase 5 acceptance](PHASE_5_ACCEPTANCE.md) records 57 passing automated tests, a successful disposable PostgreSQL policy/owner/restore rehearsal and isolated browser acceptance at 390px and 1440px. The access and owner SQL is a **managed proposal only**; the known hosted RLS exposure is still a release blocker. This section preserves the earlier Phase 3 evidence below.

## Evidence by environment

| Check | Result and limits |
| --- | --- |
| CI pipeline | [First successful validation](https://github.com/geezlesocial/urban-staycation/actions/runs/50742741604). Read-only token, pinned actions and runtime, frozen Bun install, high-severity advisory gate, redacted Gitleaks diff scan, TypeScript, ESLint, Vitest, isolated PostgreSQL, build and a subsequent browser step. No deploy. Use the [workflow history](https://github.com/geezlesocial/urban-staycation/actions/workflows/validate.yml) and match the pull request head SHA. |
| Local Windows on external drive | Bun 1.5.0, Node 22.23.4. ESLint clean, TypeScript passed. Vitest passed 51 tests across 12 files including rate management and overlapping discount checks. The earlier 46-test suite also passed serially. Earlier cold worker startup timeouts ran no tests. No assertions removed. Local production build succeeded. |
| Dependencies | Updated the locked WebSocket dependency. High severity gate passed. Four lower severity findings were present at the original audit. Recheck at release. A PR diff scan does not cover unrelated history. |
| Local PostgreSQL 17 | Disposable loopback cluster using core migration and synthetic Auth fixtures. Registration, global role checks, property CRUD, competing customers, decision races, capped coupon, cancellation versus payment, late payment after expiry cleanup, mismatch/replay, message RLS and simulated inventory extension exclusion passed. Auth stub does not model hosted Auth. Exact simultaneous expiry inside settlement and atomic rebooking remain unproven. |
| Local browser | Fresh Vite on loopback, headless Chrome. Home and property detail at 320, 360, 390, 412, 768, 1024, 1366, 1440 and 1920 px. No document overflow or failed loaded photos observed. Floating chat opened within bounds and minimized at every width. Guest requests for admin bookings and account messages redirected to sign-in. Search returned 12 stays at both 390 and 1440 px. The same four-night example quoted PHP 54,541.67, the date dialog closed with Escape, and checkout opened without creating a hold. The disabled webhook returned 503. Initial page requests timed out during cold builds and passed on a separate rerun. The original server recovered from HTTP 500 after Vite reloaded the unchanged configuration. The width and checkout checks passed again after reconnection. No real-device or screen-reader certification. |
| GitHub-hosted runner, isolated Supabase | [Two-client evidence](https://github.com/geezlesocial/urban-staycation/actions/runs/50757453598) on d22dd57. New empty CLI stack, random verified logins and independent browser contexts per identity. A previous working-directory startup failure was corrected. [Expanded browser evidence](https://github.com/geezlesocial/urban-staycation/actions/runs/50759560173) on 2b40df6 covers the admin redirect, 18 loaded desk sections, page overflow, a scoped promotion create/activate/pause sequence verified in SQL, and CSV download at both widths. [Additional guest scenarios](https://github.com/geezlesocial/urban-staycation/actions/runs/50763741292) at 4ea4c61 passed saved stay comparison, handbook rules and calendar download. This does not validate every administrative mutation. |
| Hosted application | Only a read-only infrastructure assessment. No hosted customer authentication, merchant transaction, storage, private channel, managed RLS upgrade or live workflow was accepted. |

## Authenticated browser acceptance

The CI script runs only on a GitHub-hosted runner. It checks the CLI loopback API, database address and empty database before loading the core migration. It uses random credentials for customer A, customer B, administrator and support, plus a signed-out visitor. The four users and synthetic grants exist only within that job. Service settings and Auth output stay outside logs. Tests run at 390 and 1440 px. A failure at any step fails the job.

| Scenario | Evidence on the isolated run |
| --- | --- |
| 1–2. Customer and admin sign-in | Both customer logins, administrator and support reached authenticated routes |
| 3–6. Message submit, receipt, response and realtime | Staff saw the new question. Customer received the answer in the UI and a Realtime WebSocket frame |
| 7–8. Read and unread | One unread before opening, badge cleared on reading and staff saw the read receipt |
| 9–10. Network interruption and refresh | Staff sent during customer offline state. Message appeared after reconnect and persisted on refresh. Polling may assist recovery |
| 11–12. Assignment and resolution | Support claimed and resolved. UI and database checks verified assignee and resolved status |
| 13–14. Isolation and protected desk | Customer B saw no thread in the UI or direct conversation/message queries. Visitor redirected to Auth, customer to profile |
| 15. Logout | Customer signed out, local session key disappeared and protected navigation required sign-in |

## Configuration before external verification

- Lovable Secrets only. Browser VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY and project ID identify the intended public endpoint. Server SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_PROJECT_ID and SUPABASE_SERVICE_ROLE_KEY must match the intended environment. Never prefix a service key, database password, payment secret or OAuth secret with VITE_. Keep demo data out of production.
- Verify email confirmation, OAuth provider and callback ownership, MFA recovery, abuse controls and SMTP. Require STAFF_REQUIRE_MFA=true for staff after isolated enrollment and recovery tests. Complete [managed authorization](SECURITY_REVIEW.md) before [first owner setup](OWNER_ONBOARDING.md).
- Leave PROPERTY_UPLOADS_ENABLED, VITE_CHAT_ATTACHMENTS and VITE_PRIVATE_TYPING off until the private buckets, membership policies, download isolation, type validation and unauthorized subscription tests pass. Verify anonymous authentication separately before offering guest messaging.
- For an approved sandbox only, supply PAYMONGO_SANDBOX_ENABLED, PAYMONGO_SECRET_KEY with test prefix, PAYMONGO_WEBHOOK_SECRET, PAYMONGO_RETURN_ORIGIN and explicit PAYMONGO_METHODS. Register /api/public/webhooks/paymongo for test paid checkout events. All merchant credentials are external. No card data is stored. No real financial traffic is required.
- [PayMongo hosted checkout](https://www.paymongo.com/products/payment-channels/hosted-checkout) describes provider payment channels. The application only permits explicitly configured card, gcash and paymaya identifiers. Merchant entitlement and exact event contracts remain unverified. QR Ph stays unavailable. Provider reference documentation could not be retrieved reliably. Confirm method identifiers, merchant binding, test signature schema and settlement states in the official merchant sandbox before enabling. Mock payloads cannot establish provider acceptance.
- Validate full and deposit amounts, expiry, failed recovery, return URLs, duplicate and delayed events, reference and currency mismatch, and provider comparison against a test merchant. Complete transactional ledger and authorized refund workflows before any real collection. Never issue a tax document or payment receipt based solely on checkout return or a pro forma.
- Supply approved mail/SMS/WhatsApp and push credentials only after configuring consent, templates, domain verification, delivery receipts and retry processing. Confirm the legal business details and jurisdictional document configuration separately.

## Next release gates

1. Restore-test backups and resolve managed database ownership. Implement scoped grants, operator bootstrap, session revocation, audit and membership RLS. Test all denials outside the UI.
2. Require transactional booking revisions, locked arrivals and settlement, scheduled hold expiry and immutable ledger reconciliation. Verify payment and refund providers independently.
3. Test private media, multiple staff receipts, reconnect under revoked access and notification delivery. Reconcile reporting against a known ledger and inventory history.
4. Complete the [remaining module matrix](FEATURE_STATUS.md), physical device and accessibility checks, incident drills and monitored staging sign-off. Only the business owner may authorize a separate release.

## Phase 4 checkpoint

[CI run 50841781954](https://github.com/geezlesocial/urban-staycation/actions/runs/50841781954) passed 56 unit tests in 14 files, TypeScript, zero-warning ESLint, disposable PostgreSQL migration and authorization probes, production build, and isolated browser acceptance at 390px and 1440px. The local PostgreSQL backup/restore rehearsal also exited 0. The browser test uses synthetic users and local Auth; no hosted staging or genuine PayMongo merchant acceptance took place. See [Phase 4 acceptance](PHASE_4_ACCEPTANCE.md) and [external blockers](PHASE_4_BLOCKERS.md). Production remains **NO GO** while managed RLS, owner grant transaction, transactional booking revisions, private storage, payment environment tracking and hosted acceptance remain incomplete.
