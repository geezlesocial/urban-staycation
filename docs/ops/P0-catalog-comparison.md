# P0 source-pinned catalog comparison

The P0 comparison uses the canonical staging archive's schema-only extraction as
the source reference and the reviewed V8 synthetic schema candidate as the
approved recovery definition. The comparison runs locally and prints object
identifiers plus SHA-256 fingerprints for differences; it never prints SQL
function bodies.

```text
node scripts/p0-dump-catalog-compare.mjs <source-schema.sql> <v8-candidate.sql> <target-public-schema.sql>
```

The pinned source inventory is 239 public definitions, 233 per-object ACL
sections, six default-ACL sections, and one Realtime publication member. The
V8 candidate contains 236 matching public definitions. The three intentional
source-only functions are `bootstrap_first_owner(uuid, text)`,
`handle_new_user()`, and `rls_auto_enable()`.

`bootstrap_first_owner` is intentionally excluded from the V8 recovery
candidate. `handle_new_user` remains an automatic profile-provisioning gap.
`rls_auto_enable()` is target-managed: the hosted verifier requires it and
compares the associated `ensure_rls` event-trigger definition against the
encrypted pre-V8 baseline. The public dump comparison allows exactly that one
target-managed function; any missing definition, overload, or other public
object difference fails.

The comparator checks every public-schema dump section in the approved V8
candidate. The hosted SQL separately checks object ACLs, stored and built-in
default privileges, Realtime membership, Auth/event triggers, extension
membership, and effective permissions. The 188 `btree_gist` functions are
verified by exact signatures, extension membership, ownership, direct ACLs,
and effective execution privileges.

The consolidated hosted SQL uses one repeatable-read, read-only transaction
for catalog assertions. `pg_dump` uses its own consistent read-only snapshot;
the operator must confirm a schema/security freeze for the short interval
covering both connections. Neither command writes to the database.
