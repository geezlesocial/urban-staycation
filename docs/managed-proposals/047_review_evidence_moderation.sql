-- PROPOSAL ONLY. Apply only after Proposals 014, 044, 045 and 046 in a newly
-- initialized disposable database. Do not apply to persistent preview, hosted,
-- recovery, staging or production. All private review evidence gates remain off.
-- Reuses the canonical private attachment catalog and does not alter Storage.
BEGIN;

DO $baseline$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.private_attachment_schema_versions
      WHERE version=3 AND contract='046_vendor_and_review_private_evidence')
     OR to_regprocedure('public.access_verified_staff_identity()') IS NULL
     OR to_regprocedure('public.access_global_manager()') IS NULL
     OR to_regprocedure('public.private_attachment_actor_allowed(text,uuid,uuid,boolean)') IS NULL
     OR to_regprocedure('public.list_private_attachments(text,uuid)') IS NULL
     OR to_regprocedure('public.archive_private_attachment(uuid,integer,text)') IS NULL
     OR to_regclass('public.reviews') IS NULL
     OR to_regclass('public.bookings') IS NULL
     OR to_regclass('public.user_roles') IS NULL
     OR to_regclass('auth.sessions') IS NULL THEN
    RAISE EXCEPTION 'PRIVATE_REVIEW_047_REQUIRED_BASELINE_MISSING';
  END IF;
  IF to_regclass('public.private_review_moderation_events') IS NOT NULL
     OR to_regprocedure('public.access_review_session_current()') IS NOT NULL
     OR to_regprocedure('public.access_review_moderator(uuid)') IS NOT NULL
     OR to_regprocedure('public.list_review_moderation_queue(uuid)') IS NOT NULL
     OR to_regprocedure('public.moderate_private_review(uuid,text,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'PRIVATE_REVIEW_047_OBJECTS_ALREADY_EXIST_REVIEW';
  END IF;
  IF EXISTS (SELECT 1 FROM public.private_attachment_settings
      WHERE singleton AND (enabled OR review_evidence_enabled))
     OR EXISTS (SELECT 1 FROM public.private_attachment_policies
      WHERE context_kind='review_evidence' AND enabled) THEN
    RAISE EXCEPTION 'PRIVATE_REVIEW_047_GATE_MUST_REMAIN_CLOSED';
  END IF;
END
$baseline$;

-- Global owner/admin and the explicitly assigned property admin are the only
-- moderators. This delegates identity assurance to the accepted AAL2 helper
-- and also checks that the account has not been banned.
CREATE FUNCTION public.access_review_session_current()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE
    WHEN (auth.jwt()->>'session_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN EXISTS (SELECT 1 FROM auth.sessions s
      WHERE s.id=(auth.jwt()->>'session_id')::uuid AND s.user_id=auth.uid()
        AND (s.not_after IS NULL OR s.not_after>pg_catalog.statement_timestamp()))
    ELSE false
  END
$$;
REVOKE ALL ON FUNCTION public.access_review_session_current()
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.access_review_moderator(p_property_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT p_property_id IS NOT NULL
    AND public.access_verified_staff_identity()
    AND public.access_review_session_current()
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id=auth.uid()
      AND u.email_confirmed_at IS NOT NULL AND NOT coalesce(u.is_anonymous,false)
      AND (u.banned_until IS NULL OR u.banned_until<=pg_catalog.statement_timestamp()))
    AND (public.access_global_manager() OR EXISTS (
      SELECT 1 FROM public.user_roles r WHERE r.user_id=auth.uid()
        AND r.role='admin' AND r.property_id=p_property_id
    ))
$$;
REVOKE ALL ON FUNCTION public.access_review_moderator(uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.access_review_moderator(uuid) TO authenticated;

CREATE TABLE public.private_review_moderation_events (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  review_id uuid NOT NULL REFERENCES public.reviews(id) ON DELETE RESTRICT,
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  from_status text NOT NULL CHECK (from_status='pending'),
  to_status text NOT NULL CHECK (to_status IN ('published','rejected')),
  reason_code text CHECK (reason_code IS NULL OR reason_code IN
    ('privacy','policy','irrelevant','other')),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  CHECK (to_status<>'rejected' OR reason_code IS NOT NULL)
);
CREATE INDEX private_review_moderation_events_history_idx
  ON public.private_review_moderation_events(review_id,created_at,id);
ALTER TABLE public.private_review_moderation_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.private_review_moderation_events FROM PUBLIC,anon,authenticated,service_role;

-- The queue returns only the minimum review fields and the property/booking
-- identifiers required by an authorized moderator. A scoped moderator must
-- request a property explicitly and cannot enumerate the global queue.
CREATE FUNCTION public.list_review_moderation_queue(p_property_id uuid DEFAULT NULL)
RETURNS TABLE(
  id uuid,property_id uuid,property_name text,booking_id uuid,
  author_name text,rating integer,title text,body text,status text,created_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_property_id IS NULL THEN
    IF NOT (public.access_global_manager() AND public.access_review_session_current()) THEN
      RAISE EXCEPTION 'REVIEW_MODERATOR_AAL2_REQUIRED';
    END IF;
  ELSIF NOT public.access_review_moderator(p_property_id) THEN
    RAISE EXCEPTION 'REVIEW_MODERATOR_PROPERTY_SCOPE_DENIED';
  END IF;
  RETURN QUERY
    SELECT r.id,r.property_id,p.name,r.booking_id,r.author_name,r.rating,r.title,r.body,r.status,r.created_at
    FROM public.reviews r
    JOIN public.bookings b ON b.id=r.booking_id AND b.property_id=r.property_id AND b.user_id=r.user_id
    JOIN public.properties p ON p.id=r.property_id
    WHERE r.status='pending' AND r.booking_id IS NOT NULL
      AND (p_property_id IS NULL OR r.property_id=p_property_id)
      AND (public.access_global_manager() OR public.access_review_moderator(r.property_id))
    ORDER BY r.created_at,r.id;
END
$$;

CREATE FUNCTION public.list_private_review_moderation_events(p_review_id uuid)
RETURNS TABLE(id uuid,actor_user_id uuid,from_status text,to_status text,reason_code text,created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_property_id uuid;
BEGIN
  SELECT r.property_id INTO v_property_id FROM public.reviews r WHERE r.id=p_review_id;
  IF NOT FOUND OR NOT public.access_review_moderator(v_property_id) THEN
    RAISE EXCEPTION 'REVIEW_MODERATOR_PROPERTY_SCOPE_DENIED';
  END IF;
  RETURN QUERY SELECT e.id,e.actor_user_id,e.from_status,e.to_status,e.reason_code,e.created_at
    FROM public.private_review_moderation_events e
    WHERE e.review_id=p_review_id AND e.property_id=v_property_id
    ORDER BY e.created_at,e.id;
END
$$;

CREATE FUNCTION public.moderate_private_review(
  p_review_id uuid,p_decision text,p_reason_code text DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_property_id uuid; v_status text; v_review_user uuid; v_booking_user uuid; v_booking_property uuid;
BEGIN
  IF p_decision NOT IN ('published','rejected')
     OR p_decision IS NULL
     OR (p_reason_code IS NOT NULL AND p_reason_code NOT IN ('privacy','policy','irrelevant','other'))
     OR (p_decision='rejected' AND p_reason_code IS NULL) THEN
    RAISE EXCEPTION 'REVIEW_MODERATION_INPUT_INVALID';
  END IF;
  SELECT r.property_id,r.status,r.user_id,b.user_id,b.property_id
    INTO v_property_id,v_status,v_review_user,v_booking_user,v_booking_property
    FROM public.reviews r
    JOIN public.bookings b ON b.id=r.booking_id
    WHERE r.id=p_review_id FOR UPDATE OF r,b;
  IF NOT FOUND OR v_booking_user IS NULL OR v_review_user IS DISTINCT FROM v_booking_user
     OR v_property_id IS DISTINCT FROM v_booking_property THEN
    RAISE EXCEPTION 'REVIEW_BOOKING_OWNERSHIP_INVALID';
  END IF;
  IF NOT public.access_review_moderator(v_property_id) THEN
    RAISE EXCEPTION 'REVIEW_MODERATOR_PROPERTY_SCOPE_DENIED';
  END IF;
  IF v_status<>'pending' THEN RAISE EXCEPTION 'REVIEW_NOT_PENDING'; END IF;
  UPDATE public.reviews SET status=p_decision WHERE id=p_review_id AND status='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'REVIEW_CONCURRENT_DECISION'; END IF;
  INSERT INTO public.private_review_moderation_events(
    review_id,property_id,actor_user_id,from_status,to_status,reason_code
  ) VALUES(p_review_id,v_property_id,auth.uid(),'pending',p_decision,p_reason_code);
  RETURN p_decision;
END
$$;

-- Keep every existing attachment context authorization predicate and extend
-- only review_evidence to the property-scoped fresh-AAL2 moderator contract.
CREATE OR REPLACE FUNCTION public.private_attachment_actor_allowed(
  p_context_kind text,p_context_id uuid,p_actor uuid,p_write boolean
) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_allowed boolean:=false;
BEGIN
  IF p_actor IS NULL OR p_actor IS DISTINCT FROM auth.uid() OR p_context_id IS NULL THEN RETURN false; END IF;
  IF p_context_kind='conversation' THEN
    SELECT EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=p_context_id AND
      (c.user_id=p_actor OR public.access_thread(p_context_id))) INTO v_allowed;
    IF p_write AND v_allowed THEN
      SELECT EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=p_context_id AND c.status='open' AND
        (c.user_id=p_actor OR (c.assigned_to=p_actor AND public.access_thread(p_context_id))
          OR public.access_global_manager())) INTO v_allowed;
    END IF;
    RETURN v_allowed;
  ELSIF p_context_kind='unit_task' THEN
    IF NOT coalesce((SELECT s.operational_contexts_enabled FROM public.private_attachment_settings s
        WHERE s.singleton),false) OR to_regclass('public.unit_operational_tasks') IS NULL
       OR to_regprocedure('public.unit_operations_aal2_active()') IS NULL THEN RETURN false; END IF;
    EXECUTE $q$
      SELECT public.unit_operations_aal2_active() AND EXISTS(
        SELECT 1 FROM public.unit_operational_tasks t JOIN public.units u ON u.id=t.unit_id
        JOIN public.user_roles r ON r.user_id=$2 WHERE t.id=$1 AND (
          (r.property_id IS NULL AND r.role IN ('owner','admin'))
          OR (r.property_id=u.property_id AND r.role='admin')
          OR (r.property_id=u.property_id AND r.role IN ('staff','housekeeping') AND t.assigned_user_id=$2)
        ) AND (NOT $3 OR t.status<>'completed'))
    $q$ INTO v_allowed USING p_context_id,p_actor,p_write;
    RETURN coalesce(v_allowed,false);
  ELSIF p_context_kind='guest_service_request' THEN
    IF NOT coalesce((SELECT s.operational_contexts_enabled FROM public.private_attachment_settings s
        WHERE s.singleton),false) OR to_regclass('public.unit_service_requests') IS NULL THEN RETURN false; END IF;
    EXECUTE $q$
      SELECT EXISTS(SELECT 1 FROM public.unit_service_requests q WHERE q.id=$1 AND q.requester_id=$2
          AND (NOT $3 OR q.status IN ('open','acknowledged')))
        OR (public.unit_operations_aal2_active() AND EXISTS(
          SELECT 1 FROM public.unit_service_requests q JOIN public.units u ON u.id=q.unit_id
          JOIN public.user_roles r ON r.user_id=$2 WHERE q.id=$1 AND r.property_id=u.property_id
            AND r.role='admin' AND (NOT $3 OR q.status IN ('open','acknowledged','in_progress'))))
        OR (public.unit_operations_aal2_active() AND public.access_global_manager()
          AND EXISTS(SELECT 1 FROM public.unit_service_requests q WHERE q.id=$1
            AND (NOT $3 OR q.status IN ('open','acknowledged','in_progress'))))
    $q$ INTO v_allowed USING p_context_id,p_actor,p_write;
    RETURN coalesce(v_allowed,false);
  ELSIF p_context_kind='vendor_application' THEN
    IF NOT coalesce((SELECT s.vendor_documents_enabled FROM public.private_attachment_settings s
        WHERE s.singleton),false) OR to_regclass('public.vendor_applications') IS NULL THEN RETURN false; END IF;
    EXECUTE $q$
      SELECT EXISTS(SELECT 1 FROM public.vendor_applications a WHERE a.id=$1
        AND a.applicant_user_id=$2 AND (NOT $3 OR a.status IN ('under_review','needs_information')))
        OR (NOT $3 AND public.access_global_manager() AND EXISTS(
          SELECT 1 FROM public.vendor_applications a WHERE a.id=$1
            AND a.status IN ('under_review','needs_information','approved','rejected')))
        OR ($3 AND public.access_global_manager() AND EXISTS(
          SELECT 1 FROM public.vendor_applications a WHERE a.id=$1
            AND a.status IN ('under_review','needs_information')))
    $q$ INTO v_allowed USING p_context_id,p_actor,p_write;
    RETURN coalesce(v_allowed,false);
  ELSIF p_context_kind='review_evidence' THEN
    IF NOT coalesce((SELECT s.review_evidence_enabled FROM public.private_attachment_settings s
        WHERE s.singleton),false) OR to_regclass('public.reviews') IS NULL
       OR to_regclass('public.bookings') IS NULL THEN RETURN false; END IF;
    EXECUTE $q$
      SELECT EXISTS(SELECT 1 FROM public.reviews r JOIN public.bookings b ON b.id=r.booking_id
        WHERE r.id=$1 AND r.user_id=$2 AND b.user_id=$2 AND b.property_id=r.property_id
          AND (NOT $3 OR r.status='pending'))
        OR (NOT $3 AND EXISTS(SELECT 1 FROM public.reviews r JOIN public.bookings b ON b.id=r.booking_id
          WHERE r.id=$1 AND b.property_id=r.property_id AND b.user_id=r.user_id
            AND public.access_review_moderator(r.property_id)))
    $q$ INTO v_allowed USING p_context_id,p_actor,p_write;
    RETURN coalesce(v_allowed,false);
  ELSIF p_context_kind='vendor_review_evidence' THEN
    RETURN false;
  END IF;
  RETURN false;
END
$$;
REVOKE ALL ON FUNCTION public.private_attachment_actor_allowed(text,uuid,uuid,boolean)
  FROM PUBLIC,anon,authenticated,service_role;

-- Moderators can archive evidence through this audited catalog operation but
-- cannot use the shared upload authorization predicate to submit new evidence.
CREATE OR REPLACE FUNCTION public.archive_private_attachment(
  p_attachment_id uuid,p_expected_version integer,p_reason text
) RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_attachment public.private_attachments%ROWTYPE; v_version integer;
BEGIN
  SELECT * INTO v_attachment FROM public.private_attachments a WHERE a.id=p_attachment_id FOR UPDATE;
  IF NOT FOUND OR v_attachment.version<>p_expected_version OR v_attachment.retention_hold
     OR v_attachment.lifecycle_state NOT IN ('quarantined','available','rejected','failed')
      OR p_reason IS NULL OR p_reason NOT IN ('legal_hold','dispute','customer_request','business_request','other')
     OR (v_attachment.context_kind='conversation' AND EXISTS(
       SELECT 1 FROM public.messages m WHERE m.conversation_id=v_attachment.context_id
         AND m.body='attachment:'||v_attachment.id::text))
     OR NOT (
       public.private_attachment_actor_allowed(
         v_attachment.context_kind,v_attachment.context_id,auth.uid(),true)
       OR (v_attachment.context_kind='review_evidence'
         AND coalesce((SELECT s.review_evidence_enabled FROM public.private_attachment_settings s
           WHERE s.singleton),false)
         AND EXISTS(SELECT 1 FROM public.reviews r JOIN public.bookings b ON b.id=r.booking_id
           WHERE r.id=v_attachment.context_id AND b.id=r.booking_id
             AND b.property_id=r.property_id AND b.user_id=r.user_id
             AND public.access_review_moderator(r.property_id)))
     ) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_ARCHIVE_DENIED_OR_CONFLICT';
  END IF;
  UPDATE public.private_attachments SET lifecycle_state='archived',version=version+1,
    updated_at=pg_catalog.clock_timestamp() WHERE id=p_attachment_id RETURNING version INTO v_version;
  INSERT INTO public.private_attachment_events(attachment_id,actor_user_id,event_type,attachment_version,safe_details)
    VALUES(p_attachment_id,auth.uid(),'archived',v_version,pg_catalog.jsonb_build_object('reason_code',p_reason));
  RETURN v_version;
END
$$;

REVOKE ALL ON FUNCTION public.list_review_moderation_queue(uuid),
  public.list_private_review_moderation_events(uuid),
  public.moderate_private_review(uuid,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.list_review_moderation_queue(uuid),
  public.list_private_review_moderation_events(uuid),
  public.moderate_private_review(uuid,text,text) TO authenticated;

ALTER TABLE public.private_attachment_schema_versions
  DROP CONSTRAINT private_attachment_schema_versions_version_check,
  DROP CONSTRAINT private_attachment_schema_versions_contract_check;
UPDATE public.private_attachment_schema_versions SET version=4,
  contract='047_property_scoped_review_moderation' WHERE version=3;
ALTER TABLE public.private_attachment_schema_versions
  ADD CONSTRAINT private_attachment_schema_versions_version_check CHECK(version=4),
  ADD CONSTRAINT private_attachment_schema_versions_contract_check
    CHECK(contract='047_property_scoped_review_moderation');

COMMENT ON FUNCTION public.access_review_moderator(uuid) IS
  'Property-scoped review moderator requiring the accepted verified AAL2 identity contract; global owner/admin or assigned property admin only.';
COMMENT ON FUNCTION public.access_review_session_current() IS
  'Rejects a sign-out-revoked session row and an elapsed not_after. Supabase time-box/inactivity expiry may leave a row present; this predicate does not establish those settings.';
COMMENT ON TABLE public.private_review_moderation_events IS
  'Append-only security-definer review decisions. Direct API roles have no table privileges; private evidence stays in the canonical attachment catalog.';
COMMIT;
