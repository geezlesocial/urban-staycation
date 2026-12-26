-- Read-only catalog inventory for the administrator access gate.
-- Confirm the Supabase project reference in the dashboard before running.
-- This query reads schema metadata only. It does not inspect or change app rows.
-- It is an inventory aid, not a substitute for authenticated denial tests.

BEGIN TRANSACTION READ ONLY;

SELECT current_setting('server_version') AS postgres_version,
       current_database() AS database_name,
       current_user AS executing_role,
       statement_timestamp() AS inspected_at;

-- RLS and forced-RLS state for role, staff, booking, finance, conversation,
-- and content records used by the staff workspace.
SELECT n.nspname AS schema_name,
       c.relname AS relation_name,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND c.relname = ANY (ARRAY[
    'user_roles', 'staff_assignments', 'properties', 'units', 'bookings',
    'booking_units', 'unit_allocations', 'booking_events', 'payments',
    'payment_events', 'conversations', 'messages', 'reviews', 'promotions'
  ])
ORDER BY c.relname;

-- Exact policies for the same sensitive relations. Review permissive policies
-- together because permissive policies combine with OR semantics.
SELECT schemaname AS schema_name,
       tablename AS relation_name,
       policyname AS policy_name,
       permissive,
       roles,
       cmd AS command,
       qual AS using_expression,
       with_check AS check_expression
FROM pg_policies
WHERE (schemaname = 'public' AND tablename = ANY (ARRAY[
    'user_roles', 'staff_assignments', 'properties', 'units', 'bookings',
    'booking_units', 'unit_allocations', 'booking_events', 'payments',
    'payment_events', 'conversations', 'messages', 'reviews', 'promotions'
  ]))
   OR schemaname = 'realtime'
ORDER BY schemaname, tablename, policyname;

-- Effective API-role table privileges, including inherited and PUBLIC grants.
-- No records are read by this query.
SELECT r.rolname AS api_role,
       c.relname AS relation_name,
       CASE WHEN c.oid IS NULL THEN NULL
            ELSE has_table_privilege(r.rolname, c.oid, 'SELECT') END AS can_select,
       CASE WHEN c.oid IS NULL THEN NULL
            ELSE has_table_privilege(r.rolname, c.oid, 'INSERT') END AS can_insert,
       CASE WHEN c.oid IS NULL THEN NULL
            ELSE has_table_privilege(r.rolname, c.oid, 'UPDATE') END AS can_update,
       CASE WHEN c.oid IS NULL THEN NULL
            ELSE has_table_privilege(r.rolname, c.oid, 'DELETE') END AS can_delete
FROM pg_roles AS r
CROSS JOIN (VALUES
  ('user_roles'), ('staff_assignments'), ('properties'), ('units'),
  ('bookings'), ('booking_units'), ('unit_allocations'), ('booking_events'),
  ('payments'), ('payment_events'), ('conversations'), ('messages'),
  ('reviews'), ('promotions')
) AS wanted(relation_name)
LEFT JOIN pg_class AS c
  ON c.relnamespace = 'public'::regnamespace
 AND c.relname = wanted.relation_name
WHERE r.rolname IN ('anon', 'authenticated')
ORDER BY r.rolname, wanted.relation_name;

-- Function bodies and execution settings for the role checks used by the app.
-- Compare these to the reviewed managed authorization contract.
SELECT n.nspname AS schema_name,
       p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       p.prosecdef AS security_definer,
       p.proconfig AS function_settings,
       p.proacl AS function_acl,
       pg_get_functiondef(p.oid) AS definition
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'is_staff', 'has_role', 'access_verified_staff_identity',
    'access_global_manager'
  )
ORDER BY p.proname, identity_arguments;

COMMIT;
