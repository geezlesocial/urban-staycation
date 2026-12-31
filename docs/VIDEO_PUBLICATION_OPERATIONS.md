# Video publication and playback — Milestone E.3

## Current scope

Proposal 041 is a managed-schema proposal only. The E.3 test harness applies it to disposable PostgreSQL; this work does not apply it to the Codespace, recovery project, staging or production. The existing server gates (`PROPERTY_VIDEO_UPLOADS_ENABLED`, `PROPERTY_VIDEO_MANAGED_RPC_READY`, `VIDEO_WORKER_ENABLED`, and `VIDEO_PUBLICATION_ENABLED`) remain false outside explicitly configured disposable acceptance.

Property- and unit-scoped video rows continue to use `media_assets`, `media_derivatives`, `media_usage_references`, the fenced processing jobs and audit events. No second media catalog is introduced. A video is public only when the canonical property is published, its referenced unit (if any) is active, the asset is ready and published, and the exact expected immutable WebM/poster/thumbnail paths and watermarked processor metadata verify. Drafts, failed/rejected media, archived rows and inactive-unit media do not receive public delivery metadata.

## Lifecycle and administrator actions

1. Existing E.1 upload and E.2 inspection leave a private original and a private draft with immutable watermarked derivatives.
2. A fresh AAL2-authorized property administrator can preview the processed private derivative through a temporary one-minute signed access grant. Client code receives no service credential or storage path.
3. WebVTT tracks can be created, version-replaced, selected as default and removed while the video remains a ready draft. UTF-8, byte size, language tag, plain text, WebVTT structure, cue count, timestamp ordering and video-duration bounds are checked in the server and reinforced with database constraints. Audit events contain track identity, digest and cue metadata, not caption text.
4. Publication uses the current row version and checks property/unit authorization, published property, active unit, references, media metadata, derivative digests and the permanent watermark profile. Publishing a video never changes the property publication state.
5. Unpublish, property unpublish and unit deactivation prevent new playback/caption authorization. Atomic replacement locks both rows in a stable order, validates both versions and scope, makes the old asset private and publishes the ready replacement in one transaction. The old references and bytes are retained for recovery/history.
6. Archive revokes new public access but is not physical deletion. A reference-safe purge worker for video originals and derivatives has not been accepted; operators must not infer deletion from archive.

The administrator catalog reports the canonical property/unit usage references, order, derivative metadata and status. No remove/purge button is shown for video. Image-only purge flows must not be reused for videos because the approved video cleanup queue currently handles failed-processing derivatives, not published video retention.

## Delivery and revocation

Public stream, poster, thumbnail and caption URLs are same-origin application routes keyed by UUIDs. The server calls a service-only canonical RPC for the requested asset/variant and never accepts a storage path. Only the published, verified derivative path can be fetched from the private `property-images` bucket. Video responses forward a single validated byte range, return `video/webm` or `image/jpeg`, include `Accept-Ranges`, `nosniff`, `no-referrer`, a restrictive CSP, and `private, no-store`; caption responses use `text/vtt; charset=utf-8` and the same no-store/referrer protections. Storage redirects are rejected.

Unpublish/replacement/deactivation is checked on every new stream, range, poster, thumbnail and caption request. Existing HTTP responses already in flight cannot be recalled. Browser/network buffers may retain bytes already delivered to the visitor; no-store prevents compliant shared/browser caches from treating the route response as reusable, but cannot erase a user's downloaded copy. The short-lived administrator preview grant is separate and expires after one minute. No CDN or third-party video host is configured.

## Format and device support

The accepted worker profile emits VP9 video in WebM and Opus when source audio exists. It verifies decoding and the produced container/codec with pinned FFprobe/FFmpeg, not from filename or browser metadata. Current automated browser acceptance exercises Chromium and actual range seeking; it does not execute Safari on Apple hardware.

WebKit's Safari 17.4 release notes state that iOS/iPadOS added VP8/VP9 and WebM support, while also listing Vorbis support separately ([WebKit release article](https://webkit.org/blog/15063/webkit-features-in-safari-17-4/), [Apple Safari 17.4 notes](https://developer.apple.com/documentation/safari-release-notes/safari-17_4-release-notes)). That evidence is not an Apple-device playback test and does not establish Opus audio behavior for every supported device. E.3 therefore does not claim universal Safari/iOS audio compatibility or support for older Safari versions. Before a broad customer release, run a physical-device Safari matrix; if its required device floor fails VP9/WebM/Opus playback, add a separately versioned, watermarked H.264/AAC MP4 derivative with matching storage, delivery, cleanup and cost acceptance. A fallback must also be encoded from the private source and cannot be a browser overlay.

## Acceptance evidence

The disposable acceptance runs the real worker with silent and synthetic-audio fixtures, verifies hashes and preservation of original bytes, checks watermark-colored output pixels in two decoded frames for both landscape and rotated portrait fixtures, and reports an additional 8-second 640x360 synthetic benchmark. Browser acceptance exercises admin private preview, caption entry/replace/remove, public playback and seek, byte ranges, poster/thumbnail bytes, atomic replacement, unpublish revocation, mobile layout and refresh persistence. PostgreSQL checks cover direct caption table denial, property/unit scope, stale versions, invalid watermark metadata, inactive units and public function ACLs.

Those results accept only disposable synthetic behavior. They do not authorize persistent uploads, hosted schema changes, Storage bucket changes, paid services, credentials, production or readiness-gate activation.
