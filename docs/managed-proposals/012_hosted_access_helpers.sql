-- PROPOSAL ONLY. Apply first (order 1) in the documented hosted reconciliation
-- package, after its read-only preflight matches the reported staging baseline.
-- It replaces authorization helper definitions only; no rows or policies change.
-- The functions remain caller-bound and require confirmed, active, TOTP-verified
-- AAL2 staff for privileged access. All object names are schema-qualified.
BEGIN;

DO $$
DECLARE
  v_property_definition text;
  v_thread_definition text;
  v_property_is_admin_only boolean;
  v_thread_has_open_desk_path boolean;
  v_property_is_target boolean;
  v_thread_is_target boolean;
  v_qual text;
  v_roles name[];
  v_command text;
  v_permissive text;
BEGIN
  IF to_regclass('public.user_roles') IS NULL
     OR to_regclass('public.properties') IS NULL
     OR to_regclass('public.bookings') IS NULL
     OR to_regclass('public.conversations') IS NULL
     OR to_regclass('auth.users') IS NULL
     OR to_regclass('auth.mfa_factors') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR to_regprocedure('auth.jwt()') IS NULL
     OR to_regprocedure('public.has_role(uuid,public.app_role)') IS NULL
     OR to_regprocedure('public.is_staff(uuid)') IS NULL
     OR to_regprocedure('public.access_global_manager()') IS NULL
     OR to_regprocedure('public.access_global_desk()') IS NULL
     OR to_regprocedure('public.access_property_manager(uuid)') IS NULL
     OR to_regprocedure('public.access_booking(uuid)') IS NULL
     OR to_regprocedure('public.access_thread(uuid)') IS NULL
     OR to_regprocedure('public.access_thread_agent(uuid)') IS NULL THEN
    RAISE EXCEPTION 'ACCESS_HELPER_RECONCILIATION_BASELINE_MISMATCH';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_roles'
      AND column_name = 'property_id'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'conversations'
      AND column_name = 'assigned_to'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'conversations'
      AND column_name = 'booking_id'
  ) THEN
    RAISE EXCEPTION 'ACCESS_HELPER_REQUIRED_COLUMN_MISSING';
  END IF;

  SELECT regexp_replace(lower(pg_get_functiondef(
    to_regprocedure('public.access_property_manager(uuid)'))), '[[:space:]]+', '', 'g'),
    regexp_replace(lower(pg_get_functiondef(
    to_regprocedure('public.access_thread(uuid)'))), '[[:space:]]+', '', 'g')
    INTO v_property_definition, v_thread_definition;
  v_property_is_admin_only := position('r.role=''admin''' IN v_property_definition) > 0
    AND position('r.role=''staff''' IN v_property_definition) = 0;
  v_thread_has_open_desk_path := position('access_global_desk' IN v_thread_definition) > 0
    AND position('status=''open''' IN v_thread_definition) > 0;
  v_property_is_target := position('r.rolein(''admin'',''staff'')' IN v_property_definition) > 0;
  v_thread_is_target := position('c.assigned_to=auth.uid()' IN v_thread_definition) > 0
    AND position('access_global_desk' IN v_thread_definition) > 0
    AND position('access_global_manager' IN v_thread_definition) > 0
    AND position('access_property_manager' IN v_thread_definition) > 0;
  IF NOT (v_property_is_admin_only OR v_property_is_target)
     OR NOT (v_thread_has_open_desk_path OR v_thread_is_target) THEN
    RAISE EXCEPTION 'ACCESS_HELPER_DEFINITION_DRIFT_REVIEW_REQUIRED';
  END IF;

  -- These signed-in policies are broader than the public inventory contract.
  -- Accept only the reported old policy shape or this package's exact target.
  SELECT qual, roles, cmd, permissive INTO v_qual, v_roles, v_command, v_permissive
    FROM pg_policies WHERE schemaname='public' AND tablename='properties'
      AND policyname='Signed-in reads published, staff all';
  IF FOUND THEN
    IF v_command <> 'SELECT' OR v_roles <> ARRAY['authenticated']::name[]
       OR v_permissive <> 'PERMISSIVE'
       OR position('status' IN lower(coalesce(v_qual,''))) = 0
       OR position('is_staff' IN lower(coalesce(v_qual,''))) = 0 THEN
      RAISE EXCEPTION 'PROPERTY_VISIBILITY_POLICY_DRIFT';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='properties' AND policyname='Authenticated read public or assigned properties'
      AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[]
      AND position('access_global_manager' IN lower(coalesce(qual,''))) > 0
      AND position('access_property_manager' IN lower(coalesce(qual,''))) > 0) THEN
    RAISE EXCEPTION 'PROPERTY_VISIBILITY_POLICY_BASELINE_DRIFT';
  END IF;

  SELECT qual, roles, cmd, permissive INTO v_qual, v_roles, v_command, v_permissive
    FROM pg_policies WHERE schemaname='public' AND tablename='property_images'
      AND policyname='Signed-in reads images';
  IF FOUND THEN
    IF v_command <> 'SELECT' OR v_roles <> ARRAY['authenticated']::name[]
       OR v_permissive <> 'PERMISSIVE'
       OR position('property_id' IN lower(coalesce(v_qual,''))) = 0
       OR position('properties' IN lower(coalesce(v_qual,''))) = 0 THEN
      RAISE EXCEPTION 'PROPERTY_IMAGE_VISIBILITY_POLICY_DRIFT';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='property_images'
        AND policyname='Authenticated read public or assigned property images'
      AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[]
      AND position('access_global_manager' IN lower(coalesce(qual,''))) > 0
      AND position('access_property_manager' IN lower(coalesce(qual,''))) > 0) THEN
    RAISE EXCEPTION 'PROPERTY_IMAGE_VISIBILITY_POLICY_BASELINE_DRIFT';
  END IF;

  SELECT qual, roles, cmd, permissive INTO v_qual, v_roles, v_command, v_permissive
    FROM pg_policies WHERE schemaname='public' AND tablename='units'
      AND policyname='Signed-in reads units';
  IF FOUND THEN
    IF v_command <> 'SELECT' OR v_roles <> ARRAY['authenticated']::name[]
       OR v_permissive <> 'PERMISSIVE'
       OR position('property_id' IN lower(coalesce(v_qual,''))) = 0
       OR position('properties' IN lower(coalesce(v_qual,''))) = 0 THEN
      RAISE EXCEPTION 'UNIT_VISIBILITY_POLICY_DRIFT';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='units' AND policyname='Authenticated read public or assigned units'
      AND cmd='SELECT' AND roles=ARRAY['authenticated']::name[]
      AND position('access_global_manager' IN lower(coalesce(qual,''))) > 0
      AND position('access_property_manager' IN lower(coalesce(qual,''))) > 0) THEN
    RAISE EXCEPTION 'UNIT_VISIBILITY_POLICY_BASELINE_DRIFT';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.access_verified_staff_identity()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL
    AND (auth.jwt()->>'aal') = 'aal2'
    AND EXISTS (
      SELECT 1 FROM auth.users u
      WHERE u.id = auth.uid()
        AND u.email_confirmed_at IS NOT NULL
        AND coalesce(u.is_anonymous, false) = false
        AND (u.banned_until IS NULL OR u.banned_until <= statement_timestamp())
    )
    AND EXISTS (
      SELECT 1 FROM auth.mfa_factors f
      WHERE f.user_id = auth.uid()
        AND f.factor_type = 'totp'
        AND f.status = 'verified'
    )
