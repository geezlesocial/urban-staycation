# Phase 6 acceptance evidence

**Date:** 2026-12-22

**Branch:** `feature/platform-foundation-admin`

**Starting SHA:** `fc2d31a76df4af0e80f5d213fbe21fb4c8da9063`

## Verification matrix

| Capability | Status | Evidence and boundary |
| --- | --- | --- |
| Local homepage HTTP | **COMPLETED AND VERIFIED** | Recovered local Vite server returned HTTP 200 at `127.0.0.1:8080`; existing server was left running. |
| Launcher checks | **COMPLETED AND VERIFIED** | On the recovered E: workspace: environment-only setup, expected app detection on 8080, explicit IPv4 binding, and cold start/readiness/clean stop on 8081. The unrelated pre-existing 8080 server remained available. No unrelated process was stopped. |
| Homepage at 14 exact viewports | **COMPLETED AND VERIFIED** | GitHub Actions #51 passed 320, 360, 375, 390, 412, 430, 768, 820, 1024, 1280, 1366, 1440, 1536 and 1920 px in both baseline and hardened disposable-database runs. These are automated layout assertions, not visual or device certification. |
| TypeScript | **COMPLETED AND VERIFIED** | `bunx --no-install tsc --noEmit` exited 0 after the launcher and homepage changes. The later files are `.mjs`, YAML and Markdown. |
| ESLint | **COMPLETED AND VERIFIED** | `bun run lint` exited 0 after adding and formatting the hardened browser reset script. Zero warnings. |
| Unit tests | **COMPLETED AND VERIFIED** | Latest local full run: 14 test files and 58 tests passed. |
| Production build | **COMPLETED AND VERIFIED** | `bun run build` completed on Windows and emitted the Nitro Cloudflare module build. |
| PostgreSQL baseline and proposal checks | **COMPLETED AND VERIFIED** | Prior CI #42 passed `scripts/database-check.mjs` against disposable PostgreSQL. It includes managed proposal, owner-control, arrival and synthetic backup/restore probes. No hosted database was used. |
| Application + baseline browser | **COMPLETED AND VERIFIED** | Actions #51 passed a fresh local Supabase stack with synthetic identities: auth and access guards, staff CRUD probes, customer/staff messaging, MFA/revocation, wishlist, booking handbook, calendar and desktop/mobile workflows. |
| Application + hardened browser | **COMPLETED AND VERIFIED** | Actions #51 reset only the disposable local database, confirmed all Auth identities were synthetic, applied the three reviewed proposal files, and passed the application flows. Synthetic owner bootstrap/audit/existing-owner rejection, messaging read/assignment/replies, staff-authorized booking approval and customer booking views passed. This is not hosted Lovable verification. |
| Hosted staging / real accounts | **BLOCKED BY EXTERNAL CONFIGURATION** | No authorized staging project, hosted project credentials, or business owner identity verification was available. |
| Production release | **NOT READY** | No production deployment, live payment or managed database change was performed. See [release readiness](PHASE_6_RELEASE_READINESS.md). |

## Browser coverage added

The homepage check measures document overflow, hero existence, heading position relative to navigation, and whether the complete search controls fit in the initial viewport at each configured size. The hardened run retains the existing authenticated browser scenarios for customer separation, staff MFA and revocation, messaging, unread/read state, realtime reception, reconnect and refresh, administrative navigation, property pricing/promotions, CSV, guest handbook and calendar operations. Hardened owner bootstrap is limited to a synthetic identity in the disposable CI project.

Assertions are automated layout checks. They are not a substitute for screenshots, assistive-technology testing, real devices, hosted staging or representative field performance measurements. No new visual screenshot evidence is available for this continuation.

## GitHub evidence

- Starting remote head: `fc2d31a76df4af0e80f5d213fbe21fb4c8da9063`.
- Verified application head: `6493dbea80cdda947e57587b62f593550631847b`.
- [Actions #51](https://github.com/geezlesocial/urban-staycation/actions/runs/50977530475) passed on that application head, including secret scan, dependency audit, TypeScript, ESLint, 58 automated tests, disposable PostgreSQL, production build, and baseline plus hardened browser acceptance.
- The hosted database and hosted staging remain unverified; Actions uses synthetic data and a disposable local Supabase stack only.
