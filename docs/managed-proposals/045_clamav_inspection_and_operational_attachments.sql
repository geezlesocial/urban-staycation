-- PROPOSAL ONLY. Apply only to an approved disposable test database.
-- Extends Proposal 044; it reuses its catalog, private bucket, durable queue,
-- lease fencing, and parent authorization. It does not enable any environment.
BEGIN;

DO $baseline$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.private_attachment_schema_versions WHERE version=1)
     OR NOT EXISTS (SELECT 1 FROM public.private_attachment_settings
       WHERE singleton AND enabled=false AND scanner_required=true AND cleanup_enabled=false)
     OR to_regclass('public.unit_operational_tasks') IS NULL
     OR to_regclass('public.unit_service_requests') IS NULL
     OR to_regprocedure('public.unit_operations_aal2_active()') IS NULL THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_045_REQUIRED_BASELINE_MISSING';
  END IF;
  IF EXISTS (SELECT 1 FROM public.private_attachments WHERE lifecycle_state='available') THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_045_LEGACY_RELEASE_REQUIRES_REVIEW';
  END IF;
END
$baseline$;

ALTER TABLE public.private_attachment_settings
  ADD COLUMN operational_contexts_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.private_attachments
  ADD COLUMN inspected_sha256_hex text
    CHECK (inspected_sha256_hex IS NULL OR inspected_sha256_hex ~ '^[0-9a-f]{64}$'),
  ADD COLUMN signature_database_version text
    CHECK (signature_database_version IS NULL OR signature_database_version ~ '^[A-Za-z0-9_.=-]{1,80}$'),
  ADD COLUMN signature_database_updated_at timestamptz;

ALTER TABLE public.private_attachments
  DROP CONSTRAINT IF EXISTS private_attachments_lifecycle_state_check;
ALTER TABLE public.private_attachments
  ADD CONSTRAINT private_attachments_lifecycle_state_check CHECK (lifecycle_state IN (
    'uploading','quarantined','inspecting','retry_pending','available','rejected',
    'inspection_failed','failed','archived','retention_restricted'
  ));
ALTER TABLE public.private_attachments
  ADD CONSTRAINT private_attachments_release_evidence_check CHECK (
    lifecycle_state<>'available' OR (
      inspection_engine='clamav' AND inspection_version IS NOT NULL AND inspected_at IS NOT NULL
      AND inspected_sha256_hex=sha256_hex
      AND signature_database_version IS NOT NULL
      AND signature_database_updated_at IS NOT NULL
      AND signature_database_updated_at<=inspected_at + interval '5 minutes'
      AND inspected_at-signature_database_updated_at<=interval '48 hours'
    )
  );

-- Immutable intake and stored-byte identities prevent replacement or stale scan
-- completion from releasing different bytes under a previously inspected ID.
CREATE FUNCTION public.guard_private_attachment_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF ROW(NEW.context_kind,NEW.context_id,NEW.created_by,NEW.idempotency_key,NEW.object_key,
      NEW.original_filename,NEW.expected_mime_type,NEW.expected_sha256_hex,NEW.expected_size_bytes)
     IS DISTINCT FROM
     ROW(OLD.context_kind,OLD.context_id,OLD.created_by,OLD.idempotency_key,OLD.object_key,
      OLD.original_filename,OLD.expected_mime_type,OLD.expected_sha256_hex,OLD.expected_size_bytes) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_IDENTITY_IMMUTABLE';
  END IF;
  IF ROW(NEW.actual_mime_type,NEW.actual_size_bytes,NEW.sha256_hex)
     IS DISTINCT FROM ROW(OLD.actual_mime_type,OLD.actual_size_bytes,OLD.sha256_hex)
     AND NOT (OLD.lifecycle_state='uploading' AND NEW.lifecycle_state='quarantined'
       AND OLD.actual_mime_type IS NULL AND OLD.actual_size_bytes IS NULL AND OLD.sha256_hex IS NULL
       AND NEW.actual_mime_type=OLD.expected_mime_type
       AND NEW.actual_size_bytes=OLD.expected_size_bytes
       AND NEW.sha256_hex=OLD.expected_sha256_hex) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_STORED_IDENTITY_IMMUTABLE';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.guard_private_attachment_identity() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER private_attachment_identity_guard
  BEFORE UPDATE ON public.private_attachments
  FOR EACH ROW EXECUTE FUNCTION public.guard_private_attachment_identity();

