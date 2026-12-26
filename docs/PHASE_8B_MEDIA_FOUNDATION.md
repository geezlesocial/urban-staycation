# Phase 8B media foundation and hosted readiness

## Scope and safe boundary

This checkpoint continues from `e8b045e86abd8b8aa7ad2cdf53c781a24d7a757a`. The approved Frankfurt Supabase project is classified by the operator as development/staging only. No hosted database or Storage setting was changed, no key value was printed or committed, and no paid infrastructure or payment processing was enabled.

The repository's `AGENTS.md` assigns database schema changes and generated types to Lovable. The SQL in [`011_media_library_schema.sql`](managed-proposals/011_media_library_schema.sql) is a review proposal only. The local database harness applies it only to a newly initialized, disposable PostgreSQL instance. Hosted application code does not use those proposed tables yet.

## Signed upload authorization

CMS and property uploads now use a server-signed, 30-minute ticket. Its signed claims bind the authenticated staff actor, upload purpose, exact bucket, server-created object path, resource scope, original file name, expected MIME type and expected size. Finalization accepts the ticket and presentation metadata; it no longer accepts a client-selected object path, owner, file type, size or property identifier. The server checks the bucket is private and has the expected image MIME allowlist and 5 MB limit, verifies downloaded object bytes and file signatures, and retains publication-gated delivery.

CMS finalization uses the existing unique media record key for replay-safe completion. Property finalization returns an existing image record on a sequential retry. A database uniqueness constraint and durable upload-session state are still needed to make concurrent property finalization fully atomic. The signed ticket is stateless; pending tickets are not stored in a dedicated session table. Upload objects that expire or fail before finalization still need a managed cleanup worker. These limits are explicit rather than presented as completed transactional infrastructure.

## Transitional CMS library

The existing `site_settings` media records remain the compatible store for CMS uploads until Lovable accepts and applies a managed schema. The staff picker now pages results in batches of 50 and supports filename search. Existing device selection, previews, progress, cancellation, retry, private upload and publication-gated serving remain in place. When CMS usage scans reach their 500-record bound, the UI says usage verification is incomplete instead of implying an unused asset is safe to remove.

The current transitional library supports grid/list views, paginated filename search, editable alt text and captions, and non-destructive archive/restore. Metadata writes use an `updated_at` compare-and-set so a stale editor cannot silently overwrite a concurrent change. Archived items are omitted from new CMS selections; their files and existing published references remain intact. The manager displays the uploader account ID and reports when the bounded usage scan is incomplete. Asset metadata edits do not rewrite alt text or captions already copied into content records.

These mutations currently emit structured server log events through the existing security logger, which is not a durable audit ledger. Durable media audit history depends on the proposed managed `media_audit_events` table and remains unavailable until an approved schema migration is applied.

Collections, bulk actions, replacement workflows, authoritative usage references, and safe deletion still depend on transactional managed media records and usage references. The existing CMS editor continues to persist media references in its current content documents. The transitional library is not a substitute for the proposed dedicated schema.

## Proposed indexed schema

The proposal defines versioned tables for assets, upload sessions, derivatives, usage references, collections and collection items, processing jobs, and audit events. It includes object-path uniqueness, scoped property/unit checks, metadata constraints, processing states, usage indexes and search indexing. RLS is enabled and direct `anon`/`authenticated` table privileges are revoked; application access is expected through server endpoints that enforce the existing role and resource authorization checks. It does not invent vendor foreign keys because the accepted managed schema does not yet define vendor identities. Marketplace tenancy needs its own reviewed schema extension.

The transaction can roll back completely if a proposed apply fails. After a successful hosted apply, use a forward recovery plan rather than dropping media tables. The proposal does not backfill existing `site_settings` media records. A separately reviewed idempotent backfill must preserve original IDs, CMS references and public URLs, verify every object, compare counts/checksums, and retain the legacy records until all reads are proven on the new store.

