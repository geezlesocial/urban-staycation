-- READ ONLY. Run only in the operator-confirmed staging project's SQL Editor.
-- This result exposes aggregate status and catalog metadata, never user emails,
-- Auth IDs, tokens, passwords, message bodies, or payment records.
WITH policy_inventory AS (
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'table', tablename,
    'name', policyname,
    'command', cmd,
    'roles', roles,
    'using', qual,
    'check', with_check
  ) ORDER BY tablename, policyname), '[]'::jsonb) AS policies
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename = ANY (ARRAY[
      'user_roles','profiles','properties','units','bookings','booking_units',
      'booking_events','payments','payment_events','unit_allocations','conversations',
      'messages','reviews','newsletter_subscribers','site_settings'
    ])
), helper_shapes AS (
  SELECT
    regexp_replace(lower(pg_get_functiondef(
      to_regprocedure('public.access_property_manager(uuid)'))), '[[:space:]]+', '', 'g')
      AS property_manager_definition,
    regexp_replace(lower(pg_get_functiondef(
      to_regprocedure('public.access_thread(uuid)'))), '[[:space:]]+', '', 'g')
      AS thread_definition
), baseline AS (
  SELECT
    current_database() AS database_name,
    (SELECT count(*) FROM public.user_roles
      WHERE role = 'owner' AND property_id IS NULL)::integer AS global_owner_count,
    (SELECT count(*)
      FROM public.user_roles r
      JOIN auth.users u ON u.id = r.user_id
      WHERE r.role = 'owner' AND r.property_id IS NULL
        AND u.email_confirmed_at IS NOT NULL
        AND coalesce(u.is_anonymous, false) = false
        AND (u.banned_until IS NULL OR u.banned_until <= statement_timestamp())
        AND EXISTS (
          SELECT 1 FROM auth.mfa_factors f
          WHERE f.user_id = u.id AND f.factor_type = 'totp' AND f.status = 'verified'
        ))::integer AS eligible_global_owner_count,
    (SELECT count(*)::integer FROM public.role_change_audit) AS retained_role_audit_rows,
    to_regprocedure('public.bootstrap_first_owner(uuid,text)') IS NOT NULL
      AS legacy_service_bootstrap_present,
    coalesce(has_function_privilege('service_role',
      to_regprocedure('public.bootstrap_first_owner(uuid,text)'), 'EXECUTE'), false)
      AS legacy_bootstrap_service_role_can_execute,
    coalesce(has_function_privilege('authenticated',
      to_regprocedure('public.bootstrap_first_owner(uuid,text)'), 'EXECUTE'), false)
      AS legacy_bootstrap_authenticated_can_execute,
    to_regprocedure('public.owner_bootstrap_status()') IS NULL
      AS owner_status_missing,
    to_regprocedure('public.change_global_role(uuid,public.app_role,text,text,text)') IS NULL
      AS owner_role_change_missing,
    to_regclass('public.owner_bootstrap_authorizations') IS NULL
      AS owner_authorizations_missing,
    to_regclass('public.conversation_operations_events') IS NULL
      AS support_events_missing,
    to_regclass('public.support_assignment_notifications') IS NULL
      AS support_notifications_missing,
    to_regprocedure('public.support_route_conversation(uuid,uuid,uuid,text)') IS NULL
      AS support_route_missing,
    position('r.role=''admin''' IN h.property_manager_definition) > 0
      AND position('r.role=''staff''' IN h.property_manager_definition) = 0
      AS property_manager_is_admin_only,
    position('access_global_desk' IN h.thread_definition) > 0
      AND position('status=''open''' IN h.thread_definition) > 0
      AS thread_definition_contains_reported_open_desk_path,
    EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='properties' AND policyname='Signed-in reads published, staff all'
      AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[]
      AND position('is_staff' IN lower(coalesce(qual,''))) > 0)
      AS broad_signed_in_property_policy_present,
    EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='property_images' AND policyname='Signed-in reads images'
      AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[])
      AS broad_signed_in_property_images_policy_present,
    EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='units' AND policyname='Signed-in reads units'
      AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[])
      AS broad_signed_in_units_policy_present,
    to_regprocedure('public.release_revoked_support_assignments()') IS NULL
      AS support_revocation_function_missing,
    (SELECT count(*) = 4 FROM pg_policies
      WHERE schemaname = 'public' AND (
        (tablename = 'unit_allocations' AND policyname = 'Staff read allocations') OR
        (tablename = 'reviews' AND policyname = 'Signed-in reads published, own, staff all') OR
        (tablename = 'newsletter_subscribers' AND policyname = 'Staff read subscribers') OR
        (tablename = 'site_settings' AND policyname = 'Staff read settings')
      )) AS four_reported_legacy_policies_present,
    EXISTS (SELECT 1 FROM pg_trigger t
      WHERE t.tgrelid = to_regclass('public.user_roles')
        AND t.tgname = 'guard_role_change' AND NOT t.tgisinternal AND t.tgenabled <> 'D')
      AS existing_role_audit_trigger_enabled,
    EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'role_change_audit'
        AND column_name = 'approved_by') AS role_audit_has_approved_by,
    EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'role_change_audit'
        AND column_name = 'change_reason') AS role_audit_has_change_reason,
    EXISTS (SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'messages')
      AS messages_publication_member,
    EXISTS (SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public'
        AND tablename = 'conversations') AS conversations_publication_member,
    (SELECT count(*)::integer FROM pg_policies
      WHERE schemaname='realtime' AND tablename='messages') AS realtime_policy_count,
    EXISTS (SELECT 1 FROM pg_trigger t
      WHERE t.tgrelid=to_regclass('public.conversations')
        AND t.tgname='conversation_operations_audit'
        AND NOT t.tgisinternal AND t.tgenabled <> 'D')
      AS support_operations_trigger_present
  FROM helper_shapes h
)
SELECT jsonb_build_object(
  'target_project_expected', 'rxxghbklppwbvnirzfzr',
  'region_expected', 'eu-central-1',
  'database_name', b.database_name,
  'global_owner_count', b.global_owner_count,
  'eligible_global_owner_count', b.eligible_global_owner_count,
  'retained_role_audit_rows', b.retained_role_audit_rows,
  'legacy_service_bootstrap_present', b.legacy_service_bootstrap_present,
  'legacy_bootstrap_service_role_can_execute', b.legacy_bootstrap_service_role_can_execute,
  'legacy_bootstrap_authenticated_can_execute', b.legacy_bootstrap_authenticated_can_execute,
  'owner_status_missing', b.owner_status_missing,
  'owner_role_change_missing', b.owner_role_change_missing,
  'owner_authorizations_missing', b.owner_authorizations_missing,
  'support_events_missing', b.support_events_missing,
  'support_notifications_missing', b.support_notifications_missing,
  'support_route_missing', b.support_route_missing,
  'property_manager_is_admin_only', b.property_manager_is_admin_only,
  'thread_definition_contains_reported_open_desk_path',
    b.thread_definition_contains_reported_open_desk_path,
  'broad_signed_in_property_policy_present', b.broad_signed_in_property_policy_present,
  'broad_signed_in_property_images_policy_present',
    b.broad_signed_in_property_images_policy_present,
  'broad_signed_in_units_policy_present', b.broad_signed_in_units_policy_present,
  'support_revocation_function_missing', b.support_revocation_function_missing,
  'four_reported_legacy_policies_present', b.four_reported_legacy_policies_present,
  'existing_role_audit_trigger_enabled', b.existing_role_audit_trigger_enabled,
  'role_audit_has_approved_by', b.role_audit_has_approved_by,
  'role_audit_has_change_reason', b.role_audit_has_change_reason,
  'messages_publication_member', b.messages_publication_member,
  'conversations_publication_member', b.conversations_publication_member,
  'realtime_policy_count', b.realtime_policy_count,
  'support_operations_trigger_present', b.support_operations_trigger_present,
  'policies', p.policies,
  'baseline_matches_reported_staging_state',
    b.global_owner_count = 1
    AND b.eligible_global_owner_count = 1
    AND b.legacy_service_bootstrap_present
    AND b.legacy_bootstrap_service_role_can_execute
    AND NOT b.legacy_bootstrap_authenticated_can_execute
    AND b.owner_status_missing
    AND b.owner_role_change_missing
    AND b.owner_authorizations_missing
    AND b.support_events_missing
    AND b.support_notifications_missing
    AND b.support_route_missing
    AND b.support_revocation_function_missing
    AND NOT b.support_operations_trigger_present
    AND b.four_reported_legacy_policies_present
    AND b.existing_role_audit_trigger_enabled
    AND NOT b.role_audit_has_approved_by
    AND NOT b.role_audit_has_change_reason
    AND b.messages_publication_member
    AND NOT b.conversations_publication_member
    AND b.realtime_policy_count = 0
    AND b.property_manager_is_admin_only
    AND b.thread_definition_contains_reported_open_desk_path
    AND b.broad_signed_in_property_policy_present
    AND b.broad_signed_in_property_images_policy_present
    AND b.broad_signed_in_units_policy_present
) AS preflight
FROM baseline b CROSS JOIN policy_inventory p;
