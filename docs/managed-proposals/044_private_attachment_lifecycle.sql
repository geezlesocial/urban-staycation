-- PROPOSAL ONLY. Apply only to an approved disposable test database.
-- Do not apply to hosted, persistent preview, production, or recovery projects.
-- Reuses existing parent records; this is one private attachment catalogue,
-- not a replacement for public property/CMS media or the video catalogue.
-- Parent authorization is checked against the live authenticated caller.
BEGIN;

DO $baseline$
BEGIN
  IF to_regclass('auth.users') IS NULL
     OR to_regprocedure('auth.uid()') IS NULL
     OR to_regclass('public.conversations') IS NULL
     OR to_regprocedure('public.access_thread(uuid)') IS NULL
     OR to_regprocedure('public.access_global_manager()') IS NULL
     OR to_regclass('storage.buckets') IS NULL
     OR to_regclass('storage.objects') IS NULL THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_REQUIRED_BASELINE_MISSING';
  END IF;
  IF to_regclass('public.private_attachment_schema_versions') IS NOT NULL
     OR to_regclass('public.private_attachment_settings') IS NOT NULL
     OR to_regclass('public.private_attachment_policies') IS NOT NULL
     OR to_regclass('public.private_attachments') IS NOT NULL
     OR to_regclass('public.private_attachment_inspection_jobs') IS NOT NULL
     OR to_regclass('public.private_attachment_events') IS NOT NULL THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_OBJECTS_ALREADY_EXIST_REVIEW_SCHEMA';
  END IF;
END
$baseline$;

CREATE TABLE public.private_attachment_schema_versions (
  version integer PRIMARY KEY CHECK (version=1),
  contract text NOT NULL CHECK (contract='044_private_attachment_lifecycle'),
  applied_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);

-- The global switch is intentionally false. A managed operator must separately
-- approve activation after storage credential and scanner acceptance.
CREATE TABLE public.private_attachment_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false,
  scanner_required boolean NOT NULL DEFAULT true,
  cleanup_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
INSERT INTO public.private_attachment_settings(singleton,enabled,scanner_required,cleanup_enabled)
VALUES(true,false,true,false);

-- Conservative ceilings can be changed only through the managed schema process.
-- No invented retention period is encoded here.
CREATE TABLE public.private_attachment_policies (
  context_kind text PRIMARY KEY CHECK (context_kind IN (
    'conversation','unit_task','guest_service_request','vendor_application','vendor_review_evidence'
  )),
  enabled boolean NOT NULL DEFAULT true,
  allowed_mime_types text[] NOT NULL CHECK (
    allowed_mime_types <@ ARRAY['image/jpeg','image/png','image/webp','application/pdf']::text[]
    AND cardinality(allowed_mime_types)>0
  ),
  max_file_bytes bigint NOT NULL CHECK (max_file_bytes BETWEEN 1 AND 15728640),
  max_context_files integer NOT NULL CHECK (max_context_files BETWEEN 1 AND 100),
  max_context_bytes bigint NOT NULL CHECK (max_context_bytes BETWEEN 1 AND 524288000),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
INSERT INTO public.private_attachment_policies
  (context_kind,allowed_mime_types,max_file_bytes,max_context_files,max_context_bytes)
VALUES
  ('conversation',ARRAY['image/jpeg','image/png','image/webp','application/pdf'],5242880,10,20971520),
  ('unit_task',ARRAY['image/jpeg','image/png','image/webp','application/pdf'],15728640,20,104857600),
  ('guest_service_request',ARRAY['image/jpeg','image/png','image/webp','application/pdf'],5242880,5,15728640),
  ('vendor_application',ARRAY['image/jpeg','image/png','image/webp','application/pdf'],10485760,10,52428800),
  ('vendor_review_evidence',ARRAY['image/jpeg','image/png','image/webp','application/pdf'],10485760,10,52428800);
UPDATE public.private_attachment_policies
  SET enabled=false WHERE context_kind<>'conversation';

CREATE TABLE public.private_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  context_kind text NOT NULL REFERENCES public.private_attachment_policies(context_kind),
  context_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  idempotency_key uuid NOT NULL,
  object_key text NOT NULL UNIQUE,
  original_filename text NOT NULL CHECK (
    length(btrim(original_filename)) BETWEEN 1 AND 180
    AND original_filename !~ '[/\\\\]'
    AND original_filename !~ '[[:cntrl:]]'
  ),
  expected_mime_type text NOT NULL CHECK (
    expected_mime_type IN ('image/jpeg','image/png','image/webp','application/pdf')
  ),
  expected_sha256_hex text NOT NULL CHECK (expected_sha256_hex ~ '^[0-9a-f]{64}$'),
  actual_mime_type text CHECK (
    actual_mime_type IS NULL OR actual_mime_type IN ('image/jpeg','image/png','image/webp','application/pdf')
  ),
  expected_size_bytes bigint NOT NULL CHECK (expected_size_bytes BETWEEN 1 AND 15728640),
  actual_size_bytes bigint CHECK (actual_size_bytes IS NULL OR actual_size_bytes BETWEEN 1 AND 15728640),
  sha256_hex text CHECK (sha256_hex IS NULL OR sha256_hex ~ '^[0-9a-f]{64}$'),
  lifecycle_state text NOT NULL DEFAULT 'uploading' CHECK (lifecycle_state IN (
    'uploading','quarantined','inspecting','available','rejected','failed','archived','retention_restricted'
  )),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  upload_expires_at timestamptz NOT NULL DEFAULT (pg_catalog.clock_timestamp()+interval '1 hour'),
  inspection_engine text CHECK (inspection_engine IS NULL OR inspection_engine ~ '^[a-zA-Z0-9_.-]{2,80}$'),
  inspection_version text CHECK (inspection_version IS NULL OR inspection_version ~ '^[a-zA-Z0-9_.+-]{1,80}$'),
  inspected_at timestamptz,
  safe_error_code text CHECK (safe_error_code IS NULL OR safe_error_code ~ '^[a-z0-9_-]{1,80}$'),
  retention_hold boolean NOT NULL DEFAULT false,
  restricted_reason text CHECK (restricted_reason IS NULL OR restricted_reason IN
    ('legal_hold','dispute','customer_request','business_request','other')),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  UNIQUE(context_kind,context_id,created_by,idempotency_key),
  CHECK (lifecycle_state NOT IN ('quarantined','inspecting','available','rejected','archived','retention_restricted')
    OR (actual_mime_type IS NOT NULL AND actual_size_bytes IS NOT NULL AND sha256_hex IS NOT NULL)),
  CHECK ((lifecycle_state='retention_restricted')=(retention_hold AND restricted_reason IS NOT NULL))
);
CREATE INDEX private_attachments_context_idx
  ON public.private_attachments(context_kind,context_id,created_at DESC,id);
