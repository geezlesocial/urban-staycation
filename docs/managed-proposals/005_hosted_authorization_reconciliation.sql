-- PROPOSAL ONLY. Do not execute on hosted Supabase until the exact project,
-- schema inventory, recovery readiness, and this file checksum are reviewed.
-- Target: the confirmed staging project only. This transaction never assigns a
-- role or changes application rows. Unexpected schema/policy drift aborts it.
-- Requires the reviewed 001/002/003 contracts to already exist. It also
-- replaces the legacy conversation reader with member-scoped access before
-- proposal 013 publishes conversations. Missing prerequisites abort this file.
-- Supabase owns realtime.messages; RLS is expected to already be enabled.
-- Never ALTER realtime.messages or change its owner in a managed SQL workflow.

BEGIN;

DO $$
DECLARE
  v_item record;
  v_policy text;
  v_qual text;
  v_with_check text;
  v_roles name[];
  v_command text;
  v_permissive text;
  v_expected_command text;
  v_thread_definition text;
  v_conversation_qual_normalized text;
BEGIN
  IF to_regclass('public.user_roles') IS NULL
     OR to_regclass('public.units') IS NULL
     OR to_regclass('public.unit_allocations') IS NULL
     OR to_regclass('public.reviews') IS NULL
     OR to_regclass('public.newsletter_subscribers') IS NULL
     OR to_regclass('public.site_settings') IS NULL
     OR to_regclass('public.conversations') IS NULL
     OR to_regclass('public.messages') IS NULL
     OR to_regclass('public.role_change_audit') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='role_change_audit'
         AND column_name='approved_by'
     )
     OR NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='role_change_audit'
         AND column_name='change_reason'
     )
     OR to_regclass('public.owner_bootstrap_authorizations') IS NULL
     OR to_regclass('public.conversation_operations_events') IS NULL
     OR to_regclass('public.support_assignment_notifications') IS NULL
     OR to_regclass('realtime.messages') IS NULL THEN
    RAISE EXCEPTION 'AUTH_RECONCILIATION_REQUIRED_RELATION_MISSING';
  END IF;

  IF NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='user_roles' AND column_name='property_id'
     ) THEN
    RAISE EXCEPTION 'PROPERTY_ROLE_SCOPE_COLUMN_MISSING';
  END IF;

  IF to_regprocedure('public.access_verified_staff_identity()') IS NULL
     OR to_regprocedure('public.access_global_manager()') IS NULL
     OR to_regprocedure('public.access_global_desk()') IS NULL
     OR to_regprocedure('public.access_property_manager(uuid)') IS NULL
     OR to_regprocedure('public.access_booking(uuid)') IS NULL
     OR to_regprocedure('public.access_thread(uuid)') IS NULL
     OR to_regprocedure('public.access_thread_agent(uuid)') IS NULL
     OR to_regprocedure('public.has_role(uuid,public.app_role)') IS NULL
     OR to_regprocedure('public.is_staff(uuid)') IS NULL
     OR to_regprocedure('public.owner_bootstrap_status()') IS NULL
     OR to_regprocedure('public.bootstrap_first_owner()') IS NULL
     OR to_regprocedure('public.change_global_role(uuid,public.app_role,text,text,text)') IS NULL
     OR to_regprocedure('public.guard_role_change()') IS NULL
     OR to_regprocedure('public.lock_support_routing_actor(boolean)') IS NULL
     OR to_regprocedure('public.support_agent_is_eligible(uuid)') IS NULL
     OR to_regprocedure('public.support_route_conversation(uuid,uuid,uuid,text)') IS NULL
     OR to_regprocedure('public.support_set_conversation_priority(uuid,text,text)') IS NULL
     OR to_regprocedure('public.support_manage_escalation(uuid,text,text)') IS NULL
     OR to_regprocedure('public.support_routing_agents()') IS NULL
     OR to_regprocedure('public.support_routing_conversations(text,text,text,uuid,text,text,integer,integer)') IS NULL
     OR to_regprocedure('public.support_routing_metrics()') IS NULL
     OR to_regprocedure('public.support_assignment_history(uuid)') IS NULL
     OR to_regprocedure('public.support_conversation_routing_state(uuid)') IS NULL
     OR to_regprocedure('public.my_support_assignment_notifications(integer)') IS NULL
     OR to_regprocedure('public.mark_support_assignment_notification_read(uuid)') IS NULL
     OR to_regprocedure('realtime.topic()') IS NULL THEN
    RAISE EXCEPTION 'AUTH_OWNER_SUPPORT_OR_REALTIME_CONTRACT_MISSING';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class c
    WHERE c.oid IN (
      'public.unit_allocations'::regclass,
      'public.reviews'::regclass,
      'public.newsletter_subscribers'::regclass,
      'public.site_settings'::regclass,
      'public.conversations'::regclass,
      'public.role_change_audit'::regclass,
      'public.owner_bootstrap_authorizations'::regclass,
      'public.conversation_operations_events'::regclass,
      'public.support_assignment_notifications'::regclass
    ) AND NOT c.relrowsecurity
  ) OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='realtime.messages'::regclass) THEN
    RAISE EXCEPTION 'AUTH_RECONCILIATION_RLS_DISABLED';
  END IF;

  IF NOT EXISTS (
       SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid='public.user_roles'::regclass AND t.tgname='guard_role_change'
         AND NOT t.tgisinternal AND t.tgenabled <> 'D'
     ) OR NOT EXISTS (
       SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid='public.conversations'::regclass AND t.tgname='conversation_operations_audit'
         AND NOT t.tgisinternal AND t.tgenabled <> 'D'
     ) OR NOT EXISTS (
       SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid='public.user_roles'::regclass AND t.tgname='release_revoked_support_assignments'
         AND NOT t.tgisinternal AND t.tgenabled <> 'D'
     ) THEN
    RAISE EXCEPTION 'AUTH_OWNER_AUDIT_OR_SUPPORT_REVOCATION_TRIGGER_MISSING';
  END IF;

  IF NOT has_function_privilege('authenticated',to_regprocedure('public.access_global_manager()'),'EXECUTE')
     OR NOT has_function_privilege('authenticated',to_regprocedure('public.access_property_manager(uuid)'),'EXECUTE')
     OR has_function_privilege('anon',to_regprocedure('public.access_global_manager()'),'EXECUTE')
     OR has_function_privilege('anon',to_regprocedure('public.access_property_manager(uuid)'),'EXECUTE')
     OR has_function_privilege('anon',to_regprocedure('public.access_thread(uuid)'),'EXECUTE')
     OR has_function_privilege('authenticated',to_regprocedure('public.guard_role_change()'),'EXECUTE')
     OR has_function_privilege('anon',to_regprocedure('public.guard_role_change()'),'EXECUTE') THEN
    RAISE EXCEPTION 'AUTHORIZATION_HELPER_EXECUTE_GRANTS_DRIFT';
  END IF;

  SELECT lower(pg_get_functiondef(to_regprocedure('public.access_thread(uuid)')))
    INTO v_thread_definition;
  IF position('assigned_to = auth.uid()' IN v_thread_definition) = 0
     OR position('access_global_desk' IN v_thread_definition) = 0
     OR position('access_global_manager' IN v_thread_definition) = 0
     OR position('access_property_manager' IN v_thread_definition) = 0 THEN
    RAISE EXCEPTION 'THREAD_ASSIGNMENT_AUTHORIZATION_DEFINITION_DRIFT';
  END IF;

  -- There must be exactly one applicable conversation reader. Accept only the
  -- reported legacy rule or this package's member-scoped target. PostgreSQL ORs
  -- permissive policies, so another public/authenticated reader could bypass it.
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public' AND tablename='conversations'
      AND cmd IN ('ALL','SELECT')
      AND (roles @> ARRAY['authenticated']::name[] OR roles @> ARRAY['public']::name[])
      AND policyname NOT IN ('Read own conversations, staff all','Read member conversations')
  ) THEN
    RAISE EXCEPTION 'CONVERSATION_SELECT_POLICY_DRIFT';
  END IF;

  SELECT qual,with_check,roles,cmd,permissive
    INTO v_qual,v_with_check,v_roles,v_command,v_permissive
    FROM pg_policies WHERE schemaname='public' AND tablename='conversations'
      AND policyname='Read member conversations';
  IF FOUND THEN
    v_conversation_qual_normalized := regexp_replace(
      lower(coalesce(v_qual,'')),
      '[[:space:]]','','g'
    );
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
        AND tablename='conversations' AND policyname='Read own conversations, staff all')
       OR v_command <> 'SELECT' OR v_roles <> ARRAY['authenticated']::name[]
       OR v_permissive <> 'PERMISSIVE' OR v_with_check IS NOT NULL
       OR v_conversation_qual_normalized NOT IN (
         '(selectpublic.access_thread(conversations.id)asaccess_thread)',
         '(selectaccess_thread(conversations.id)asaccess_thread)',
         '(selectpublic.access_thread(conversations.id))',
         '(selectaccess_thread(conversations.id))'
       ) THEN
      RAISE EXCEPTION 'CONVERSATION_MEMBER_POLICY_DEFINITION_DRIFT';
    END IF;
  ELSE
    SELECT qual,with_check,roles,cmd,permissive
      INTO v_qual,v_with_check,v_roles,v_command,v_permissive
      FROM pg_policies WHERE schemaname='public' AND tablename='conversations'
        AND policyname='Read own conversations, staff all';
    IF NOT FOUND OR v_command <> 'SELECT'
       OR v_roles <> ARRAY['authenticated']::name[] OR v_permissive <> 'PERMISSIVE'
       OR v_with_check IS NOT NULL
       OR position('user_id' IN lower(coalesce(v_qual,'')))=0
       OR position('is_staff' IN lower(coalesce(v_qual,'')))=0 THEN
      RAISE EXCEPTION 'CONVERSATION_SELECT_POLICY_BASELINE_DRIFT';
    END IF;
  END IF;

  IF NOT has_table_privilege('authenticated','public.role_change_audit','SELECT')
     OR has_table_privilege('anon','public.role_change_audit','SELECT')
     OR NOT EXISTS (SELECT 1 FROM pg_policies
       WHERE schemaname='public' AND tablename='role_change_audit'
         AND policyname='Owners inspect role history' AND cmd='SELECT'
         AND position('access_verified_staff_identity' IN lower(coalesce(qual,''))) > 0
         AND position('owner' IN lower(coalesce(qual,''))) > 0) THEN
    RAISE EXCEPTION 'ROLE_AUDIT_ACCESS_CONTRACT_DRIFT';
  END IF;

  -- An exact legacy name is accepted only when it is the broad predicate the
  -- inventory described. A corrected policy may already exist; retain it only
  -- if it is the expected authenticated SELECT rule.
  FOR v_item IN
    SELECT * FROM (VALUES
      ('unit_allocations','Staff read allocations','Assigned property staff read allocations',
        ARRAY['access_global_manager','access_property_manager']::text[]),
      ('reviews','Signed-in reads published, own, staff all','Read published own or managed reviews',
        ARRAY['published','user_id','access_global_manager']::text[]),
      ('newsletter_subscribers','Staff read subscribers','Managers read subscribers',
        ARRAY['access_global_manager']::text[]),
      ('site_settings','Staff read settings','Managers read settings',
        ARRAY['access_global_manager']::text[])
    ) AS x(table_name,legacy_name,target_name,tokens)
  LOOP
    SELECT qual,with_check,roles,cmd,permissive
    INTO v_qual,v_with_check,v_roles,v_command,v_permissive
    FROM pg_policies WHERE schemaname='public' AND tablename=v_item.table_name
      AND policyname=v_item.legacy_name;
    IF FOUND THEN
      IF v_command <> 'SELECT' OR v_roles <> ARRAY['authenticated']::name[]
        OR v_permissive <> 'PERMISSIVE'
        OR (position('is_staff' IN lower(coalesce(v_qual,'')))=0
          AND position('has_role' IN lower(coalesce(v_qual,'')))=0) THEN
        RAISE EXCEPTION 'AUTH_LEGACY_POLICY_DEFINITION_DRIFT:%',v_item.legacy_name;
      END IF;
    END IF;

    SELECT qual,with_check,roles,cmd,permissive
    INTO v_qual,v_with_check,v_roles,v_command,v_permissive
    FROM pg_policies WHERE schemaname='public' AND tablename=v_item.table_name
      AND policyname=v_item.target_name;
    IF FOUND THEN
      IF v_command <> 'SELECT' OR v_roles <> ARRAY['authenticated']::name[]
        OR v_permissive <> 'PERMISSIVE' OR v_with_check IS NOT NULL THEN
        RAISE EXCEPTION 'AUTH_TARGET_POLICY_ROLE_OR_COMMAND_DRIFT:%',v_item.target_name;
      END IF;
      FOREACH v_policy IN ARRAY v_item.tokens LOOP
        IF position(v_policy IN lower(coalesce(v_qual,'')))=0 THEN
          RAISE EXCEPTION 'AUTH_TARGET_POLICY_EXPRESSION_DRIFT:%:%',v_item.target_name,v_policy;
        END IF;
      END LOOP;
    ELSIF NOT EXISTS (
      SELECT 1 FROM pg_policies WHERE schemaname='public'
        AND tablename=v_item.table_name AND policyname=v_item.legacy_name
    ) THEN
      RAISE EXCEPTION 'AUTH_POLICY_BASELINE_DRIFT:%',v_item.table_name;
    END IF;
  END LOOP;

  -- Catch another permissive staff helper policy that could survive the four
  -- targeted replacements and continue granting the same broad access.
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname='public'
      AND tablename=ANY(ARRAY['unit_allocations','reviews','newsletter_subscribers','site_settings'])
      AND (lower(coalesce(qual,'')) LIKE '%is_staff%'
        OR lower(coalesce(qual,'')) LIKE '%has_role%'
        OR lower(coalesce(with_check,'')) LIKE '%is_staff%'
        OR lower(coalesce(with_check,'')) LIKE '%has_role%')
      AND policyname NOT IN (
        'Staff read allocations','Signed-in reads published, own, staff all',
        'Staff read subscribers','Staff read settings'
      )
  ) THEN
    RAISE EXCEPTION 'AUTH_UNEXPECTED_BROAD_STAFF_POLICY';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname='realtime' AND tablename='messages'
      AND policyname NOT IN (
        'Conversation members read private typing broadcasts',
        'Conversation participants send private typing broadcasts'
      )
  ) THEN
    RAISE EXCEPTION 'REALTIME_POLICY_DRIFT_REVIEW_ALL_EXISTING_POLICIES';
  END IF;

  FOREACH v_policy IN ARRAY ARRAY[
    'Conversation members read private typing broadcasts',
    'Conversation participants send private typing broadcasts'
  ] LOOP
    IF v_policy='Conversation members read private typing broadcasts' THEN
      v_expected_command := 'SELECT';
    ELSE
      v_expected_command := 'INSERT';
    END IF;
    SELECT coalesce(qual,with_check),roles,cmd,permissive
    INTO v_qual,v_roles,v_command,v_permissive FROM pg_policies
    WHERE schemaname='realtime' AND tablename='messages' AND policyname=v_policy;
    IF FOUND THEN
      IF v_command <> v_expected_command
        OR v_roles <> ARRAY['authenticated']::name[] OR v_permissive <> 'PERMISSIVE'
        OR position('realtime.topic' IN lower(coalesce(v_qual,'')))=0
        OR position('access_thread' IN lower(coalesce(v_qual,'')))=0
        OR position('broadcast' IN lower(coalesce(v_qual,'')))=0 THEN
        RAISE EXCEPTION 'REALTIME_TARGET_POLICY_EXPRESSION_DRIFT:%',v_policy;
      END IF;
    END IF;
  END LOOP;
