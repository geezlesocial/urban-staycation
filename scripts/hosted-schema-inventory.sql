-- Read-only structural inventory for a Supabase staging project.
-- Confirm Project Settings > General project reference and region BEFORE running.
-- This file reads catalog/configuration metadata only; it does not read application rows.
-- Treat the output as internal infrastructure metadata and redact names before sharing.

BEGIN;
SET TRANSACTION READ ONLY;

SELECT current_setting('server_version') AS postgres_version,
       current_database() AS database_name,
       current_user AS executing_role,
       statement_timestamp() AS inspected_at;

SELECT extname AS extension_name, extversion AS extension_version
FROM pg_extension
ORDER BY extname;

SELECT nspname AS schema_name, pg_get_userbyid(nspowner) AS owner
FROM pg_namespace
WHERE nspname <> 'information_schema'
  AND nspname NOT LIKE 'pg_%'
ORDER BY nspname;

SELECT n.nspname AS schema_name,
       c.relname AS relation_name,
       c.relkind AS relation_kind,
       pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname <> 'information_schema'
  AND n.nspname NOT LIKE 'pg_%'
  AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
ORDER BY n.nspname, c.relname;

SELECT table_schema AS schema_name,
       table_name,
       ordinal_position,
       column_name,
       data_type,
       udt_name,
       is_nullable,
       CASE WHEN column_default IS NULL THEN NULL ELSE md5(column_default) END AS column_default_md5
FROM information_schema.columns
WHERE table_schema <> 'information_schema'
  AND table_schema NOT LIKE 'pg_%'
ORDER BY table_schema, table_name, ordinal_position;

SELECT n.nspname AS schema_name,
       c.relname AS relation_name,
       con.conname AS constraint_name,
       con.contype AS constraint_type,
       pg_get_constraintdef(con.oid, true) AS definition
FROM pg_constraint AS con
JOIN pg_class AS c ON c.oid = con.conrelid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname <> 'information_schema'
  AND n.nspname NOT LIKE 'pg_%'
ORDER BY n.nspname, c.relname, con.conname;

SELECT schemaname AS schema_name,
       tablename AS relation_name,
       indexname AS index_name,
       indexdef AS definition
FROM pg_indexes
WHERE schemaname <> 'information_schema'
  AND schemaname NOT LIKE 'pg_%'
ORDER BY schemaname, tablename, indexname;

SELECT schemaname AS schema_name,
       viewname AS view_name,
       md5(definition) AS definition_md5
FROM pg_views
WHERE schemaname <> 'information_schema'
  AND schemaname NOT LIKE 'pg_%'
ORDER BY schemaname, viewname;

SELECT schemaname AS schema_name,
       matviewname AS materialized_view_name,
       ispopulated,
       md5(definition) AS definition_md5
FROM pg_matviews
WHERE schemaname <> 'information_schema'
  AND schemaname NOT LIKE 'pg_%'
ORDER BY schemaname, matviewname;

SELECT n.nspname AS schema_name,
       p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       pg_get_function_result(p.oid) AS result_type,
       pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef AS security_definer,
       p.provolatile AS volatility,
       p.proconfig AS function_settings_search_path,
       p.proacl AS function_acl,
       md5(pg_get_functiondef(p.oid)) AS definition_md5
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname <> 'information_schema'
  AND n.nspname NOT LIKE 'pg_%'
  AND p.prokind IN ('f', 'p', 'w')
ORDER BY n.nspname, p.proname, identity_arguments;

SELECT n.nspname AS schema_name,
       c.relname AS relation_name,
       t.tgname AS trigger_name,
       pg_get_userbyid(c.relowner) AS relation_owner,
       t.tgenabled AS enabled_state,
       t.tgisinternal AS internal_trigger,
       md5(pg_get_triggerdef(t.oid, true)) AS definition_md5
FROM pg_trigger AS t
JOIN pg_class AS c ON c.oid = t.tgrelid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname <> 'information_schema'
  AND n.nspname NOT LIKE 'pg_%'
ORDER BY n.nspname, c.relname, t.tgname;

SELECT schemaname AS schema_name,
       tablename AS relation_name,
       policyname AS policy_name,
       permissive,
       roles,
       cmd AS command,
       qual AS using_expression,
       with_check AS check_expression
FROM pg_policies
ORDER BY schemaname, tablename, policyname;

SELECT grantee,
       table_schema AS schema_name,
       table_name AS relation_name,
       privilege_type,
       is_grantable,
       grantor