CREATE INDEX private_attachments_expiry_idx
  ON public.private_attachments(upload_expires_at,id) WHERE lifecycle_state='uploading';

CREATE TABLE public.private_attachment_inspection_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attachment_id uuid NOT NULL UNIQUE REFERENCES public.private_attachments(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','complete','rejected','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  available_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  worker_id text CHECK (worker_id IS NULL OR worker_id ~ '^[A-Za-z0-9_-]{3,80}$'),
  lease_token uuid,
  lease_expires_at timestamptz,
  safe_error_code text CHECK (safe_error_code IS NULL OR safe_error_code ~ '^[a-z0-9_-]{1,80}$'),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  completed_at timestamptz,
  CHECK ((status='running')=(worker_id IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL))
);
CREATE INDEX private_attachment_inspection_queue_idx
  ON public.private_attachment_inspection_jobs(available_at,created_at,id)
  WHERE status IN ('queued','running');

-- Physical cleanup is separately gated, lease-fenced, bounded and limited to
-- cancelled or expired uploads that never acquired a conversation-message
-- reference. Completed/quarantined/available and retention-held records are
-- never eligible. Expired sessions receive a one-hour quiet period first.
CREATE TABLE public.private_attachment_upload_cleanup_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attachment_id uuid NOT NULL UNIQUE REFERENCES public.private_attachments(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','complete','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  available_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  worker_id text CHECK (worker_id IS NULL OR worker_id ~ '^[A-Za-z0-9_-]{3,80}$'),
  lease_token uuid,
  lease_expires_at timestamptz,
  safe_error_code text CHECK (safe_error_code IS NULL OR safe_error_code ~ '^[a-z0-9_-]{1,80}$'),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  completed_at timestamptz,
  CHECK ((status='running')=(worker_id IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL))
);
CREATE INDEX private_attachment_upload_cleanup_queue_idx
  ON public.private_attachment_upload_cleanup_jobs(available_at,created_at,id)
  WHERE status IN ('queued','running');

CREATE TABLE public.private_attachment_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  attachment_id uuid NOT NULL REFERENCES public.private_attachments(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'upload_authorized','upload_quarantined','inspection_started','inspection_available',
    'inspection_rejected','inspection_failed','download_authorized','archived','retention_restricted',
    'upload_cancelled','upload_expired','upload_cleanup_completed','upload_cleanup_failed'
  )),
  attachment_version integer NOT NULL CHECK (attachment_version>0),
  safe_details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (
    jsonb_typeof(safe_details)='object' AND octet_length(safe_details::text)<=2048
  ),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp()
);
CREATE INDEX private_attachment_events_history_idx
  ON public.private_attachment_events(attachment_id,created_at,id);

-- Context checks are centralized, but each branch preserves the parent record's
-- own membership, tenant scope, and AAL2 contract. Optional scope tables are
-- accessed with fixed dynamic statements so this core can be tested before a
-- gated vendor or operations proposal is present; a missing scope denies access.
CREATE FUNCTION public.private_attachment_actor_allowed(
  p_context_kind text,p_context_id uuid,p_actor uuid,p_write boolean
) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_allowed boolean:=false;
BEGIN
  IF p_actor IS NULL OR p_actor IS DISTINCT FROM auth.uid() OR p_context_id IS NULL THEN RETURN false; END IF;
  IF p_context_kind='conversation' THEN
    SELECT EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=p_context_id AND (
      c.user_id=p_actor
      OR public.access_thread(p_context_id)
    )) INTO v_allowed;
    IF p_write AND v_allowed THEN
      SELECT EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=p_context_id AND c.status='open' AND (
        c.user_id=p_actor
        OR (c.assigned_to=p_actor AND public.access_thread(p_context_id))
        OR public.access_global_manager()
      )) INTO v_allowed;
    END IF;
    RETURN v_allowed;
  ELSIF p_context_kind='unit_task' THEN
    IF to_regclass('public.unit_operational_tasks') IS NULL
       OR to_regprocedure('public.unit_operations_aal2_active()') IS NULL THEN RETURN false; END IF;
    EXECUTE $q$
      SELECT public.unit_operations_aal2_active() AND EXISTS(
        SELECT 1 FROM public.unit_operational_tasks t
        JOIN public.units u ON u.id=t.unit_id
        JOIN public.user_roles r ON r.user_id=$2
        WHERE t.id=$1 AND (
          (r.property_id IS NULL AND r.role IN ('owner','admin'))
          OR (r.property_id=u.property_id AND r.role IN ('admin','staff','housekeeping')
            AND (NOT $3 OR (t.status<>'completed' AND (t.assigned_user_id=$2 OR r.role IN ('admin')))))
        )
      )
    $q$ INTO v_allowed USING p_context_id,p_actor,p_write;
    RETURN coalesce(v_allowed,false);
  ELSIF p_context_kind='guest_service_request' THEN
    IF to_regclass('public.unit_service_requests') IS NULL THEN RETURN false; END IF;
    EXECUTE $q$
      SELECT EXISTS(SELECT 1 FROM public.unit_service_requests q
        WHERE q.id=$1 AND q.requester_id=$2
          AND (NOT $3 OR q.status IN ('open','acknowledged')))
        OR (to_regprocedure('public.unit_operations_aal2_active()') IS NOT NULL
          AND public.unit_operations_aal2_active() AND EXISTS(
            SELECT 1 FROM public.unit_service_requests q JOIN public.units u ON u.id=q.unit_id
            JOIN public.user_roles r ON r.user_id=$2 WHERE q.id=$1 AND (
              (r.property_id IS NULL AND r.role IN ('owner','admin'))
              OR (r.property_id=u.property_id AND r.role IN ('admin','staff','housekeeping')
                AND (NOT $3 OR q.status IN ('open','acknowledged','in_progress')))
            )))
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

