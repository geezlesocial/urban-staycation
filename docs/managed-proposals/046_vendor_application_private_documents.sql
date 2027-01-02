-- PROPOSAL ONLY. Apply only after Proposals 014, 044 and 045 in a newly
-- initialized disposable database. Never apply to preview, hosted, recovery,
-- staging or production. No gate is enabled by this proposal.
-- Reuses the existing private attachment catalogue, bucket, scanner queue,
-- digest-bound release and authorized delivery. Legacy vendor objects are kept.
BEGIN;

DO $baseline$
BEGIN
  IF to_regclass('public.vendor_applications') IS NULL
     OR to_regclass('public.vendor_application_documents') IS NULL
     OR to_regclass('public.vendor_application_events') IS NULL
     OR to_regclass('public.private_attachment_schema_versions') IS NULL
     OR to_regclass('public.private_attachment_settings') IS NULL
     OR to_regclass('public.private_attachment_policies') IS NULL
     OR to_regclass('public.private_attachments') IS NULL
     OR to_regclass('public.private_attachment_events') IS NULL
     OR to_regclass('public.unit_operational_tasks') IS NULL
     OR to_regclass('public.unit_service_requests') IS NULL
     OR to_regclass('public.reviews') IS NULL
     OR to_regclass('public.bookings') IS NULL
     OR to_regclass('storage.buckets') IS NULL
     OR to_regclass('storage.objects') IS NULL
     OR to_regprocedure('public.access_global_manager()') IS NULL
     OR to_regprocedure('public.begin_private_attachment_upload(text,uuid,uuid,text,bigint,text,text)') IS NULL
     OR to_regprocedure('public.private_attachment_record_allowed(uuid,uuid,boolean)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.private_attachment_schema_versions
       WHERE version=2 AND contract='045_clamav_inspection_operational_attachments') THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_046_REQUIRED_BASELINE_MISSING';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.private_attachment_settings
      WHERE singleton AND enabled=false AND scanner_required=true
        AND cleanup_enabled=false AND operational_contexts_enabled=false)
     OR EXISTS (SELECT 1 FROM public.private_attachment_policies
       WHERE context_kind IN ('vendor_application','vendor_review_evidence') AND enabled) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_046_FAIL_CLOSED_BASELINE_UNEXPECTED';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid='public.private_attachment_settings'::regclass
        AND attname IN ('vendor_documents_enabled','review_evidence_enabled') AND NOT attisdropped)
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid='public.private_attachments'::regclass
        AND attname IN ('document_category','document_description') AND NOT attisdropped)
     OR to_regprocedure('public.private_attachment_delivery_target(uuid)') IS NOT NULL
     OR to_regprocedure('public.private_attachment_begin_upload_scoped(text,uuid,uuid,text,bigint,text,text,text,text)') IS NOT NULL
     OR to_regprocedure('public.begin_vendor_application_document_upload(uuid,uuid,text,bigint,text,text,text,text)') IS NOT NULL
     OR to_regprocedure('public.begin_private_review_evidence_upload(uuid,uuid,text,bigint,text,text,text,text)') IS NOT NULL
     OR to_regprocedure('public.list_my_vendor_applications()') IS NOT NULL
     OR to_regprocedure('public.list_vendor_application_review_queue()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.private_attachments
        WHERE context_kind IN ('vendor_application','review_evidence')) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_046_OBJECTS_OR_ROWS_ALREADY_EXIST_REVIEW';
  END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_application_documents)
     OR EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id='vendor-application-documents') THEN
    RAISE EXCEPTION 'LEGACY_VENDOR_DOCUMENTS_OR_OBJECTS_PRESENT_REVIEW_MIGRATION';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets
      WHERE id='vendor-application-documents' AND public=false)
     OR (SELECT count(*) FROM pg_catalog.pg_policies
       WHERE schemaname='storage' AND tablename='objects'
         AND policyname IN ('vendor_application_documents_select',
           'vendor_application_documents_insert','vendor_application_documents_delete_unregistered')) <> 3 THEN
    RAISE EXCEPTION 'LEGACY_VENDOR_DOCUMENT_STORAGE_BASELINE_UNEXPECTED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid='public.reviews'::regclass AND attname='booking_id' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid='public.reviews'::regclass AND attname='user_id' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid='public.bookings'::regclass AND attname='user_id' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'REVIEW_EVIDENCE_BOOKING_OWNERSHIP_CONTRACT_MISSING';
  END IF;