-- Operational documents are least-privilege extensions of the same catalog.
-- Unit evidence requires fresh AAL2 and an active assignment or manager scope.
-- Guest-request evidence is visible to its requester and AAL2 property managers;
-- proposal 033 has no request-assignee column, so ordinary property staff are denied.
CREATE OR REPLACE FUNCTION public.private_attachment_actor_allowed(
  p_context_kind text,p_context_id uuid,p_actor uuid,p_write boolean
) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_allowed boolean:=false;
BEGIN
  IF p_actor IS NULL OR p_actor IS DISTINCT FROM auth.uid() OR p_context_id IS NULL THEN RETURN false; END IF;
  IF p_context_kind='conversation' THEN
    SELECT EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=p_context_id AND (
      c.user_id=p_actor OR public.access_thread(p_context_id)
    )) INTO v_allowed;
    IF p_write AND v_allowed THEN
      SELECT EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=p_context_id AND c.status='open' AND (
        c.user_id=p_actor OR (c.assigned_to=p_actor AND public.access_thread(p_context_id))
        OR public.access_global_manager()
      )) INTO v_allowed;
    END IF;
    RETURN v_allowed;
  ELSIF p_context_kind='unit_task' THEN
    IF NOT coalesce((SELECT s.operational_contexts_enabled FROM public.private_attachment_settings s
      WHERE s.singleton),false)
      OR to_regclass('public.unit_operational_tasks') IS NULL
      OR to_regprocedure('public.unit_operations_aal2_active()') IS NULL THEN RETURN false; END IF;
    EXECUTE $q$
      SELECT public.unit_operations_aal2_active() AND EXISTS(
        SELECT 1 FROM public.unit_operational_tasks t
        JOIN public.units u ON u.id=t.unit_id
        JOIN public.user_roles r ON r.user_id=$2
        WHERE t.id=$1 AND (
          (r.property_id IS NULL AND r.role IN ('owner','admin'))
          OR (r.property_id=u.property_id AND r.role='admin')
          OR (r.property_id=u.property_id AND r.role IN ('staff','housekeeping')
            AND t.assigned_user_id=$2)
        ) AND (NOT $3 OR t.status<>'completed')
      )
    $q$ INTO v_allowed USING p_context_id,p_actor,p_write;
    RETURN coalesce(v_allowed,false);
  ELSIF p_context_kind='guest_service_request' THEN
    IF NOT coalesce((SELECT s.operational_contexts_enabled FROM public.private_attachment_settings s
      WHERE s.singleton),false)
      OR to_regclass('public.unit_service_requests') IS NULL THEN RETURN false; END IF;
    EXECUTE $q$
      SELECT EXISTS(SELECT 1 FROM public.unit_service_requests q
        WHERE q.id=$1 AND q.requester_id=$2
          AND (NOT $3 OR q.status IN ('open','acknowledged')))
        OR (public.unit_operations_aal2_active() AND EXISTS(
          SELECT 1 FROM public.unit_service_requests q
          JOIN public.units u ON u.id=q.unit_id
          JOIN public.user_roles r ON r.user_id=$2
          WHERE q.id=$1 AND r.property_id=u.property_id AND r.role='admin'
            AND (NOT $3 OR q.status IN ('open','acknowledged','in_progress'))
        ))
        OR (public.unit_operations_aal2_active() AND public.access_global_manager()
          AND EXISTS(SELECT 1 FROM public.unit_service_requests q WHERE q.id=$1
            AND (NOT $3 OR q.status IN ('open','acknowledged','in_progress'))))
    $q$ INTO v_allowed USING p_context_id,p_actor,p_write;
    RETURN coalesce(v_allowed,false);
  ELSIF p_context_kind='vendor_application' THEN
    IF to_regclass('public.vendor_applications') IS NULL THEN RETURN false; END IF;
    EXECUTE $q$
      SELECT EXISTS(SELECT 1 FROM public.vendor_applications a WHERE a.id=$1
        AND a.applicant_user_id=$2 AND (NOT $3 OR a.status IN ('under_review','needs_information')))
        OR (NOT $3 AND public.access_global_manager())
        OR ($3 AND public.access_global_manager() AND EXISTS(
          SELECT 1 FROM public.vendor_applications a WHERE a.id=$1 AND a.status IN ('under_review','needs_information')))
    $q$ INTO v_allowed USING p_context_id,p_actor,p_write;
    RETURN coalesce(v_allowed,false);
  ELSIF p_context_kind='vendor_review_evidence' THEN
    IF to_regclass('public.vendor_applications') IS NULL OR NOT public.access_global_manager() THEN RETURN false; END IF;
    EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.vendor_applications WHERE id=$1 AND status IN (''under_review'',''needs_information''))'
      INTO v_allowed USING p_context_id;
    RETURN coalesce(v_allowed,false);
  END IF;
  RETURN false;