$$;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT _user_id = auth.uid() AND public.access_verified_staff_identity()
    AND EXISTS (
      SELECT 1 FROM public.user_roles r
      WHERE r.user_id = _user_id AND r.role = _role AND r.property_id IS NULL
    )
$$;

CREATE OR REPLACE FUNCTION public.is_staff(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT (
      current_setting('role', true) = 'service_role'
      OR (_user_id = auth.uid() AND public.access_verified_staff_identity())
    )
    AND EXISTS (
      SELECT 1 FROM public.user_roles r
      WHERE r.user_id = _user_id AND r.property_id IS NULL
        AND r.role IN ('owner','admin','staff','support')
    )
$$;

CREATE OR REPLACE FUNCTION public.access_global_manager()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.access_verified_staff_identity() AND EXISTS (
    SELECT 1 FROM public.user_roles r
    WHERE r.user_id = auth.uid() AND r.property_id IS NULL
      AND r.role IN ('owner','admin')
  )
$$;

CREATE OR REPLACE FUNCTION public.access_global_desk()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.access_verified_staff_identity() AND EXISTS (
    SELECT 1 FROM public.user_roles r
    WHERE r.user_id = auth.uid() AND r.property_id IS NULL
      AND r.role IN ('owner','admin','staff','support')
  )
$$;

CREATE OR REPLACE FUNCTION public.access_property_manager(p_property uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_property IS NOT NULL AND public.access_verified_staff_identity()
    AND EXISTS (
      SELECT 1 FROM public.user_roles r
      WHERE r.user_id = auth.uid() AND r.property_id = p_property
        AND r.role IN ('admin','staff')
    )
$$;

CREATE OR REPLACE FUNCTION public.access_booking(p_booking uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.bookings b
    WHERE b.id = p_booking
      AND (
        b.user_id = auth.uid()
        OR public.access_global_manager()
        OR public.access_property_manager(b.property_id)
      )
  )
$$;

CREATE OR REPLACE FUNCTION public.access_thread(p_thread uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conversations c
    WHERE c.id = p_thread
      AND (
        c.user_id = auth.uid()
        OR public.access_global_manager()
        OR (public.access_global_desk() AND c.assigned_to = auth.uid())
        OR (
          c.booking_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM public.bookings b
            WHERE b.id = c.booking_id
              AND public.access_property_manager(b.property_id)
          )
        )
      )
  )
$$;

CREATE OR REPLACE FUNCTION public.access_thread_agent(p_thread uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.access_global_desk() OR EXISTS (
    SELECT 1 FROM public.conversations c
    JOIN public.bookings b ON b.id = c.booking_id
    WHERE c.id = p_thread AND public.access_property_manager(b.property_id)
  )
$$;

REVOKE ALL ON FUNCTION public.access_verified_staff_identity() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_staff(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.access_global_manager() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.access_global_desk() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.access_property_manager(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.access_booking(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.access_thread(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.access_thread_agent(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.access_verified_staff_identity(),
  public.access_global_manager(), public.access_global_desk(),
  public.has_role(uuid, public.app_role), public.is_staff(uuid),
  public.access_property_manager(uuid), public.access_booking(uuid),
  public.access_thread(uuid), public.access_thread_agent(uuid)
  TO authenticated, service_role;

DROP POLICY IF EXISTS "Signed-in reads published, staff all" ON public.properties;
DROP POLICY IF EXISTS "Authenticated read public or assigned properties" ON public.properties;
CREATE POLICY "Authenticated read public or assigned properties" ON public.properties
  FOR SELECT TO authenticated USING (
    status='published'
    OR (SELECT public.access_global_manager())
    OR (SELECT public.access_property_manager(id))
  );

DROP POLICY IF EXISTS "Signed-in reads images" ON public.property_images;
DROP POLICY IF EXISTS "Authenticated read public or assigned property images" ON public.property_images;
CREATE POLICY "Authenticated read public or assigned property images" ON public.property_images
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.properties p
      WHERE p.id=property_id AND (
        p.status='published'
        OR (SELECT public.access_global_manager())
        OR (SELECT public.access_property_manager(p.id))
      )
    )
  );

DROP POLICY IF EXISTS "Signed-in reads units" ON public.units;
DROP POLICY IF EXISTS "Authenticated read public or assigned units" ON public.units;
CREATE POLICY "Authenticated read public or assigned units" ON public.units
  FOR SELECT TO authenticated USING (
    (
      is_active AND EXISTS (
        SELECT 1 FROM public.properties p
        WHERE p.id=property_id AND p.status='published'
      )
    )
    OR (SELECT public.access_global_manager())
    OR (SELECT public.access_property_manager(property_id))
  );

COMMIT;
