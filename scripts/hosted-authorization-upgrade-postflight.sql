-- READ ONLY. Run after all seven approved staging package steps complete.
-- No customer or owner identity values are returned.
WITH state AS (
  SELECT
    (SELECT count(*) FROM public.user_roles
      WHERE role='owner' AND property_id IS NULL)::integer AS global_owner_count,
    (SELECT count(*) FROM public.user_roles r JOIN auth.users u ON u.id=r.user_id
      WHERE r.role='owner' AND r.property_id IS NULL
        AND u.email_confirmed_at IS NOT NULL AND coalesce(u.is_anonymous,false)=false
        AND (u.banned_until IS NULL OR u.banned_until <= statement_timestamp())
        AND EXISTS (SELECT 1 FROM auth.mfa_factors f
          WHERE f.user_id=u.id AND f.factor_type='totp' AND f.status='verified'))::integer
      AS eligible_global_owner_count,
    (SELECT count(*)::integer FROM public.role_change_audit) AS retained_role_audit_rows,
    to_regprocedure('public.bootstrap_first_owner(uuid,text)') IS NULL AS legacy_bootstrap_removed,
    to_regprocedure('public.owner_bootstrap_status()') IS NOT NULL AS owner_status_present,
    to_regprocedure('public.bootstrap_first_owner()') IS NOT NULL AS caller_bound_bootstrap_present,
    to_regprocedure('public.change_global_role(uuid,public.app_role,text,text,text)') IS NOT NULL
      AS audited_role_change_present,
    to_regprocedure('public.access_property_manager(uuid)') IS NOT NULL
      AS property_manager_present,
    to_regprocedure('public.access_thread(uuid)') IS NOT NULL AS thread_access_present,
    EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='role_change_audit' AND policyname='Owners inspect role history'
      AND cmd='SELECT' AND position('access_verified_staff_identity' IN lower(coalesce(qual,'')))>0)
      AS role_audit_policy_present,
    (SELECT count(*)=2 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='role_change_audit'
        AND column_name IN ('approved_by','change_reason')) AS role_audit_columns_present,
    (SELECT relrowsecurity FROM pg_class WHERE oid='public.payments'::regclass)
      AS payments_rls_enabled,
    (SELECT relrowsecurity FROM pg_class WHERE oid='public.payment_events'::regclass)
      AS payment_events_rls_enabled,
    EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='payments' AND policyname='Read own or managerial payments'
      AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[]
      AND position('access_global_manager' IN lower(coalesce(qual,'')))>0
      AND position('bookings' IN lower(coalesce(qual,'')))>0
      AND position('auth.uid' IN lower(coalesce(qual,'')))>0
      AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
        AND tablename='payments' AND cmd IN ('ALL','SELECT')
        AND (roles @> ARRAY['authenticated']::name[] OR roles @> ARRAY['public']::name[])
        AND policyname <> 'Read own or managerial payments')) AS payments_policy_ready,
    EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='payment_events' AND policyname='Managers read payment events'
      AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[]
      AND position('access_global_manager' IN lower(coalesce(qual,'')))>0
      AND position('is_staff' IN lower(coalesce(qual,'')))=0
      AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
        AND tablename='payment_events' AND cmd IN ('ALL','SELECT')
        AND (roles @> ARRAY['authenticated']::name[] OR roles @> ARRAY['public']::name[])
        AND policyname <> 'Managers read payment events')) AS payment_events_policy_ready,
    NOT has_table_privilege('anon','public.payments','SELECT')
      AND NOT has_table_privilege('anon','public.payment_events','SELECT')
      AND NOT EXISTS (SELECT 1 FROM pg_class c
        CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) acl
        WHERE c.oid IN ('public.payments'::regclass,'public.payment_events'::regclass)
          AND acl.grantee=0 AND acl.privilege_type='SELECT') AS financial_grants_safe,
    (SELECT count(*)=4 FROM pg_policies WHERE schemaname='public' AND (
      (tablename='unit_allocations' AND policyname='Assigned property staff read allocations') OR
      (tablename='reviews' AND policyname='Read published own or managed reviews') OR
      (tablename='newsletter_subscribers' AND policyname='Managers read subscribers') OR
      (tablename='site_settings' AND policyname='Managers read settings')
    )) AS four_narrow_policies_present,
    NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND policyname IN ('Staff read allocations','Signed-in reads published, own, staff all',
        'Staff read subscribers','Staff read settings')) AS four_legacy_policies_absent,
    to_regclass('public.conversation_operations_events') IS NOT NULL AS support_events_present,
    to_regclass('public.support_assignment_notifications') IS NOT NULL AS support_notifications_present,
    EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime'
      AND schemaname='public' AND tablename='messages') AS messages_published,
    EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime'
      AND schemaname='public' AND tablename='conversations') AS conversations_published,
    EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='conversations' AND policyname='Read member conversations'
      AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[]
      AND permissive='PERMISSIVE' AND with_check IS NULL
      AND regexp_replace(lower(coalesce(qual,'')),
        '[[:space:]]','','g') IN (
          '(selectpublic.access_thread(conversations.id)asaccess_thread)',
          '(selectaccess_thread(conversations.id)asaccess_thread)',
          '(selectpublic.access_thread(conversations.id))',
          '(selectaccess_thread(conversations.id))'
        ))
      AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
        AND tablename='conversations' AND cmd IN ('ALL','SELECT')
        AND (roles @> ARRAY['authenticated']::name[] OR roles @> ARRAY['public']::name[])
        AND policyname <> 'Read member conversations') AS conversation_member_policy_ready,
    EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime'
      AND schemaname='public' AND tablename='support_assignment_notifications')
      AS support_notifications_published,
    (SELECT count(*)=2 FROM pg_policies WHERE schemaname='realtime' AND tablename='messages'
      AND policyname IN ('Conversation members read private typing broadcasts',
        'Conversation participants send private typing broadcasts')) AS private_typing_policies_present,
    (SELECT count(*)::integer FROM pg_policies
      WHERE schemaname='realtime' AND tablename='messages') AS realtime_policy_count,
    EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.user_roles'::regclass
      AND t.tgname='guard_role_change' AND NOT t.tgisinternal AND t.tgenabled <> 'D')
      AS role_audit_trigger_enabled,
    EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.conversations'::regclass
      AND t.tgname='conversation_operations_audit'
        AND NOT t.tgisinternal AND t.tgenabled <> 'D') AS support_operations_trigger_enabled,
    EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.user_roles'::regclass
      AND t.tgname='release_revoked_support_assignments'
        AND NOT t.tgisinternal AND t.tgenabled <> 'D') AS support_revocation_trigger_enabled,
    (SELECT relrowsecurity FROM pg_class WHERE oid='realtime.messages'::regclass)
      AS realtime_rls_enabled
)
SELECT jsonb_build_object(
  'global_owner_count', global_owner_count,
  'eligible_global_owner_count', eligible_global_owner_count,
  'retained_role_audit_rows', retained_role_audit_rows,
  'legacy_bootstrap_removed', legacy_bootstrap_removed,
  'owner_status_present', owner_status_present,
  'caller_bound_bootstrap_present', caller_bound_bootstrap_present,
  'audited_role_change_present', audited_role_change_present,
  'property_manager_present', property_manager_present,
  'thread_access_present', thread_access_present,
  'role_audit_policy_present', role_audit_policy_present,
  'role_audit_columns_present', role_audit_columns_present,
  'payments_rls_enabled', payments_rls_enabled,
  'payment_events_rls_enabled', payment_events_rls_enabled,
  'payments_policy_ready', payments_policy_ready,
  'payment_events_policy_ready', payment_events_policy_ready,
  'financial_grants_safe', financial_grants_safe,
  'four_narrow_policies_present', four_narrow_policies_present,
  'four_legacy_policies_absent', four_legacy_policies_absent,
  'support_events_present', support_events_present,
  'support_notifications_present', support_notifications_present,
  'messages_published', messages_published,
  'conversations_published', conversations_published,
  'conversation_member_policy_ready', conversation_member_policy_ready,
  'support_notifications_published', support_notifications_published,
  'private_typing_policies_present', private_typing_policies_present,
  'realtime_policy_count', realtime_policy_count,
  'role_audit_trigger_enabled', role_audit_trigger_enabled,
  'support_operations_trigger_enabled', support_operations_trigger_enabled,
  'support_revocation_trigger_enabled', support_revocation_trigger_enabled,
  'realtime_rls_enabled', realtime_rls_enabled,
  'database_postflight_pass',
    global_owner_count=1 AND eligible_global_owner_count=1
    AND legacy_bootstrap_removed AND owner_status_present AND caller_bound_bootstrap_present
    AND audited_role_change_present AND property_manager_present AND thread_access_present
    AND role_audit_policy_present AND role_audit_columns_present
    AND payments_rls_enabled AND payment_events_rls_enabled
    AND payments_policy_ready AND payment_events_policy_ready AND financial_grants_safe
    AND four_narrow_policies_present AND four_legacy_policies_absent
    AND support_events_present AND support_notifications_present
    AND messages_published AND conversations_published AND support_notifications_published
    AND conversation_member_policy_ready
    AND private_typing_policies_present AND realtime_policy_count=2 AND realtime_rls_enabled
    AND role_audit_trigger_enabled AND support_operations_trigger_enabled
    AND support_revocation_trigger_enabled
) AS postflight
FROM state;
