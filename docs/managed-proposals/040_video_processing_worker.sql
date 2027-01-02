-- PROPOSAL ONLY. Never apply to hosted, persistent preview, or recovery projects.
-- Depends on proposals 011 and 039 (media schema version 5).
-- Application is only through the managed schema workflow and approved disposable DBs.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.media_assets') IS NULL
     OR to_regclass('public.media_derivatives') IS NULL
     OR to_regclass('public.media_processing_jobs') IS NULL
     OR to_regclass('public.media_audit_events') IS NULL
     OR to_regclass('public.media_usage_references') IS NULL
     OR to_regprocedure('public.property_gallery_actor_can_manage(uuid,uuid)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.media_schema_versions WHERE version=5) THEN
    RAISE EXCEPTION 'VIDEO_WORKER_REQUIRED_MEDIA_BASELINE_MISSING';
  END IF;
END $$;

ALTER TABLE public.media_processing_jobs
  ADD COLUMN IF NOT EXISTS lease_token uuid,
  ADD COLUMN IF NOT EXISTS worker_id text,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS result_metadata jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.media_processing_jobs'::regclass
      AND conname='media_processing_worker_identity_check') THEN
    ALTER TABLE public.media_processing_jobs ADD CONSTRAINT media_processing_worker_identity_check
      CHECK (worker_id IS NULL OR worker_id ~ '^[A-Za-z0-9_-]{3,80}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.media_processing_jobs'::regclass
      AND conname='media_processing_result_metadata_check') THEN
    ALTER TABLE public.media_processing_jobs ADD CONSTRAINT media_processing_result_metadata_check
      CHECK (result_metadata IS NULL OR (jsonb_typeof(result_metadata)='object'
        AND octet_length(result_metadata::text)<=8192));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS media_jobs_video_lease_idx
  ON public.media_processing_jobs(lease_expires_at,available_at,created_at,id)
  WHERE job_type='inspect' AND status IN ('queued','running');