CREATE FUNCTION public.begin_private_attachment_upload(
  p_context_kind text,p_context_id uuid,p_idempotency_key uuid,
  p_original_filename text,p_expected_size bigint,p_expected_mime text,p_expected_sha256_hex text
) RETURNS TABLE(attachment_id uuid,lifecycle_state text,attachment_version integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid(); v_policy public.private_attachment_policies%ROWTYPE;
  v_existing public.private_attachments%ROWTYPE; v_id uuid; v_key text;
  v_count bigint; v_bytes bigint; v_enabled boolean;
BEGIN
  SELECT s.enabled INTO v_enabled FROM public.private_attachment_settings s WHERE s.singleton;
  IF NOT coalesce(v_enabled,false) THEN RAISE EXCEPTION 'PRIVATE_ATTACHMENTS_DISABLED'; END IF;
  IF v_actor IS NULL OR p_idempotency_key IS NULL OR p_context_kind IS NULL OR p_context_id IS NULL
     OR p_expected_size IS NULL OR p_expected_mime IS NULL
     OR p_expected_sha256_hex IS NULL OR p_expected_sha256_hex !~ '^[0-9a-f]{64}$'
     OR length(btrim(coalesce(p_original_filename,''))) NOT BETWEEN 1 AND 180
     OR p_original_filename ~ '[/\\\\]' OR p_original_filename ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_INVALID_INPUT';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=v_actor
    AND u.email_confirmed_at IS NOT NULL AND NOT coalesce(u.is_anonymous,false)
    AND (u.banned_until IS NULL OR u.banned_until<=pg_catalog.statement_timestamp())) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_CONFIRMED_IDENTITY_REQUIRED';
  END IF;
  IF NOT public.private_attachment_actor_allowed(p_context_kind,p_context_id,v_actor,true) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_PARENT_ACCESS_DENIED';
  END IF;
  SELECT * INTO v_policy FROM public.private_attachment_policies p
    WHERE p.context_kind=p_context_kind AND p.enabled;
  IF NOT FOUND OR p_expected_mime<>ALL(v_policy.allowed_mime_types)
     OR p_expected_size<1 OR p_expected_size>v_policy.max_file_bytes THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_POLICY_REJECTED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_context_kind||':'||p_context_id::text,44044));
  SELECT * INTO v_existing FROM public.private_attachments a
    WHERE a.context_kind=p_context_kind AND a.context_id=p_context_id
      AND a.created_by=v_actor AND a.idempotency_key=p_idempotency_key FOR UPDATE;
  IF FOUND THEN
    IF v_existing.original_filename<>btrim(p_original_filename)
       OR v_existing.expected_size_bytes<>p_expected_size
       OR v_existing.expected_mime_type<>p_expected_mime
       OR v_existing.expected_sha256_hex<>p_expected_sha256_hex THEN
      RAISE EXCEPTION 'PRIVATE_ATTACHMENT_IDEMPOTENCY_KEY_REUSED';
    END IF;
    RETURN QUERY SELECT v_existing.id,v_existing.lifecycle_state,v_existing.version;
    RETURN;
  END IF;
  SELECT count(*),coalesce(sum(a.expected_size_bytes),0) INTO v_count,v_bytes
    FROM public.private_attachments a
    WHERE a.context_kind=p_context_kind AND a.context_id=p_context_id;
  IF v_count>=v_policy.max_context_files OR v_bytes+p_expected_size>v_policy.max_context_bytes THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_CONTEXT_QUOTA_EXCEEDED';
  END IF;
  v_id:=gen_random_uuid();
  v_key:=p_context_kind||'/'||p_context_id::text||'/'||v_id::text;
  INSERT INTO public.private_attachments(
    id,context_kind,context_id,created_by,idempotency_key,object_key,original_filename,
    expected_mime_type,expected_sha256_hex,expected_size_bytes
  ) VALUES(v_id,p_context_kind,p_context_id,v_actor,p_idempotency_key,v_key,
    btrim(p_original_filename),p_expected_mime,p_expected_sha256_hex,p_expected_size);
  INSERT INTO public.private_attachment_events(attachment_id,actor_user_id,event_type,attachment_version)
    VALUES(v_id,v_actor,'upload_authorized',1);
  RETURN QUERY SELECT v_id,'uploading'::text,1;
END
$$;

CREATE FUNCTION public.list_private_attachments(p_context_kind text,p_context_id uuid)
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
  ORDER BY a.created_at DESC,a.id;
END
$$;

