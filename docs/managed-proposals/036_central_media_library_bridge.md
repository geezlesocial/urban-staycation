# Proposal 036 — Central Media Library Compatibility Bridge

**Status: managed proposal only; locally tested on disposable PostgreSQL.**
The SQL in [`036_central_media_library_bridge.sql`](036_central_media_library_bridge.sql)
has not been applied to Codespace, persistent preview, staging, or production.
Do not apply it outside the separately approved managed-schema process.

## Purpose and dependencies

Proposal 011 provides the canonical `media_assets`, `media_usage_references`,
collections, derivative, processing-job, and audit schema. Proposal 035 keeps
`property_images` authoritative for property gallery authorization and lifecycle.
Meanwhile, legacy CMS metadata remains in `site_settings` at `media:v1:*`, with
page, post, and category records at `cms:v1:*`. Proposal 036 bridges these
existing contracts without creating a second object store or changing asset IDs,
object paths, property image rows, or public CMS URLs.

Prerequisites are the accepted Proposals 011 and 035, the existing private
`cms-media` bucket and its object inventory, and the existing server-owned,
caller-checked CMS write paths. The proposal fails closed on malformed legacy
metadata, missing storage objects, ID/path collisions, invalid tags or missing
reference identities. The migration does not copy, rename, or delete object
bytes.

## SQL behavior

- Adds catalog title, category, tags, extension, optimistic version, and a
  catalog-specific archive timestamp to `media_assets`, with checks and indexes.
- Backfills the existing CMS asset rows under their original UUIDs and paths.
- Backfills durable references for CMS featured images, gallery entries, image
  blocks, and existing property gallery rows.
- Synchronizes CMS references and property references transactionally with the
  existing authoritative writes. Duplicate CMS slots and property slots are
  constrained; metadata edits and reference changes create audit events.
- Keeps draft-only CMS media private. Publication state is derived from current
  published/scheduled CMS references. Archiving blocks new selection while
  retaining already published references. Removing a reference never deletes
  its underlying asset or storage object.
- Preserves Proposal 035 property scoping and rejects a property reference whose
  asset does not belong to that property. Unit and operational attachments are
  not added by this proposal.
- Keeps direct catalog reads and writes unavailable to `anon` and
  `authenticated`; no browser service-role key is introduced. Existing server
  access and RLS contracts remain required.

## Disposable validation

`scripts/media-library-database-check.mjs`, called by
`scripts/database-check.mjs`, runs with synthetic identities, metadata, object
catalog rows, and property records. It applies the SQL twice and checks legacy
backfill, asset ID/path preservation, CMS and property references, reference
reuse, metadata versioning, archive denial, draft privacy, reference-safe
detach, duplicate concurrent CMS writes, and direct `anon`/`authenticated`
catalog read denial. The full database harness also retains the existing
Proposal 035 gallery tests for property scope, replacement, removal, purge
protection, and publication.

This is local disposable-database evidence, not hosted acceptance or evidence
that the proposal is deployed. Application browser coverage verifies the
existing private CMS image upload and metadata lifecycle using actual synthetic
bytes. The property gallery remains on its existing independently gated upload
path.

## Rollback and release boundary

The file is one transaction. A failed apply rolls back its DDL and backfill.
After an approved successful apply, use a reviewed forward repair; do not drop
catalog tables, rewrite IDs, remove references indiscriminately, or delete
storage objects. Capture pre-apply schema, row, bucket, and object inventories
through the managed process.

This proposal does not authorize any database mutation. Existing media upload,
storage, admin, and readiness gates remain unchanged. S3 remains disabled.

## Remaining Milestone C gaps

The `/admin/media` inventory now reads CMS and property image metadata from
this canonical catalog and shows per-asset references when its bounded scan is
complete. The CMS picker is reusable across page, post, and category contexts.
Property attachment continues through the property-scoped editor because
Proposal 035 requires the image asset to belong to the selected property;
cross-scope CMS-to-property attach/detach is therefore not supported. The
catalog route links to the existing context editor instead of bypassing those
authorization contracts. No complete global storage-byte total is presented.

The proposal has no central orphan-cleanup/purge worker. Central hard deletion
is not exposed; CMS supports archive/restore and existing Proposal 035 governs
property removal. Video, audio, documents, resumable upload, image derivatives,
video transcoding, captions, watermark derivatives, remote URL import, unit
media, and private operational attachments remain unavailable until their
separate processing and authorization contracts are implemented and accepted.
No arbitrary server-side URL fetch is added.

**Decision:** local synthetic CMS/property image development is GO. Canonical
inventory and its baseline/hardened browser behavior are covered by exact-head
CI; Proposal 036 remains unapplied outside disposable testing. Unified
cross-scope attach/detach, central purge and complete global byte accounting
remain NO-GO until a compatible authorization contract and disposable
acceptance exist. Persistent preview activation, hosted activation, and
production remain NO-GO.