CREATE TABLE IF NOT EXISTS public.media_video_cleanup_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL UNIQUE REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  source_job_id uuid NOT NULL UNIQUE REFERENCES public.media_processing_jobs(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','complete','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  worker_id text,
  lease_token uuid,
  lease_expires_at timestamptz,
  safe_error_code text CHECK (safe_error_code IS NULL OR safe_error_code ~ '^[a-z0-9_-]{1,80}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  CHECK (worker_id IS NULL OR worker_id ~ '^[A-Za-z0-9_-]{3,80}$'),
  CHECK ((status='running')=(worker_id IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL))
);
ALTER TABLE public.media_video_cleanup_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.media_video_cleanup_jobs FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.media_video_cleanup_jobs TO service_role;
CREATE INDEX IF NOT EXISTS media_video_cleanup_queue_idx
  ON public.media_video_cleanup_jobs(available_at,created_at,id)
  WHERE status IN ('queued','running');

CREATE OR REPLACE FUNCTION public.media_schedule_video_cleanup(p_asset_id uuid,p_job_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_cleanup_id uuid;
BEGIN
  INSERT INTO public.media_video_cleanup_jobs AS existing(asset_id,source_job_id)
  SELECT a.id,j.id FROM public.media_assets a
    JOIN public.media_processing_jobs j ON j.asset_id=a.id AND j.job_type='inspect'
  WHERE a.id=p_asset_id AND j.id=p_job_id AND j.status='failed'
    AND a.visibility='private' AND a.publication_status='draft'
    AND a.processing_status IN ('failed','quarantined')
    AND EXISTS (SELECT 1 FROM public.media_derivatives d WHERE d.asset_id=a.id)
  ON CONFLICT(asset_id) DO UPDATE SET source_job_id=EXCLUDED.source_job_id,
    status='queued',attempts=0,available_at=clock_timestamp(),worker_id=NULL,
    lease_token=NULL,lease_expires_at=NULL,safe_error_code=NULL,
    completed_at=NULL,updated_at=clock_timestamp()
    WHERE existing.status='complete'
  RETURNING id INTO v_cleanup_id;
  IF v_cleanup_id IS NULL THEN RETURN false; END IF;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(NULL,p_asset_id,'processing_cleanup_requested',jsonb_build_object(
      'cleanup_job_id',v_cleanup_id,'processing_job_id',p_job_id));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.media_schedule_video_cleanup(uuid,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_schedule_video_cleanup(uuid,uuid) TO service_role;

-- Derivative catalog rows are staged under the active job fence before any
-- object write. This makes a crash between an upload and completion discoverable
-- by the cleanup queue and makes a retry reuse the exact immutable identities.
CREATE OR REPLACE FUNCTION public.media_stage_video_derivatives(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_outputs jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_job public.media_processing_jobs%ROWTYPE;
  v_asset public.media_assets%ROWTYPE;
  v_output jsonb;
  v_variant text;
  v_prefix text;
  v_seen text[]:=ARRAY[]::text[];
  v_existing public.media_derivatives%ROWTYPE;
  v_count integer:=0;
BEGIN
  SELECT * INTO v_job FROM public.media_processing_jobs
    WHERE id=p_job_id AND job_type='inspect' FOR UPDATE;
  IF NOT FOUND OR v_job.status<>'running' OR v_job.worker_id IS DISTINCT FROM p_worker_id
     OR v_job.lease_token IS DISTINCT FROM p_lease_token
     OR v_job.lease_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_JOB_LEASE_LOST';
  END IF;
  SELECT * INTO v_asset FROM public.media_assets WHERE id=v_job.asset_id FOR UPDATE;
  IF NOT FOUND OR v_asset.processing_status<>'processing' OR v_asset.visibility<>'private'
     OR v_asset.publication_status<>'draft' OR v_asset.storage_state<>'active'
     OR v_asset.catalog_archived_at IS NOT NULL OR v_asset.property_id IS NULL
     OR v_asset.mime_type NOT IN ('video/mp4','video/quicktime','video/webm') THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_ASSET_NOT_ELIGIBLE';
  END IF;
  IF EXISTS (SELECT 1 FROM public.media_video_cleanup_jobs c
      WHERE c.asset_id=v_asset.id AND c.status<>'complete') THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_CLEANUP_ALREADY_SCHEDULED';
  END IF;
  IF jsonb_typeof(p_outputs) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_MANIFEST_NOT_ARRAY';
  END IF;
  IF jsonb_array_length(p_outputs)<>3 THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_MANIFEST_COUNT_INVALID';
  END IF;
  IF octet_length(p_outputs::text)>16384 THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_MANIFEST_TOO_LARGE';
  END IF;
  v_prefix:=v_asset.property_id::text||'/'||
    CASE WHEN v_asset.unit_id IS NULL THEN '' ELSE 'units/'||v_asset.unit_id::text||'/' END||
    'video-derivatives/v1/'||v_asset.id::text||'/'||v_asset.sha256_hex||'/';

  FOR v_output IN SELECT value FROM jsonb_array_elements(p_outputs)
  LOOP
    v_variant:=v_output->>'variant';
    IF coalesce(v_variant,'') NOT IN ('video-stream','video-poster','thumbnail')
       OR v_variant=ANY(v_seen) THEN
      RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_VARIANT_INVALID';
    END IF;
    IF coalesce(v_output->>'bucket','')<>'property-images'
       OR coalesce(v_output->>'object_path','')<>(v_prefix||CASE v_variant
          WHEN 'video-stream' THEN 'video.webm'
          WHEN 'video-poster' THEN 'poster.jpg'
          ELSE 'thumbnail.jpg' END)
       OR coalesce((v_output->>'file_size_bytes')::bigint,0) NOT BETWEEN 1 AND 26214400
       OR coalesce(v_output->>'sha256_hex','') !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_PATH_OR_DIGEST_INVALID';
    END IF;
    IF (v_variant='video-stream' AND (coalesce(v_output->>'mime_type','')<>'video/webm'
          OR coalesce((v_output->>'duration_ms')::bigint,0) NOT BETWEEN 250 AND 300000))
       OR (v_variant IN ('video-poster','thumbnail') AND coalesce(v_output->>'mime_type','')<>'image/jpeg')
       OR coalesce((v_output->>'width')::integer,0) NOT BETWEEN 1 AND 1920
       OR coalesce((v_output->>'height')::integer,0) NOT BETWEEN 1 AND 1080 THEN
      RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_METADATA_INVALID';
    END IF;
    v_seen:=array_append(v_seen,v_variant);
    INSERT INTO public.media_derivatives(asset_id,variant,bucket,object_path,mime_type,
      file_size_bytes,sha256_hex,width,height,duration_ms)
    VALUES(v_asset.id,v_variant,'property-images',v_output->>'object_path',
      v_output->>'mime_type',(v_output->>'file_size_bytes')::bigint,
      v_output->>'sha256_hex',(v_output->>'width')::integer,(v_output->>'height')::integer,
      CASE WHEN v_variant='video-stream' THEN (v_output->>'duration_ms')::bigint ELSE NULL END)
    ON CONFLICT(asset_id,variant) DO NOTHING;
    SELECT * INTO v_existing FROM public.media_derivatives
      WHERE asset_id=v_asset.id AND variant=v_variant FOR UPDATE;
    IF NOT FOUND OR v_existing.bucket IS DISTINCT FROM 'property-images'
       OR v_existing.object_path IS DISTINCT FROM v_output->>'object_path'
       OR v_existing.mime_type IS DISTINCT FROM v_output->>'mime_type'
       OR v_existing.file_size_bytes IS DISTINCT FROM (v_output->>'file_size_bytes')::bigint
       OR v_existing.sha256_hex IS DISTINCT FROM v_output->>'sha256_hex'
       OR v_existing.width IS DISTINCT FROM (v_output->>'width')::integer
       OR v_existing.height IS DISTINCT FROM (v_output->>'height')::integer
       OR v_existing.duration_ms IS DISTINCT FROM (CASE WHEN v_variant='video-stream'
          THEN (v_output->>'duration_ms')::bigint ELSE NULL END) THEN
      RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_STAGE_CONFLICT';
    END IF;
    v_count:=v_count+1;
  END LOOP;
  IF v_count<>3 OR cardinality(v_seen)<>3 OR NOT ('video-stream'=ANY(v_seen))
     OR NOT ('video-poster'=ANY(v_seen)) OR NOT ('thumbnail'=ANY(v_seen)) THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_SET_INCOMPLETE';
  END IF;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(NULL,v_asset.id,'processing_derivatives_staged',jsonb_build_object(
      'job_id',v_job.id,'derivative_count',3));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.media_stage_video_derivatives(uuid,text,uuid,jsonb)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_stage_video_derivatives(uuid,text,uuid,jsonb) TO service_role;

-- Worker functions are service-role only. Browser callers go through server functions
-- that enforce fresh AAL2 staff/property authorization before invoking retry.
CREATE OR REPLACE FUNCTION public.media_claim_video_job(
  p_worker_id text,p_lease_seconds integer DEFAULT 300
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_job public.media_processing_jobs%ROWTYPE;
  v_asset public.media_assets%ROWTYPE;
  v_expired record;
BEGIN
  IF p_worker_id IS NULL OR p_worker_id !~ '^[A-Za-z0-9_-]{3,80}$'
     OR p_lease_seconds NOT BETWEEN 60 AND 600 THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_WORKER_CLAIM_INVALID';
  END IF;

  FOR v_expired IN
    UPDATE public.media_processing_jobs j
      SET status='failed',safe_error_code='lease_expired',lease_token=NULL,
          worker_id=NULL,lease_expires_at=NULL,completed_at=clock_timestamp(),
          updated_at=clock_timestamp()
      WHERE j.job_type='inspect' AND j.status='running'
        AND j.lease_expires_at<=clock_timestamp() AND j.attempts>=5
      RETURNING j.asset_id,j.id
  LOOP
    UPDATE public.media_assets SET processing_status='failed',updated_at=clock_timestamp()
      WHERE id=v_expired.asset_id AND processing_status='processing';
    INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
      VALUES(NULL,v_expired.asset_id,'processing_failed',
        jsonb_build_object('code','lease_expired','terminal',true));
    PERFORM public.media_schedule_video_cleanup(v_expired.asset_id,v_expired.id);
  END LOOP;

  SELECT j.* INTO v_job
  FROM public.media_processing_jobs j
  JOIN public.media_assets a ON a.id=j.asset_id
  WHERE j.job_type='inspect' AND j.attempts<5
    AND ((j.status='queued' AND j.available_at<=clock_timestamp())
      OR (j.status='running' AND j.lease_expires_at<=clock_timestamp()))
    AND a.mime_type IN ('video/mp4','video/quicktime','video/webm')
    AND a.visibility='private' AND a.publication_status='draft'
    AND a.storage_state='active' AND a.catalog_archived_at IS NULL
    AND EXISTS (SELECT 1 FROM public.media_usage_references r
      WHERE r.asset_id=a.id AND r.property_id=a.property_id
        AND ((a.unit_id IS NULL AND r.target_kind='property'
              AND r.unit_id IS NULL AND r.slot_key='property-video')
          OR (a.unit_id IS NOT NULL AND r.target_kind='unit'
              AND r.unit_id=a.unit_id AND r.slot_key='unit-video')))
  ORDER BY j.available_at,j.created_at,j.id
  LIMIT 1 FOR UPDATE OF j SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;

  UPDATE public.media_processing_jobs SET status='running',attempts=attempts+1,
    worker_id=p_worker_id,lease_token=gen_random_uuid(),
    lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
    started_at=clock_timestamp(),completed_at=NULL,safe_error_code=NULL,updated_at=clock_timestamp()
  WHERE id=v_job.id RETURNING * INTO v_job;
  UPDATE public.media_assets SET processing_status='processing',updated_at=clock_timestamp()
    WHERE id=v_job.asset_id RETURNING * INTO v_asset;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(NULL,v_asset.id,'processing_started',jsonb_build_object(
      'job_id',v_job.id,'attempt',v_job.attempts,'worker_id',p_worker_id));
  RETURN jsonb_build_object(
    'job_id',v_job.id,'asset_id',v_asset.id,'worker_id',v_job.worker_id,
    'lease_token',v_job.lease_token,'attempt',v_job.attempts,
    'bucket',v_asset.bucket,'object_path',v_asset.object_path,
    'property_id',v_asset.property_id,'unit_id',v_asset.unit_id,
    'mime_type',v_asset.mime_type,'file_size_bytes',v_asset.file_size_bytes,
    'sha256_hex',v_asset.sha256_hex
  );
END $$;
REVOKE ALL ON FUNCTION public.media_claim_video_job(text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_claim_video_job(text,integer) TO service_role;

CREATE OR REPLACE FUNCTION public.media_complete_video_job(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_inspection jsonb,p_outputs jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_job public.media_processing_jobs%ROWTYPE;
  v_asset public.media_assets%ROWTYPE;
  v_output jsonb;
  v_variant text;
  v_expected_prefix text;
  v_seen text[]:=ARRAY[]::text[];
  v_existing public.media_derivatives%ROWTYPE;
  v_width integer;
  v_height integer;
  v_duration_ms bigint;
  v_derivative_count integer;
BEGIN
  SELECT * INTO v_job FROM public.media_processing_jobs
    WHERE id=p_job_id AND job_type='inspect' FOR UPDATE;
  IF NOT FOUND OR v_job.status<>'running' OR v_job.worker_id IS DISTINCT FROM p_worker_id
     OR v_job.lease_token IS DISTINCT FROM p_lease_token
     OR v_job.lease_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_JOB_LEASE_LOST';
  END IF;
  SELECT * INTO v_asset FROM public.media_assets WHERE id=v_job.asset_id FOR UPDATE;
  IF NOT FOUND OR v_asset.processing_status<>'processing' OR v_asset.visibility<>'private'
     OR v_asset.publication_status<>'draft' OR v_asset.storage_state<>'active'
     OR v_asset.catalog_archived_at IS NOT NULL OR v_asset.property_id IS NULL
     OR v_asset.mime_type NOT IN ('video/mp4','video/quicktime','video/webm') THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_ASSET_NOT_ELIGIBLE';
  END IF;
  IF EXISTS (SELECT 1 FROM public.media_video_cleanup_jobs c
      WHERE c.asset_id=v_asset.id AND c.status<>'complete') THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_CLEANUP_ALREADY_SCHEDULED';
  END IF;
  IF jsonb_typeof(p_inspection)<>'object' OR octet_length(p_inspection::text)>4096
     OR jsonb_typeof(p_outputs)<>'array' OR jsonb_array_length(p_outputs)<>3
     OR coalesce((p_inspection->>'width')::integer,0) NOT BETWEEN 1 AND 1920
     OR coalesce((p_inspection->>'height')::integer,0) NOT BETWEEN 1 AND 1080
     OR coalesce((p_inspection->>'duration_ms')::bigint,0) NOT BETWEEN 250 AND 300000 THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_RESULT_METADATA_INVALID';
  END IF;
  v_width:=(p_inspection->>'width')::integer;
  v_height:=(p_inspection->>'height')::integer;
  v_duration_ms:=(p_inspection->>'duration_ms')::bigint;
  IF coalesce(p_inspection->>'container','') NOT IN ('mp4','mov','webm')
     OR coalesce(p_inspection->>'video_codec','') !~ '^[a-z0-9_]{1,32}$'
     OR coalesce(p_inspection->>'has_audio','') NOT IN ('true','false')
     OR ((p_inspection->>'has_audio')='true'
       AND coalesce(p_inspection->>'audio_codec','') NOT IN ('aac','mp3','opus','vorbis'))
     OR ((p_inspection->>'has_audio')='false' AND p_inspection->>'audio_codec' IS NOT NULL)
     OR coalesce((p_inspection->>'frame_rate')::numeric,0) NOT BETWEEN 0.001 AND 60
     OR coalesce((p_inspection->>'rotation_degrees')::integer,-1) NOT IN (0,90,180,270) THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_RESULT_METADATA_INVALID';
  END IF;

  v_expected_prefix:=v_asset.property_id::text||'/'||
    CASE WHEN v_asset.unit_id IS NULL THEN '' ELSE 'units/'||v_asset.unit_id::text||'/' END||
    'video-derivatives/v1/'||v_asset.id::text||'/'||v_asset.sha256_hex||'/';
  FOR v_output IN SELECT value FROM jsonb_array_elements(p_outputs)
  LOOP
    v_variant:=v_output->>'variant';
    IF coalesce(v_variant,'') NOT IN ('video-stream','video-poster','thumbnail')
       OR v_variant=ANY(v_seen) OR coalesce(v_output->>'bucket','')<>'property-images'
       OR coalesce(v_output->>'object_path','')<>(v_expected_prefix||CASE v_variant
          WHEN 'video-stream' THEN 'video.webm'
          WHEN 'video-poster' THEN 'poster.jpg'
          ELSE 'thumbnail.jpg' END)
       OR coalesce((v_output->>'file_size_bytes')::bigint,0) NOT BETWEEN 1 AND 26214400
       OR coalesce(v_output->>'sha256_hex','') !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_MANIFEST_INVALID';
    END IF;
    IF (v_variant='video-stream' AND (coalesce(v_output->>'mime_type','')<>'video/webm'
          OR coalesce((v_output->>'duration_ms')::bigint,0) NOT BETWEEN 250 AND 300000))
       OR (v_variant IN ('video-poster','thumbnail') AND coalesce(v_output->>'mime_type','')<>'image/jpeg')
       OR coalesce((v_output->>'width')::integer,0) NOT BETWEEN 1 AND 1920
       OR coalesce((v_output->>'height')::integer,0) NOT BETWEEN 1 AND 1080 THEN
      RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_METADATA_INVALID';
    END IF;
    v_seen:=array_append(v_seen,v_variant);
    SELECT * INTO v_existing FROM public.media_derivatives
      WHERE asset_id=v_asset.id AND variant=v_variant;
    IF NOT FOUND OR v_existing.bucket IS DISTINCT FROM 'property-images'
       OR v_existing.object_path IS DISTINCT FROM v_output->>'object_path'
       OR v_existing.mime_type IS DISTINCT FROM v_output->>'mime_type'
       OR v_existing.file_size_bytes IS DISTINCT FROM (v_output->>'file_size_bytes')::bigint
       OR v_existing.sha256_hex IS DISTINCT FROM v_output->>'sha256_hex'
       OR v_existing.width IS DISTINCT FROM (v_output->>'width')::integer
       OR v_existing.height IS DISTINCT FROM (v_output->>'height')::integer
       OR v_existing.duration_ms IS DISTINCT FROM (CASE WHEN v_variant='video-stream'
          THEN (v_output->>'duration_ms')::bigint ELSE NULL END) THEN
      RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_STAGE_MISMATCH';
    END IF;
  END LOOP;
  IF cardinality(v_seen)<>3 OR NOT ('video-stream'=ANY(v_seen))
     OR NOT ('video-poster'=ANY(v_seen)) OR NOT ('thumbnail'=ANY(v_seen)) THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_SET_INCOMPLETE';
  END IF;
  SELECT count(*) INTO v_derivative_count FROM public.media_derivatives WHERE asset_id=v_asset.id;
  IF v_derivative_count<>3 THEN RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_SET_INCOMPLETE'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.media_derivatives d
       WHERE d.asset_id=v_asset.id AND d.variant='video-stream'
         AND d.width=v_width AND d.height=v_height AND d.duration_ms=v_duration_ms) THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_DERIVATIVE_INSPECTION_MISMATCH';
  END IF;
  UPDATE public.media_assets SET processing_status='ready',width=v_width,height=v_height,
    duration_ms=v_duration_ms,updated_at=clock_timestamp() WHERE id=v_asset.id;
  UPDATE public.media_processing_jobs SET status='complete',lease_token=NULL,worker_id=NULL,
    lease_expires_at=NULL,completed_at=clock_timestamp(),safe_error_code=NULL,
    result_metadata=p_inspection,updated_at=clock_timestamp() WHERE id=v_job.id;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(NULL,v_asset.id,'processing_completed',jsonb_build_object(
      'job_id',v_job.id,'derivative_count',3,'width',v_width,'height',v_height,
      'duration_ms',v_duration_ms));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.media_complete_video_job(uuid,text,uuid,jsonb,jsonb)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_complete_video_job(uuid,text,uuid,jsonb,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.media_fail_video_job(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_safe_error_code text,
  p_retryable boolean,p_rejected boolean DEFAULT false
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_job public.media_processing_jobs%ROWTYPE;
  v_asset public.media_assets%ROWTYPE;
  v_retry boolean;
  v_status text;
BEGIN
  IF p_safe_error_code IS NULL OR p_safe_error_code !~ '^[a-z0-9_-]{1,80}$'
     OR p_retryable IS NULL OR p_rejected IS NULL OR (p_retryable AND p_rejected) THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_FAILURE_REPORT_INVALID';
  END IF;
  SELECT * INTO v_job FROM public.media_processing_jobs
    WHERE id=p_job_id AND job_type='inspect' FOR UPDATE;
  IF NOT FOUND OR v_job.status<>'running' OR v_job.worker_id IS DISTINCT FROM p_worker_id
     OR v_job.lease_token IS DISTINCT FROM p_lease_token
     OR v_job.lease_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_JOB_LEASE_LOST';
  END IF;
  SELECT * INTO v_asset FROM public.media_assets WHERE id=v_job.asset_id FOR UPDATE;
  v_retry:=p_retryable AND v_job.attempts<5;
  v_status:=CASE WHEN v_retry THEN 'queued' ELSE 'failed' END;
  UPDATE public.media_processing_jobs SET status=v_status,safe_error_code=p_safe_error_code,
    available_at=CASE WHEN v_retry THEN clock_timestamp()+make_interval(secs=>least(300,15*(2^(attempts-1))::integer)) ELSE available_at END,
    lease_token=NULL,worker_id=NULL,lease_expires_at=NULL,
    completed_at=CASE WHEN v_retry THEN NULL ELSE clock_timestamp() END,updated_at=clock_timestamp()
    WHERE id=v_job.id;
  UPDATE public.media_assets SET processing_status=CASE
      WHEN v_retry THEN 'pending' WHEN p_rejected THEN 'quarantined' ELSE 'failed' END,
    updated_at=clock_timestamp() WHERE id=v_asset.id;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(NULL,v_asset.id,CASE WHEN p_rejected THEN 'processing_rejected' ELSE 'processing_failed' END,
      jsonb_build_object('job_id',v_job.id,'code',p_safe_error_code,'retry_scheduled',v_retry,
        'attempt',v_job.attempts,'terminal',NOT v_retry));
  IF NOT v_retry THEN
    PERFORM public.media_schedule_video_cleanup(v_asset.id,v_job.id);
  END IF;
  RETURN v_status;
END $$;
REVOKE ALL ON FUNCTION public.media_fail_video_job(uuid,text,uuid,text,boolean,boolean)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_fail_video_job(uuid,text,uuid,text,boolean,boolean)
  TO service_role;

CREATE OR REPLACE FUNCTION public.media_claim_video_cleanup_job(
  p_worker_id text,p_lease_seconds integer DEFAULT 300
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_job public.media_video_cleanup_jobs%ROWTYPE;
  v_asset public.media_assets%ROWTYPE;
  v_outputs jsonb;
  v_expired record;
BEGIN
  IF p_worker_id IS NULL OR p_worker_id !~ '^[A-Za-z0-9_-]{3,80}$'
     OR p_lease_seconds NOT BETWEEN 60 AND 600 THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_CLEANUP_CLAIM_INVALID';
  END IF;
  FOR v_expired IN
    UPDATE public.media_video_cleanup_jobs c
      SET status='failed',safe_error_code='cleanup_lease_expired',worker_id=NULL,
          lease_token=NULL,lease_expires_at=NULL,updated_at=clock_timestamp()
      WHERE c.status='running' AND c.lease_expires_at<=clock_timestamp() AND c.attempts>=5
      RETURNING c.asset_id,c.id
  LOOP
    INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
      VALUES(NULL,v_expired.asset_id,'processing_cleanup_failed',jsonb_build_object(
        'cleanup_job_id',v_expired.id,'code','cleanup_lease_expired','terminal',true));
  END LOOP;

  SELECT c.* INTO v_job
  FROM public.media_video_cleanup_jobs c
  JOIN public.media_assets a ON a.id=c.asset_id
  JOIN public.media_processing_jobs j ON j.id=c.source_job_id
  WHERE c.attempts<5 AND j.status='failed'
    AND a.processing_status IN ('failed','quarantined')
    AND a.visibility='private' AND a.publication_status='draft'
    AND a.storage_state='active' AND a.catalog_archived_at IS NULL
    AND ((c.status='queued' AND c.available_at<=clock_timestamp())
      OR (c.status='running' AND c.lease_expires_at<=clock_timestamp()))
  ORDER BY c.available_at,c.created_at,c.id
  LIMIT 1 FOR UPDATE OF c SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;

  UPDATE public.media_video_cleanup_jobs SET status='running',attempts=attempts+1,
    worker_id=p_worker_id,lease_token=gen_random_uuid(),
    lease_expires_at=clock_timestamp()+make_interval(secs=>p_lease_seconds),
    safe_error_code=NULL,updated_at=clock_timestamp()
    WHERE id=v_job.id RETURNING * INTO v_job;
  SELECT * INTO v_asset FROM public.media_assets WHERE id=v_job.asset_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'bucket',d.bucket,'object_path',d.object_path,'sha256_hex',d.sha256_hex,
      'file_size_bytes',d.file_size_bytes,'variant',d.variant) ORDER BY d.variant),'[]'::jsonb)
    INTO v_outputs FROM public.media_derivatives d WHERE d.asset_id=v_asset.id;
  RETURN jsonb_build_object('cleanup_job_id',v_job.id,'asset_id',v_asset.id,
    'worker_id',v_job.worker_id,'lease_token',v_job.lease_token,'attempt',v_job.attempts,
    'property_id',v_asset.property_id,'unit_id',v_asset.unit_id,
    'source_sha256_hex',v_asset.sha256_hex,'outputs',v_outputs);
END $$;
REVOKE ALL ON FUNCTION public.media_claim_video_cleanup_job(text,integer)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_claim_video_cleanup_job(text,integer) TO service_role;

CREATE OR REPLACE FUNCTION public.media_complete_video_cleanup_job(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_object_paths jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_job public.media_video_cleanup_jobs%ROWTYPE;
  v_asset public.media_assets%ROWTYPE;
  v_expected text[];
  v_supplied text[];
BEGIN
  SELECT * INTO v_job FROM public.media_video_cleanup_jobs
    WHERE id=p_job_id FOR UPDATE;
  IF NOT FOUND OR v_job.status<>'running' OR v_job.worker_id IS DISTINCT FROM p_worker_id
     OR v_job.lease_token IS DISTINCT FROM p_lease_token
     OR v_job.lease_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_CLEANUP_LEASE_LOST';
  END IF;
  SELECT * INTO v_asset FROM public.media_assets WHERE id=v_job.asset_id FOR UPDATE;
  IF NOT FOUND OR v_asset.visibility<>'private' OR v_asset.publication_status<>'draft'
     OR v_asset.processing_status NOT IN ('failed','quarantined') THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_CLEANUP_ASSET_INVALID';
  END IF;
  IF jsonb_typeof(p_object_paths)<>'array' OR jsonb_array_length(p_object_paths)>3
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_object_paths) e WHERE jsonb_typeof(e)<>'string') THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_CLEANUP_MANIFEST_INVALID';
  END IF;
  SELECT coalesce(array_agg(d.object_path ORDER BY d.object_path),ARRAY[]::text[])
    INTO v_expected FROM public.media_derivatives d WHERE d.asset_id=v_asset.id;
  SELECT coalesce(array_agg(value #>> '{}' ORDER BY value #>> '{}'),ARRAY[]::text[])
    INTO v_supplied FROM jsonb_array_elements(p_object_paths);
  IF v_expected IS DISTINCT FROM v_supplied
     OR EXISTS (SELECT 1 FROM unnest(v_expected) p WHERE p !~
       ('^'||v_asset.property_id::text||'/'||
       CASE WHEN v_asset.unit_id IS NULL THEN '' ELSE 'units/'||v_asset.unit_id::text||'/' END||
       'video-derivatives/v1/'||v_asset.id::text||'/'||v_asset.sha256_hex||'/(video[.]webm|poster[.]jpg|thumbnail[.]jpg)$')) THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_CLEANUP_MANIFEST_MISMATCH';
  END IF;
  DELETE FROM public.media_derivatives WHERE asset_id=v_asset.id AND object_path=ANY(v_expected);
  UPDATE public.media_video_cleanup_jobs SET status='complete',worker_id=NULL,lease_token=NULL,
    lease_expires_at=NULL,completed_at=clock_timestamp(),safe_error_code=NULL,
    updated_at=clock_timestamp() WHERE id=v_job.id;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(NULL,v_asset.id,'processing_cleanup_completed',jsonb_build_object(
      'cleanup_job_id',v_job.id,'derivative_count',cardinality(v_expected)));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.media_complete_video_cleanup_job(uuid,text,uuid,jsonb)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_complete_video_cleanup_job(uuid,text,uuid,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.media_fail_video_cleanup_job(
  p_job_id uuid,p_worker_id text,p_lease_token uuid,p_safe_error_code text,p_retryable boolean
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_job public.media_video_cleanup_jobs%ROWTYPE;
  v_retry boolean;
  v_status text;
BEGIN
  IF p_safe_error_code IS NULL OR p_safe_error_code !~ '^[a-z0-9_-]{1,80}$'
     OR p_retryable IS NULL THEN RAISE EXCEPTION 'MEDIA_VIDEO_CLEANUP_FAILURE_INVALID'; END IF;
  SELECT * INTO v_job FROM public.media_video_cleanup_jobs WHERE id=p_job_id FOR UPDATE;
  IF NOT FOUND OR v_job.status<>'running' OR v_job.worker_id IS DISTINCT FROM p_worker_id
     OR v_job.lease_token IS DISTINCT FROM p_lease_token
     OR v_job.lease_expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_CLEANUP_LEASE_LOST';
  END IF;
  v_retry:=p_retryable AND v_job.attempts<5;
  v_status:=CASE WHEN v_retry THEN 'queued' ELSE 'failed' END;
  UPDATE public.media_video_cleanup_jobs SET status=v_status,safe_error_code=p_safe_error_code,
    available_at=CASE WHEN v_retry THEN clock_timestamp()+make_interval(secs=>least(300,15*(2^(attempts-1))::integer)) ELSE available_at END,
    worker_id=NULL,lease_token=NULL,lease_expires_at=NULL,
    completed_at=CASE WHEN v_retry THEN NULL ELSE clock_timestamp() END,updated_at=clock_timestamp()
    WHERE id=v_job.id;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(NULL,v_job.asset_id,'processing_cleanup_failed',jsonb_build_object(
      'cleanup_job_id',v_job.id,'code',p_safe_error_code,'retry_scheduled',v_retry,
      'attempt',v_job.attempts,'terminal',NOT v_retry));
  RETURN v_status;
END $$;
REVOKE ALL ON FUNCTION public.media_fail_video_cleanup_job(uuid,text,uuid,text,boolean)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_fail_video_cleanup_job(uuid,text,uuid,text,boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.media_retry_video_job(p_actor uuid,p_asset_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_asset public.media_assets%ROWTYPE;
  v_job public.media_processing_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_asset FROM public.media_assets WHERE id=p_asset_id FOR UPDATE;
  IF NOT FOUND OR v_asset.property_id IS NULL
     OR NOT public.property_gallery_actor_can_manage(v_asset.property_id,p_actor) THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_RETRY_FORBIDDEN';
  END IF;
  SELECT * INTO v_job FROM public.media_processing_jobs
    WHERE asset_id=v_asset.id AND job_type='inspect' ORDER BY created_at DESC,id DESC
    LIMIT 1 FOR UPDATE;
  IF NOT FOUND OR v_job.status<>'failed' OR v_job.attempts>=5
     OR v_asset.processing_status<>'failed' OR v_asset.publication_status<>'draft'
     OR v_asset.visibility<>'private' OR v_asset.storage_state<>'active'
     OR EXISTS (SELECT 1 FROM public.media_video_cleanup_jobs c
       WHERE c.asset_id=v_asset.id AND c.status<>'complete') THEN
    RAISE EXCEPTION 'MEDIA_VIDEO_RETRY_NOT_AVAILABLE';
  END IF;
  UPDATE public.media_processing_jobs SET status='queued',available_at=clock_timestamp(),
    safe_error_code=NULL,completed_at=NULL,updated_at=clock_timestamp() WHERE id=v_job.id;
  UPDATE public.media_assets SET processing_status='pending',updated_at=clock_timestamp()
    WHERE id=v_asset.id;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(p_actor,v_asset.id,'processing_retry_requested',jsonb_build_object('job_id',v_job.id));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.media_retry_video_job(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_retry_video_job(uuid,uuid) TO service_role;

-- Recreate the service-only list RPC to include ready/quarantined status and safe diagnostics,
-- while still omitting object paths, signed URLs and raw media metadata.
DROP FUNCTION public.property_video_list(uuid,uuid,uuid);
CREATE FUNCTION public.property_video_list(p_actor uuid,p_property uuid,p_unit uuid DEFAULT NULL)
RETURNS TABLE(
  asset_id uuid,title text,mime_type text,file_size_bytes bigint,processing_status text,
  publication_status text,job_status text,safe_error_code text,attempts integer,
  width integer,height integer,duration_ms bigint,cleanup_status text,
  cleanup_error_code text,retry_available boolean,created_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT a.id,a.title,a.mime_type,a.file_size_bytes,a.processing_status,a.publication_status,
    j.status,j.safe_error_code,j.attempts,a.width,a.height,a.duration_ms,c.status,c.safe_error_code,
    (j.status='failed' AND j.attempts<5 AND a.processing_status='failed'
      AND NOT EXISTS (SELECT 1 FROM public.media_video_cleanup_jobs c
        WHERE c.asset_id=a.id AND c.status<>'complete')) AS retry_available,
    a.created_at
  FROM public.media_assets a
  JOIN public.media_usage_references r ON r.asset_id=a.id
  LEFT JOIN LATERAL (SELECT q.status,q.safe_error_code,q.attempts
    FROM public.media_processing_jobs q WHERE q.asset_id=a.id AND q.job_type='inspect'
    ORDER BY q.created_at DESC,q.id DESC LIMIT 1) j ON true
  LEFT JOIN LATERAL (SELECT q.status,q.safe_error_code
    FROM public.media_video_cleanup_jobs q WHERE q.asset_id=a.id
    ORDER BY q.created_at DESC,q.id DESC LIMIT 1) c ON true
  WHERE a.property_id=p_property AND (p_unit IS NULL OR a.unit_id=p_unit)
    AND a.mime_type IN ('video/mp4','video/quicktime','video/webm')
    AND a.bucket='property-images' AND a.visibility='private' AND a.publication_status='draft'
    AND a.processing_status IN ('pending','processing','ready','failed','quarantined')
    AND a.storage_state='active' AND a.catalog_archived_at IS NULL AND r.property_id=p_property
    AND ((p_unit IS NULL AND r.target_kind='property' AND r.slot_key='property-video' AND r.unit_id IS NULL)
      OR (p_unit IS NOT NULL AND r.target_kind='unit' AND r.slot_key='unit-video' AND r.unit_id=p_unit))
    AND public.property_gallery_actor_can_manage(p_property,p_actor)
  ORDER BY a.created_at DESC,a.id DESC LIMIT 100
$$;
REVOKE ALL ON FUNCTION public.property_video_list(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.property_video_list(uuid,uuid,uuid) TO service_role;

-- The existing action check is narrowed by exact known definition before extension.
DO $$
DECLARE v_constraint text; v_count integer;
BEGIN
  SELECT count(*),min(conname) INTO v_count,v_constraint
  FROM pg_catalog.pg_constraint
  WHERE conrelid='public.media_audit_events'::regclass AND contype='c'
    AND pg_get_constraintdef(oid) ILIKE '%upload_authorized%'
    AND pg_get_constraintdef(oid) ILIKE '%purged%';
  IF v_count<>1 THEN RAISE EXCEPTION 'VIDEO_WORKER_AUDIT_CONSTRAINT_BASELINE_AMBIGUOUS'; END IF;
  EXECUTE format('ALTER TABLE public.media_audit_events DROP CONSTRAINT %I',v_constraint);
  ALTER TABLE public.media_audit_events ADD CONSTRAINT media_audit_events_action_check CHECK(action IN (
    'upload_authorized','upload_confirmed','metadata_updated','reference_added','reference_removed',
    'archived','restored','replacement_requested','purge_requested','purged',
    'processing_started','processing_derivatives_staged','processing_completed',
    'processing_failed','processing_rejected','processing_retry_requested',
    'processing_cleanup_requested','processing_cleanup_completed','processing_cleanup_failed'));
END $$;

INSERT INTO public.media_schema_versions(version,description)
VALUES(6,'Fenced video inspection, immutable derivative staging and retry-safe cleanup contracts')
ON CONFLICT(version) DO NOTHING;
COMMIT;
