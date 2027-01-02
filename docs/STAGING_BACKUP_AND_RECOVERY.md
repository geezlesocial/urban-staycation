# Staging backup and recovery procedure

**Scope:** operator-designated Supabase Free staging project
`rxxghbklppwbvnirzfzr`. This is a preparation document. No hosted connection,
export, Storage download, or restore has been performed.

## Readiness assessment

| Item | Finding | Effect |
| --- | --- | --- |
| Supabase plan | Operator identified the project as Free | Supabase Free does not provide automatic daily backups; a manual export and off-site custody are required. |
| Supabase CLI | Not found on the current PowerShell `PATH` | No CLI export was attempted and none was installed. |
| PostgreSQL utilities | `pg_dump`, `pg_restore`, and `psql` 17.6 are installed under `C:\Program Files\PostgreSQL\17\bin` | A native PostgreSQL logical dump is possible after an approved authenticated connection and server-version compatibility check. |
| Docker | Docker Desktop executable is installed; daemon readiness was not verified | The CLI dump route would require a functioning Docker engine, but the native PostgreSQL tools do not require it. |
| External E: drive | FAT32, about 10.78 GiB free | Do not use as the only full-backup target: FAT32 has a 4 GiB per-file limit. Encryption status could not be read because the BitLocker query was denied without elevation. |
| Encrypted destination | No approved destination path or custody owner is recorded | **Backup blocked.** Do not write customer/Auth data to an unverified or unencrypted location. |
| Database connection | No password or connection string was received or used | **Authenticated export blocked** until the operator approves the method and configures the credential privately. |
| Hosted restore rehearsal | None | No restore success is claimed. |

Supabase documents no automatic Free-plan backups and recommends manual exports
with off-site backups. Its CLI `db dump` wrapper excludes managed schemas such
as `auth`, `storage`, and extension schemas; a default dump also excludes data
and custom roles. Therefore, the CLI default alone does not satisfy this
procedure's full-scope requirement. A native `pg_dump` archive must be checked
to confirm that the authorized database role can export the needed schemas.
If it cannot, stop and obtain a provider-supported full backup method; do not
silently omit Auth, Storage metadata, or migration history.