END
$$;
REVOKE ALL ON FUNCTION public.private_attachment_actor_allowed(text,uuid,uuid,boolean)
  FROM PUBLIC,anon,authenticated,service_role;

-- Attachment access is narrower than parent-request access: renters see only
-- evidence they uploaded themselves. An AAL2 property administrator/global
-- manager may review staff-uploaded evidence within the request's scope.
CREATE FUNCTION public.private_attachment_record_allowed(
  p_attachment_id uuid,p_actor uuid,p_write boolean
) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_attachment public.private_attachments%ROWTYPE;
  v_requester uuid; v_property_id uuid; v_manager boolean:=false;
BEGIN
  IF p_actor IS NULL OR p_actor IS DISTINCT FROM auth.uid() OR p_attachment_id IS NULL THEN
    RETURN false;
  END IF;
  SELECT * INTO v_attachment FROM public.private_attachments a WHERE a.id=p_attachment_id;
  IF NOT FOUND OR NOT public.private_attachment_actor_allowed(
    v_attachment.context_kind,v_attachment.context_id,p_actor,p_write
  ) THEN RETURN false; END IF;
  IF v_attachment.context_kind<>'guest_service_request' THEN RETURN true; END IF;

  SELECT q.requester_id,u.property_id INTO v_requester,v_property_id
    FROM public.unit_service_requests q JOIN public.units u ON u.id=q.unit_id
    WHERE q.id=v_attachment.context_id;
  IF NOT FOUND THEN RETURN false; END IF;
  IF v_attachment.created_by=p_actor THEN RETURN true; END IF;
  IF v_requester IS DISTINCT FROM p_actor THEN RETURN true; END IF;

  v_manager:=public.unit_operations_aal2_active() AND (
    public.access_global_manager() OR EXISTS(
      SELECT 1 FROM public.user_roles r WHERE r.user_id=p_actor
        AND r.role='admin' AND r.property_id=v_property_id
    )
  );
  RETURN coalesce(v_manager,false);
