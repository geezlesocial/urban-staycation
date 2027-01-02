# Phase 8C — Vendor application foundation

## Implemented local proposal

`docs/managed-proposals/014_vendor_application_foundation.sql` is a review proposal. It creates a versioned applicant lifecycle, private document metadata and Storage bucket policies, transactional MFA-protected administrator decisions, vendor-owner membership, scoped audit events, and immediate membership revocation. It never enables marketplace operations.

The proposal is intentionally separate from `supabase/migrations/` and `drizzle/`; `AGENTS.md` assigns managed schema changes to Lovable. Its acceptance runner executes only against a newly created disposable PostgreSQL database and drops that isolated database in its `finally` block. No hosted schema was changed.

## Authorization behavior

- Applicants can read only their own application, events, document metadata, and private Storage paths.
- Submission uses a caller-bound confirmed Auth identity, a client idempotency key, an advisory lock, and a one-open-application constraint.
- Applicants can withdraw or respond with an optimistic version. They cannot write application state or membership tables directly.
- Only global owner/admin identities accepted by `access_global_manager()` may request information, approve/reject, or revoke a membership. The prerequisite helper must be SECURITY DEFINER, have an empty search path, and enforce verified identity plus AAL2.
- Approval creates the vendor, owner membership, application decision, and audit row in one database transaction. A concurrent review can win once only.
- The Storage bucket is private, restricted to PDF/JPEG/PNG/WebP and 20 MB. Applicants can remove their own unregistered uploads while the application is open; registered documents remain private and are not directly mutable.
- The recorded SHA-256 is client-declared and is not treated as a trusted signature or authorization signal.

## Deliberate limits and release gate

Application and review routes are protected and display a disabled state unless `MANAGED_VENDOR_APPLICATION_RPC_READY=true` and the secure server policy is active. This readiness variable remains unset. The operator and managed-schema owner must reconcile the proposal with the current Lovable schema, accept the SQL checksum, apply an equivalent through the managed workflow, and return independent hosted authorization and private Storage acceptance before enabling it.

This milestone does not implement vendor property assignment, vendor booking views, commission accounting, payouts, marketplace activation, affiliate operations, or hosted readiness. Vendor memberships created after an approved application grant no property, booking, financial, or payment access.