END $$;

-- Apply the proposal 003 suspension predicate while retaining the verified
-- identity, email, non-anonymous, verified-factor and AAL2 checks.
CREATE OR REPLACE FUNCTION public.access_verified_staff_identity()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL
    AND (auth.jwt()->>'aal') = 'aal2'
    AND EXISTS (
      SELECT 1 FROM auth.users u
      WHERE u.id=auth.uid()
        AND u.email_confirmed_at IS NOT NULL
        AND coalesce(u.is_anonymous,false)=false
        AND (u.banned_until IS NULL OR u.banned_until <= statement_timestamp())
    )
    AND EXISTS (
      SELECT 1 FROM auth.mfa_factors f
      WHERE f.user_id=auth.uid() AND f.factor_type='totp' AND f.status='verified'
    )
$$;
REVOKE ALL ON FUNCTION public.access_verified_staff_identity() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.access_verified_staff_identity() TO authenticated,service_role;

DO $$
BEGIN
  DROP POLICY IF EXISTS "Staff read allocations" ON public.unit_allocations;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='unit_allocations' AND policyname='Assigned property staff read allocations') THEN
    CREATE POLICY "Assigned property staff read allocations" ON public.unit_allocations
      FOR SELECT TO authenticated USING (
        (SELECT public.access_global_manager())
        OR EXISTS (
          SELECT 1 FROM public.units u
          WHERE u.id=unit_id AND public.access_property_manager(u.property_id)
        )
      );
  END IF;

  DROP POLICY IF EXISTS "Signed-in reads published, own, staff all" ON public.reviews;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='reviews' AND policyname='Read published own or managed reviews') THEN
    CREATE POLICY "Read published own or managed reviews" ON public.reviews
      FOR SELECT TO authenticated USING (
        status='published' OR user_id=(SELECT auth.uid())
        OR (SELECT public.access_global_manager())
      );
  END IF;

  DROP POLICY IF EXISTS "Staff read subscribers" ON public.newsletter_subscribers;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='newsletter_subscribers' AND policyname='Managers read subscribers') THEN
    CREATE POLICY "Managers read subscribers" ON public.newsletter_subscribers
      FOR SELECT TO authenticated USING ((SELECT public.access_global_manager()));
  END IF;

  DROP POLICY IF EXISTS "Staff read settings" ON public.site_settings;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='site_settings' AND policyname='Managers read settings') THEN
    CREATE POLICY "Managers read settings" ON public.site_settings
      FOR SELECT TO authenticated USING ((SELECT public.access_global_manager()));
  END IF;

  DROP POLICY IF EXISTS "Read own conversations, staff all" ON public.conversations;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='conversations' AND policyname='Read member conversations') THEN
    CREATE POLICY "Read member conversations" ON public.conversations
      FOR SELECT TO authenticated USING ((SELECT public.access_thread(id)));
  END IF;
