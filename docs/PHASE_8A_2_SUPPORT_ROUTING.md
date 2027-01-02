# Phase 8A.2 support routing

**Application status:** implemented; exact-head CI unit, authorization, and isolated browser checks passed.
**Managed SQL status:** proposal only; not applied by this change.
**Release status:** hosted staging acceptance and production remain NO-GO.

## Application behavior

The existing administrative inbox is extended with a supervisor workspace. Global owners and administrators can filter conversations by subject, assignment state, agent, status, and priority; sort and page through conversations by recent activity, oldest activity, or priority; inspect eligible agents and their open/unread workload; assign, reassign, or return a conversation to the queue; set priority; clear an escalation; and inspect database-timestamped operation history. Assignment and priority operations require a short reason and a confirmation prompt.

An agent list is returned only to an owner/administrator after server-side role verification. It contains internal user IDs, display names, role, and aggregate workload. The proposed database function excludes unconfirmed, anonymous, currently banned, or non-TOTP-enrolled accounts and accounts without a global support/staff role. Assignment locks the target's global role before locking the conversation, so role revocation cannot race eligibility validation. Revocation of the last global support role releases all its assignments. Named routing is global-only; property-specific staff remain governed by the existing property-aware database access contract and are not promoted into the global supervisor/agent workflow.

Assigned global support/staff members see only their assigned inbox and may receive minimal assignment/revocation notices. A former assignee cannot fetch the transcript after reassignment. The proposal transactionally returns conversations to the queue when a user's last global support/staff role is removed. The supervisor retains access.

The UI uses the existing conversation query, message server functions, and Supabase Postgres Changes. Conversation updates refresh inbox, unread, routing, and history data. A reassigned or revoked agent's transcript cache is removed when the refreshed inbox no longer authorizes that conversation or the server rejects a protected history request. Staff inbox revalidation is every 10 seconds as a fallback. RLS/RPC remains the authorization boundary; client clearing is not a substitute.

## Managed database dependency

`docs/managed-proposals/003_support_routing.sql` is a new, additive proposal designed to follow the reviewed access and owner proposals 001 and 002. It:

- strengthens the shared verified-staff predicate to reject current Auth bans and identities without a verified MFA factor;
- adds priority and escalation fields with constrained values;
- adds append-only operation history and assignment/revocation notification records;
- records assignment, status, priority, and escalation mutations atomically using a database trigger;
- exposes only aggregate metrics and minimum agent profile data to global managers;
- exposes assignment notifications only to the recipient with current staff identity, including a minimal revocation notice;
- restricts named routing and priority changes to the existing AAL2 global-manager predicate;
- locks the acting manager's verified Auth, MFA, and global role rows through privileged writes, so concurrent identity or role revocation serializes before the mutation;
- constrains support escalation requests to the current assigned participant or a global manager;
- locks target Auth, verified TOTP and global-role rows before the conversation lock, then compares the expected prior assignee to reject stale concurrent decisions;
- rechecks current ban and verified-factor state in the shared staff identity predicate;
- adds only the assignment-notification table to the existing `supabase_realtime` publication, with recipient RLS applied. It leaves `public.conversations` unpublished until proposal 005 installs the member-scoped conversation SELECT policy and proposal 013 validates that policy before adding the table.

The application requires both a secure `URBAN_ENV=staging|production` policy and the server-only `MANAGED_SUPPORT_ROUTING_RPC_READY=true` switch before it calls the new RPCs. The switch must remain unset until the exact project, migration checksum, schema prerequisites, RLS, publication, and direct RPC denials have been verified. No `VITE_` setting enables this behavior.

## Metric definitions and limits

- Assigned/unassigned, open/resolved, escalated, and unread are current unpaginated conversation counts.
- Agent workload is the count of currently assigned non-resolved conversations and the count of those conversations with at least one guest message after the staff read timestamp.
- Average first response is measured per conversation from the first guest message to the first staff message at or after it. Conversations with no staff response are excluded.
- Average resolution uses the earliest database-recorded resolution event and conversation creation time. It is available only for conversations with recorded events after the proposal is applied; there is no fabricated backfill.
- Currency is irrelevant to these operational counts; no financial values are included.

## Verification matrix

| Capability | Result |
| --- | --- |
| Supervisor routing/list/filter/workload UI | CI verified with isolated synthetic identities at 390px and 1440px |
| Server-side manager authorization and validation | Disposable PostgreSQL CI verified against the proposed contract; hosted SQL 003 not applied |
| Assignment audit and locked concurrency | Disposable PostgreSQL CI verified, including concurrent reassignment and audit history |
| Agent eligibility and MFA enrollment check | Disposable PostgreSQL CI verified against proposal 003; hosted eligibility state unverified |
| Agent assignment/revocation notifications | Proposal and application path verified in CI; hosted delivery and active-subscription revocation unverified |
| Prior-agent transcript denial/cache clearing | Disposable PostgreSQL RLS denial and application cache invalidation verified; hosted revocation timing unverified |
| Browser keyboard/mobile acceptance | Isolated browser CI passed at 390px and 1440px; no physical-device or assistive-technology certification |
| Hosted staging RPC/RLS/Realtime acceptance | Blocked pending exact target verification, approved migration, and synthetic hosted tests |
| Production acceptance | Not run; NO-GO |

## Exact-head verification

GitHub Actions [run 51638614727](https://github.com/geezlesocial/urban-staycation/actions/runs/51638614727) passed on `e3dc15cea4432743be773c8462e22342c15a3347`: 177 tests across 28 files, TypeScript, ESLint, dependency advisories, secret scanning, disposable PostgreSQL integration, production build, Android and iOS JavaScript exports, native type/unit checks, and isolated browser acceptance. Browser coverage included both 390px and 1440px flows, supervisor assignment, unread counts, realtime message receipt, read receipts, reconnect, resolution, cross-customer isolation, and logout. The browser run used synthetic identities and a disposable database; hosted projects were not accessed.

Local `node --check` and `git diff --check` passed. The local external-drive Bun dependency installation remains incomplete, so local lint, TypeScript, unit, and build results are unavailable; CI is the authoritative result for this commit. CI warnings reproduce support-finance, non-assignee transcript, and cross-property reads against the vulnerable pre-proposal fixture; subsequent disposable checks assert that proposals 001/003 deny them. The hosted schema remains unverified. Proposal 001/003 contract checks passed in disposable PostgreSQL, but neither proposal is confirmed applied to the hosted project. These findings keep hosted staging and production at NO-GO.