CREATE FUNCTION public.authorize_private_attachment_download(p_attachment_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_attachment public.private_attachments%ROWTYPE;
BEGIN
  SELECT * INTO v_attachment FROM public.private_attachments a WHERE a.id=p_attachment_id;
  RETURN FOUND AND v_attachment.lifecycle_state='available'
    AND public.private_attachment_actor_allowed(
      v_attachment.context_kind,v_attachment.context_id,auth.uid(),false);
END
$$;

CREATE FUNCTION public.cancel_private_attachment_upload(p_attachment_id uuid,p_expected_version integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_attachment public.private_attachments%ROWTYPE;
BEGIN
  SELECT * INTO v_attachment FROM public.private_attachments a WHERE a.id=p_attachment_id FOR UPDATE;
  IF NOT FOUND OR v_attachment.version<>p_expected_version
     OR v_attachment.lifecycle_state<>'uploading'
     OR NOT public.private_attachment_actor_allowed(
       v_attachment.context_kind,v_attachment.context_id,auth.uid(),true) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_VERSION_OR_ACCESS_CONFLICT';
  END IF;
  UPDATE public.private_attachments SET lifecycle_state='failed',version=version+1,
    safe_error_code='upload_cancelled',updated_at=pg_catalog.clock_timestamp()
    WHERE id=p_attachment_id RETURNING version INTO p_expected_version;
  INSERT INTO public.private_attachment_events(attachment_id,actor_user_id,event_type,attachment_version)
    VALUES(p_attachment_id,auth.uid(),'upload_cancelled',p_expected_version);
  INSERT INTO public.private_attachment_upload_cleanup_jobs(attachment_id,available_at)
    VALUES(p_attachment_id,pg_catalog.statement_timestamp()+interval '1 hour')
    ON CONFLICT(attachment_id) DO NOTHING;
  RETURN p_expected_version;
END
$$;

-- Server-only transitions. The web service verifies actual uploaded bytes and
-- SHA-256 before calling finalization; browser roles cannot invoke these RPCs.
CREATE FUNCTION public.private_attachment_upload_target(p_attachment_id uuid)
RETURNS TABLE(bucket_id text,object_key text,expected_mime_type text,expected_size_bytes bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT 'private-attachments'::text,a.object_key,a.expected_mime_type,a.expected_size_bytes
  FROM public.private_attachments a
  WHERE a.id=p_attachment_id AND a.lifecycle_state='uploading'
    AND a.upload_expires_at>pg_catalog.statement_timestamp()
$$;

CREATE FUNCTION public.finalize_private_attachment_upload(
  p_attachment_id uuid,p_actual_mime_type text,p_actual_size_bytes bigint,p_sha256_hex text
) RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_attachment public.private_attachments%ROWTYPE; v_version integer;
BEGIN
  SELECT * INTO v_attachment FROM public.private_attachments a WHERE a.id=p_attachment_id FOR UPDATE;
  IF NOT FOUND OR v_attachment.lifecycle_state<>'uploading'
     OR v_attachment.upload_expires_at<=pg_catalog.statement_timestamp()
     OR p_actual_mime_type IS DISTINCT FROM v_attachment.expected_mime_type
     OR p_actual_size_bytes IS DISTINCT FROM v_attachment.expected_size_bytes
     OR p_sha256_hex IS DISTINCT FROM v_attachment.expected_sha256_hex
     OR NOT EXISTS(SELECT 1 FROM storage.objects o
       WHERE o.bucket_id='private-attachments' AND o.name=v_attachment.object_key) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_UPLOAD_VERIFICATION_FAILED';
  END IF;
  UPDATE public.private_attachments SET actual_mime_type=p_actual_mime_type,
    actual_size_bytes=p_actual_size_bytes,sha256_hex=p_sha256_hex,lifecycle_state='quarantined',
    version=version+1,updated_at=pg_catalog.clock_timestamp()
    WHERE id=p_attachment_id RETURNING version INTO v_version;
  INSERT INTO public.private_attachment_inspection_jobs(attachment_id) VALUES(p_attachment_id);
  INSERT INTO public.private_attachment_events(attachment_id,event_type,attachment_version,safe_details)
    VALUES(p_attachment_id,'upload_quarantined',v_version,
      pg_catalog.jsonb_build_object('mime_type',p_actual_mime_type,'size_bytes',p_actual_size_bytes));
  RETURN v_version;
END
$$;

CREATE FUNCTION public.claim_private_attachment_upload_cleanup(
  p_worker_id text,p_lease_token uuid,p_lease_seconds integer
) RETURNS TABLE(job_id uuid,attachment_id uuid,worker_id text,lease_token uuid,
  context_id uuid,bucket_id text,object_key text,expected_mime_type text,expected_size_bytes bigint,attempt integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_attachment public.private_attachments%ROWTYPE;
  v_job public.private_attachment_upload_cleanup_jobs%ROWTYPE;
BEGIN
  IF p_worker_id IS NULL OR p_worker_id !~ '^[A-Za-z0-9_-]{3,80}$' OR p_lease_token IS NULL
     OR p_lease_seconds NOT BETWEEN 30 AND 600 THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_CLEANUP_CLAIM_INVALID';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.private_attachment_settings s
      WHERE s.singleton AND s.enabled AND s.cleanup_enabled) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_CLEANUP_DISABLED';
  END IF;

  UPDATE public.private_attachment_upload_cleanup_jobs j SET status='failed',
    safe_error_code='cleanup_lease_expired',worker_id=NULL,lease_token=NULL,lease_expires_at=NULL,
    completed_at=pg_catalog.clock_timestamp(),updated_at=pg_catalog.clock_timestamp()
    WHERE j.status='running' AND j.attempts>=5
      AND j.lease_expires_at<=pg_catalog.statement_timestamp();

  -- Claim one expired, never-finalized session after a quiet period. Row locks
  -- serialize against finalization; the failed state permanently fences uploads.
  SELECT a.* INTO v_attachment FROM public.private_attachments a
    WHERE a.context_kind='conversation' AND a.lifecycle_state='uploading'
      AND a.upload_expires_at<=pg_catalog.statement_timestamp()-interval '1 hour'
      AND NOT EXISTS(SELECT 1 FROM public.messages m
        WHERE m.conversation_id=a.context_id AND m.body='attachment:'||a.id::text)
    ORDER BY a.upload_expires_at,a.id FOR UPDATE SKIP LOCKED LIMIT 1;
  IF FOUND THEN
    UPDATE public.private_attachments SET lifecycle_state='failed',safe_error_code='upload_expired',
      version=version+1,updated_at=pg_catalog.clock_timestamp()
      WHERE id=v_attachment.id RETURNING * INTO v_attachment;
    INSERT INTO public.private_attachment_events(attachment_id,event_type,attachment_version,safe_details)
      VALUES(v_attachment.id,'upload_expired',v_attachment.version,'{}'::jsonb);
    INSERT INTO public.private_attachment_upload_cleanup_jobs(attachment_id)
      VALUES(v_attachment.id) ON CONFLICT(attachment_id) DO NOTHING;
  END IF;

  SELECT a.* INTO v_attachment FROM public.private_attachments a
    JOIN public.private_attachment_upload_cleanup_jobs j ON j.attachment_id=a.id
    WHERE j.attempts<5 AND j.available_at<=pg_catalog.statement_timestamp()
      AND (j.status='queued' OR (j.status='running' AND j.lease_expires_at<=pg_catalog.statement_timestamp()))
      AND a.context_kind='conversation' AND a.lifecycle_state='failed'
      AND a.safe_error_code IN ('upload_cancelled','upload_expired')
      AND NOT a.retention_hold
      AND NOT EXISTS(SELECT 1 FROM public.messages m
        WHERE m.conversation_id=a.context_id AND m.body='attachment:'||a.id::text)
    ORDER BY j.available_at,j.created_at,j.id LIMIT 1 FOR UPDATE OF a SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT j.* INTO v_job FROM public.private_attachment_upload_cleanup_jobs j
    WHERE j.attachment_id=v_attachment.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRIVATE_ATTACHMENT_CLEANUP_JOB_MISSING'; END IF;
  IF NOT FOUND OR v_attachment.context_kind<>'conversation' OR v_attachment.lifecycle_state<>'failed'
     OR v_attachment.safe_error_code NOT IN ('upload_cancelled','upload_expired')
     OR EXISTS(SELECT 1 FROM public.messages m WHERE m.conversation_id=v_attachment.context_id
       AND m.body='attachment:'||v_attachment.id::text) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_CLEANUP_CANDIDATE_CHANGED';
  END IF;
  UPDATE public.private_attachment_upload_cleanup_jobs SET status='running',attempts=attempts+1,
    worker_id=p_worker_id,lease_token=p_lease_token,
    lease_expires_at=pg_catalog.statement_timestamp()+pg_catalog.make_interval(secs=>p_lease_seconds),
    safe_error_code=NULL,updated_at=pg_catalog.clock_timestamp()
    WHERE id=v_job.id RETURNING * INTO v_job;
  RETURN QUERY SELECT v_job.id,v_attachment.id,p_worker_id,p_lease_token,v_attachment.context_id,
    'private-attachments'::text,
    v_attachment.object_key,v_attachment.expected_mime_type,v_attachment.expected_size_bytes,v_job.attempts;
END
$$;

CREATE FUNCTION public.complete_private_attachment_upload_cleanup(
  p_job_id uuid,p_worker_id text,p_lease_token uuid
) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.private_attachment_upload_cleanup_jobs%ROWTYPE;
  v_attachment public.private_attachments%ROWTYPE;
BEGIN
  SELECT a.* INTO v_attachment FROM public.private_attachments a
    WHERE a.id=(SELECT j.attachment_id FROM public.private_attachment_upload_cleanup_jobs j
      WHERE j.id=p_job_id) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRIVATE_ATTACHMENT_CLEANUP_JOB_MISSING'; END IF;
  SELECT * INTO v_job FROM public.private_attachment_upload_cleanup_jobs j
    WHERE j.id=p_job_id FOR UPDATE;
  IF NOT FOUND OR v_job.status<>'running' OR v_job.worker_id IS DISTINCT FROM p_worker_id
     OR v_job.lease_token IS DISTINCT FROM p_lease_token
     OR v_job.lease_expires_at<=pg_catalog.statement_timestamp()
     OR v_job.attachment_id IS DISTINCT FROM v_attachment.id THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_CLEANUP_LEASE_LOST';
  END IF;
  IF NOT FOUND OR v_attachment.context_kind<>'conversation' OR v_attachment.lifecycle_state<>'failed'
     OR v_attachment.safe_error_code NOT IN ('upload_cancelled','upload_expired') OR v_attachment.retention_hold
     OR EXISTS(SELECT 1 FROM public.messages m WHERE m.conversation_id=v_attachment.context_id
       AND m.body='attachment:'||v_attachment.id::text)
     OR EXISTS(SELECT 1 FROM storage.objects o
       WHERE o.bucket_id='private-attachments' AND o.name=v_attachment.object_key) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_CLEANUP_POSTCONDITION_FAILED';
  END IF;
  UPDATE public.private_attachment_upload_cleanup_jobs SET status='complete',worker_id=NULL,lease_token=NULL,
    lease_expires_at=NULL,completed_at=pg_catalog.clock_timestamp(),safe_error_code=NULL,
    updated_at=pg_catalog.clock_timestamp() WHERE id=v_job.id;
  INSERT INTO public.private_attachment_events(attachment_id,event_type,attachment_version,safe_details)
    VALUES(v_attachment.id,'upload_cleanup_completed',v_attachment.version,'{}'::jsonb);
  RETURN true;
END
$$;

CREATE FUNCTION public.fail_private_attachment_upload_cleanup(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_safe_error_code text,p_retryable boolean
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.private_attachment_upload_cleanup_jobs%ROWTYPE; v_status text;
BEGIN
  IF p_safe_error_code IS NULL OR p_safe_error_code !~ '^[a-z0-9_-]{1,80}$' OR p_retryable IS NULL THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_CLEANUP_FAILURE_INVALID';
  END IF;
  SELECT * INTO v_job FROM public.private_attachment_upload_cleanup_jobs j
    WHERE j.id=p_job_id FOR UPDATE;
  IF NOT FOUND OR v_job.status<>'running' OR v_job.worker_id IS DISTINCT FROM p_worker_id
     OR v_job.lease_token IS DISTINCT FROM p_lease_token
     OR v_job.lease_expires_at<=pg_catalog.statement_timestamp() THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_CLEANUP_LEASE_LOST';
  END IF;
  v_status:=CASE WHEN p_retryable AND v_job.attempts<5 THEN 'queued' ELSE 'failed' END;
  UPDATE public.private_attachment_upload_cleanup_jobs SET status=v_status,
    safe_error_code=p_safe_error_code,
    available_at=CASE WHEN v_status='queued'
      THEN pg_catalog.statement_timestamp()+pg_catalog.make_interval(secs=>least(3600,30*power(2,attempts)::integer))
      ELSE available_at END,
    worker_id=NULL,lease_token=NULL,lease_expires_at=NULL,
    completed_at=CASE WHEN v_status='failed' THEN pg_catalog.clock_timestamp() ELSE NULL END,
    updated_at=pg_catalog.clock_timestamp() WHERE id=v_job.id;
  INSERT INTO public.private_attachment_events(attachment_id,event_type,attachment_version,safe_details)
    SELECT a.id,'upload_cleanup_failed',a.version,pg_catalog.jsonb_build_object(
      'error_code',p_safe_error_code,'retry_scheduled',v_status='queued','attempt',v_job.attempts)
    FROM public.private_attachments a WHERE a.id=v_job.attachment_id;
  RETURN v_status;
END
$$;

CREATE FUNCTION public.claim_private_attachment_inspection(
  p_worker_id text,p_lease_token uuid,p_lease_seconds integer
) RETURNS TABLE(job_id uuid,attachment_id uuid,object_key text,mime_type text,
  size_bytes bigint,sha256_hex text,attempt integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.private_attachment_inspection_jobs%ROWTYPE; v_attachment public.private_attachments%ROWTYPE;
BEGIN
  IF p_worker_id !~ '^[A-Za-z0-9_-]{3,80}$' OR p_lease_token IS NULL
     OR p_lease_seconds NOT BETWEEN 30 AND 600 THEN RAISE EXCEPTION 'PRIVATE_ATTACHMENT_WORKER_INPUT_INVALID'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.private_attachment_settings s WHERE s.singleton AND s.enabled AND s.scanner_required) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_INSPECTION_DISABLED';
  END IF;
  SELECT j.* INTO v_job FROM public.private_attachment_inspection_jobs j
    WHERE j.attempts<5 AND j.available_at<=pg_catalog.statement_timestamp()
      AND (j.status='queued' OR (j.status='running' AND j.lease_expires_at<=pg_catalog.statement_timestamp()))
    ORDER BY j.available_at,j.created_at,j.id FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.private_attachment_inspection_jobs SET status='running',attempts=attempts+1,
    worker_id=p_worker_id,lease_token=p_lease_token,
    lease_expires_at=pg_catalog.statement_timestamp()+pg_catalog.make_interval(secs=>p_lease_seconds),
    updated_at=pg_catalog.clock_timestamp() WHERE id=v_job.id RETURNING * INTO v_job;
  UPDATE public.private_attachments SET lifecycle_state='inspecting',version=version+1,
    updated_at=pg_catalog.clock_timestamp() WHERE id=v_job.attachment_id RETURNING * INTO v_attachment;
  INSERT INTO public.private_attachment_events(attachment_id,event_type,attachment_version)
    VALUES(v_attachment.id,'inspection_started',v_attachment.version);
  RETURN QUERY SELECT v_job.id,v_attachment.id,v_attachment.object_key,v_attachment.actual_mime_type,
    v_attachment.actual_size_bytes,v_attachment.sha256_hex,v_job.attempts;
END
$$;

CREATE FUNCTION public.finish_private_attachment_inspection(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_verdict text,p_engine text,p_engine_version text
) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.private_attachment_inspection_jobs%ROWTYPE; v_state text; v_version integer;
BEGIN
  SELECT * INTO v_job FROM public.private_attachment_inspection_jobs j
    WHERE j.id=p_job_id FOR UPDATE;
  IF NOT FOUND OR v_job.status<>'running' OR v_job.worker_id<>p_worker_id
     OR v_job.lease_token<>p_lease_token OR v_job.lease_expires_at<=pg_catalog.statement_timestamp()
     OR p_verdict IS NULL OR p_verdict NOT IN ('clean','malicious')
     OR p_engine IS NULL OR p_engine !~ '^[A-Za-z0-9_.-]{2,80}$'
     OR p_engine_version IS NULL OR p_engine_version !~ '^[A-Za-z0-9_.+-]{1,80}$' THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_INSPECTION_FENCE_OR_RESULT_INVALID';
  END IF;
  v_state:=CASE WHEN p_verdict='clean' THEN 'available' ELSE 'rejected' END;
  UPDATE public.private_attachment_inspection_jobs SET status=CASE WHEN p_verdict='clean' THEN 'complete' ELSE 'rejected' END,
    worker_id=NULL,lease_token=NULL,lease_expires_at=NULL,completed_at=pg_catalog.clock_timestamp(),
    updated_at=pg_catalog.clock_timestamp() WHERE id=p_job_id;
  UPDATE public.private_attachments SET lifecycle_state=v_state,inspection_engine=p_engine,
    inspection_version=p_engine_version,inspected_at=pg_catalog.clock_timestamp(),
    safe_error_code=CASE WHEN p_verdict='malicious' THEN 'inspection_rejected' ELSE NULL END,
    version=version+1,updated_at=pg_catalog.clock_timestamp()
    WHERE id=v_job.attachment_id RETURNING version INTO v_version;
  INSERT INTO public.private_attachment_events(attachment_id,event_type,attachment_version,safe_details)
    VALUES(v_job.attachment_id,CASE WHEN p_verdict='clean' THEN 'inspection_available' ELSE 'inspection_rejected' END,
      v_version,pg_catalog.jsonb_build_object('engine',p_engine,'engine_version',p_engine_version));
  RETURN v_state;
END
$$;

CREATE FUNCTION public.fail_private_attachment_inspection(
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
  v_state:=CASE WHEN v_job.attempts>=5 THEN 'failed' ELSE 'quarantined' END;
  UPDATE public.private_attachment_inspection_jobs SET status=CASE WHEN v_job.attempts>=5 THEN 'failed' ELSE 'queued' END,
    available_at=pg_catalog.statement_timestamp()+pg_catalog.make_interval(secs=>least(3600,30*power(2,v_job.attempts)::integer)),
    worker_id=NULL,lease_token=NULL,lease_expires_at=NULL,safe_error_code=p_safe_error_code,
    completed_at=CASE WHEN v_job.attempts>=5 THEN pg_catalog.clock_timestamp() ELSE NULL END,
    updated_at=pg_catalog.clock_timestamp() WHERE id=p_job_id;
  UPDATE public.private_attachments SET lifecycle_state=v_state,safe_error_code=p_safe_error_code,
    version=version+1,updated_at=pg_catalog.clock_timestamp()
    WHERE id=v_job.attachment_id RETURNING version INTO v_version;
  INSERT INTO public.private_attachment_events(attachment_id,event_type,attachment_version,safe_details)
    VALUES(v_job.attachment_id,'inspection_failed',v_version,
      pg_catalog.jsonb_build_object('error_code',p_safe_error_code,'attempt',v_job.attempts));
  RETURN v_state;
END
$$;

CREATE FUNCTION public.archive_private_attachment(p_attachment_id uuid,p_expected_version integer,p_reason text)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_attachment public.private_attachments%ROWTYPE; v_version integer;
BEGIN
  SELECT * INTO v_attachment FROM public.private_attachments a WHERE a.id=p_attachment_id FOR UPDATE;
  IF NOT FOUND OR v_attachment.version<>p_expected_version OR v_attachment.retention_hold
     OR v_attachment.lifecycle_state NOT IN ('quarantined','available','rejected','failed')
      OR p_reason IS NULL OR p_reason NOT IN ('legal_hold','dispute','customer_request','business_request','other')
     OR (v_attachment.context_kind='conversation' AND EXISTS(
       SELECT 1 FROM public.messages m WHERE m.conversation_id=v_attachment.context_id
         AND m.body='attachment:'||v_attachment.id::text))
     OR NOT public.private_attachment_actor_allowed(
       v_attachment.context_kind,v_attachment.context_id,auth.uid(),true) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_ARCHIVE_DENIED_OR_CONFLICT';
  END IF;
  UPDATE public.private_attachments SET lifecycle_state='archived',version=version+1,
    updated_at=pg_catalog.clock_timestamp() WHERE id=p_attachment_id RETURNING version INTO v_version;
  INSERT INTO public.private_attachment_events(attachment_id,actor_user_id,event_type,attachment_version,safe_details)
    VALUES(p_attachment_id,auth.uid(),'archived',v_version,pg_catalog.jsonb_build_object('reason_code',p_reason));
  RETURN v_version;
END
$$;

CREATE FUNCTION public.restrict_private_attachment_retention(
  p_attachment_id uuid,p_expected_version integer,p_reason text
) RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_attachment public.private_attachments%ROWTYPE; v_version integer;
BEGIN
  SELECT * INTO v_attachment FROM public.private_attachments a WHERE a.id=p_attachment_id FOR UPDATE;
  IF NOT FOUND OR v_attachment.version<>p_expected_version
     OR p_reason IS NULL OR p_reason NOT IN ('legal_hold','dispute','customer_request','business_request','other')
     OR NOT public.access_global_manager()
     OR EXISTS(SELECT 1 FROM public.private_attachment_upload_cleanup_jobs j
       WHERE j.attachment_id=v_attachment.id AND j.status IN ('running','complete')) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_RETENTION_RESTRICTION_DENIED_OR_CONFLICT';
  END IF;
  UPDATE public.private_attachments SET lifecycle_state='retention_restricted',retention_hold=true,
    restricted_reason=p_reason,version=version+1,updated_at=pg_catalog.clock_timestamp()
    WHERE id=p_attachment_id RETURNING version INTO v_version;
  UPDATE public.private_attachment_upload_cleanup_jobs SET status='failed',
    safe_error_code='retention_hold',completed_at=pg_catalog.clock_timestamp(),
    updated_at=pg_catalog.clock_timestamp()
    WHERE attachment_id=p_attachment_id AND status='queued';
  INSERT INTO public.private_attachment_events(attachment_id,actor_user_id,event_type,attachment_version,safe_details)
    VALUES(p_attachment_id,auth.uid(),'retention_restricted',v_version,
      pg_catalog.jsonb_build_object('reason_code',p_reason));
  RETURN v_version;
END
$$;

CREATE FUNCTION public.private_attachment_storage_target(p_attachment_id uuid)
RETURNS TABLE(bucket_id text,object_key text,mime_type text,size_bytes bigint,sha256_hex text,original_filename text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT 'private-attachments'::text,a.object_key,a.actual_mime_type,a.actual_size_bytes,a.sha256_hex,a.original_filename
  FROM public.private_attachments a WHERE a.id=p_attachment_id AND a.lifecycle_state='available'
$$;

CREATE FUNCTION public.record_private_attachment_download(p_attachment_id uuid,p_actor uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_version integer;
BEGIN
  IF p_actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.private_attachments a
      WHERE a.id=p_attachment_id AND a.lifecycle_state='available') THEN RETURN false; END IF;
  SELECT a.version INTO v_version FROM public.private_attachments a WHERE a.id=p_attachment_id;
  INSERT INTO public.private_attachment_events(attachment_id,actor_user_id,event_type,attachment_version)
    VALUES(p_attachment_id,p_actor,'download_authorized',v_version);
  RETURN true;
END
$$;

-- Storage remains private, and this proposal deliberately creates no browser
-- Storage RLS policies. Only the separately gated server credential can write.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('private-attachments','private-attachments',false,15728640,
  ARRAY['image/jpeg','image/png','image/webp','application/pdf']::text[])
ON CONFLICT(id) DO NOTHING;
DO $bucket$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM storage.buckets b WHERE b.id='private-attachments'
    AND b.name='private-attachments' AND b.public=false AND b.file_size_limit=15728640
    AND b.allowed_mime_types=ARRAY['image/jpeg','image/png','image/webp','application/pdf']::text[]) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_BUCKET_CONFIGURATION_MISMATCH';
  END IF;
END
$bucket$;

ALTER TABLE public.private_attachment_schema_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_attachment_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_attachment_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_attachment_inspection_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_attachment_upload_cleanup_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_attachment_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.private_attachment_schema_versions,public.private_attachment_settings,
  public.private_attachment_policies,public.private_attachments,
  public.private_attachment_inspection_jobs,public.private_attachment_upload_cleanup_jobs,
  public.private_attachment_events
  FROM PUBLIC,anon,authenticated,service_role;

REVOKE ALL ON FUNCTION public.private_attachment_actor_allowed(text,uuid,uuid,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.begin_private_attachment_upload(text,uuid,uuid,text,bigint,text,text)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.begin_private_attachment_upload(text,uuid,uuid,text,bigint,text,text)
  TO authenticated;
REVOKE ALL ON FUNCTION public.list_private_attachments(text,uuid),
  public.authorize_private_attachment_download(uuid),
  public.cancel_private_attachment_upload(uuid,integer),
  public.archive_private_attachment(uuid,integer,text),
  public.restrict_private_attachment_retention(uuid,integer,text)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.list_private_attachments(text,uuid),
  public.authorize_private_attachment_download(uuid),
  public.cancel_private_attachment_upload(uuid,integer),
  public.archive_private_attachment(uuid,integer,text),
  public.restrict_private_attachment_retention(uuid,integer,text)
  TO authenticated;
REVOKE ALL ON FUNCTION public.private_attachment_upload_target(uuid),
  public.finalize_private_attachment_upload(uuid,text,bigint,text),
  public.claim_private_attachment_inspection(text,uuid,integer),
  public.finish_private_attachment_inspection(uuid,text,uuid,text,text,text),
  public.fail_private_attachment_inspection(uuid,text,uuid,text),
  public.private_attachment_storage_target(uuid),
  public.record_private_attachment_download(uuid,uuid)
  FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.claim_private_attachment_upload_cleanup(text,uuid,integer),
  public.complete_private_attachment_upload_cleanup(uuid,text,uuid),
  public.fail_private_attachment_upload_cleanup(uuid,text,uuid,text,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.private_attachment_upload_target(uuid),
  public.finalize_private_attachment_upload(uuid,text,bigint,text),
  public.claim_private_attachment_inspection(text,uuid,integer),
  public.finish_private_attachment_inspection(uuid,text,uuid,text,text,text),
  public.fail_private_attachment_inspection(uuid,text,uuid,text),
  public.private_attachment_storage_target(uuid),
  public.record_private_attachment_download(uuid,uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_private_attachment_upload_cleanup(text,uuid,integer),
  public.complete_private_attachment_upload_cleanup(uuid,text,uuid),
  public.fail_private_attachment_upload_cleanup(uuid,text,uuid,text,boolean)
  TO service_role;

INSERT INTO public.private_attachment_schema_versions(version,contract)
VALUES(1,'044_private_attachment_lifecycle');
COMMENT ON TABLE public.private_attachments IS
  'Private, parent-scoped attachment lifecycle. Storage paths are never returned to browser callers.';
COMMENT ON TABLE public.private_attachment_inspection_jobs IS
  'Durable lease-fenced scanner queue. Files remain quarantined until an accepted scanner reports clean.';
COMMENT ON TABLE public.private_attachment_events IS
  'Sanitized lifecycle/access audit events; no document bytes, secrets, or storage paths.';
COMMENT ON TABLE public.private_attachment_upload_cleanup_jobs IS
  'Separately gated bounded cleanup queue for failed unreferenced conversation uploads; retained attachment tombstones are never deleted.';
COMMENT ON FUNCTION public.private_attachment_actor_allowed(text,uuid,uuid,boolean) IS
  'Internal parent-record authorization; fails closed when an optional managed context is absent.';
COMMIT;