Before any managed apply, Lovable/operator review must verify the current schema, remove or resolve duplicate stored paths if any, approve the exact RLS and service-role boundary, confirm Storage configuration and recovery backups, and run the proposal against a fresh staging backup/clone. Hosted migration remains NO-GO until those checks and an approved migration window are complete.

## Property, room and unit coverage

The existing property editor can upload multiple files from a device to an already-created property, set alt text, see progress, retry/cancel, reorder the gallery, and retain records through refresh. This is not a pre-save property draft upload: the property record must exist first. It is also not a room/unit media system. The managed baseline has `property_images` but no room media model, and unit images require the proposed media usage schema plus an approved hosted migration. No unsupported room/unit controls were added.

Destination and appearance image URLs remain managed by their existing content records. Their device-upload integration must wait until the public delivery authorization can reference those resources safely. Direct video, audio and document uploads remain disabled.

## Processing and privacy

Current server verification checks file signature and size. It does not re-encode images, correct orientation, strip EXIF, create responsive derivatives, scan for malware, transcode video or watermark video. The proposal provides metadata and job contracts only; it does not make those processing services operational. Private originals remain inaccessible through the public media route unless the CMS's existing published-content check authorizes the reference.

## Hosted readiness checklist

The application can read the configured bucket metadata without changing it and fails closed unless the bucket is private and matches the expected 5 MB JPEG/PNG/WebP policy. This code check is not evidence that the hosted bucket exists or that a server-only key is configured. The current session has no authorized server credential with which to inspect actual hosted Storage rules, quotas, backups or storage usage. No hosted acceptance is claimed.

Before enabling a hosted upload flag, verify the project ID/hostname, private bucket, exact size/MIME policy, Storage authorization, server-only credential source, upload rate/quota controls, object cleanup, backup/restore plan and a test using synthetic staff accounts. Keep the CMS and property upload flags disabled until those checks have passed in the confirmed staging environment. Managed credentials stay in the operator-controlled secret store and never in `.env.local`, browser code, Git or logs.

## Verification status

At the point this document is added:

- Signed-ticket policy unit tests cover actor/purpose mismatch, expiry, tampering, key rotation, invalid bucket scope and malformed tickets.
- The disposable PostgreSQL suite loads the schema proposal only in its temporary database and checks RLS activation, lack of direct authenticated table grants, valid records, invalid constraints, unique object paths, unit/property scope and reference-protected deletion.
- Exact-head CI run [51874675720](https://github.com/geezlesocial/urban-staycation/actions/runs/51874675720) passed both jobs on commit `06b3ba3280305b90cd00ae51467e06448ef3889a`, covering the signed upload foundation and the then-current lint, TypeScript, unit, disposable PostgreSQL, isolated browser, build, native checks, secret scan and dependency audit.
- The follow-up exact-head run must also cover metadata editing, archive/restore and persisted state through the synthetic CMS browser workflow. Local and exact-head verification for this follow-up is pending.
- Hosted staging and native-device acceptance remain unverified.

## Phase 8B.2C–8B.5 follow-up boundary

The property editor still supports direct device upload to the existing property gallery after the property record exists, including multiple files, progress, cancellation, retry, alt text, ordering and cover selection. There is no managed room-media or unit-media relation in the approved schema, so room and unit uploads remain gated on a reviewed migration. Property draft uploads before the property row exists are not implemented.

The current engineering shell does not have a server-only Supabase credential available to verify hosted bucket settings, Storage policies, quotas or backups. The operator-approved project remains classified as staging, but no hosted Storage configuration was changed and upload enablement was not broadened. The readiness decision remains NO-GO until the actual hosted project and its private bucket, credentials, policy, quota and restore path are independently verified.

Image decoding/re-encoding, dimensions, orientation correction, derivative generation, EXIF removal, malware scanning, video transcoding, watermarking, audio and document handling are not implemented. The current checks are bounded metadata and file-signature checks; they do not claim complete image decoding or malware scanning. Direct video/audio/document upload remains disabled.