END
$baseline$;

ALTER TABLE public.private_attachment_settings
  ADD COLUMN vendor_documents_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN review_evidence_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.private_attachment_policies
  DROP CONSTRAINT private_attachment_policies_context_kind_check;
ALTER TABLE public.private_attachment_policies
  ADD CONSTRAINT private_attachment_policies_context_kind_check CHECK (context_kind IN (
    'conversation','unit_task','guest_service_request','vendor_application',
    'vendor_review_evidence','review_evidence'
  ));
INSERT INTO public.private_attachment_policies
  (context_kind,enabled,allowed_mime_types,max_file_bytes,max_context_files,max_context_bytes)
VALUES ('review_evidence',false,
  ARRAY['image/jpeg','image/png','image/webp','application/pdf'],10485760,5,52428800);

ALTER TABLE public.private_attachments
  ADD COLUMN document_category text,
  ADD COLUMN document_description text,
  ADD CONSTRAINT private_attachments_restricted_metadata_check CHECK (
    (context_kind='vendor_application'
      AND document_category IN ('business_registration','tax_document','insurance',
        'property_authorization','other')
      AND length(btrim(coalesce(document_description,''))) BETWEEN 5 AND 500
      AND document_description !~ '[[:cntrl:]]')
    OR (context_kind='review_evidence'
      AND document_category IN ('check_in','cleanliness','damage','safety','other')
      AND length(btrim(coalesce(document_description,''))) BETWEEN 5 AND 500
      AND document_description !~ '[[:cntrl:]]')
    OR (context_kind NOT IN ('vendor_application','review_evidence')
      AND document_category IS NULL AND document_description IS NULL)
  );