FROM information_schema.role_table_grants
WHERE table_schema <> 'information_schema'
  AND table_schema NOT LIKE 'pg_%'
ORDER BY grantee, table_schema, table_name, privilege_type;

-- Effective table privileges (including PUBLIC and inherited role grants) for
-- browser API roles. This makes dangerous capabilities visible even when they
-- do not appear as a direct grant to anon/authenticated in role_table_grants.
SELECT r.rolname AS api_role,
       n.nspname AS schema_name,
       c.relname AS relation_name,
       c.relkind AS relation_kind,
       array_remove(ARRAY[
         CASE WHEN has_table_privilege(r.rolname, c.oid, 'SELECT') THEN 'SELECT' END,
         CASE WHEN has_table_privilege(r.rolname, c.oid, 'INSERT') THEN 'INSERT' END,
         CASE WHEN has_table_privilege(r.rolname, c.oid, 'UPDATE') THEN 'UPDATE' END,
         CASE WHEN has_table_privilege(r.rolname, c.oid, 'DELETE') THEN 'DELETE' END,
         CASE WHEN has_table_privilege(r.rolname, c.oid, 'TRUNCATE') THEN 'TRUNCATE' END,
         CASE WHEN has_table_privilege(r.rolname, c.oid, 'REFERENCES') THEN 'REFERENCES' END,
         CASE WHEN has_table_privilege(r.rolname, c.oid, 'TRIGGER') THEN 'TRIGGER' END
       ], NULL) AS effective_privileges
FROM pg_roles AS r
CROSS JOIN pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE r.rolname IN ('anon', 'authenticated')
  AND n.nspname NOT IN ('information_schema')
  AND n.nspname NOT LIKE 'pg_%'
  AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
ORDER BY r.rolname, n.nspname, c.relname;

-- MAINTAIN is a PostgreSQL 17 privilege. Check it only when the server version
-- supports it so this inventory remains executable on older hosted versions.
DO $maintain_privilege$
DECLARE
  relation_record record;
  role_name text;
BEGIN
  IF current_setting('server_version_num')::integer >= 170000 THEN
    FOR relation_record IN
      SELECT n.nspname, c.relname, c.oid
      FROM pg_class AS c
      JOIN pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname NOT LIKE 'pg_%'
        AND n.nspname <> 'information_schema'
        AND c.relkind IN ('r', 'p', 'm')
      ORDER BY n.nspname, c.relname
    LOOP
      FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name)
           AND has_table_privilege(role_name, relation_record.oid, 'MAINTAIN') THEN
          RAISE NOTICE 'effective MAINTAIN privilege: role=% schema=% relation=%',
            role_name, relation_record.nspname, relation_record.relname;
        END IF;
      END LOOP;
    END LOOP;
  ELSE
    RAISE NOTICE 'MAINTAIN privilege is not supported by this PostgreSQL version';
  END IF;
END
$maintain_privilege$;

-- CREATE on exposed schemas is independent of table grants and should normally
-- be absent for browser roles. USAGE is reported as context, not a finding.
SELECT r.rolname AS api_role,
       n.nspname AS schema_name,
       has_schema_privilege(r.rolname, n.oid, 'USAGE') AS effective_usage,
       has_schema_privilege(r.rolname, n.oid, 'CREATE') AS effective_create
FROM pg_roles AS r
CROSS JOIN pg_namespace AS n
WHERE r.rolname IN ('anon', 'authenticated')
  AND n.nspname NOT LIKE 'pg_%'
  AND n.nspname <> 'information_schema'
ORDER BY r.rolname, n.nspname;

-- Effective function EXECUTE access is also inherited/PUBLIC-aware. Review
-- privileged SECURITY DEFINER functions separately before changing any ACL.
SELECT r.rolname AS api_role,
       n.nspname AS schema_name,
       p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       p.prosecdef AS security_definer,
       p.proconfig AS function_settings_search_path
FROM pg_roles AS r
CROSS JOIN pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE r.rolname IN ('anon', 'authenticated')
  AND n.nspname NOT LIKE 'pg_%'
  AND n.nspname <> 'information_schema'
  AND p.prokind IN ('f', 'p', 'w')
  AND has_function_privilege(r.rolname, p.oid, 'EXECUTE')
ORDER BY r.rolname, n.nspname, p.proname, identity_arguments;

