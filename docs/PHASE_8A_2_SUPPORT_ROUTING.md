# Phase 8A.2 support routing

**Application status:** implemented; local and hosted verification pending.
**Managed SQL status:** proposal only; not applied by this change.
**Release status:** production NO-GO; staging acceptance is not established.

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
- adds the routing/notification tables to the existing `supabase_realtime` publication, with RLS still applied to recipient data.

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
| Supervisor routing/list/filter/workload UI | Implemented; browser and local unit verification pending |
| Server-side manager authorization and validation | Implemented; depends on staging SQL 003 |
| Assignment audit and locked concurrency | Defined in proposal; disposable PostgreSQL test pending |
| Agent eligibility and MFA enrollment check | Defined in proposal; disposable PostgreSQL test pending |
| Agent assignment/revocation notifications | Defined in proposal and wired to realtime refresh; hosted delivery pending |
| Prior-agent transcript denial/cache clearing | Existing RLS contract plus client invalidation/fallback; hosted revocation timing pending |
| Browser keyboard/mobile acceptance | Pending exact-head CI browser run |
| Hosted staging RPC/RLS/Realtime acceptance | Blocked pending exact target/schema approval and migration |
| Production acceptance | Not run; NO-GO |

Local lint, TypeScript, unit-test, and build commands are currently blocked by an incomplete Bun dependency installation on the external FAT32 drive: the required `eslint`, `vitest`, and `vite` executables are missing, and TypeScript reports widespread missing-package/type errors. `bun audit --audit-level=high` passed against the official npm registry override (910 packages checked; no high or critical advisories, six lower-severity advisories). Previous CI remains valid only for its recorded commit and does not verify this patch. The next exact-head CI run and disposable PostgreSQL acceptance will establish the results for this patch.