END $$;

-- `typing:<conversation UUID>` is the only Broadcast topic enabled here.
-- Both receive and send require current conversation membership. Staff sends
-- also require the agent predicate; customers can send only within their own
-- conversation. SELECT/INSERT are the only granted policy commands.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='realtime'
      AND tablename='messages' AND policyname='Conversation members read private typing broadcasts') THEN
    CREATE POLICY "Conversation members read private typing broadcasts"
      ON realtime.messages FOR SELECT TO authenticated USING (
        extension='broadcast'
        AND EXISTS (
          SELECT 1 FROM public.conversations c
          WHERE c.id::text=lower(substring((SELECT realtime.topic()) FROM
            '^typing:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$'))
            AND public.access_thread(c.id)
        )
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='realtime'
      AND tablename='messages' AND policyname='Conversation participants send private typing broadcasts') THEN
    CREATE POLICY "Conversation participants send private typing broadcasts"
      ON realtime.messages FOR INSERT TO authenticated WITH CHECK (
        extension='broadcast'
        AND EXISTS (
          SELECT 1 FROM public.conversations c
          WHERE c.id::text=lower(substring((SELECT realtime.topic()) FROM
            '^typing:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$'))
            AND public.access_thread(c.id)
            AND (
              c.user_id=(SELECT auth.uid())
              OR (SELECT public.access_thread_agent(c.id))
            )
        )
      );
  END IF;
END $$;

COMMIT;