-- Supabase owns storage.objects with supabase_storage_admin; the normal
-- postgres migration role cannot alter its policies. Leave that managed table
-- untouched. The legacy policies require a caller-visible vendor_applications
-- row, so removing client SELECT on the parent makes direct legacy Storage
-- reads/writes fail closed. Current screens use the narrow definer RPCs below.
REVOKE ALL ON public.vendor_application_documents FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.register_vendor_application_document(uuid,text,text,text,bigint,text)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE SELECT ON public.vendor_applications FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.list_my_vendor_applications()
RETURNS TABLE(
  id uuid,applicant_user_id uuid,legal_name text,display_name text,contact_email text,
  country_code text,business_description text,status text,version integer,
  information_request text,applicant_response text,submitted_at timestamptz,
  updated_at timestamptz,reviewed_at timestamptz,decision_reason text
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT a.id,a.applicant_user_id,a.legal_name,a.display_name,a.contact_email,
    a.country_code,a.business_description,a.status,a.version,a.information_request,
    a.applicant_response,a.submitted_at,a.updated_at,a.reviewed_at,a.decision_reason
  FROM public.vendor_applications a
  WHERE a.applicant_user_id=(SELECT auth.uid())
    AND EXISTS(SELECT 1 FROM auth.users u WHERE u.id=(SELECT auth.uid())
      AND u.email_confirmed_at IS NOT NULL AND NOT coalesce(u.is_anonymous,false)
      AND (u.banned_until IS NULL OR u.banned_until<=pg_catalog.statement_timestamp()))
  ORDER BY a.submitted_at DESC,a.id DESC
$$;

CREATE FUNCTION public.list_vendor_application_review_queue()
RETURNS TABLE(
  id uuid,applicant_user_id uuid,legal_name text,display_name text,contact_email text,
  country_code text,business_description text,status text,version integer,
  information_request text,applicant_response text,submitted_at timestamptz,
  updated_at timestamptz,reviewed_at timestamptz,decision_reason text
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.access_global_manager() THEN RAISE EXCEPTION 'VENDOR_MANAGER_AAL2_REQUIRED'; END IF;
  RETURN QUERY SELECT a.id,a.applicant_user_id,a.legal_name,a.display_name,a.contact_email,
    a.country_code,a.business_description,a.status,a.version,a.information_request,
    a.applicant_response,a.submitted_at,a.updated_at,a.reviewed_at,a.decision_reason
  FROM public.vendor_applications a
  WHERE a.status IN ('under_review','needs_information')
  ORDER BY a.submitted_at DESC,a.id DESC;
END
$$;
REVOKE ALL ON FUNCTION public.list_my_vendor_applications() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.list_my_vendor_applications() TO authenticated;
REVOKE ALL ON FUNCTION public.list_vendor_application_review_queue() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.list_vendor_application_review_queue() TO authenticated;

-- Keep the accepted conversation and operational predicates. Vendor applicants
-- are scoped to their own open application; reviewer access is fresh AAL2 via
-- access_global_manager(). Review evidence is tied to the review author AND the
-- same booking owner, and only pending reviews accept new evidence.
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
        WHERE r.id=$1 AND r.user_id=$2 AND b.user_id=$2
          AND (NOT $3 OR r.status='pending'))
        OR (public.access_global_manager() AND EXISTS(
          SELECT 1 FROM public.reviews r WHERE r.id=$1))
    $q$ INTO v_allowed USING p_context_id,p_actor,p_write;
    RETURN coalesce(v_allowed,false);
  ELSIF p_context_kind='vendor_review_evidence' THEN
    -- This legacy context has no vendor-review evidence parent contract.
    RETURN false;
  END IF;
  RETURN false;
END
$$;
REVOKE ALL ON FUNCTION public.private_attachment_actor_allowed(text,uuid,uuid,boolean)
  FROM PUBLIC,anon,authenticated,service_role;

-- Internal shared insert path. Browser roles cannot execute it directly. The
-- public generic RPC rejects metadata-bearing contexts; dedicated wrappers
-- validate ownership and insert category/description in the same transaction.
CREATE FUNCTION public.private_attachment_begin_upload_scoped(
  p_context_kind text,p_context_id uuid,p_idempotency_key uuid,p_original_filename text,
  p_expected_size bigint,p_expected_mime text,p_expected_sha256_hex text,
  p_document_category text,p_document_description text
) RETURNS TABLE(attachment_id uuid,lifecycle_state text,attachment_version integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid(); v_policy public.private_attachment_policies%ROWTYPE;
  v_existing public.private_attachments%ROWTYPE; v_id uuid; v_key text;
  v_count bigint; v_bytes bigint; v_enabled boolean;
BEGIN
  SELECT s.enabled INTO v_enabled FROM public.private_attachment_settings s WHERE s.singleton;
  IF NOT coalesce(v_enabled,false) THEN RAISE EXCEPTION 'PRIVATE_ATTACHMENTS_DISABLED'; END IF;
  IF p_context_kind='vendor_application'
     AND NOT coalesce((SELECT s.vendor_documents_enabled FROM public.private_attachment_settings s WHERE s.singleton),false) THEN
    RAISE EXCEPTION 'PRIVATE_VENDOR_DOCUMENTS_DISABLED';
  ELSIF p_context_kind='review_evidence'
     AND NOT coalesce((SELECT s.review_evidence_enabled FROM public.private_attachment_settings s WHERE s.singleton),false) THEN
    RAISE EXCEPTION 'PRIVATE_REVIEW_EVIDENCE_DISABLED';
  END IF;
  IF v_actor IS NULL OR p_idempotency_key IS NULL OR p_context_kind IS NULL OR p_context_id IS NULL
     OR p_expected_size IS NULL OR p_expected_mime IS NULL OR p_expected_sha256_hex IS NULL
     OR p_expected_sha256_hex !~ '^[0-9a-f]{64}$'
     OR length(btrim(coalesce(p_original_filename,''))) NOT BETWEEN 1 AND 180
     OR p_original_filename ~ '[/\\]' OR p_original_filename ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_INVALID_INPUT';
  END IF;
  IF p_context_kind IN ('vendor_application','review_evidence') THEN
    IF p_document_category IS NULL OR p_document_description IS NULL
       OR length(btrim(p_document_description)) NOT BETWEEN 5 AND 500
       OR p_document_description ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION 'PRIVATE_RESTRICTED_ATTACHMENT_METADATA_INVALID';
    END IF;
    IF (p_context_kind='vendor_application' AND p_document_category NOT IN
        ('business_registration','tax_document','insurance','property_authorization','other'))
       OR (p_context_kind='review_evidence' AND p_document_category NOT IN
        ('check_in','cleanliness','damage','safety','other')) THEN
      RAISE EXCEPTION 'PRIVATE_RESTRICTED_ATTACHMENT_CATEGORY_INVALID';
    END IF;
  ELSIF p_document_category IS NOT NULL OR p_document_description IS NOT NULL THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_METADATA_NOT_ALLOWED';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=v_actor AND u.email_confirmed_at IS NOT NULL
      AND NOT coalesce(u.is_anonymous,false)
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
       OR v_existing.expected_sha256_hex<>p_expected_sha256_hex
       OR v_existing.document_category IS DISTINCT FROM p_document_category
       OR v_existing.document_description IS DISTINCT FROM btrim(p_document_description) THEN
      RAISE EXCEPTION 'PRIVATE_ATTACHMENT_IDEMPOTENCY_KEY_REUSED';
    END IF;
    RETURN QUERY SELECT v_existing.id,v_existing.lifecycle_state,v_existing.version;
    RETURN;
  END IF;
  SELECT count(*),coalesce(sum(a.expected_size_bytes),0) INTO v_count,v_bytes
    FROM public.private_attachments a WHERE a.context_kind=p_context_kind AND a.context_id=p_context_id;
  IF v_count>=v_policy.max_context_files OR v_bytes+p_expected_size>v_policy.max_context_bytes THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_CONTEXT_QUOTA_EXCEEDED';
  END IF;
  v_id:=pg_catalog.gen_random_uuid();
  v_key:=p_context_kind||'/'||p_context_id::text||'/'||v_id::text;
  INSERT INTO public.private_attachments(
    id,context_kind,context_id,created_by,idempotency_key,object_key,original_filename,
    expected_mime_type,expected_sha256_hex,expected_size_bytes,document_category,document_description
  ) VALUES(v_id,p_context_kind,p_context_id,v_actor,p_idempotency_key,v_key,btrim(p_original_filename),
    p_expected_mime,p_expected_sha256_hex,p_expected_size,p_document_category,nullif(btrim(p_document_description),''));
  INSERT INTO public.private_attachment_events(attachment_id,actor_user_id,event_type,attachment_version,safe_details)
    VALUES(v_id,v_actor,'upload_authorized',1,
      CASE WHEN p_document_category IS NULL THEN '{}'::jsonb
        ELSE pg_catalog.jsonb_build_object('category',p_document_category) END);
  RETURN QUERY SELECT v_id,'uploading'::text,1;
END
$$;
REVOKE ALL ON FUNCTION public.private_attachment_begin_upload_scoped(
  text,uuid,uuid,text,bigint,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.begin_private_attachment_upload(
  p_context_kind text,p_context_id uuid,p_idempotency_key uuid,
  p_original_filename text,p_expected_size bigint,p_expected_mime text,p_expected_sha256_hex text
) RETURNS TABLE(attachment_id uuid,lifecycle_state text,attachment_version integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p_context_kind IN ('vendor_application','review_evidence') THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_DEDICATED_METADATA_RPC_REQUIRED';
  END IF;
  RETURN QUERY SELECT * FROM public.private_attachment_begin_upload_scoped(
    p_context_kind,p_context_id,p_idempotency_key,p_original_filename,p_expected_size,
    p_expected_mime,p_expected_sha256_hex,NULL,NULL);
END
$$;

CREATE FUNCTION public.begin_vendor_application_document_upload(
  p_application uuid,p_idempotency_key uuid,p_original_filename text,p_expected_size bigint,
  p_expected_mime text,p_expected_sha256_hex text,p_document_category text,p_document_description text
) RETURNS TABLE(attachment_id uuid,lifecycle_state text,attachment_version integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid(); v_status text; v_result record; v_replay boolean;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'VENDOR_APPLICANT_REQUIRED'; END IF;
  SELECT a.status INTO v_status FROM public.vendor_applications a
    WHERE a.id=p_application AND a.applicant_user_id=v_actor FOR UPDATE;
  IF NOT FOUND OR v_status NOT IN ('under_review','needs_information') THEN
    RAISE EXCEPTION 'VENDOR_APPLICATION_DOCUMENTS_CLOSED';
  END IF;
  SELECT EXISTS(SELECT 1 FROM public.private_attachments a WHERE a.context_kind='vendor_application'
    AND a.context_id=p_application AND a.created_by=v_actor AND a.idempotency_key=p_idempotency_key)
    INTO v_replay;
  RETURN QUERY SELECT * FROM public.private_attachment_begin_upload_scoped(
    'vendor_application',p_application,p_idempotency_key,p_original_filename,p_expected_size,
    p_expected_mime,p_expected_sha256_hex,p_document_category,p_document_description);
  IF NOT v_replay THEN
    SELECT a.id,a.version INTO v_result FROM public.private_attachments a
      WHERE a.context_kind='vendor_application' AND a.context_id=p_application
        AND a.created_by=v_actor AND a.idempotency_key=p_idempotency_key;
    INSERT INTO public.vendor_application_events(
      application_id,actor_user_id,actor_scope,operation,application_version,details)
    SELECT p_application,v_actor,'applicant','document_registered',a.version,
      pg_catalog.jsonb_build_object('attachment_id',v_result.id,'category',p_document_category,
        'size_bytes',p_expected_size,'mime_type',p_expected_mime)
      FROM public.vendor_applications a WHERE a.id=p_application;
  END IF;
END
$$;

CREATE FUNCTION public.begin_private_review_evidence_upload(
  p_review uuid,p_idempotency_key uuid,p_original_filename text,p_expected_size bigint,
  p_expected_mime text,p_expected_sha256_hex text,p_evidence_category text,p_description text
) RETURNS TABLE(attachment_id uuid,lifecycle_state text,attachment_version integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid();
BEGIN
  IF v_actor IS NULL OR NOT EXISTS(
      SELECT 1 FROM public.reviews r JOIN public.bookings b ON b.id=r.booking_id
      WHERE r.id=p_review AND r.user_id=v_actor AND b.user_id=v_actor AND r.status='pending') THEN
    RAISE EXCEPTION 'PRIVATE_REVIEW_EVIDENCE_REQUIRES_PENDING_OWNED_REVIEW';
  END IF;
  RETURN QUERY SELECT * FROM public.private_attachment_begin_upload_scoped(
    'review_evidence',p_review,p_idempotency_key,p_original_filename,p_expected_size,
    p_expected_mime,p_expected_sha256_hex,p_evidence_category,p_description);
END
$$;

-- Preserve safe metadata-only listing; storage paths are never returned.
DROP FUNCTION public.list_private_attachments(text,uuid);
CREATE FUNCTION public.list_private_attachments(p_context_kind text,p_context_id uuid)
RETURNS TABLE(
  id uuid,context_kind text,context_id uuid,original_filename text,expected_mime_type text,
  actual_mime_type text,actual_size_bytes bigint,sha256_hex text,lifecycle_state text,
  version integer,created_by uuid,created_at timestamptz,updated_at timestamptz,
  inspected_at timestamptz,safe_error_code text,document_category text,document_description text
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT public.private_attachment_actor_allowed(p_context_kind,p_context_id,auth.uid(),false) THEN
    RAISE EXCEPTION 'PRIVATE_ATTACHMENT_PARENT_ACCESS_DENIED';
  END IF;
  RETURN QUERY SELECT a.id,a.context_kind,a.context_id,a.original_filename,a.expected_mime_type,
    a.actual_mime_type,a.actual_size_bytes,a.sha256_hex,a.lifecycle_state,a.version,a.created_by,
    a.created_at,a.updated_at,a.inspected_at,a.safe_error_code,a.document_category,a.document_description
  FROM public.private_attachments a WHERE a.context_kind=p_context_kind AND a.context_id=p_context_id
    AND public.private_attachment_record_allowed(a.id,auth.uid(),false)
  ORDER BY a.created_at DESC,a.id;
END
$$;

-- Service-only lookup reveals context only after the caller's authorization RPC
-- succeeds. The web service checks the separate vendor/review gates as well.
CREATE FUNCTION public.private_attachment_delivery_target(p_attachment_id uuid)
RETURNS TABLE(context_kind text,bucket_id text,object_key text,mime_type text,size_bytes bigint,
  sha256_hex text,original_filename text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT a.context_kind,'private-attachments'::text,a.object_key,a.actual_mime_type,
    a.actual_size_bytes,a.sha256_hex,a.original_filename
  FROM public.private_attachments a WHERE a.id=p_attachment_id AND a.lifecycle_state='available'
$$;

REVOKE ALL ON FUNCTION public.begin_private_attachment_upload(text,uuid,uuid,text,bigint,text,text)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.begin_private_attachment_upload(text,uuid,uuid,text,bigint,text,text)
  TO authenticated;
REVOKE ALL ON FUNCTION public.begin_vendor_application_document_upload(
  uuid,uuid,text,bigint,text,text,text,text),
  public.begin_private_review_evidence_upload(uuid,uuid,text,bigint,text,text,text,text)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.begin_vendor_application_document_upload(
  uuid,uuid,text,bigint,text,text,text,text),
  public.begin_private_review_evidence_upload(uuid,uuid,text,bigint,text,text,text,text)
  TO authenticated;
REVOKE ALL ON FUNCTION public.list_private_attachments(text,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.list_private_attachments(text,uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.private_attachment_delivery_target(uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.private_attachment_delivery_target(uuid) TO service_role;

ALTER TABLE public.private_attachment_schema_versions
  DROP CONSTRAINT private_attachment_schema_versions_version_check,
  DROP CONSTRAINT private_attachment_schema_versions_contract_check;
UPDATE public.private_attachment_schema_versions SET version=3,
  contract='046_vendor_and_review_private_evidence' WHERE version=2;
ALTER TABLE public.private_attachment_schema_versions
  ADD CONSTRAINT private_attachment_schema_versions_version_check CHECK(version=3),
  ADD CONSTRAINT private_attachment_schema_versions_contract_check
    CHECK(contract='046_vendor_and_review_private_evidence');

COMMENT ON COLUMN public.private_attachment_settings.vendor_documents_enabled IS
  'Fail-closed applicant-only vendor document gate. Defaults off; independent of marketplace activation.';
COMMENT ON COLUMN public.private_attachment_settings.review_evidence_enabled IS
  'Fail-closed private review evidence gate. Defaults off; never publishes evidence.';
COMMENT ON COLUMN public.private_attachments.document_category IS
  'Restricted vendor or review evidence category; null for other contexts.';
COMMENT ON COLUMN public.private_attachments.document_description IS
  'Restricted context description; never returned by global search or public media APIs.';
COMMENT ON FUNCTION public.private_attachment_delivery_target(uuid) IS
  'Service-only target lookup. Caller authorization is independently checked before and after Storage access.';
COMMIT;
