-- PROPOSAL ONLY. Do not apply to any persistent Supabase environment.
-- Depends on Proposals 011, 035 and 036. CMS-only: property cleanup remains
-- governed by Proposal 035 and its property-scoped purge jobs.
-- Storage bytes are removed by a separately gated server worker. Catalog rows,
-- cleanup jobs and audit evidence are retained as tombstones.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.media_assets') IS NULL
     OR to_regclass('public.media_usage_references') IS NULL
     OR to_regclass('public.media_derivatives') IS NULL
     OR to_regclass('public.media_collection_items') IS NULL
     OR to_regclass('public.media_audit_events') IS NULL
     OR to_regclass('public.media_schema_versions') IS NULL
     OR to_regclass('public.site_settings') IS NULL
     OR to_regclass('storage.objects') IS NULL THEN
    RAISE EXCEPTION 'CENTRAL_CMS_CLEANUP_REQUIRED_BASELINE_MISSING';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.media_schema_versions WHERE version=3) THEN
    RAISE EXCEPTION 'CENTRAL_CMS_CLEANUP_PROPOSAL_036_REQUIRED';
  END IF;
END $$;

ALTER TABLE public.media_assets
  ADD COLUMN IF NOT EXISTS storage_state text NOT NULL DEFAULT 'active';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.media_assets'::regclass AND conname='media_assets_storage_state_check') THEN
    ALTER TABLE public.media_assets ADD CONSTRAINT media_assets_storage_state_check
      CHECK (storage_state IN ('active','deletion_pending','deleted'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.media_cleanup_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL UNIQUE REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  requested_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','running','retryable','complete')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 100),
  lease_expires_at timestamptz,
  safe_error_code text CHECK (safe_error_code IS NULL OR safe_error_code ~ '^[a-z0-9_-]{1,80}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  CHECK ((status='complete') = (completed_at IS NOT NULL)),
  CHECK ((status='running') = (lease_expires_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS public.media_cleanup_objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES public.media_cleanup_jobs(id) ON DELETE RESTRICT,
  bucket text NOT NULL CHECK (bucket='cms-media'),
  object_path text NOT NULL CHECK (length(object_path) BETWEEN 1 AND 512),
  object_kind text NOT NULL CHECK (object_kind IN ('source','derivative')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','deleted')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 100),
  safe_error_code text CHECK (safe_error_code IS NULL OR safe_error_code ~ '^[a-z0-9_-]{1,80}$'),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(bucket,object_path),
  UNIQUE(job_id,object_kind,object_path)
);

CREATE INDEX IF NOT EXISTS media_cleanup_jobs_queue_idx
  ON public.media_cleanup_jobs(status,created_at,id);
CREATE INDEX IF NOT EXISTS media_cleanup_objects_pending_idx
  ON public.media_cleanup_objects(job_id,status,id);
ALTER TABLE public.media_cleanup_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_cleanup_objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.media_cleanup_jobs,public.media_cleanup_objects FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.media_cleanup_jobs,public.media_cleanup_objects TO service_role;

-- Serialize every durable-reference or collection attachment with the cleanup
-- request's media_assets row lock. A queued/deleted asset cannot be reattached.
CREATE OR REPLACE FUNCTION public.media_cleanup_guard_attachment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_state text;
BEGIN
  SELECT storage_state INTO v_state FROM public.media_assets
    WHERE id=NEW.asset_id FOR UPDATE;
  IF NOT FOUND OR v_state<>'active' THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_ASSET_NOT_ATTACHABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.media_cleanup_guard_attachment() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS media_cleanup_reference_guard ON public.media_usage_references;
CREATE TRIGGER media_cleanup_reference_guard
  BEFORE INSERT OR UPDATE OF asset_id ON public.media_usage_references
  FOR EACH ROW EXECUTE FUNCTION public.media_cleanup_guard_attachment();
DROP TRIGGER IF EXISTS media_cleanup_collection_guard ON public.media_collection_items;
CREATE TRIGGER media_cleanup_collection_guard
  BEFORE INSERT OR UPDATE OF asset_id ON public.media_collection_items
  FOR EACH ROW EXECUTE FUNCTION public.media_cleanup_guard_attachment();

CREATE OR REPLACE FUNCTION public.media_cleanup_state_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NEW.storage_state IS DISTINCT FROM OLD.storage_state
     AND NOT ((OLD.storage_state='active' AND NEW.storage_state='deletion_pending')
       OR (OLD.storage_state='deletion_pending' AND NEW.storage_state='deleted')) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_STORAGE_STATE_TRANSITION_INVALID' USING ERRCODE='23514';
  END IF;
  IF OLD.storage_state<>'active' AND NEW.storage_state=OLD.storage_state THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_DELETION_STATE_IS_FINALIZING' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.media_cleanup_state_guard() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS media_cleanup_state_guard ON public.media_assets;
CREATE TRIGGER media_cleanup_state_guard
  BEFORE UPDATE ON public.media_assets FOR EACH ROW
  WHEN (OLD.storage_state<>'active' OR NEW.storage_state IS DISTINCT FROM OLD.storage_state)
  EXECUTE FUNCTION public.media_cleanup_state_guard();

CREATE OR REPLACE FUNCTION public.media_cleanup_request_cms(p_asset uuid,p_actor uuid,p_expected_version bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_asset public.media_assets%ROWTYPE; v_job uuid; v_path text;
BEGIN
  IF p_asset IS NULL OR p_actor IS NULL OR p_expected_version IS NULL THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_REQUEST_INVALID';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles r
    WHERE r.user_id=p_actor AND r.property_id IS NULL AND r.role IN ('owner','admin')) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_asset FROM public.media_assets WHERE id=p_asset FOR UPDATE;
  IF NOT FOUND OR v_asset.bucket<>'cms-media' THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_ASSET_UNAVAILABLE';
  END IF;
  SELECT id INTO v_job FROM public.media_cleanup_jobs WHERE asset_id=p_asset;
  IF FOUND THEN RETURN v_job; END IF;
  IF v_asset.catalog_version<>p_expected_version THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_VERSION_CONFLICT' USING ERRCODE='40001';
  END IF;
  IF v_asset.storage_state<>'active' OR v_asset.catalog_archived_at IS NULL
     OR v_asset.publication_status<>'archived' OR v_asset.visibility<>'private' THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_ARCHIVE_REQUIRED';
  END IF;
  IF EXISTS (SELECT 1 FROM public.media_usage_references WHERE asset_id=p_asset)
     OR EXISTS (SELECT 1 FROM public.media_collection_items WHERE asset_id=p_asset)
     OR EXISTS (SELECT 1 FROM public.property_images WHERE media_asset_id=p_asset)
     OR EXISTS (SELECT 1 FROM public.properties
       WHERE cover_image='/api/public/cms-media/'||p_asset::text)
     OR EXISTS (SELECT 1 FROM public.site_settings s
       WHERE s.key LIKE 'cms:v1:%'
         AND position('/api/public/cms-media/'||p_asset::text IN s.value::text)>0) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_ASSET_REFERENCED' USING ERRCODE='23503';
  END IF;
  INSERT INTO public.media_cleanup_jobs(asset_id,requested_by) VALUES(p_asset,p_actor)
    RETURNING id INTO v_job;
  UPDATE public.media_assets SET storage_state='deletion_pending',catalog_version=catalog_version+1,
    updated_at=clock_timestamp() WHERE id=p_asset;
  INSERT INTO public.media_cleanup_objects(job_id,bucket,object_path,object_kind,status)
  SELECT v_job,v_asset.bucket,v_asset.object_path,'source',
    CASE WHEN EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id=v_asset.bucket AND o.name=v_asset.object_path)
      THEN 'pending' ELSE 'deleted' END;
  INSERT INTO public.media_cleanup_objects(job_id,bucket,object_path,object_kind,status)
  SELECT v_job,d.bucket,d.object_path,'derivative',
    CASE WHEN EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id=d.bucket AND o.name=d.object_path)
      THEN 'pending' ELSE 'deleted' END
  FROM public.media_derivatives d WHERE d.asset_id=p_asset AND d.bucket='cms-media';
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(p_actor,p_asset,'purge_requested',jsonb_build_object('cleanup_job_id',v_job));
  RETURN v_job;
END $$;
REVOKE ALL ON FUNCTION public.media_cleanup_request_cms(uuid,uuid,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_cleanup_request_cms(uuid,uuid,bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.media_cleanup_claim(p_job uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.media_cleanup_jobs%ROWTYPE;
BEGIN
  UPDATE public.media_cleanup_jobs SET status='running',attempts=attempts+1,
    lease_expires_at=clock_timestamp()+interval '5 minutes',safe_error_code=NULL,updated_at=clock_timestamp()
  WHERE id=p_job AND status IN ('queued','retryable')
     OR id=p_job AND status='running' AND lease_expires_at<clock_timestamp()
  RETURNING * INTO v_job;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','not_claimable','objects','[]'::jsonb); END IF;
  RETURN jsonb_build_object('status','claimed','job_id',v_job.id,'asset_id',v_job.asset_id,
    'objects',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'bucket',o.bucket,'object_path',o.object_path)
      ORDER BY o.id) FROM public.media_cleanup_objects o WHERE o.job_id=v_job.id AND o.status='pending'),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.media_cleanup_claim(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_cleanup_claim(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.media_cleanup_mark_object(p_job uuid,p_object uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.media_cleanup_jobs WHERE id=p_job AND status='running'
      AND lease_expires_at>clock_timestamp()) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_LEASE_INVALID';
  END IF;
  UPDATE public.media_cleanup_objects o SET status='deleted',attempts=attempts+1,
    safe_error_code=NULL,updated_at=clock_timestamp()
  WHERE o.id=p_object AND o.job_id=p_job AND o.status='pending'
    AND NOT EXISTS (SELECT 1 FROM storage.objects s WHERE s.bucket_id=o.bucket AND s.name=o.object_path);
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.media_cleanup_objects
      WHERE id=p_object AND job_id=p_job AND status='deleted') THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_OBJECT_STILL_PRESENT';
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.media_cleanup_mark_object(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_cleanup_mark_object(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.media_cleanup_retry(p_job uuid,p_safe_error_code text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_updated boolean;
BEGIN
  IF p_safe_error_code IS NULL OR p_safe_error_code !~ '^[a-z0-9_-]{1,80}$' THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_ERROR_CODE_INVALID';
  END IF;
  UPDATE public.media_cleanup_jobs SET status='retryable',lease_expires_at=NULL,
    safe_error_code=p_safe_error_code,updated_at=clock_timestamp()
  WHERE id=p_job AND status='running';
  v_updated:=FOUND;
  IF v_updated THEN
    UPDATE public.media_cleanup_objects SET attempts=attempts+1,
      safe_error_code=p_safe_error_code,updated_at=clock_timestamp()
    WHERE job_id=p_job AND status='pending';
  END IF;
  RETURN v_updated;
END $$;
REVOKE ALL ON FUNCTION public.media_cleanup_retry(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_cleanup_retry(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.media_cleanup_complete(p_job uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.media_cleanup_jobs%ROWTYPE; v_asset public.media_assets%ROWTYPE;
BEGIN
  SELECT * INTO v_job FROM public.media_cleanup_jobs WHERE id=p_job FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_JOB_UNAVAILABLE'; END IF;
  IF v_job.status='complete' THEN RETURN true; END IF;
  IF v_job.status<>'running' OR v_job.lease_expires_at<=clock_timestamp()
     OR EXISTS (SELECT 1 FROM public.media_cleanup_objects WHERE job_id=p_job AND status<>'deleted')
     OR EXISTS (SELECT 1 FROM public.media_cleanup_objects o JOIN storage.objects s
       ON s.bucket_id=o.bucket AND s.name=o.object_path WHERE o.job_id=p_job) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_OBJECTS_INCOMPLETE';
  END IF;
  SELECT * INTO v_asset FROM public.media_assets WHERE id=v_job.asset_id FOR UPDATE;
  IF NOT FOUND OR v_asset.storage_state<>'deletion_pending' OR v_asset.bucket<>'cms-media'
     OR EXISTS (SELECT 1 FROM public.media_usage_references WHERE asset_id=v_job.asset_id)
     OR EXISTS (SELECT 1 FROM public.media_collection_items WHERE asset_id=v_job.asset_id)
     OR EXISTS (SELECT 1 FROM public.property_images WHERE media_asset_id=v_job.asset_id)
     OR EXISTS (SELECT 1 FROM public.properties
       WHERE cover_image='/api/public/cms-media/'||v_job.asset_id::text)
     OR EXISTS (SELECT 1 FROM public.site_settings s WHERE s.key LIKE 'cms:v1:%'
       AND position('/api/public/cms-media/'||v_job.asset_id::text IN s.value::text)>0) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_FINAL_REFERENCE_CHECK_FAILED';
  END IF;
  UPDATE public.media_assets SET storage_state='deleted',catalog_version=catalog_version+1,
    updated_at=clock_timestamp() WHERE id=v_job.asset_id;
  UPDATE public.media_cleanup_jobs SET status='complete',lease_expires_at=NULL,
    completed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=p_job;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(v_job.requested_by,v_job.asset_id,'purged',jsonb_build_object('cleanup_job_id',p_job,
      'object_count',(SELECT count(*) FROM public.media_cleanup_objects WHERE job_id=p_job)));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.media_cleanup_complete(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_cleanup_complete(uuid) TO service_role;

DO $$
BEGIN
  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c
    WHERE c.oid='public.media_cleanup_jobs'::regclass)
     OR NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c
    WHERE c.oid='public.media_cleanup_objects'::regclass)
     OR NOT has_table_privilege('service_role','public.media_cleanup_jobs','select,insert,update,delete')
     OR NOT has_table_privilege('service_role','public.media_cleanup_objects','select,insert,update,delete')
     OR NOT has_function_privilege('service_role','public.media_cleanup_request_cms(uuid,uuid,bigint)','execute')
     OR NOT has_function_privilege('service_role','public.media_cleanup_claim(uuid)','execute')
     OR NOT has_function_privilege('service_role','public.media_cleanup_mark_object(uuid,uuid)','execute')
     OR NOT has_function_privilege('service_role','public.media_cleanup_retry(uuid,text)','execute')
     OR NOT has_function_privilege('service_role','public.media_cleanup_complete(uuid)','execute') THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_SERVICE_ACL_INVALID';
  END IF;
  IF has_table_privilege('anon','public.media_cleanup_jobs','select,insert,update,delete')
     OR has_table_privilege('authenticated','public.media_cleanup_jobs','select,insert,update,delete')
     OR has_table_privilege('anon','public.media_cleanup_objects','select,insert,update,delete')
     OR has_table_privilege('authenticated','public.media_cleanup_objects','select,insert,update,delete')
     OR has_function_privilege('authenticated','public.media_cleanup_request_cms(uuid,uuid,bigint)','execute')
     OR has_function_privilege('anon','public.media_cleanup_request_cms(uuid,uuid,bigint)','execute')
     OR has_function_privilege('authenticated','public.media_cleanup_claim(uuid)','execute')
     OR has_function_privilege('authenticated','public.media_cleanup_mark_object(uuid,uuid)','execute')
     OR has_function_privilege('authenticated','public.media_cleanup_retry(uuid,text)','execute')
     OR has_function_privilege('authenticated','public.media_cleanup_complete(uuid)','execute')
     OR has_function_privilege('anon','public.media_cleanup_claim(uuid)','execute')
     OR has_function_privilege('anon','public.media_cleanup_mark_object(uuid,uuid)','execute')
     OR has_function_privilege('anon','public.media_cleanup_retry(uuid,text)','execute')
     OR has_function_privilege('anon','public.media_cleanup_complete(uuid)','execute') THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CLEANUP_ACL_INVALID';
  END IF;
END $$;

INSERT INTO public.media_schema_versions(version,description)
VALUES(4,'Reference-locked CMS image cleanup jobs, object-level retries, and retained tombstones')
ON CONFLICT(version) DO NOTHING;
COMMIT;
