# Proposal 037 — Central CMS Image Cleanup

**Status:** proposal only. The SQL has disposable PostgreSQL and private-storage
browser coverage in CI; it has not been applied to Codespaces, persistent preview,
staging, or production. The server action remains off unless the private
`CMS_MEDIA_CLEANUP_ENABLED` environment gate is explicitly enabled in an
approved disposable environment.

## Scope and dependency boundary

This proposal depends on Proposals 011, 035, and 036. It handles only CMS image
assets in `cms-media`. Property image cleanup remains under Proposal 035 and its
property-scoped purge jobs. Cross-scope reuse remains prohibited. The proposal
does not add unit or operational media.

## Lifecycle and concurrency

An owner or global administrator with a fresh AAL2 session requests cleanup for
an archived, private, unreferenced CMS asset at its expected catalog version.
The server validates the session and invokes service-only RPCs. The request
locks the asset row and rechecks all durable references, collection membership,
and CMS content URL references. A unique cleanup job and source/derivative
object rows record the intended work; the asset moves to `deletion_pending`.

Before a CMS, property, or unit durable reference or collection item can attach,
the database trigger locks its asset row and requires `storage_state='active'`.
This serializes attachment and deletion: a previously committed reference makes
the cleanup request fail, while an already queued cleanup makes the attachment
fail. Cleanup uses object-by-object storage removal and verifies absence before
marking each item complete. Failures retain the deletion lock and a safe error
code so a later invocation can resume only the still-pending objects. The final
RPC repeats the no-reference checks and preserves catalog, job, derivative and
audit rows as tombstones. It never deletes the catalog identity or metadata.

The server worker uses the existing private service client, checks the exact
object path after removal, and does not disclose provider error details. It
returns a retryable/pending state after partial failure. The database contract
does not claim that every possible orphan in a provider bucket is known; the
candidate inventory is limited to catalog assets and their registered
derivatives. Expired upload-session objects require a separately reviewed
reconciliation path.

## UI and accounting

The protected cross-context inventory exposes permanent cleanup only for CMS
assets that are archived, have a complete zero-reference scan, have the new
storage lifecycle state, and are covered by the server gate. Property assets,
referenced assets, incomplete scans, and unsupported/unknown states have no
cleanup action. Deleted rows remain visible as tombstones when archived items
are included.

Summary byte totals count each unique catalog image once and include only
`storage_state='active'` source-object metadata. Pending-deletion and deleted
assets are counted separately and excluded from the stored-byte sum. The
summary explicitly says these are catalog-known source image bytes, not
provider-reported usage; registered derivative bytes and provider totals are
not combined into a fabricated number. A bounded or incomplete scan presents
lower bounds and withholds reference totals. Separate HTTP catalog reads are
not a transaction snapshot, so concurrent writes can shift a completed scan.

## Validation

The disposable PostgreSQL harness applies Proposals 036 and 037 twice. It checks
reference rejection, duplicate request idempotency, the asset lock against
concurrent attach, source and derivative object cleanup, partial failure and
retry, lease behavior, tombstone retention, audit events, and denial of direct
client catalog/job access. The browser harness uploads real synthetic image
bytes to disposable private Supabase Storage, archives an unused CMS asset,
executes the gated cleanup, and verifies that the object is no longer
downloadable while the metadata tombstone and cleanup evidence remain.

This local disposable acceptance does not authorize applying the proposal or
enabling the cleanup gate in any persistent environment. Storage/provider
behavior remains separately subject to the exact disposable CI result.