END
$$;
REVOKE ALL ON FUNCTION public.private_attachment_record_allowed(uuid,uuid,boolean)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.list_private_attachments(p_context_kind text,p_context_id uuid)
RETURNS TABLE(
  id uuid,context_kind text,context_id uuid,original_filename text,expected_mime_type text,
  actual_mime_type text,actual_size_bytes bigint,sha256_hex text,lifecycle_state text,
  version integer,created_by uuid,created_at timestamptz,updated_at timestamptz,
  inspected_at timestamptz,safe_error_code text
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.private_attachment_actor_allowed(p_context_kind,p_context_id,auth.uid(),false) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_PARENT_ACCESS_DENIED';
  END IF;
  RETURN QUERY SELECT a.id,a.context_kind,a.context_id,a.original_filename,a.expected_mime_type,
    a.actual_mime_type,a.actual_size_bytes,a.sha256_hex,a.lifecycle_state,a.version,a.created_by,
    a.created_at,a.updated_at,a.inspected_at,a.safe_error_code
  FROM public.private_attachments a WHERE a.context_kind=p_context_kind AND a.context_id=p_context_id
    AND public.private_attachment_record_allowed(a.id,auth.uid(),false)
  ORDER BY a.created_at DESC,a.id;
END
$$;

CREATE OR REPLACE FUNCTION public.authorize_private_attachment_download(p_attachment_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_attachment public.private_attachments%ROWTYPE;
BEGIN
  SELECT * INTO v_attachment FROM public.private_attachments a WHERE a.id=p_attachment_id;
  RETURN FOUND AND v_attachment.lifecycle_state='available'
    AND public.private_attachment_record_allowed(p_attachment_id,auth.uid(),false);
END
$$;

-- A clean result must bind the fenced job, original object SHA-256, verified
-- ClamAV engine version, and a fresh signed daily database version.
CREATE FUNCTION public.finish_private_attachment_inspection(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_verdict text,
  p_engine text,p_engine_version text,p_scanned_sha256_hex text,
  p_signature_database_version text,p_signature_database_updated_at timestamptz
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.private_attachment_inspection_jobs%ROWTYPE;
  v_attachment public.private_attachments%ROWTYPE; v_state text; v_version integer;
BEGIN
  SELECT * INTO v_job FROM public.private_attachment_inspection_jobs j WHERE j.id=p_job_id FOR UPDATE;
  IF NOT FOUND OR v_job.status<>'running' OR v_job.worker_id<>p_worker_id
     OR v_job.lease_token<>p_lease_token OR v_job.lease_expires_at<=pg_catalog.statement_timestamp()
     OR p_verdict IS NULL OR p_verdict NOT IN ('clean','malicious')
     OR p_engine IS DISTINCT FROM 'clamav'
     OR p_engine_version IS NULL OR p_engine_version !~ '^1\.5\.5$'
     OR p_signature_database_version IS NULL
     OR p_signature_database_version !~ '^(main-[0-9]+\.)?daily-[0-9]+(\.bytecode-[0-9]+)?$'
     OR p_signature_database_updated_at IS NULL
     OR p_signature_database_updated_at>pg_catalog.statement_timestamp()+interval '5 minutes'
     OR p_signature_database_updated_at<pg_catalog.statement_timestamp()-interval '48 hours'
     OR p_scanned_sha256_hex IS NULL OR p_scanned_sha256_hex !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_INSPECTION_EVIDENCE_INVALID';
  END IF;
  SELECT * INTO v_attachment FROM public.private_attachments a
    WHERE a.id=v_job.attachment_id FOR UPDATE;
  IF NOT FOUND OR v_attachment.lifecycle_state<>'inspecting'
     OR v_attachment.sha256_hex IS DISTINCT FROM p_scanned_sha256_hex
     OR v_attachment.actual_size_bytes<>v_attachment.expected_size_bytes THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_INSPECTED_IDENTITY_MISMATCH';
  END IF;
  v_state:=CASE WHEN p_verdict='clean' THEN 'available' ELSE 'rejected' END;
  UPDATE public.private_attachment_inspection_jobs SET
    status=CASE WHEN p_verdict='clean' THEN 'complete' ELSE 'rejected' END,
    worker_id=NULL,lease_token=NULL,lease_expires_at=NULL,completed_at=pg_catalog.clock_timestamp(),
    updated_at=pg_catalog.clock_timestamp(),safe_error_code=CASE WHEN p_verdict='malicious' THEN 'inspection_rejected' ELSE NULL END
    WHERE id=p_job_id;
  UPDATE public.private_attachments SET lifecycle_state=v_state,inspection_engine=p_engine,
    inspection_version=p_engine_version,inspected_at=pg_catalog.clock_timestamp(),
    inspected_sha256_hex=p_scanned_sha256_hex,
    signature_database_version=p_signature_database_version,
    signature_database_updated_at=p_signature_database_updated_at,
    safe_error_code=CASE WHEN p_verdict='malicious' THEN 'inspection_rejected' ELSE NULL END,
    version=version+1,updated_at=pg_catalog.clock_timestamp()
    WHERE id=v_attachment.id RETURNING version INTO v_version;
  INSERT INTO public.private_attachment_events(attachment_id,event_type,attachment_version,safe_details)
    VALUES(v_attachment.id,
      CASE WHEN p_verdict='clean' THEN 'inspection_available' ELSE 'inspection_rejected' END,
      v_version,pg_catalog.jsonb_build_object(
        'engine',p_engine,'engine_version',p_engine_version,
        'signature_database_version',p_signature_database_version));
  RETURN v_state;
END
$$;

-- The old six-argument RPC can no longer manufacture a clean result.
REVOKE ALL ON FUNCTION public.finish_private_attachment_inspection(uuid,text,uuid,text,text,text)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.finish_private_attachment_inspection(
  uuid,text,uuid,text,text,text,text,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.finish_private_attachment_inspection(
  uuid,text,uuid,text,text,text,text,text,timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.fail_private_attachment_inspection(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_safe_error_code text
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.private_attachment_inspection_jobs%ROWTYPE; v_state text; v_version integer;
BEGIN
  SELECT * INTO v_job FROM public.private_attachment_inspection_jobs j WHERE j.id=p_job_id FOR UPDATE;
  IF NOT FOUND OR v_job.status<>'running' OR v_job.worker_id<>p_worker_id
     OR v_job.lease_token<>p_lease_token OR v_job.lease_expires_at<=pg_catalog.statement_timestamp()
     OR p_safe_error_code IS NULL OR p_safe_error_code !~ '^[a-z0-9_-]{1,80}$' THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_INSPECTION_FENCE_OR_ERROR_INVALID';
  END IF;
  v_state:=CASE WHEN v_job.attempts>=5 THEN 'inspection_failed' ELSE 'retry_pending' END;
  UPDATE public.private_attachment_inspection_jobs SET
    status=CASE WHEN v_job.attempts>=5 THEN 'failed' ELSE 'queued' END,
    available_at=pg_catalog.statement_timestamp()+pg_catalog.make_interval(secs=>least(3600,30*power(2,v_job.attempts)::integer)),
    worker_id=NULL,lease_token=NULL,lease_expires_at=NULL,safe_error_code=p_safe_error_code,
    completed_at=CASE WHEN v_job.attempts>=5 THEN pg_catalog.clock_timestamp() ELSE NULL END,
    updated_at=pg_catalog.clock_timestamp() WHERE id=p_job_id;
  UPDATE public.private_attachments SET lifecycle_state=v_state,safe_error_code=p_safe_error_code,
    version=version+1,updated_at=pg_catalog.clock_timestamp()
    WHERE id=v_job.attachment_id RETURNING version INTO v_version;
  INSERT INTO public.private_attachment_events(attachment_id,event_type,attachment_version,safe_details)
    VALUES(v_job.attachment_id,'inspection_failed',v_version,
      pg_catalog.jsonb_build_object('error_code',p_safe_error_code,'attempt',v_job.attempts,
        'retry_scheduled',v_job.attempts<5));
  RETURN v_state;
END
$$;

CREATE OR REPLACE FUNCTION public.archive_private_attachment(
  p_attachment_id uuid,p_expected_version integer,p_reason text
) RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_attachment public.private_attachments%ROWTYPE; v_version integer;
BEGIN
  SELECT * INTO v_attachment FROM public.private_attachments a WHERE a.id=p_attachment_id FOR UPDATE;
  IF NOT FOUND OR v_attachment.version<>p_expected_version OR v_attachment.retention_hold
     OR v_attachment.lifecycle_state NOT IN (
       'quarantined','retry_pending','available','rejected','inspection_failed','failed')
     OR p_reason IS NULL OR p_reason NOT IN ('legal_hold','dispute','customer_request','business_request','other')
     OR (v_attachment.context_kind='conversation' AND EXISTS(
       SELECT 1 FROM public.messages m WHERE m.conversation_id=v_attachment.context_id
         AND m.body='attachment:'||v_attachment.id::text))
     OR NOT public.private_attachment_record_allowed(p_attachment_id,auth.uid(),true) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_ARCHIVE_DENIED_OR_CONFLICT';
  END IF;
  UPDATE public.private_attachments SET lifecycle_state='archived',version=version+1,
    updated_at=pg_catalog.clock_timestamp() WHERE id=p_attachment_id RETURNING version INTO v_version;
  INSERT INTO public.private_attachment_events(attachment_id,actor_user_id,event_type,attachment_version,safe_details)
    VALUES(p_attachment_id,auth.uid(),'archived',v_version,pg_catalog.jsonb_build_object('reason_code',p_reason));
  RETURN v_version;
END
$$;

ALTER TABLE public.private_attachment_schema_versions
  DROP CONSTRAINT IF EXISTS private_attachment_schema_versions_version_check,
  DROP CONSTRAINT IF EXISTS private_attachment_schema_versions_contract_check;
UPDATE public.private_attachment_schema_versions
  SET version=2,contract='045_clamav_inspection_operational_attachments' WHERE version=1;
ALTER TABLE public.private_attachment_schema_versions
  ADD CONSTRAINT private_attachment_schema_versions_version_check CHECK (version=2),
  ADD CONSTRAINT private_attachment_schema_versions_contract_check
    CHECK (contract='045_clamav_inspection_operational_attachments');

REVOKE ALL ON FUNCTION public.guard_private_attachment_identity()
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.private_attachment_actor_allowed(text,uuid,uuid,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.private_attachment_record_allowed(uuid,uuid,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO public.private_attachment_events(attachment_id,event_type,attachment_version,safe_details)
  SELECT a.id,'inspection_failed',a.version,
    pg_catalog.jsonb_build_object('error_code','reinspection_required_for_045')
  FROM public.private_attachments a WHERE a.lifecycle_state IN ('quarantined','retry_pending')
    AND NOT EXISTS (SELECT 1 FROM public.private_attachment_inspection_jobs j
      WHERE j.attachment_id=a.id AND j.status IN ('queued','running'));
INSERT INTO public.private_attachment_inspection_jobs(attachment_id)
  SELECT a.id FROM public.private_attachments a
  WHERE a.lifecycle_state IN ('quarantined','retry_pending')
    AND NOT EXISTS (SELECT 1 FROM public.private_attachment_inspection_jobs j WHERE j.attachment_id=a.id)
  ON CONFLICT(attachment_id) DO NOTHING;

COMMENT ON COLUMN public.private_attachments.inspected_sha256_hex IS
  'SHA-256 of the exact private Storage bytes verified immediately before and after inspection.';
COMMENT ON COLUMN public.private_attachments.signature_database_version IS
  'Sanitized ClamAV main/daily/bytecode signature database versions used by the worker.';
COMMENT ON COLUMN public.private_attachment_settings.operational_contexts_enabled IS
  'Separate fail-closed gate for task and guest service request evidence; defaults off.';
COMMIT;
