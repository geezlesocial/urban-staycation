-- PROPOSAL ONLY. Do not apply to hosted, persistent preview, or recovery databases.
-- Apply only through managed-schema governance in the approved disposable test DB.
-- Depends on proposals 011, 035, 036, 037, 039, and 040.
-- Source URLs are application-side AES-256-GCM ciphertext only. The encryption
-- keyring remains outside PostgreSQL and the repository.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.media_assets') IS NULL
     OR to_regclass('public.media_usage_references') IS NULL
     OR to_regclass('public.media_processing_jobs') IS NULL
     OR to_regclass('public.media_audit_events') IS NULL
     OR to_regclass('storage.buckets') IS NULL
     OR to_regclass('storage.objects') IS NULL
     OR to_regprocedure('public.property_gallery_actor_can_manage(uuid,uuid)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.media_schema_versions WHERE version=7) THEN
    RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_REQUIRED_MEDIA_BASELINE_MISSING';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.media_remote_import_jobs (
  id uuid PRIMARY KEY,
  actor_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  target_kind text NOT NULL CHECK (target_kind IN ('property','unit','cms')),
  property_id uuid REFERENCES public.properties(id) ON DELETE RESTRICT,
  unit_id uuid REFERENCES public.units(id) ON DELETE RESTRICT,
  cms_key text,
  bucket text NOT NULL CHECK (bucket IN ('cms-media','property-images')),
  source_host text NOT NULL CHECK (
    length(source_host) BETWEEN 3 AND 253 AND source_host=lower(source_host)
    AND source_host ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
  ),
  source_ciphertext bytea CHECK (source_ciphertext IS NULL OR octet_length(source_ciphertext) BETWEEN 1 AND 4096),
  source_iv bytea CHECK (source_iv IS NULL OR octet_length(source_iv)=12),
  source_auth_tag bytea CHECK (source_auth_tag IS NULL OR octet_length(source_auth_tag)=16),
  source_key_id text NOT NULL CHECK (source_key_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  idempotency_key uuid NOT NULL,
  permission_confirmed boolean NOT NULL CHECK (permission_confirmed),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 180),
  alt_text text NOT NULL CHECK (length(btrim(alt_text)) BETWEEN 1 AND 120),
  caption text NOT NULL DEFAULT '' CHECK (length(caption)<=2000),
  category text NOT NULL DEFAULT 'general' CHECK (
    category IN ('general','property','interior','amenity','brand','destination','offer','editorial')
  ),
  tags text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued','downloading','validating','processing','ready_for_review',
    'rejected','failed','cancelled'
  )),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  worker_id text,
  lease_token uuid,
  lease_expires_at timestamptz,
  cancel_requested_at timestamptz,
  staged_object_path text,
  result_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  safe_error_code text CHECK (safe_error_code IS NULL OR safe_error_code ~ '^[a-z0-9_-]{1,80}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(actor_user_id,idempotency_key),
  CHECK (
    (target_kind='property' AND property_id IS NOT NULL AND unit_id IS NULL AND cms_key IS NULL
      AND bucket='property-images')
    OR (target_kind='unit' AND property_id IS NOT NULL AND unit_id IS NOT NULL AND cms_key IS NULL
      AND bucket='property-images')
    OR (target_kind='cms' AND property_id IS NULL AND unit_id IS NULL AND cms_key IS NOT NULL
      AND bucket='cms-media')
  ),
  CHECK ((source_ciphertext IS NULL AND source_iv IS NULL AND source_auth_tag IS NULL)
    OR (source_ciphertext IS NOT NULL AND source_iv IS NOT NULL AND source_auth_tag IS NOT NULL)),
  CHECK (status NOT IN ('queued','downloading','validating') OR source_ciphertext IS NOT NULL),
  CHECK ((status IN ('downloading','validating')) =
    (worker_id IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CHECK (status<>'ready_for_review' OR result_asset_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.media_remote_import_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES public.media_remote_import_jobs(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN (
    'queued','claimed','stage_changed','retry_scheduled','cancel_requested',
    'cancelled','rejected','failed','asset_registered','ready_for_review'
  )),
  safe_error_code text CHECK (safe_error_code IS NULL OR safe_error_code ~ '^[a-z0-9_-]{1,80}$'),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details)='object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS media_remote_import_queue_idx
  ON public.media_remote_import_jobs(available_at,created_at,id)
  WHERE status='queued';
CREATE INDEX IF NOT EXISTS media_remote_import_actor_idx
  ON public.media_remote_import_jobs(actor_user_id,created_at DESC,id);
CREATE INDEX IF NOT EXISTS media_remote_import_reconcile_idx
  ON public.media_remote_import_jobs(updated_at,id)
  WHERE status='processing';
CREATE INDEX IF NOT EXISTS media_remote_import_event_job_idx
  ON public.media_remote_import_events(job_id,created_at,id);

ALTER TABLE public.media_remote_import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_remote_import_jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.media_remote_import_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_remote_import_events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.media_remote_import_jobs,public.media_remote_import_events FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.media_remote_import_jobs,public.media_remote_import_events TO service_role;
GRANT USAGE,SELECT ON SEQUENCE public.media_remote_import_events_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.media_remote_import_cms_actor_can_manage(p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT p_actor IS NOT NULL AND EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id=p_actor AND u.email_confirmed_at IS NOT NULL
      AND coalesce(u.is_anonymous,false)=false
      AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
  ) AND EXISTS (
    SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=p_actor AND f.status='verified'
  ) AND EXISTS (
    SELECT 1 FROM public.user_roles r WHERE r.user_id=p_actor
      AND r.property_id IS NULL AND r.role::text IN ('owner','admin')
  )
$$;
REVOKE ALL ON FUNCTION public.media_remote_import_cms_actor_can_manage(uuid)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.media_remote_import_actor_can_manage(
  p_actor uuid,p_target_kind text,p_property uuid,p_unit uuid,p_cms_key text
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE
    WHEN p_target_kind='property' AND p_property IS NOT NULL AND p_unit IS NULL AND p_cms_key IS NULL
      THEN public.property_gallery_actor_can_manage(p_property,p_actor)
    WHEN p_target_kind='unit' AND p_property IS NOT NULL AND p_unit IS NOT NULL AND p_cms_key IS NULL
      THEN public.property_gallery_actor_can_manage(p_property,p_actor)
        AND EXISTS (SELECT 1 FROM public.units u WHERE u.id=p_unit AND u.property_id=p_property)
    WHEN p_target_kind='cms' AND p_property IS NULL AND p_unit IS NULL AND p_cms_key IS NOT NULL
      THEN public.media_remote_import_cms_actor_can_manage(p_actor)
        AND (p_cms_key='media-library' OR p_cms_key ~ '^cms:v1:(page|post):[a-z0-9]+(-[a-z0-9]+)*$')
        AND (p_cms_key='media-library' OR EXISTS (
          SELECT 1 FROM public.site_settings s WHERE s.key=p_cms_key
        ))
    ELSE false
  END
$$;
REVOKE ALL ON FUNCTION public.media_remote_import_actor_can_manage(uuid,text,uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.media_remote_import_create(
  p_job uuid,p_actor uuid,p_target_kind text,p_property uuid,p_unit uuid,p_cms_key text,
  p_bucket text,p_source_host text,p_ciphertext_hex text,p_iv_hex text,p_auth_tag_hex text,
  p_key_id text,p_fingerprint text,p_idempotency_key uuid,p_permission_confirmed boolean,
  p_title text,p_alt text,p_caption text,p_category text,p_tags text[] DEFAULT '{}'
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_existing public.media_remote_import_jobs%ROWTYPE; v_inserted uuid;
BEGIN
  IF p_job IS NULL OR p_actor IS NULL OR p_idempotency_key IS NULL OR p_bucket IS NULL
     OR p_permission_confirmed IS DISTINCT FROM true
     OR NOT public.media_remote_import_actor_can_manage(p_actor,p_target_kind,p_property,p_unit,p_cms_key)
     OR p_bucket NOT IN ('cms-media','property-images')
     OR p_source_host IS NULL OR length(p_source_host) NOT BETWEEN 3 AND 253
     OR p_source_host<>lower(p_source_host)
      OR p_source_host !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'
      OR p_ciphertext_hex IS NULL OR length(p_ciphertext_hex) NOT BETWEEN 2 AND 8192
      OR length(p_ciphertext_hex)%2<>0 OR p_ciphertext_hex !~ '^[0-9a-f]+$'
      OR p_iv_hex IS NULL OR length(p_iv_hex)<>24 OR p_iv_hex !~ '^[0-9a-f]+$'
      OR p_auth_tag_hex IS NULL OR length(p_auth_tag_hex)<>32 OR p_auth_tag_hex !~ '^[0-9a-f]+$'
     OR p_key_id IS NULL OR p_key_id !~ '^[A-Za-z0-9_-]{1,40}$'
     OR p_fingerprint IS NULL OR p_fingerprint !~ '^[0-9a-f]{64}$'
     OR p_title IS NULL OR length(btrim(p_title)) NOT BETWEEN 1 AND 180
     OR p_alt IS NULL OR length(btrim(p_alt)) NOT BETWEEN 1 AND 120
     OR length(coalesce(p_caption,''))>2000
     OR p_category NOT IN ('general','property','interior','amenity','brand','destination','offer','editorial')
     OR cardinality(coalesce(p_tags,'{}'))>20
     OR EXISTS (SELECT 1 FROM unnest(coalesce(p_tags,'{}')) AS tag WHERE length(tag) NOT BETWEEN 1 AND 32) THEN
    RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_REQUEST_INVALID';
  END IF;
  INSERT INTO public.media_remote_import_jobs(
    id,actor_user_id,target_kind,property_id,unit_id,cms_key,bucket,source_host,
    source_ciphertext,source_iv,source_auth_tag,source_key_id,request_fingerprint,
    idempotency_key,permission_confirmed,title,alt_text,caption,category,tags
  ) VALUES (
    p_job,p_actor,p_target_kind,p_property,p_unit,p_cms_key,p_bucket,p_source_host,
    decode(p_ciphertext_hex,'hex'),decode(p_iv_hex,'hex'),decode(p_auth_tag_hex,'hex'),p_key_id,
    p_fingerprint,p_idempotency_key,p_permission_confirmed,btrim(p_title),btrim(p_alt),
    coalesce(p_caption,''),p_category,coalesce(p_tags,'{}')
  ) ON CONFLICT(actor_user_id,idempotency_key) DO NOTHING RETURNING id INTO v_inserted;
  IF v_inserted IS NOT NULL THEN
    INSERT INTO public.media_remote_import_events(job_id,actor_user_id,event_type,details)
      VALUES(v_inserted,p_actor,'queued',jsonb_build_object('target_kind',p_target_kind,'source_host',p_source_host));
    RETURN v_inserted;
  END IF;
  SELECT * INTO v_existing FROM public.media_remote_import_jobs
    WHERE actor_user_id=p_actor AND idempotency_key=p_idempotency_key FOR UPDATE;
  IF NOT FOUND OR v_existing.request_fingerprint IS DISTINCT FROM p_fingerprint THEN
    RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_IDEMPOTENCY_CONFLICT';
  END IF;
  IF v_existing.target_kind IS DISTINCT FROM p_target_kind
     OR v_existing.property_id IS DISTINCT FROM p_property
     OR v_existing.unit_id IS DISTINCT FROM p_unit
     OR v_existing.cms_key IS DISTINCT FROM p_cms_key
     OR v_existing.bucket IS DISTINCT FROM p_bucket
     OR v_existing.title IS DISTINCT FROM btrim(p_title)
     OR v_existing.alt_text IS DISTINCT FROM btrim(p_alt)
     OR v_existing.caption IS DISTINCT FROM coalesce(p_caption,'')
     OR v_existing.category IS DISTINCT FROM p_category
     OR v_existing.tags IS DISTINCT FROM coalesce(p_tags,'{}') THEN
    RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_IDEMPOTENCY_CONFLICT';
  END IF;
  RETURN v_existing.id;
END $$;
REVOKE ALL ON FUNCTION public.media_remote_import_create(uuid,uuid,text,uuid,uuid,text,text,text,text,text,text,text,text,uuid,boolean,text,text,text,text,text[])
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_remote_import_create(uuid,uuid,text,uuid,uuid,text,text,text,text,text,text,text,text,uuid,boolean,text,text,text,text,text[])
  TO service_role;

CREATE OR REPLACE FUNCTION public.media_remote_import_claim(p_worker text)
RETURNS TABLE(
  job_id uuid,actor_user_id uuid,target_kind text,property_id uuid,unit_id uuid,cms_key text,
  bucket text,source_host text,source_ciphertext_hex text,source_iv_hex text,source_auth_tag_hex text,
  source_key_id text,title text,alt_text text,caption text,category text,tags text[],
  worker_id text,lease_token uuid,attempt integer,staged_object_path text,cancel_requested boolean
) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.media_remote_import_jobs%ROWTYPE; v_token uuid:=gen_random_uuid(); v_active integer;
BEGIN
  IF p_worker IS NULL OR p_worker !~ '^remote-media-[A-Za-z0-9_-]{6,48}$' THEN
    RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_WORKER_ID_INVALID';
  END IF;
  -- Serialize admission and cap the shared durable queue at two concurrent
  -- leases, even when several worker processes are running.
  PERFORM pg_advisory_xact_lock(hashtext('public.media_remote_import_claim'));
  WITH expired AS (
    UPDATE public.media_remote_import_jobs j SET status='failed',source_ciphertext=NULL,
      source_iv=NULL,source_auth_tag=NULL,worker_id=NULL,lease_token=NULL,lease_expires_at=NULL,
      safe_error_code='lease_expired_max_attempts',updated_at=clock_timestamp()
      WHERE j.status IN ('downloading','validating') AND j.lease_expires_at<=clock_timestamp() AND j.attempts>=5
      RETURNING j.id,j.actor_user_id
  )
  INSERT INTO public.media_remote_import_events(job_id,actor_user_id,event_type,safe_error_code)
    SELECT expired.id,expired.actor_user_id,'failed','lease_expired_max_attempts' FROM expired;
  SELECT count(*)::integer INTO v_active FROM public.media_remote_import_jobs j
    WHERE j.status IN ('downloading','validating') AND j.lease_expires_at>clock_timestamp();
  IF v_active>=2 THEN RETURN; END IF;
  SELECT j.* INTO v_job FROM public.media_remote_import_jobs j
    WHERE ((j.status='queued' AND j.available_at<=clock_timestamp())
      OR (j.status IN ('downloading','validating') AND j.lease_expires_at<=clock_timestamp()))
      AND j.attempts<5
    ORDER BY j.available_at,j.created_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.media_remote_import_jobs j SET status='downloading',worker_id=p_worker,
    lease_token=v_token,lease_expires_at=clock_timestamp()+interval '2 minutes',
    attempts=j.attempts+1,updated_at=clock_timestamp()
    WHERE j.id=v_job.id RETURNING j.* INTO v_job;
  INSERT INTO public.media_remote_import_events(job_id,actor_user_id,event_type,details)
    VALUES(v_job.id,v_job.actor_user_id,'claimed',jsonb_build_object('attempt',v_job.attempts));
  RETURN QUERY SELECT v_job.id,v_job.actor_user_id,v_job.target_kind,v_job.property_id,v_job.unit_id,
    v_job.cms_key,v_job.bucket,v_job.source_host,encode(v_job.source_ciphertext,'hex'),
    encode(v_job.source_iv,'hex'),encode(v_job.source_auth_tag,'hex'),v_job.source_key_id,
    v_job.title,v_job.alt_text,v_job.caption,v_job.category,v_job.tags,v_job.worker_id,
    v_job.lease_token,v_job.attempts,v_job.staged_object_path,v_job.cancel_requested_at IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION public.media_remote_import_claim(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_remote_import_claim(text) TO service_role;

CREATE OR REPLACE FUNCTION public.media_remote_import_set_stage(
  p_job uuid,p_lease uuid,p_status text,p_object_path text DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.media_remote_import_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_job FROM public.media_remote_import_jobs
    WHERE id=p_job AND lease_token=p_lease AND lease_expires_at>clock_timestamp()
      AND status IN ('downloading','validating') FOR UPDATE;
  IF NOT FOUND OR v_job.cancel_requested_at IS NOT NULL THEN RETURN false; END IF;
  IF p_status NOT IN ('downloading','validating') THEN RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_STAGE_INVALID'; END IF;
  IF p_object_path IS NOT NULL AND (
    length(p_object_path)>512 OR p_object_path !~ '^[A-Za-z0-9._/-]+$'
    OR p_object_path LIKE '%..%' OR p_object_path LIKE '/%' OR p_object_path LIKE '%//%'
  ) THEN RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_STAGE_PATH_INVALID'; END IF;
  UPDATE public.media_remote_import_jobs SET status=p_status,
    staged_object_path=coalesce(p_object_path,staged_object_path),updated_at=clock_timestamp()
    WHERE id=p_job;
  INSERT INTO public.media_remote_import_events(job_id,actor_user_id,event_type,details)
    VALUES(p_job,v_job.actor_user_id,'stage_changed',jsonb_build_object('status',p_status));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.media_remote_import_set_stage(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_remote_import_set_stage(uuid,uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.media_remote_import_cancel(p_job uuid,p_actor uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.media_remote_import_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_job FROM public.media_remote_import_jobs WHERE id=p_job FOR UPDATE;
  IF NOT FOUND OR v_job.actor_user_id IS DISTINCT FROM p_actor
     OR NOT public.media_remote_import_actor_can_manage(p_actor,v_job.target_kind,
       v_job.property_id,v_job.unit_id,v_job.cms_key) THEN RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_FORBIDDEN'; END IF;
  IF v_job.status IN ('ready_for_review','rejected','failed','cancelled','processing') THEN RETURN v_job.status; END IF;
  IF v_job.status='queued' THEN
    UPDATE public.media_remote_import_jobs SET status='cancelled',source_ciphertext=NULL,
      source_iv=NULL,source_auth_tag=NULL,updated_at=clock_timestamp() WHERE id=p_job;
    INSERT INTO public.media_remote_import_events(job_id,actor_user_id,event_type)
      VALUES(p_job,p_actor,'cancelled');
    RETURN 'cancelled';
  END IF;
  UPDATE public.media_remote_import_jobs SET cancel_requested_at=coalesce(cancel_requested_at,clock_timestamp()),
    updated_at=clock_timestamp() WHERE id=p_job;
  INSERT INTO public.media_remote_import_events(job_id,actor_user_id,event_type)
    VALUES(p_job,p_actor,'cancel_requested');
  RETURN 'cancel_requested';
END $$;
REVOKE ALL ON FUNCTION public.media_remote_import_cancel(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_remote_import_cancel(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.media_remote_import_retry(p_job uuid,p_actor uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.media_remote_import_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_job FROM public.media_remote_import_jobs WHERE id=p_job FOR UPDATE;
  IF NOT FOUND OR v_job.actor_user_id IS DISTINCT FROM p_actor
     OR NOT public.media_remote_import_actor_can_manage(p_actor,v_job.target_kind,
       v_job.property_id,v_job.unit_id,v_job.cms_key) THEN RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_FORBIDDEN'; END IF;
  IF v_job.status<>'failed' OR v_job.attempts>=5 OR v_job.source_ciphertext IS NULL THEN RETURN false; END IF;
  UPDATE public.media_remote_import_jobs SET status='queued',available_at=clock_timestamp(),
    safe_error_code=NULL,worker_id=NULL,lease_token=NULL,lease_expires_at=NULL,
    cancel_requested_at=NULL,updated_at=clock_timestamp() WHERE id=p_job;
  INSERT INTO public.media_remote_import_events(job_id,actor_user_id,event_type,details)
    VALUES(p_job,p_actor,'queued',jsonb_build_object('retry',true));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.media_remote_import_retry(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_remote_import_retry(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.media_remote_import_finish(
  p_job uuid,p_lease uuid,p_outcome text,p_retryable boolean,p_safe_error_code text DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.media_remote_import_jobs%ROWTYPE; v_status text; v_delay integer;
BEGIN
  SELECT * INTO v_job FROM public.media_remote_import_jobs
    WHERE id=p_job AND lease_token=p_lease AND lease_expires_at>clock_timestamp()
      AND status IN ('downloading','validating') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_LEASE_LOST'; END IF;
  IF v_job.cancel_requested_at IS NOT NULL THEN v_status:='cancelled';
  ELSIF p_outcome IS NULL OR p_outcome NOT IN ('rejected','failed') OR p_retryable IS NULL
        OR (p_outcome='rejected' AND p_retryable) THEN RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_OUTCOME_INVALID';
  ELSIF p_retryable AND v_job.attempts<5 THEN v_status:='queued';
  ELSE v_status:=p_outcome; END IF;
  v_delay:=least(300,30*v_job.attempts);
  UPDATE public.media_remote_import_jobs SET status=v_status,
    available_at=CASE WHEN v_status='queued' THEN clock_timestamp()+make_interval(secs=>v_delay) ELSE available_at END,
    source_ciphertext=CASE WHEN v_status='queued' OR (v_status='failed' AND v_job.attempts<5) THEN source_ciphertext ELSE NULL END,
    source_iv=CASE WHEN v_status='queued' OR (v_status='failed' AND v_job.attempts<5) THEN source_iv ELSE NULL END,
    source_auth_tag=CASE WHEN v_status='queued' OR (v_status='failed' AND v_job.attempts<5) THEN source_auth_tag ELSE NULL END,
    safe_error_code=CASE WHEN v_status='cancelled' THEN NULL
      WHEN p_safe_error_code ~ '^[a-z0-9_-]{1,80}$' THEN p_safe_error_code
      WHEN v_status='queued' THEN NULL ELSE 'worker_failure' END,
    worker_id=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=clock_timestamp()
    WHERE id=p_job;
  INSERT INTO public.media_remote_import_events(job_id,actor_user_id,event_type,safe_error_code,details)
    VALUES(p_job,v_job.actor_user_id,
      CASE v_status WHEN 'queued' THEN 'retry_scheduled' WHEN 'cancelled' THEN 'cancelled'
        WHEN 'rejected' THEN 'rejected' ELSE 'failed' END,
      CASE WHEN p_safe_error_code ~ '^[a-z0-9_-]{1,80}$' THEN p_safe_error_code ELSE NULL END,
      jsonb_build_object('retryable',p_retryable,'attempt',v_job.attempts));
  RETURN v_status;
END $$;
REVOKE ALL ON FUNCTION public.media_remote_import_finish(uuid,uuid,text,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_remote_import_finish(uuid,uuid,text,boolean,text) TO service_role;

CREATE OR REPLACE FUNCTION public.media_remote_import_register_asset(
  p_job uuid,p_lease uuid,p_object_path text,p_mime text,p_size bigint,p_sha256 text,
  p_width integer DEFAULT NULL,p_height integer DEFAULT NULL
) RETURNS TABLE(asset_id uuid,status text,duplicate boolean) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.media_remote_import_jobs%ROWTYPE; v_asset public.media_assets%ROWTYPE;
  v_ext text; v_processing text; v_existing_job uuid; v_asset_id uuid:=gen_random_uuid();
  v_expected_path text;
BEGIN
  SELECT j.* INTO v_job FROM public.media_remote_import_jobs j
    WHERE j.id=p_job AND j.lease_token=p_lease AND j.lease_expires_at>clock_timestamp()
      AND j.status='validating' FOR UPDATE OF j;
  IF NOT FOUND OR v_job.cancel_requested_at IS NOT NULL
     OR NOT public.media_remote_import_actor_can_manage(v_job.actor_user_id,v_job.target_kind,
       v_job.property_id,v_job.unit_id,v_job.cms_key) THEN RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_LEASE_OR_SCOPE_INVALID'; END IF;
  IF p_sha256 IS NULL OR p_sha256 !~ '^[0-9a-f]{64}$' OR p_size IS NULL OR p_size<16
     OR p_object_path IS NULL OR length(p_object_path)>512 OR p_object_path LIKE '%..%'
     OR p_object_path LIKE '/%' OR p_object_path LIKE '%//%'
     OR NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id=v_job.bucket AND o.name=p_object_path) THEN
    RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_OBJECT_NOT_VERIFIED';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM storage.buckets b WHERE b.id=v_job.bucket AND b.public=false
      AND b.file_size_limit>=p_size
      AND (b.allowed_mime_types IS NULL OR p_mime=ANY(b.allowed_mime_types))) THEN
    RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_PRIVATE_BUCKET_CONFIGURATION_INVALID';
  END IF;
  IF p_mime IN ('image/jpeg','image/png','image/webp') THEN
    IF p_size>5242880 OR p_width NOT BETWEEN 1 AND 8192 OR p_height NOT BETWEEN 1 AND 8192
       OR p_width::bigint*p_height::bigint>25000000 OR v_job.bucket NOT IN ('cms-media','property-images') THEN
      RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_IMAGE_INVALID';
    END IF;
    v_processing:='ready';
    v_ext:=CASE p_mime WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' ELSE 'webp' END;
  ELSIF p_mime IN ('video/mp4','video/quicktime','video/webm') THEN
    IF v_job.target_kind='cms' OR v_job.bucket<>'property-images' OR p_size>26214400
       OR p_width IS NOT NULL OR p_height IS NOT NULL THEN RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_VIDEO_INVALID'; END IF;
    v_processing:='pending';
    v_ext:=CASE p_mime WHEN 'video/mp4' THEN 'mp4' WHEN 'video/quicktime' THEN 'mov' ELSE 'webm' END;
  ELSE RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_MEDIA_TYPE_UNSUPPORTED'; END IF;
  v_expected_path:=CASE v_job.target_kind
    WHEN 'cms' THEN v_job.actor_user_id::text||'/'||v_job.id::text||'.'||v_ext
    WHEN 'property' THEN v_job.property_id::text||'/'||v_job.id::text||'.'||v_ext
    WHEN 'unit' THEN v_job.property_id::text||'/units/'||v_job.unit_id::text||'/'||v_job.id::text||'.'||v_ext
  END;
  IF p_object_path IS DISTINCT FROM v_expected_path THEN
    RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_OBJECT_PATH_INVALID';
  END IF;
  SELECT * INTO v_asset FROM public.media_assets a
    WHERE a.bucket=v_job.bucket AND a.sha256_hex=p_sha256
      AND a.property_id IS NOT DISTINCT FROM v_job.property_id
      AND a.unit_id IS NOT DISTINCT FROM v_job.unit_id
      AND a.storage_state='active' AND a.catalog_archived_at IS NULL
    ORDER BY a.created_at,a.id LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    UPDATE public.media_remote_import_jobs SET result_asset_id=v_asset.id,status='ready_for_review',
      source_ciphertext=NULL,source_iv=NULL,source_auth_tag=NULL,worker_id=NULL,
      lease_token=NULL,lease_expires_at=NULL,updated_at=clock_timestamp()
      WHERE id=p_job;
    INSERT INTO public.media_remote_import_events(job_id,actor_user_id,event_type,details)
      VALUES(p_job,v_job.actor_user_id,'ready_for_review',jsonb_build_object('duplicate_of',v_asset.id));
    RETURN QUERY SELECT v_asset.id,'ready_for_review'::text,true; RETURN;
  END IF;
  INSERT INTO public.media_assets(
    id,owner_user_id,property_id,unit_id,bucket,object_path,original_filename,mime_type,
    file_size_bytes,sha256_hex,width,height,title,category,file_extension,alt_text,caption,tags,
    processing_status,publication_status,visibility,catalog_archived_at,archived_at
  ) VALUES (
    v_asset_id,v_job.actor_user_id,v_job.property_id,v_job.unit_id,v_job.bucket,p_object_path,
    v_job.id::text||'.'||v_ext,p_mime,p_size,p_sha256,p_width,p_height,v_job.title,
    v_job.category,v_ext,v_job.alt_text,v_job.caption,v_job.tags,v_processing,'draft','private',NULL,NULL
  ) RETURNING * INTO v_asset;
  IF p_mime IN ('video/mp4','video/quicktime','video/webm') THEN
    INSERT INTO public.media_processing_jobs(asset_id,job_type,status,idempotency_key,attempts)
      VALUES(v_asset.id,'inspect','queued','video-inspect:'||v_asset.id::text,0)
      RETURNING id INTO v_existing_job;
    UPDATE public.media_remote_import_jobs SET result_asset_id=v_asset.id,status='processing',
      source_ciphertext=NULL,source_iv=NULL,source_auth_tag=NULL,worker_id=NULL,
      lease_token=NULL,lease_expires_at=NULL,staged_object_path=NULL,updated_at=clock_timestamp()
      WHERE id=p_job;
  ELSE
    UPDATE public.media_remote_import_jobs SET result_asset_id=v_asset.id,status='ready_for_review',
      source_ciphertext=NULL,source_iv=NULL,source_auth_tag=NULL,worker_id=NULL,
      lease_token=NULL,lease_expires_at=NULL,staged_object_path=NULL,updated_at=clock_timestamp()
      WHERE id=p_job;
  END IF;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(v_job.actor_user_id,v_asset.id,'upload_confirmed',jsonb_build_object(
      'source','remote_media_import','job_id',p_job,'target_kind',v_job.target_kind,
      'property_id',v_job.property_id,'unit_id',v_job.unit_id,'source_host',v_job.source_host));
  INSERT INTO public.media_remote_import_events(job_id,actor_user_id,event_type,details)
    VALUES(p_job,v_job.actor_user_id,
      CASE WHEN v_processing='pending' THEN 'stage_changed' ELSE 'ready_for_review' END,
      jsonb_build_object('asset_id',v_asset.id,'status',CASE WHEN v_processing='pending' THEN 'processing' ELSE 'ready_for_review' END));
  RETURN QUERY SELECT v_asset.id,
    CASE WHEN v_processing='pending' THEN 'processing' ELSE 'ready_for_review' END,false;
END $$;
REVOKE ALL ON FUNCTION public.media_remote_import_register_asset(uuid,uuid,text,text,bigint,text,integer,integer)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_remote_import_register_asset(uuid,uuid,text,text,bigint,text,integer,integer)
  TO service_role;

CREATE OR REPLACE FUNCTION public.media_remote_import_clear_staged_object(
  p_job uuid,p_object_path text,p_lease uuid DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.media_remote_import_jobs j SET staged_object_path=NULL,updated_at=clock_timestamp()
  WHERE j.id=p_job AND j.staged_object_path=p_object_path
    AND (j.lease_token IS NOT DISTINCT FROM p_lease OR
      (p_lease IS NULL AND j.status NOT IN ('downloading','validating')))
    AND NOT EXISTS (SELECT 1 FROM public.media_assets a
      WHERE a.bucket=j.bucket AND a.object_path=p_object_path);
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.media_remote_import_clear_staged_object(uuid,text,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_remote_import_clear_staged_object(uuid,text,uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.media_remote_import_cleanup_candidates(p_limit integer DEFAULT 100)
RETURNS TABLE(
  job_id uuid,actor_user_id uuid,target_kind text,property_id uuid,unit_id uuid,bucket text,object_path text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT j.id,j.actor_user_id,j.target_kind,j.property_id,j.unit_id,j.bucket,j.staged_object_path
  FROM public.media_remote_import_jobs j
  WHERE j.staged_object_path IS NOT NULL
    AND (j.status IN ('cancelled','rejected','ready_for_review')
      OR (j.status='failed' AND j.attempts>=5))
    AND NOT EXISTS (SELECT 1 FROM public.media_assets a
      WHERE a.bucket=j.bucket AND a.object_path=j.staged_object_path)
  ORDER BY j.updated_at,j.id LIMIT least(greatest(p_limit,1),500)
$$;
REVOKE ALL ON FUNCTION public.media_remote_import_cleanup_candidates(integer)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_remote_import_cleanup_candidates(integer)
  TO service_role;

CREATE OR REPLACE FUNCTION public.media_remote_import_reconcile(p_limit integer DEFAULT 100)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job record; v_next text; v_count integer:=0;
BEGIN
  IF p_limit NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'REMOTE_MEDIA_IMPORT_LIMIT_INVALID'; END IF;
  FOR v_job IN SELECT j.id,j.actor_user_id,j.result_asset_id,q.status AS processing_status
    FROM public.media_remote_import_jobs j
    JOIN LATERAL (SELECT m.status FROM public.media_processing_jobs m
      WHERE m.asset_id=j.result_asset_id AND m.job_type='inspect'
      ORDER BY m.created_at DESC,m.id DESC LIMIT 1) q ON true
    WHERE j.status='processing' ORDER BY j.updated_at,j.id LIMIT p_limit FOR UPDATE OF j SKIP LOCKED
  LOOP
    v_next:=CASE v_job.processing_status WHEN 'complete' THEN 'ready_for_review'
      WHEN 'failed' THEN 'failed' WHEN 'cancelled' THEN 'failed' ELSE 'processing' END;
    IF v_next<>'processing' THEN
      UPDATE public.media_remote_import_jobs SET status=v_next,
        safe_error_code=CASE WHEN v_next='failed' THEN 'video_processing_failed' ELSE NULL END,
        updated_at=clock_timestamp() WHERE id=v_job.id;
      INSERT INTO public.media_remote_import_events(job_id,actor_user_id,event_type,safe_error_code,details)
        VALUES(v_job.id,v_job.actor_user_id,
          CASE WHEN v_next='ready_for_review' THEN 'ready_for_review' ELSE 'failed' END,
          CASE WHEN v_next='failed' THEN 'video_processing_failed' ELSE NULL END,
          jsonb_build_object('asset_id',v_job.result_asset_id));
    END IF;
    v_count:=v_count+1;
  END LOOP;
  RETURN v_count;
END $$;
REVOKE ALL ON FUNCTION public.media_remote_import_reconcile(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_remote_import_reconcile(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.media_remote_import_list(p_actor uuid,p_limit integer DEFAULT 50)
RETURNS TABLE(
  id uuid,target_kind text,property_id uuid,unit_id uuid,cms_key text,source_host text,
  title text,alt_text text,caption text,category text,status text,attempts integer,
  safe_error_code text,result_asset_id uuid,created_at timestamptz,updated_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT j.id,j.target_kind,j.property_id,j.unit_id,j.cms_key,j.source_host,j.title,j.alt_text,
    j.caption,j.category,
    CASE WHEN j.status='processing' AND EXISTS (
      SELECT 1 FROM public.media_processing_jobs q WHERE q.asset_id=j.result_asset_id
        AND q.job_type='inspect' AND q.status='complete'
    ) THEN 'ready_for_review' ELSE j.status END,
    j.attempts,j.safe_error_code,j.result_asset_id,j.created_at,j.updated_at
  FROM public.media_remote_import_jobs j
  WHERE j.actor_user_id=p_actor
    AND public.media_remote_import_actor_can_manage(p_actor,j.target_kind,j.property_id,j.unit_id,j.cms_key)
  ORDER BY j.created_at DESC,j.id DESC LIMIT least(greatest(p_limit,1),100)
$$;
REVOKE ALL ON FUNCTION public.media_remote_import_list(uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_remote_import_list(uuid,integer) TO service_role;

INSERT INTO public.media_schema_versions(version,description)
VALUES (8,'Encrypted, authorized remote media import queue reusing the canonical private media catalog')
ON CONFLICT(version) DO NOTHING;
COMMIT;
