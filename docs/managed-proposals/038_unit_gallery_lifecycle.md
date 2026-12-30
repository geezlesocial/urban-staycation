# Proposal 038 — Unit gallery lifecycle

**Status:** proposal only; tested only in disposable synthetic PostgreSQL/Storage acceptance. It has not been applied to the Codespace preview, staging, or production.

## Dependencies and scope

Depends on Proposals 011, 035, 036, and 037. Uses the existing private `property-images` bucket, `media_assets`, `media_upload_sessions`, `media_usage_references`, and `media_audit_events`. It creates no second catalog, bucket, or media storage service.

Unit references use the dedicated `target_kind='unit', slot_key='unit-gallery'` scope. The migration checks legacy scope, duplicate, and ordering state before adding partial indexes. Unit galleries can attach a canonical asset owned by the same property, or an asset owned by that exact unit. It cannot cross a property boundary. Unit operations references in other slots do not appear in the photo gallery.

## Schema and RPC contract

- `units.media_gallery_version` is a positive optimistic concurrency version; `units.media_cover_asset_id` points to the selected canonical asset with deletion restricted.
- Canonical usage references gain separate title/category metadata; unit category metadata remains on the reference. Detailed unit categories map into the shared asset catalog's accepted broader categories.
- `unit_gallery_items`, `unit_gallery_public_asset`, and `unit_gallery_version` are narrowly granted read contracts. Public output requires a published property, active unit, published/visible, active, ready, non-archived image, and a property/unit-matching object path.
- `unit_gallery_manage` serializes by locking the unit row, checks scoped property authorization and the expected gallery version, prevents duplicate attachments, orders the complete reference set, protects the selected cover, compacts positions after detachment, and records media audit events.
- Upload begin/finalization uses the Proposal 011 upload-session catalog and the existing signed private-storage flow. Finalization rechecks the actor, verified MFA enrollment, property membership, session, object scope, size, image signature, sanitized output metadata, version, and replacement reference in a trusted server call.
- Expired-upload cleanup exposes only old, unfinalized unit sessions with no canonical asset. The server validates the property/unit object path before removing private bytes; the database marks the session expired only after removal succeeds.
- A property status transition synchronizes ready, active, non-archived unit-owned images to published or private-draft visibility. The storage bucket itself remains private; public retrieval stays behind `unit_gallery_public_asset`.

## Authorization and lifecycle

Every administrative server function checks the existing staff section permission. Database writes additionally require `property_gallery_can_manage`, which requires the existing verified staff identity, current AAL2 session, and global or matching property authorization. Direct browser-role writes to the canonical media tables remain revoked. Finalization runs through a server-only trusted function and revalidates the actor and scoped role; browser callers cannot invoke it.

Unit gallery removals detach the reference only. They do not delete shared bytes. The cover guard and foreign key prevent an invalid cover or referenced asset deletion. Archived assets remain excluded from attachable and public results; restore remains the existing centralized Media Library lifecycle. This editor does not add a competing archive/purge control.

## Rollback and compatibility

The SQL is transactional and idempotent for its reviewed schema version. Before the first managed application, rollback is simply to withhold the proposal. Once media references or covers are written, do not drop or cascade the new columns or references: that would discard catalog state. Any reversal requires a separately reviewed forward migration that preserves references and objects. The preflight intentionally stops for legacy unit references with scope mismatch, duplicates, or non-dense gallery positions instead of silently rewriting them.

No video/transcoding/watermark pipeline, remote URL import, external embed, public bucket, vendor activation, payment, email, persistent preview gate, or hosted setting is included.

## Disposable acceptance

`scripts/database-check.mjs` applies Proposals 035–038 twice in disposable PostgreSQL and runs `scripts/unit-media-database-check.mjs`. Acceptance covers property-scoped staff and fresh AAL2/MFA denial, direct table ACL denial, cross-property asset denial, unrelated reference-slot exclusion, same-property asset reuse without new bytes, duplicate prevention, stale/concurrent reorder rejection, cover safety, metadata and position persistence, detached asset retention, private draft denial, publication/unpublication synchronization, expired unreferenced upload cleanup, and inactive-unit public denial.

The hardened browser flow uses actual synthetic PNG bytes and the disposable private Storage bucket to exercise unit uploads, signed upload, sanitization/persistence, scoped public retrieval, cover selection, reordering, metadata, fullscreen preview, replacement with stable reference identity, reuse of an existing same-property property-gallery asset without duplicate storage metadata, and public unit rendering. Baseline behavior remains fail-closed while the managed RPC contract is absent.
