-- READ ONLY. Run in the SQL Editor only after confirming the exact staging project.
-- One SELECT produces one exportable result set. No application rows or secrets
-- are returned. Owner-account output is reduced to booleans and counts.
-- This inventory does not test an authenticated JWT/AAL session or prove RLS denials.

WITH
wanted_relations(schema_name, relation_name) AS (
  VALUES
    ('public','user_roles'),
    ('public','staff_assignments'), -- intentionally absent when user_roles.property_id is the assignment model
    ('public','profiles'),
    ('public','properties'),
    ('public','units'),
    ('public','bookings'),
    ('public','booking_units'),
    ('public','unit_allocations'),
    ('public','booking_events'),
    ('public','payments'),
    ('public','payment_events'),
    ('public','conversations'),
    ('public','messages'),
    ('public','reviews'),
    ('public','newsletter_subscribers'),
    ('public','site_settings'),
    ('public','role_change_audit'),
    ('public','owner_bootstrap_authorizations'),
    ('public','conversation_operations_events'),
    ('public','support_assignment_notifications'),
    ('realtime','messages')
),
wanted_functions(function_name) AS (
  VALUES
    ('access_verified_staff_identity'),
    ('access_global_manager'),
    ('access_global_desk'),
    ('access_property_manager'),
    ('access_booking'),
    ('access_thread'),
    ('access_thread_agent'),
    ('has_role'),
    ('is_staff'),
    ('mark_conversation_read'),
    ('manage_conversation'),
    ('guard_role_change'),
    ('owner_bootstrap_status'),
    ('bootstrap_first_owner'),
    ('change_global_role'),
    ('lock_support_routing_actor'),
    ('support_agent_is_eligible'),
    ('support_route_conversation'),
    ('support_set_conversation_priority'),
    ('support_manage_escalation'),
    ('support_routing_agents'),
    ('support_routing_conversations'),
    ('support_routing_metrics'),
    ('support_assignment_history'),
    ('support_conversation_routing_state'),
    ('my_support_assignment_notifications'),
    ('mark_support_assignment_notification_read')
),
relation_rows AS (
  SELECT
    'relation'::text AS section,
    w.schema_name || '.' || w.relation_name AS object_name,
    c.oid IS NOT NULL AS present,
    jsonb_build_object(
      'kind', CASE c.relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned_table'
                            WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized_view' ELSE c.relkind::text END,
      'rls_enabled', c.relrowsecurity,
      'rls_forced', c.relforcerowsecurity,
      'assignment_model_note', CASE
        WHEN w.relation_name = 'staff_assignments' AND c.oid IS NULL
          AND EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_schema='public' AND table_name='user_roles'
                        AND column_name='property_id')
        THEN 'Expected: property-scoped assignments are represented by user_roles.property_id.'
        ELSE NULL END,
      'columns', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'name', a.attname,
          'type', pg_catalog.format_type(a.atttypid,a.atttypmod),
          'not_null', a.attnotnull
        ) ORDER BY a.attnum)
        FROM pg_attribute a
        WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      ), '[]'::jsonb)
    ) AS details
  FROM wanted_relations w
  LEFT JOIN pg_namespace n ON n.nspname = w.schema_name
  LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = w.relation_name
),
policy_rows AS (
  SELECT
    'policy'::text AS section,
    p.schemaname || '.' || p.tablename || ':' || p.policyname AS object_name,
    true AS present,
    jsonb_build_object(
      'permissive', p.permissive,
      'roles', p.roles,
      'command', p.cmd,
      'using', p.qual,
      'with_check', p.with_check
    ) AS details
  FROM pg_policies p
  WHERE (p.schemaname = 'public' AND p.tablename = ANY (ARRAY[
      'user_roles','staff_assignments','profiles','properties','units','bookings',
      'booking_units','unit_allocations','booking_events','payments','payment_events',
      'conversations','messages','reviews','newsletter_subscribers','site_settings',
      'role_change_audit','owner_bootstrap_authorizations',
      'conversation_operations_events','support_assignment_notifications'
    ]))
     OR (p.schemaname = 'realtime' AND p.tablename = 'messages')
),
function_rows AS (
  SELECT
    'function'::text AS section,
    'public.' || w.function_name AS object_name,
    count(p.oid) > 0 AS present,
    COALESCE(jsonb_agg(jsonb_build_object(
      'identity_arguments', pg_get_function_identity_arguments(p.oid),
      'result', pg_get_function_result(p.oid),
      'language', l.lanname,
      'security_definer', p.prosecdef,
      'volatility', p.provolatile,
      'settings', p.proconfig,
      'acl', p.proacl,
      'execute', jsonb_build_object(
        'anon', has_function_privilege('anon',p.oid,'EXECUTE'),
        'authenticated', has_function_privilege('authenticated',p.oid,'EXECUTE'),
        'service_role', has_function_privilege('service_role',p.oid,'EXECUTE')
      ),
      'catalog_dependencies', COALESCE((
        SELECT jsonb_agg(pg_describe_object(d.refclassid,d.refobjid,d.refobjsubid)
                         ORDER BY pg_describe_object(d.refclassid,d.refobjid,d.refobjsubid))
        FROM pg_depend d
        WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid
          AND d.deptype <> 'i'
      ), '[]'::jsonb),
      'definition', pg_get_functiondef(p.oid)
    ) ORDER BY pg_get_function_identity_arguments(p.oid)) FILTER (WHERE p.oid IS NOT NULL), '[]'::jsonb)
      AS details
  FROM wanted_functions w
  LEFT JOIN pg_proc p ON p.pronamespace = 'public'::regnamespace AND p.proname = w.function_name
  LEFT JOIN pg_language l ON l.oid = p.prolang
  GROUP BY w.function_name
),
trigger_rows AS (
  SELECT
    'trigger'::text AS section,
    n.nspname || '.' || c.relname || ':' || t.tgname AS object_name,
    true AS present,
    jsonb_build_object(
      'enabled', t.tgenabled,
      'internal', t.tgisinternal,
      'definition', pg_get_triggerdef(t.oid,true),
      'function', t.tgfoid::regprocedure::text
    ) AS details
  FROM pg_trigger t
  JOIN pg_class c ON c.oid=t.tgrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE NOT t.tgisinternal AND n.nspname='public'
    AND c.relname = ANY (ARRAY[
      'user_roles','conversations','messages','conversation_operations_events',
      'support_assignment_notifications'
    ])
),
index_rows AS (
  SELECT
    'index'::text AS section,
    schemaname || '.' || tablename || ':' || indexname AS object_name,
    true AS present,
    jsonb_build_object('definition',indexdef) AS details
  FROM pg_indexes
  WHERE schemaname='public'
    AND tablename = ANY (ARRAY[
      'user_roles','profiles','properties','units','bookings','booking_units',
      'unit_allocations','booking_events','payments','payment_events','conversations',
      'messages','reviews','role_change_audit','owner_bootstrap_authorizations',
      'conversation_operations_events','support_assignment_notifications'
    ])
),
constraint_rows AS (
  SELECT
    'constraint'::text AS section,
    n.nspname || '.' || c.relname || ':' || con.conname AS object_name,
    true AS present,
    jsonb_build_object(
      'type', con.contype,
      'validated', con.convalidated,
      'definition', pg_get_constraintdef(con.oid,true)
    ) AS details
  FROM pg_constraint con
  JOIN pg_class c ON c.oid=con.conrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public'
    AND c.relname = ANY (ARRAY[
      'user_roles','profiles','properties','units','bookings','booking_units',
      'unit_allocations','booking_events','payments','payment_events','conversations',
      'messages','reviews','role_change_audit','owner_bootstrap_authorizations',
      'conversation_operations_events','support_assignment_notifications'
    ])
),
table_grants AS (
  SELECT
    'table_grant'::text AS section,
    x.schema_name || '.' || x.relation_name AS object_name,
    to_regclass(format('%I.%I',x.schema_name,x.relation_name)) IS NOT NULL AS present,
    jsonb_build_object(
      'anon', jsonb_build_object(
        'select', CASE WHEN to_regclass(format('%I.%I',x.schema_name,x.relation_name)) IS NULL THEN NULL
          ELSE has_table_privilege('anon',to_regclass(format('%I.%I',x.schema_name,x.relation_name)),'SELECT') END,
        'insert', CASE WHEN to_regclass(format('%I.%I',x.schema_name,x.relation_name)) IS NULL THEN NULL
          ELSE has_table_privilege('anon',to_regclass(format('%I.%I',x.schema_name,x.relation_name)),'INSERT') END,
        'update', CASE WHEN to_regclass(format('%I.%I',x.schema_name,x.relation_name)) IS NULL THEN NULL
          ELSE has_table_privilege('anon',to_regclass(format('%I.%I',x.schema_name,x.relation_name)),'UPDATE') END,
        'delete', CASE WHEN to_regclass(format('%I.%I',x.schema_name,x.relation_name)) IS NULL THEN NULL
          ELSE has_table_privilege('anon',to_regclass(format('%I.%I',x.schema_name,x.relation_name)),'DELETE') END
      ),
      'authenticated', jsonb_build_object(
        'select', CASE WHEN to_regclass(format('%I.%I',x.schema_name,x.relation_name)) IS NULL THEN NULL
          ELSE has_table_privilege('authenticated',to_regclass(format('%I.%I',x.schema_name,x.relation_name)),'SELECT') END,
        'insert', CASE WHEN to_regclass(format('%I.%I',x.schema_name,x.relation_name)) IS NULL THEN NULL
          ELSE has_table_privilege('authenticated',to_regclass(format('%I.%I',x.schema_name,x.relation_name)),'INSERT') END,
        'update', CASE WHEN to_regclass(format('%I.%I',x.schema_name,x.relation_name)) IS NULL THEN NULL
          ELSE has_table_privilege('authenticated',to_regclass(format('%I.%I',x.schema_name,x.relation_name)),'UPDATE') END,
        'delete', CASE WHEN to_regclass(format('%I.%I',x.schema_name,x.relation_name)) IS NULL THEN NULL
          ELSE has_table_privilege('authenticated',to_regclass(format('%I.%I',x.schema_name,x.relation_name)),'DELETE') END
      ),
      'service_role', jsonb_build_object(
        'select', CASE WHEN to_regclass(format('%I.%I',x.schema_name,x.relation_name)) IS NULL THEN NULL
          ELSE has_table_privilege('service_role',to_regclass(format('%I.%I',x.schema_name,x.relation_name)),'SELECT') END,
        'insert', CASE WHEN to_regclass(format('%I.%I',x.schema_name,x.relation_name)) IS NULL THEN NULL
          ELSE has_table_privilege('service_role',to_regclass(format('%I.%I',x.schema_name,x.relation_name)),'INSERT') END,
        'update', CASE WHEN to_regclass(format('%I.%I',x.schema_name,x.relation_name)) IS NULL THEN NULL
          ELSE has_table_privilege('service_role',to_regclass(format('%I.%I',x.schema_name,x.relation_name)),'UPDATE') END,
        'delete', CASE WHEN to_regclass(format('%I.%I',x.schema_name,x.relation_name)) IS NULL THEN NULL
          ELSE has_table_privilege('service_role',to_regclass(format('%I.%I',x.schema_name,x.relation_name)),'DELETE') END
      )
    ) AS details
  FROM wanted_relations x
),
publication_rows AS (
  SELECT
    'publication'::text AS section,
    p.pubname AS object_name,
    true AS present,
    jsonb_build_object(
      'publish_insert',p.pubinsert,
      'publish_update',p.pubupdate,
      'publish_delete',p.pubdelete,
      'publish_truncate',p.pubtruncate,
      'tables',COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'schema',pt.schemaname,'table',pt.tablename,'columns',pt.attnames,'row_filter',pt.rowfilter
        ) ORDER BY pt.schemaname,pt.tablename)
        FROM pg_publication_tables pt WHERE pt.pubname=p.pubname
      ),'[]'::jsonb)
    ) AS details
  FROM pg_publication p
  WHERE p.pubname='supabase_realtime'
  UNION ALL
  SELECT 'publication','supabase_realtime',false,
         jsonb_build_object('error','publication_missing')
  WHERE NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime')
),
owner_target AS (
  SELECT
    count(*)::integer AS matches,
    COALESCE(bool_and(u.email_confirmed_at IS NOT NULL),false) AS all_email_confirmed,
    COALESCE(bool_and(NOT COALESCE(u.is_anonymous,false)),false) AS all_nonanonymous,
    COALESCE(bool_and(
      NULLIF(to_jsonb(u)->>'banned_until','') IS NULL
      OR (to_jsonb(u)->>'banned_until')::timestamptz <= statement_timestamp()
    ),false) AS all_not_suspended,
    COALESCE(bool_or(EXISTS (
      SELECT 1 FROM auth.mfa_factors f
      WHERE f.user_id=u.id AND f.factor_type='totp' AND f.status='verified'
    )),false) AS any_verified_totp,
    COALESCE(bool_or(EXISTS (
      SELECT 1 FROM public.user_roles r
      WHERE r.user_id=u.id AND r.role='owner' AND r.property_id IS NULL
    )),false) AS has_global_owner_role
  FROM auth.users u
  WHERE lower(u.email)=lower('geezlesocial@gmail.com')
),
owner_row AS (
  SELECT
    'owner_identity_status'::text AS section,
    'intended_owner_account'::text AS object_name,
    (matches=1) AS present,
    jsonb_build_object(
      'matching_account_count',matches,
      'email_confirmed',CASE WHEN matches=1 THEN all_email_confirmed ELSE NULL END,
      'nonanonymous',CASE WHEN matches=1 THEN all_nonanonymous ELSE NULL END,
      'not_suspended',CASE WHEN matches=1 THEN all_not_suspended ELSE NULL END,
      'verified_totp',CASE WHEN matches=1 THEN any_verified_totp ELSE NULL END,
      'global_owner_role',CASE WHEN matches=1 THEN has_global_owner_role ELSE NULL END,
      'identity_values_returned',false,
      'aal2_note','Current request AAL cannot be inferred from a SQL Editor session; verify through an authenticated application request.'
    ) AS details
  FROM owner_target
),
environment_row AS (
  SELECT
    'environment'::text AS section,
    'read_only_database_context'::text AS object_name,
    true AS present,
    jsonb_build_object(
      'postgres_version',current_setting('server_version'),
      'database_name',current_database(),
      'executing_role',current_user,
      'inspected_at',statement_timestamp(),
      'no_application_rows_returned',true,
      'no_secret_values_returned',true
    ) AS details
),
all_rows AS (
  SELECT * FROM environment_row
  UNION ALL SELECT * FROM relation_rows
  UNION ALL SELECT * FROM policy_rows
  UNION ALL SELECT * FROM function_rows
  UNION ALL SELECT * FROM trigger_rows
  UNION ALL SELECT * FROM index_rows
  UNION ALL SELECT * FROM constraint_rows
  UNION ALL SELECT * FROM table_grants
  UNION ALL SELECT * FROM publication_rows
  UNION ALL SELECT * FROM owner_row
)
SELECT section,object_name,present,details
FROM all_rows
ORDER BY section,object_name;