References: [Free-plan backup FAQ](https://supabase.com/kb/faqs/platform/free-plan-backups),
[Supabase database backups](https://supabase.com/docs/guides/platform/backups),
[CLI `db dump` behavior](https://supabase.com/docs/reference/cli/supabase-config).

## Required approval and custody

Before export, the project owner must record all of the following in a private
operator record:

1. The exact project reference `rxxghbklppwbvnirzfzr` and the approved export
   window.
2. An absolute backup directory on an existing encrypted volume **outside**
   the Git repository. Confirm the volume's encryption state and available
   space. Do not use the FAT32 E: drive for an archive that could exceed 4 GiB.
3. The named backup custodian and who may read, copy, or destroy the backup.
4. Permission for one read-only authenticated database export and, if Storage
   objects exist, a separate read-only object download.
5. The isolated restore target and its custodian. It must be a new local
   database or another explicitly approved isolated environment, never the
   existing staging project.

Do not paste database passwords, service-role keys, connection strings,
customer records, MFA secrets, or object URLs into chat, Git, command history,
screenshots, or CI. If using native PostgreSQL utilities, the operator should
put the database password in a private PostgreSQL password file through a
local credential manager/editor and provide only the file path and nonsecret
connection coordinates. Keep the password out of command arguments. The
database export may contain Auth records and MFA factor material; treat the
archive as highly restricted identity/security data even when the password is
never displayed.

## Export procedure after approval

### 1. Verify target and connection mode

In Supabase Dashboard, open **My Urban Staycation Staging**, verify project
reference `rxxghbklppwbvnirzfzr`, and use **Connect** to select the database
connection. Supabase's direct database route is IPv6 unless the project has
the IPv4 add-on; for an IPv4-only network, use **Session pooler**. Use the
session pooler on its session port for `pg_dump`/`psql`; do not use transaction
pooling for a long-running export. Read only the nonsecret host, port, database,
and username needed to configure the local command. Confirm the server's
PostgreSQL major version is compatible with the installed `pg_dump` 17.6.

Reference: [Connect to Supabase Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres)
and [CLI workflow connection guidance](https://supabase.com/docs/guides/local-development/cli-workflows).

### 2. Create a full logical database archive

After the operator provides the approved encrypted destination and has
configured the password file locally, use the native 17.6 `pg_dump` utility
with the approved host/port/user/database coordinates and `--format=custom`.
Write directly to the encrypted destination; do not create a plaintext
intermediate copy. Do not add `--schema=public`, `--data-only`, `--no-acl`, or
`--no-owner` to the full archive. Do not use the CLI wrapper as the only export
because its managed-schema exclusions omit required state.

If the export reports permission errors or omits any required schema, stop.
Do not elevate a database role or change grants to force a dump. Record only a
redacted error code/message and ask the project owner/provider for an approved
full-scope method.

### 3. Verify database coverage without printing records

Use `pg_restore --list` to write the archive's table-of-contents to a private
file in the encrypted destination. Confirm it includes:

- Application schemas, tables and rows, including current owner-role and role
  audit data.
- `auth.users`, `auth.identities`, and the Auth metadata needed for account
  recovery. If MFA factor rows are present, keep them only inside the
  restricted encrypted archive; never print or export their secret fields to
  a report.
- Database functions, triggers, constraints, indexes, grants/ACLs, RLS flags
  and policies.
- The migration history tables actually present in this project, including
  Supabase and application migration history where accessible.
- `storage.buckets` and `storage.objects` metadata, if the Storage schema is
  accessible to the approved read-only dump role.

Do not inspect or publish row contents. Record table/schema presence and
aggregate counts only in the restricted manifest. A missing protected schema
is a failed full backup, not an accepted limitation.

`pg_dump` archives one database; it does not safely recreate Supabase's
provider-managed cluster roles or project-level Auth, OAuth, SMTP, API, or
Storage configuration. Preserve the applicable nonsecret settings inventory
separately and keep secret values in the owner's vault. Retain application
role rows and ACLs in the database archive; do not export or replay provider
role password hashes.

### 4. Export Storage object contents separately

Database backups include Storage metadata but not the object bytes. First
record whether buckets and objects exist using aggregate metadata only. If
objects exist, download them with the Dashboard or an already-approved
Supabase Storage CLI/S3-compatible method directly into the encrypted backup
destination. Do not enable S3 access or create new Storage credentials as part
of this procedure. Produce a private manifest of bucket-relative object keys,
byte lengths, and SHA-256 digests; do not publish object URLs or names. Verify
the downloaded object count/bytes against the metadata inventory.

Reference: [Supabase Storage object downloads and metadata](https://supabase.com/docs/guides/storage/management/download-objects).

### 5. Seal the backup record

Assign a nonidentifying backup ID. Record UTC start/end time, exact project
reference, tool versions, encrypted destination identifier, archive/object
counts and bytes, SHA-256 for every artifact, and redacted export results.
Restrict the manifest to the backup custodian. Verify each hash after writing
and after copying to any second approved encrypted location. Do not commit any
backup artifact or manifest to Git.

## Restore rehearsal and recovery

Do not restore to, reset, overwrite, or run destructive restore flags against
the staging project. A restore rehearsal is allowed only after approval of a
new isolated local database/environment and the private archive.

1. Verify archive and object hashes before restore. Keep the original archive
unchanged.
2. Create a **new, uniquely named empty local database** using a compatible
PostgreSQL/Supabase environment. Confirm its host and database name are local
and isolated before any restore command.
3. Run `pg_restore --list` and review the schema coverage. Restore into that
new empty database without `--clean`, `--create`, or any command that can
target a preexisting database. If Supabase-managed Auth/Storage objects cannot
be restored cleanly in the isolated environment, stop and record that limit;
do not improvise against staging.
4. Restore Storage objects only into an isolated local bucket/environment.
Compare object counts and SHA-256 digests with the manifest.
5. Verify schema/table/function/trigger/grant/RLS/policy/migration presence.
Compare aggregate Auth user, owner-role, and audit-row counts with the
private backup manifest. Validate the owner recovery path without printing
identity data or exposing MFA material.
6. Record the isolated target, UTC rehearsal time, tool versions, redacted
results, errors, and limitations. A successful archive-list command is not a
restore test. Do not claim recovery readiness until database and required
object restoration have both been rehearsed.

Supabase Free does not provide point-in-time recovery. A logical export is a
snapshot only; changes made after its timestamp are not recoverable from it.
Supabase project configuration, email delivery, OAuth secrets, deployment
secrets, and actual Storage objects require their own owner-controlled backup
or reconfiguration steps.

## Current decision

### 2027-01-02 evidence update

The operator reports that the approved staging logical archive already exists
on encrypted R: as
`urban-staycation-staging-exit-verified-20261226T131743Z.dump`, SHA-256
`E452D2A46171B883795A707E7E136074E33F2490C6249DD64F1BC2784483916A`.
This supersedes the older statement that no export had been taken. The archive
and its private manifest were not mounted or inspected during this update, and
no restore rehearsal has passed. The separately backed up Codespace volumes
are a different artifact set and are not a substitute for the staging archive.
The owner also reports matching aggregate source/target table names and RLS
counts, with staging Auth/application ownership counts present and the recovery
project empty; raw query exports and checksums were not supplied here. See the
[consolidated P0 checkpoint](G4_P0_SECURITY_RECOVERY_CHECKPOINT.md).

| Capability | Status |
| --- | --- |
| Tool and drive assessment | **COMPLETED AND VERIFIED locally**: PostgreSQL 17.6 utilities found; Supabase CLI absent from PATH; E: is FAT32 with 10.78 GiB free. |
| Encrypted backup location and custody | **Operator reports encrypted R: custody and an independent encrypted Codespace backup copy; private manifests not independently inspected in this update** |
| Staging logical database export | **Operator-reported artifact and checksum recorded above; not independently opened or re-exported** |
| Database export coverage | **NOT independently verified in this update; source aggregate counts do not prove archive contents** |
| Storage object export | **Operator reports zero buckets/objects in both projects; no object bytes are reported or expected, but reconfirm before any recovery** |
| Restore rehearsal | **NOT PERFORMED; requires a newly named isolated target and separate approval** |
| Recovery readiness for hosted SQL | **NO-GO** |
