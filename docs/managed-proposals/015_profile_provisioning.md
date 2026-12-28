# Managed proposal 015 — automatic profile provisioning

## Status

This file is a review proposal for the Lovable-managed schema workflow. It is
not a migration and has not been executed against Supabase. The repository's
`scripts/database-check.mjs` applies it only to a new disposable PostgreSQL 17
test database.

## Contract

- A new `auth.users.id` is the profile's stable key. Auth provider identities
  continue to point to that same user UUID; identity rows do not create
  separate profiles.
- The trigger inserts only `profiles.id` and `profiles.display_name`.
  Display-name input is untrusted presentation metadata and is trimmed,
  selected in `display_name`, `full_name`, `name` order, and capped at 100
  characters. It never creates roles or copies consent, contact details,
  credentials, or provider data.
- Existing profiles and identity mappings are not backfilled or rewritten.
  A duplicate profile UUID is a no-op. Auth's own UUID uniqueness and provider
  identity constraints remain authoritative.
- The trigger remains an `AFTER INSERT` trigger on `auth.users`. Its function
  is `SECURITY DEFINER` with an empty `search_path`; all application relations
  are schema-qualified. Direct invocation is revoked from `PUBLIC`, `anon`,
  and `authenticated`.
- Profile RLS and the existing profile policies are left intact. A trigger
  owner must already have the trusted insert capability; the proposal does
  not grant privileges, disable RLS, or grant `BYPASSRLS`.
  Unexpected pre-existing direct function grants cause a stop, and the
  postcondition checks that role-specific default privileges did not leave a
  non-owner grantee after revocation.

## Preconditions and review

The SQL fails closed unless it finds the expected UUID primary key and Auth
foreign key, enabled profile RLS, and a trusted insert-capable owner for the
`SECURITY DEFINER` function itself. It does not rely on the migration session
being trusted: `CREATE OR REPLACE FUNCTION` keeps an existing function's
owner. It also requires either no custom Auth trigger or the exact reviewed legacy
`on_auth_user_created` mapping. Any other custom Auth trigger use or trigger
definition requires separate review. The proposal replaces the unsafe legacy
function body rather than restoring it verbatim.

The proposed SQL should be reviewed in the Lovable-managed workflow before
any hosted use. Existing `drizzle/` and generated schema files are not edited
by this repository change. There is no existing-user backfill in this
proposal. If missing profiles are found in staging, prepare a separately
reviewed, identity-preserving backfill with explicit row counts and a dry-run
report.

## Disposable acceptance

The repository integration harness applies the proposal twice in a temporary
PostgreSQL 17 instance and checks preservation of an existing profile,
Auth-UUID mapping across multiple identities, metadata fallback and length,
duplicate prevention, no implicit role grant, rejection of an untrusted
pre-existing `SECURITY DEFINER` owner, RLS, cross-user denial, and direct
trigger-function execution denial. These tests do not prove Supabase Auth
service behavior or hosted migration acceptance.