SELECT grantee,
       specific_schema AS schema_name,
       routine_name,
       specific_name,
       privilege_type,
       is_grantable,
       grantor
FROM information_schema.routine_privileges
WHERE specific_schema <> 'information_schema'
  AND specific_schema NOT LIKE 'pg_%'
ORDER BY grantee, specific_schema, routine_name, privilege_type;

SELECT n.nspname AS schema_name,
       r.rolname AS owner,
       d.defaclobjtype AS object_type,
       d.defaclacl AS default_acl
FROM pg_default_acl AS d
JOIN pg_roles AS r ON r.oid = d.defaclrole
LEFT JOIN pg_namespace AS n ON n.oid = d.defaclnamespace
ORDER BY n.nspname, r.rolname, d.defaclobjtype;

SELECT pubname AS publication_name,
       puballtables AS all_tables,
       pubinsert AS publishes_inserts,
       pubupdate AS publishes_updates,
       pubdelete AS publishes_deletes,
       pubtruncate AS publishes_truncates
FROM pg_publication
ORDER BY pubname;

SELECT pubname AS publication_name,
       schemaname AS schema_name,
       tablename AS relation_name
FROM pg_publication_tables
ORDER BY pubname, schemaname, tablename;

SELECT to_regclass('storage.buckets') AS storage_bucket_catalog,
       to_regclass('supabase_migrations.schema_migrations') AS supabase_migration_catalog,
       to_regclass('drizzle.__drizzle_migrations') AS drizzle_migration_catalog;

-- Emit only migration identifiers and timestamps, never SQL statements or app rows.
DO $migrations$
DECLARE
  migration_row jsonb;
  migration_catalog regclass;
BEGIN
  migration_catalog := to_regclass('supabase_migrations.schema_migrations');
  IF migration_catalog IS NOT NULL
     AND has_table_privilege(current_user, migration_catalog, 'SELECT') THEN
    FOR migration_row IN EXECUTE format(
      'SELECT to_jsonb(m) FROM %s AS m ORDER BY 1',
      migration_catalog
    ) LOOP
      RAISE NOTICE 'supabase migration version=% name=% inserted_at=%',
        migration_row ->> 'version',
        migration_row ->> 'name',
        migration_row ->> 'inserted_at';
    END LOOP;
  ELSIF migration_catalog IS NULL THEN
    RAISE NOTICE 'Supabase migration history catalog is not installed or visible';
  ELSE
    RAISE NOTICE 'Supabase migration history exists but is not readable by the current role';
  END IF;

  migration_catalog := to_regclass('drizzle.__drizzle_migrations');
  IF migration_catalog IS NOT NULL
     AND has_table_privilege(current_user, migration_catalog, 'SELECT') THEN
    FOR migration_row IN EXECUTE format(
      'SELECT to_jsonb(m) FROM %s AS m ORDER BY 1',
      migration_catalog
    ) LOOP
      RAISE NOTICE 'drizzle migration id=% hash=% created_at=%',
        migration_row ->> 'id',
        migration_row ->> 'hash',
        migration_row ->> 'created_at';
    END LOOP;
  ELSIF migration_catalog IS NULL THEN
    RAISE NOTICE 'Drizzle migration history catalog is not installed or visible';
  ELSE
    RAISE NOTICE 'Drizzle migration history exists but is not readable by the current role';
  END IF;
END
$migrations$;

-- Bucket settings only; no object names, paths, or customer files are read.
DO $inventory$
DECLARE
  bucket_record record;
BEGIN
  IF to_regclass('storage.buckets') IS NULL THEN
    RAISE NOTICE 'storage.buckets is not installed or visible';
  ELSIF NOT has_table_privilege(current_user, 'storage.buckets', 'SELECT') THEN
    RAISE NOTICE 'storage.buckets exists but is not readable by the current role';
  ELSE
    FOR bucket_record IN EXECUTE
      'SELECT id, name, public, file_size_limit, allowed_mime_types FROM storage.buckets ORDER BY id'
    LOOP
      RAISE NOTICE 'storage bucket id=% name=% public=% file_size_limit=% allowed_mime_types=%',
        bucket_record.id,
        bucket_record.name,
        bucket_record.public,
        bucket_record.file_size_limit,
        bucket_record.allowed_mime_types;
    END LOOP;
  END IF;
END
$inventory$;

-- Auth provider, confirmation, MFA and email settings are control-plane settings;
-- verify them in the Supabase dashboard without exporting auth.users or secrets.
COMMIT;
