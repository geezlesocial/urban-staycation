# Phase 6 acceptance evidence

**Date:** 2026-12-22

**Branch:** `feature/platform-foundation-admin`

**Starting SHA:** `fc2d31a76df4af0e80f5d213fbe21fb4c8da9063`

## Verification matrix

| Capability | Status | Evidence and boundary |
| --- | --- | --- |
| Local homepage HTTP | **COMPLETED AND VERIFIED** | Recovered local Vite server returned HTTP 200 at `127.0.0.1:8080`; existing server was left running. |
| Launcher checks | **COMPLETED AND VERIFIED** | On the recovered E: workspace: environment-only setup, expected app detection on 8080, explicit IPv4 binding, and cold start/readiness/clean stop on 8081. The unrelated pre-existing 8080 server remained available. No unrelated process was stopped. |
| Homepage at 14 exact viewports | **IMPLEMENTED — VERIFICATION PENDING** | Assertions exist in `scripts/browser-acceptance.mjs` for 320–1920 px desktop, phone and tablet sizes. No new hosted or direct visual result is claimed yet. |
| TypeScript | **COMPLETED AND VERIFIED** | `bunx --no-install tsc --noEmit` exited 0 after the launcher and homepage changes. The later files are `.mjs`, YAML and Markdown. |
| ESLint | **COMPLETED AND VERIFIED** | `bun run lint` exited 0 after adding and formatting the hardened browser reset script. Zero warnings. |
| Unit tests | **COMPLETED AND VERIFIED** | Latest local full run: 14 test files and 58 tests passed. |
| Production build | **COMPLETED AND VERIFIED** | `bun run build` completed on Windows and emitted the Nitro Cloudflare module build. |
| PostgreSQL baseline and proposal checks | **COMPLETED AND VERIFIED** | Prior CI #42 passed `scripts/database-check.mjs` against disposable PostgreSQL. It includes managed proposal, owner-control, arrival and synthetic backup/restore probes. No hosted database was used. |
| Application + baseline browser | **COMPLETED AND VERIFIED** | Prior CI #42 passed isolated Chromium acceptance using a fresh local Supabase stack, synthetic identities and 390/1440 px. It predates this continuation. |
| Application + hardened browser | **IMPLEMENTED — VERIFICATION PENDING** | The added CI pass applies proposal SQL to a newly reset, disposable database after synthetic-identity checks, then runs actual app flows with separate synthetic clients. Await current PR run. |
| Hosted staging / real accounts | **BLOCKED BY EXTERNAL CONFIGURATION** | No authorized staging project, hosted project credentials, or business owner identity verification was available. |
| Production release | **NOT READY** | No production deployment, live payment or managed database change was performed. See [release readiness](PHASE_6_RELEASE_READINESS.md). |

## Browser coverage added

The homepage check measures document overflow, hero existence, heading position relative to navigation, and whether the complete search controls fit in the initial viewport at each configured size. The hardened run retains the existing authenticated browser scenarios for customer separation, staff MFA and revocation, messaging, unread/read state, realtime reception, reconnect and refresh, administrative navigation, property pricing/promotions, CSV, guest handbook and calendar operations. Hardened owner bootstrap is limited to a synthetic identity in the disposable CI project.

Assertions are automated layout checks. They are not a substitute for screenshots, assistive-technology testing, real devices, hosted staging or representative field performance measurements. No new visual screenshot evidence is available for this continuation.

## GitHub evidence

- Starting remote head: `fc2d31a76df4af0e80f5d213fbe21fb4c8da9063`.
- Existing successful run: [Actions #42](https://github.com/geezlesocial/urban-staycation/actions/runs/50942558525), attached to the starting head.
- Continuation changes are not considered CI-verified until the workflow succeeds for the pushed head SHA. The workflow was expanded to run baseline and hardened acceptance separately.
