-- Read-only aggregate acceptance for managed proposal 015.
-- Run in a BEGIN READ ONLY transaction and end with ROLLBACK.
-- This query never emits Auth IDs, email addresses, profile fields, or secrets.
WITH profile_object AS (
  SELECT
    to_regclass('public.profiles') AS profiles_oid,
    to_regclass('auth.users') AS users_oid,
    to_regclass('auth.identities') AS identities_oid,
    to_regprocedure('public.handle_new_user()') AS function_oid
),
profile_attributes AS (
  SELECT
    (SELECT a.attnum FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = o.profiles_oid AND a.attname = 'id'
        AND a.atttypid = 'pg_catalog.uuid'::regtype AND a.attnotnull
        AND NOT a.attisdropped) AS profile_id_attnum,
    (SELECT a.attnum FROM pg_catalog.pg_attribute a
      WHERE a.attrelid = o.users_oid AND a.attname = 'id'
        AND a.atttypid = 'pg_catalog.uuid'::regtype AND a.attnotnull
        AND NOT a.attisdropped) AS auth_id_attnum
  FROM profile_object o
),
function_state AS (
  SELECT
    f.oid,
    coalesce(f.prosecdef, false) AS security_definer,
    coalesce(f.proconfig @> ARRAY['search_path=""']::text[], false) AS empty_search_path,
    position('insert into public.profiles (id, display_name)' IN
      lower(coalesce(f.prosrc, ''))) > 0
      AND position('on conflict (id) do nothing' IN lower(coalesce(f.prosrc, ''))) > 0
      AND position('user_roles' IN lower(coalesce(f.prosrc, ''))) = 0 AS minimal_safe_body,
    coalesce(has_function_privilege('anon', f.oid, 'EXECUTE'), true) AS anon_can_execute,
    coalesce(has_function_privilege('authenticated', f.oid, 'EXECUTE'), true)
      AS authenticated_can_execute,
    (SELECT count(*)::integer
      FROM pg_catalog.aclexplode(coalesce(f.proacl,
        pg_catalog.acldefault('f', f.proowner))) acl
      WHERE acl.grantee <> 0 AND acl.grantee <> f.proowner)
      AS unexpected_direct_grant_count,
    (SELECT count(*)::integer
      FROM pg_catalog.aclexplode(coalesce(f.proacl,
        pg_catalog.acldefault('f', f.proowner))) acl
      WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE')
      AS public_execute_grant_count,
    coalesce(
      has_table_privilege(f.proowner, o.profiles_oid, 'INSERT')
      AND (
        owner_role.rolsuper OR owner_role.rolbypassrls
        OR (f.proowner = profile_relation.relowner
          AND NOT profile_relation.relforcerowsecurity)
      ), false) AS trusted_owner_can_insert
  FROM profile_object o
  LEFT JOIN pg_catalog.pg_proc f ON f.oid = o.function_oid
  LEFT JOIN pg_catalog.pg_roles owner_role ON owner_role.oid = f.proowner
  LEFT JOIN pg_catalog.pg_class profile_relation ON profile_relation.oid = o.profiles_oid
),
trigger_state AS (
  SELECT
    count(*) FILTER (WHERE NOT t.tgisinternal)::integer AS custom_auth_trigger_count,
    count(*) FILTER (
      WHERE NOT t.tgisinternal
        AND t.tgname = 'on_auth_user_created'
        AND t.tgtype = 5
        AND t.tgenabled IN ('O', 'A')
        AND t.tgfoid = o.function_oid
    )::integer AS expected_profile_trigger_count,
    (SELECT count(*)::integer FROM pg_catalog.pg_trigger other_trigger
      WHERE NOT other_trigger.tgisinternal
        AND other_trigger.tgfoid = o.function_oid
        AND other_trigger.tgrelid <> o.users_oid) AS function_reused_elsewhere_count
  FROM profile_object o
  LEFT JOIN pg_catalog.pg_trigger t ON t.tgrelid = o.users_oid
  GROUP BY o.function_oid, o.users_oid
),
data_state AS (
  SELECT
    (SELECT count(*)::integer FROM public.user_roles r
      WHERE r.role = 'owner' AND r.property_id IS NULL) AS global_owner_count,
    (SELECT count(*)::integer FROM public.user_roles r
      WHERE r.role = 'owner' AND r.property_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = r.user_id))
      AS owner_profile_missing_count,
    (SELECT count(*)::integer FROM public.profiles p
      WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.id))
      AS orphan_profile_count,
    (SELECT count(*)::integer FROM auth.identities i
      WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = i.user_id))
      AS orphan_identity_count
)
SELECT jsonb_build_object(
  'profiles_table_present', o.profiles_oid IS NOT NULL,
  'auth_users_table_present', o.users_oid IS NOT NULL,
  'auth_identities_table_present', o.identities_oid IS NOT NULL,
  'profile_auth_uuid_primary_key', EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint c
    WHERE c.conrelid = o.profiles_oid AND c.contype = 'p'
      AND c.conkey = ARRAY[a.profile_id_attnum]::smallint[]
  ),
  'profile_auth_uuid_foreign_key', EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint c
    WHERE c.conrelid = o.profiles_oid AND c.confrelid = o.users_oid
      AND c.contype = 'f'
      AND c.conkey = ARRAY[a.profile_id_attnum]::smallint[]
      AND c.confkey = ARRAY[a.auth_id_attnum]::smallint[]
  ),
  'profile_rls_enabled', coalesce(profile_relation.relrowsecurity, false),
  'custom_auth_trigger_count', t.custom_auth_trigger_count,
  'expected_profile_trigger_count', t.expected_profile_trigger_count,
  'profile_function_reused_elsewhere_count', t.function_reused_elsewhere_count,
  'trigger_function_present', f.oid IS NOT NULL,
  'trigger_function_security_definer', f.security_definer,
  'trigger_function_empty_search_path', f.empty_search_path,
  'trigger_function_minimal_safe_body', f.minimal_safe_body,
  'trusted_trigger_owner_can_insert', f.trusted_owner_can_insert,
  'anon_can_execute_trigger_function', f.anon_can_execute,
  'authenticated_can_execute_trigger_function', f.authenticated_can_execute,
  'unexpected_direct_function_grant_count', f.unexpected_direct_grant_count,
  'public_execute_grant_count', f.public_execute_grant_count,
  'global_owner_count', d.global_owner_count,
  'owner_profile_missing_count', d.owner_profile_missing_count,
  'orphan_profile_count', d.orphan_profile_count,
  'orphan_identity_count', d.orphan_identity_count,
  'profile_provisioning_postflight_pass',
    o.profiles_oid IS NOT NULL AND o.users_oid IS NOT NULL AND o.identities_oid IS NOT NULL
    AND a.profile_id_attnum IS NOT NULL AND a.auth_id_attnum IS NOT NULL
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c
      WHERE c.conrelid = o.profiles_oid AND c.contype = 'p'
        AND c.conkey = ARRAY[a.profile_id_attnum]::smallint[])
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c
      WHERE c.conrelid = o.profiles_oid AND c.confrelid = o.users_oid
        AND c.contype = 'f'
        AND c.conkey = ARRAY[a.profile_id_attnum]::smallint[]
        AND c.confkey = ARRAY[a.auth_id_attnum]::smallint[])
    AND coalesce(profile_relation.relrowsecurity, false)
    AND t.custom_auth_trigger_count = 1 AND t.expected_profile_trigger_count = 1
    AND t.function_reused_elsewhere_count = 0
    AND f.oid IS NOT NULL AND f.security_definer AND f.empty_search_path
    AND f.minimal_safe_body AND f.trusted_owner_can_insert
    AND NOT f.anon_can_execute AND NOT f.authenticated_can_execute
    AND f.unexpected_direct_grant_count = 0 AND f.public_execute_grant_count = 0
    AND d.global_owner_count = 1 AND d.owner_profile_missing_count = 0
    AND d.orphan_profile_count = 0 AND d.orphan_identity_count = 0
) AS profile_provisioning_postflight
FROM profile_object o
CROSS JOIN profile_attributes a
CROSS JOIN function_state f
CROSS JOIN trigger_state t
CROSS JOIN data_state d
LEFT JOIN pg_catalog.pg_class profile_relation ON profile_relation.oid = o.profiles_oid;
