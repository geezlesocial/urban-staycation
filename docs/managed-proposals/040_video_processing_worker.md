# Proposal 040 — Fenced private video processing

**State:** proposal only; tested only in the disposable PostgreSQL harness. Never apply to a hosted, persistent preview, or recovery database without separate managed-schema approval.

This additive proposal depends on Proposals 011 and 039 (media schema version 5). It reuses the canonical `media_assets`, `media_derivatives`, `media_usage_references`, `media_processing_jobs`, and `media_audit_events` tables. It does not add a second catalog or queue.

## Changes

- Adds a worker identity, unique lease token, start/completion timestamps, and bounded result metadata to existing jobs.
- Adds service-role-only `SKIP LOCKED` claim, fenced completion, failure, and staff retry functions. Claims recover expired work; automatic attempts stop at five, with bounded exponential backoff.
- While the processing lease is current, the worker stages an immutable manifest for exactly one WebM stream, JPEG poster, and JPEG thumbnail at deterministic property/unit-scoped paths before any object write. A retry must present the same identities and digests; it cannot overwrite the manifest. Completion marks the source ready only after the worker has decoded, hashed, uploaded, read each private object back, and verified its stored bytes.
- Failure and retry events are audited with safe codes only. Stale workers cannot complete after lease expiry or a newer claim.
- Terminal failures enqueue a separately fenced derivative cleanup job. Cleanup rechecks object size and SHA-256 before deletion, removes only the three allowlisted derivative path forms, and then removes derivative catalog rows. Original paths are not accepted by the cleanup contract. An identity/digest conflict is quarantined for operator review rather than deleted.
- Expands the existing staff-scoped video list to expose safe processing status and dimensions, but no object paths, signed URLs, or raw FFmpeg diagnostics.

The server retry function must continue to call `requireStaff`, which checks verified identity, staff scope, and current MFA/AAL2 policy. The database RPC itself remains inaccessible to browser roles.

## Operational boundary

Proposal 040 does not create buckets, grant browser access to processing tables, make originals public, add playback/publication controls, or enable a worker. Application upload and processing gates remain off until their separate environment and managed-schema acceptance checks pass.

Apply only to a newly initialized disposable PostgreSQL database through `scripts/database-check.mjs`. The test applies this proposal twice to establish idempotency and exercises concurrency, expiry, fencing, authorization, retries, and transactional completion.
