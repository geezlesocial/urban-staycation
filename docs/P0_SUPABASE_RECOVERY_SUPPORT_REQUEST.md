# Draft Supabase support request: safe cross-project recovery

**Not submitted.** This draft contains no credentials, user records, MFA
secrets, Vault plaintext, or encryption keys. The operator should review the
project references and submit it from the project owner's Supabase support
channel. Do not attach database dumps or private manifests unless Supabase
requests them through an approved secure upload channel.

## Subject

Supported Auth and application-data recovery into an already schema-restored
isolated project without disabling security triggers or transferring project
encryption keys

## Request

We need written guidance for a recovery rehearsal between two projects in
`eu-central-1`:

- Protected source: My Urban Staycation Staging, project reference
  `rxxghbklppwbvnirzfzr`.
- Isolated recovery target: My Urban Staycation Recovery Rehearsal, project
  reference `nbgyzgjkkuvhulwrxiap`.
- Both projects reported PostgreSQL 17.12. The target is a Free-plan recovery
  project with the application schema already restored and accepted. It is
  isolated, and no application binding is attached to it.

Please identify an officially supported method and its limitations for these
requirements. We are not asking Support to perform a restore or change either
project as part of this question.

1. Preserve original `auth.users` UUIDs and `auth.identities.user_id` mappings,
   provider-subject uniqueness, confirmation state, and account relationships
   while importing into the target's existing Supabase Auth service. Which
   rows/fields are portable, and which must be recreated or reauthenticated
   through supported Auth APIs?
2. Restore application records in foreign-key order after the supported Auth
   operation, preserving owner-role UUID relationships and historical audit
   identifiers, actors and timestamps. Can this be done with required
   provider/application triggers enabled throughout, without setting
   `session_replication_role = replica` or otherwise bypassing security
   triggers?
3. The source inventory reported one MFA factor. Can its encrypted factor
   state be recovered safely in a different project without copying the
   source project root encryption key? If not, what supported owner identity
   recovery and factor re-enrollment process should be followed to establish a
   fresh verified AAL2 session? We will not transfer or disclose MFA secrets.
4. The source database contains Vault-managed encrypted secrets. We will not
   transfer the source project's root key. Is there a supported way to
   re-encrypt selected secrets under the target key without exporting
   plaintext into ordinary files or chat? If not, please confirm that the
   supported process is to re-enter credentials into the target's approved
   secret-management surface and revalidate the dependent integrations.
5. Storage inventory was reported as zero buckets and zero objects. Please
   confirm what metadata/object checks are needed to establish that no Storage
   object bytes require transfer. Realtime publication membership and
   `ensure_rls` behavior are separately inventoried; please confirm the
   provider-supported way to validate publication and RLS behavior without
   replacing managed objects.
6. Please identify required permissions, service-version compatibility checks,
   transaction boundaries, migration-history handling, rollback limitations,
   and whether Supabase Support recommends a new isolated project instead of
   merging into this schema-restored target.

Our security requirements are to preserve managed Auth schemas, provider
triggers and roles; keep RLS active; avoid blanket globals replay; avoid
synthetic or replacement owner creation; keep application binding unchanged;
and retain MFA/AAL2 and provider integration gates. We will not perform a
hosted mutation until a target-specific plan is reviewed and separately
approved.

Please point us to the current official procedure or provide a support case
response that states which requirements cannot be met by supported tooling.

## Operator review before submission

- Confirm the project references and region are still correct in the
  dashboard.
- Confirm no customer records or secrets are added to this message.
- Submit only through the authenticated owner support channel.
- Save the response in the encrypted recovery workspace; redact identifiers
  before recording a summary in the repository.
