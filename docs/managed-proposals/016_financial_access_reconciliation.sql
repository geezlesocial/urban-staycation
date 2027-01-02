-- Review proposal for the Lovable-managed schema workflow.
-- Do not run against a hosted project without a separately approved change window.
-- Keep customer payment visibility scoped to their own booking. Only verified
-- global owners/admins may inspect platform-wide payments or provider events.
BEGIN;

DO $preflight$
DECLARE
  v_unknown_policy text;
BEGIN
  IF to_regclass('public.payments') IS NULL
     OR to_regclass('public.payment_events') IS NULL
     OR to_regprocedure('public.access_global_manager()') IS NULL THEN
    RAISE EXCEPTION 'FINANCIAL_ACCESS_PREREQUISITE_MISSING: expected tables or manager helper';
  END IF;

  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c
          WHERE c.oid = 'public.payments'::regclass)
     OR NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c
             WHERE c.oid = 'public.payment_events'::regclass) THEN
    RAISE EXCEPTION 'FINANCIAL_ACCESS_PREREQUISITE_MISSING: RLS must already be enabled';
  END IF;

  SELECT p.tablename || ':' || p.policyname
  INTO v_unknown_policy
  FROM pg_catalog.pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename IN ('payments', 'payment_events')
    AND p.cmd IN ('ALL', 'SELECT')
    AND (p.roles @> ARRAY['authenticated']::name[]
      OR p.roles @> ARRAY['public']::name[])
    AND p.policyname NOT IN (
      'Read payments of own bookings',
      'Read own or managerial payments',
      'Staff read payment events',
      'Managers read payment events'
    )
  LIMIT 1;

  IF v_unknown_policy IS NOT NULL THEN
    RAISE EXCEPTION 'FINANCIAL_ACCESS_POLICY_DRIFT: unexpected applicable policy %',
      v_unknown_policy;
  END IF;

  IF NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_policies p
       WHERE p.schemaname = 'public' AND p.tablename = 'payments'
         AND p.policyname IN ('Read payments of own bookings', 'Read own or managerial payments')
         AND p.cmd = 'SELECT' AND p.roles = ARRAY['authenticated']::name[]
     )
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_policies p
       WHERE p.schemaname = 'public' AND p.tablename = 'payment_events'
         AND p.policyname IN ('Staff read payment events', 'Managers read payment events')
         AND p.cmd = 'SELECT' AND p.roles = ARRAY['authenticated']::name[]
     ) THEN
    RAISE EXCEPTION 'FINANCIAL_ACCESS_POLICY_DRIFT: known policy baseline is missing';
  END IF;

  IF NOT has_table_privilege('authenticated', 'public.payments', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.payment_events', 'SELECT') THEN
    RAISE EXCEPTION 'FINANCIAL_ACCESS_GRANT_MISSING: authenticated read grants are required for RLS evaluation';
  END IF;
END
$preflight$;

DROP POLICY IF EXISTS "Read payments of own bookings" ON public.payments;
DROP POLICY IF EXISTS "Read own or managerial payments" ON public.payments;
DROP POLICY IF EXISTS "Staff read payment events" ON public.payment_events;
DROP POLICY IF EXISTS "Managers read payment events" ON public.payment_events;

CREATE POLICY "Read own or managerial payments" ON public.payments
  FOR SELECT TO authenticated
  USING (
    (SELECT public.access_global_manager())
    OR EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = booking_id AND b.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "Managers read payment events" ON public.payment_events
  FOR SELECT TO authenticated
  USING ((SELECT public.access_global_manager()));

REVOKE SELECT ON public.payments, public.payment_events FROM PUBLIC, anon;
GRANT SELECT ON public.payments, public.payment_events TO authenticated;

DO $acceptance$
DECLARE
  v_policy_count integer;
BEGIN
  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c
          WHERE c.oid = 'public.payments'::regclass)
     OR NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c
             WHERE c.oid = 'public.payment_events'::regclass) THEN
    RAISE EXCEPTION 'FINANCIAL_ACCESS_ACCEPTANCE_FAILED: RLS is disabled';
  END IF;

  SELECT count(*)::integer INTO v_policy_count
  FROM pg_catalog.pg_policies p
  WHERE p.schemaname = 'public' AND p.tablename = 'payments'
    AND p.cmd IN ('ALL', 'SELECT')
    AND (p.roles @> ARRAY['authenticated']::name[]
      OR p.roles @> ARRAY['public']::name[]);
  IF v_policy_count <> 1 OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies p
    WHERE p.schemaname = 'public' AND p.tablename = 'payments'
      AND p.policyname = 'Read own or managerial payments'
      AND p.cmd = 'SELECT' AND p.roles = ARRAY['authenticated']::name[]
      AND position('access_global_manager' IN lower(coalesce(p.qual, ''))) > 0
      AND position('bookings' IN lower(coalesce(p.qual, ''))) > 0
      AND position('auth.uid' IN lower(coalesce(p.qual, ''))) > 0
  ) THEN
    RAISE EXCEPTION 'FINANCIAL_ACCESS_ACCEPTANCE_FAILED: payments policy is not owner/admin-or-own-booking only';
  END IF;

  SELECT count(*)::integer INTO v_policy_count
  FROM pg_catalog.pg_policies p
  WHERE p.schemaname = 'public' AND p.tablename = 'payment_events'
    AND p.cmd IN ('ALL', 'SELECT')
    AND (p.roles @> ARRAY['authenticated']::name[]
      OR p.roles @> ARRAY['public']::name[]);
  IF v_policy_count <> 1 OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies p
    WHERE p.schemaname = 'public' AND p.tablename = 'payment_events'
      AND p.policyname = 'Managers read payment events'
      AND p.cmd = 'SELECT' AND p.roles = ARRAY['authenticated']::name[]
      AND position('access_global_manager' IN lower(coalesce(p.qual, ''))) > 0
      AND position('is_staff' IN lower(coalesce(p.qual, ''))) = 0
  ) THEN
    RAISE EXCEPTION 'FINANCIAL_ACCESS_ACCEPTANCE_FAILED: payment events remain available only to verified global managers';
  END IF;

  IF has_table_privilege('anon', 'public.payments', 'SELECT')
     OR has_table_privilege('anon', 'public.payment_events', 'SELECT')
     OR EXISTS (
       SELECT 1
       FROM pg_catalog.pg_class c
       CROSS JOIN LATERAL pg_catalog.aclexplode(
         coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))
       ) acl
       WHERE c.oid IN ('public.payments'::regclass, 'public.payment_events'::regclass)
         AND acl.grantee = 0 AND acl.privilege_type = 'SELECT'
     ) THEN
    RAISE EXCEPTION 'FINANCIAL_ACCESS_ACCEPTANCE_FAILED: anon or PUBLIC retains a direct SELECT grant';
  END IF;
END
$acceptance$;

COMMIT;
