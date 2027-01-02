-- PROPOSAL ONLY. Do not apply to a hosted project, persistent preview, or the
-- quarantined recovery project. Apply only through managed schema governance
-- and only in an approved disposable database until separately accepted.
-- Depends on 011, 035, 036 and 038. Reuses the canonical private media catalog,
-- upload sessions, usage references, processing jobs and audit events.
BEGIN;

DO $$
DECLARE v_old_scope_constraint text; v_old_scope_count integer;
BEGIN
  IF to_regclass('public.media_assets') IS NULL
     OR to_regclass('public.media_upload_sessions') IS NULL
     OR to_regclass('public.media_usage_references') IS NULL
     OR to_regclass('public.media_processing_jobs') IS NULL
     OR to_regclass('public.media_audit_events') IS NULL
     OR to_regclass('public.units') IS NULL
     OR to_regprocedure('public.property_gallery_actor_can_manage(uuid,uuid)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.media_schema_versions WHERE version=4) THEN
    RAISE EXCEPTION 'PROPERTY_VIDEO_REQUIRED_MEDIA_BASELINE_MISSING';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.media_upload_sessions'::regclass
      AND conname='media_upload_video_scope_check') THEN
    SELECT count(*),min(c.conname) INTO v_old_scope_count,v_old_scope_constraint
    FROM pg_catalog.pg_constraint c
    WHERE c.conrelid='public.media_upload_sessions'::regclass AND c.contype='c'
      AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%video%'
      AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%property_id IS NULL%'
      AND pg_catalog.pg_get_constraintdef(c.oid) ILIKE '%unit_id IS NULL%';
    IF v_old_scope_count<>1 THEN
      RAISE EXCEPTION 'PROPERTY_VIDEO_UPLOAD_SCOPE_BASELINE_AMBIGUOUS';
    END IF;
    EXECUTE format('ALTER TABLE public.media_upload_sessions DROP CONSTRAINT %I',v_old_scope_constraint);
    ALTER TABLE public.media_upload_sessions ADD CONSTRAINT media_upload_video_scope_check CHECK (
      (purpose='video' AND bucket='property-images' AND property_id IS NOT NULL
        AND mime_type IN ('video/mp4','video/quicktime','video/webm')
        AND expected_size_bytes BETWEEN 16 AND 26214400
        AND ((unit_id IS NULL AND object_path ~ ('^'||property_id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](mp4|mov|webm)$'))
          OR (unit_id IS NOT NULL AND object_path ~ ('^'||property_id::text||'/units/'||unit_id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](mp4|mov|webm)$'))))
      OR (purpose='cms-image' AND bucket='cms-media' AND property_id IS NULL AND unit_id IS NULL)
      OR (purpose='property-image' AND bucket='property-images' AND property_id IS NOT NULL AND unit_id IS NULL)
      OR (purpose='unit-image' AND bucket='property-images' AND property_id IS NOT NULL AND unit_id IS NOT NULL)
      OR (purpose IN ('destination-image','appearance-image','document','audio')
        AND property_id IS NULL AND unit_id IS NULL)
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.media_usage_references
    WHERE (target_kind='property' AND slot_key='property-video')
       OR (target_kind='unit' AND slot_key='unit-video')
    GROUP BY target_kind,property_id,unit_id,asset_id HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'PROPERTY_VIDEO_DUPLICATE_REFERENCE_REQUIRES_REVIEW'; END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS media_usage_property_video_asset_uq
  ON public.media_usage_references(property_id,asset_id)
  WHERE target_kind='property' AND slot_key='property-video';
CREATE UNIQUE INDEX IF NOT EXISTS media_usage_unit_video_asset_uq
  ON public.media_usage_references(unit_id,asset_id)
  WHERE target_kind='unit' AND slot_key='unit-video';
CREATE INDEX IF NOT EXISTS media_video_property_created_idx
  ON public.media_assets(property_id,created_at DESC,id)
  WHERE mime_type IN ('video/mp4','video/quicktime','video/webm');
CREATE INDEX IF NOT EXISTS media_video_unit_created_idx
  ON public.media_assets(unit_id,created_at DESC,id)
  WHERE unit_id IS NOT NULL AND mime_type IN ('video/mp4','video/quicktime','video/webm');

CREATE OR REPLACE FUNCTION public.property_video_begin_upload(
  p_actor uuid,p_session uuid,p_property uuid,p_unit uuid,p_object_path text,
  p_name text,p_mime text,p_size bigint,p_ticket_hash text,p_expires_at timestamptz
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_unit_property uuid;
BEGIN
  IF p_actor IS NULL OR NOT public.property_gallery_actor_can_manage(p_property,p_actor) THEN
    RAISE EXCEPTION 'PROPERTY_VIDEO_FORBIDDEN';
  END IF;
  IF p_unit IS NOT NULL THEN
    SELECT property_id INTO v_unit_property FROM public.units WHERE id=p_unit;
    IF NOT FOUND OR v_unit_property IS DISTINCT FROM p_property THEN
      RAISE EXCEPTION 'PROPERTY_VIDEO_UNIT_SCOPE_INVALID';
    END IF;
  END IF;
  IF p_session IS NULL OR p_property IS NULL OR p_name IS NULL OR p_object_path IS NULL OR p_mime IS NULL
     OR length(p_name) NOT BETWEEN 1 AND 180
     OR p_mime NOT IN ('video/mp4','video/quicktime','video/webm')
     OR p_size NOT BETWEEN 16 AND 26214400
     OR p_ticket_hash IS NULL OR p_ticket_hash !~ '^[0-9a-f]{64}$'
     OR p_expires_at IS NULL OR p_expires_at<=clock_timestamp()
     OR p_expires_at>clock_timestamp()+interval '30 minutes'
     OR (p_mime='video/mp4' AND p_object_path !~ '[.]mp4$')
     OR (p_mime='video/quicktime' AND p_object_path !~ '[.]mov$')
     OR (p_mime='video/webm' AND p_object_path !~ '[.]webm$')
     OR (p_unit IS NULL AND p_object_path !~ ('^'||p_property::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](mp4|mov|webm)$'))
     OR (p_unit IS NOT NULL AND p_object_path !~ ('^'||p_property::text||'/units/'||p_unit::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](mp4|mov|webm)$')) THEN
    RAISE EXCEPTION 'PROPERTY_VIDEO_UPLOAD_REQUEST_INVALID';
  END IF;
  INSERT INTO public.media_upload_sessions(
    id,actor_user_id,purpose,property_id,unit_id,bucket,object_path,original_filename,
    mime_type,expected_size_bytes,token_sha256_hex,status,expires_at
  ) VALUES (
    p_session,p_actor,'video',p_property,p_unit,'property-images',p_object_path,p_name,
    p_mime,p_size,p_ticket_hash,'authorized',p_expires_at
  );
  INSERT INTO public.media_audit_events(actor_user_id,action,details)
  VALUES(p_actor,'upload_authorized',jsonb_build_object(
    'session_id',p_session,'target_kind',CASE WHEN p_unit IS NULL THEN 'property' ELSE 'unit' END,
    'property_id',p_property,'unit_id',p_unit,'media_type','video'
  ));
  RETURN p_session;
END $$;
REVOKE ALL ON FUNCTION public.property_video_begin_upload(uuid,uuid,uuid,uuid,text,text,text,bigint,text,timestamptz)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.property_video_begin_upload(uuid,uuid,uuid,uuid,text,text,text,bigint,text,timestamptz)
  TO service_role;

CREATE OR REPLACE FUNCTION public.property_video_finalize_upload(
  p_actor uuid,p_session uuid,p_ticket_hash text,p_actual_size bigint,p_sha256 text,
  p_title text,p_caption text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_session public.media_upload_sessions%ROWTYPE;
  v_asset public.media_assets%ROWTYPE;
  v_property public.properties%ROWTYPE;
  v_unit public.units%ROWTYPE;
  v_asset_id uuid:=gen_random_uuid();
  v_job_id uuid;
  v_existing_count integer;
  v_extension text;
  v_slot text;
  v_target text;
BEGIN
  SELECT * INTO v_session FROM public.media_upload_sessions WHERE id=p_session FOR UPDATE;
  IF NOT FOUND OR v_session.purpose<>'video' OR v_session.bucket<>'property-images'
     OR v_session.actor_user_id IS DISTINCT FROM p_actor
     OR v_session.token_sha256_hex IS DISTINCT FROM p_ticket_hash
     OR v_session.expires_at<=clock_timestamp()
     OR NOT public.property_gallery_actor_can_manage(v_session.property_id,p_actor) THEN
    RAISE EXCEPTION 'PROPERTY_VIDEO_UPLOAD_SESSION_INVALID';
  END IF;
  IF p_actual_size IS DISTINCT FROM v_session.expected_size_bytes
     OR p_actual_size NOT BETWEEN 16 AND 26214400
     OR p_sha256 IS NULL OR p_sha256 !~ '^[0-9a-f]{64}$'
     OR p_title IS NULL OR length(btrim(p_title)) NOT BETWEEN 1 AND 180
     OR length(coalesce(p_caption,''))>2000 THEN
    RAISE EXCEPTION 'PROPERTY_VIDEO_UPLOAD_METADATA_INVALID';
  END IF;
  IF v_session.status='finalized' THEN
    SELECT * INTO v_asset FROM public.media_assets WHERE id=v_session.finalized_asset_id;
    SELECT id INTO v_job_id FROM public.media_processing_jobs
      WHERE asset_id=v_asset.id AND job_type='inspect'
        AND idempotency_key='video-inspect:'||v_asset.id::text;
    IF NOT FOUND OR v_asset.id IS NULL OR v_asset.sha256_hex IS DISTINCT FROM p_sha256
       OR v_asset.file_size_bytes IS DISTINCT FROM p_actual_size
       OR v_asset.title IS DISTINCT FROM btrim(p_title)
       OR v_asset.caption IS DISTINCT FROM coalesce(p_caption,'') THEN
      RAISE EXCEPTION 'PROPERTY_VIDEO_FINALIZE_IDEMPOTENCY_CONFLICT';
    END IF;
    RETURN jsonb_build_object('asset_id',v_asset.id,'job_id',v_job_id,'status',v_asset.processing_status);
  END IF;
  IF v_session.status<>'authorized' THEN RAISE EXCEPTION 'PROPERTY_VIDEO_UPLOAD_SESSION_INVALID'; END IF;
  SELECT * INTO v_property FROM public.properties WHERE id=v_session.property_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PROPERTY_VIDEO_PROPERTY_NOT_FOUND'; END IF;
  IF v_session.unit_id IS NULL THEN
    v_slot:='property-video'; v_target:='property';
    SELECT count(*) INTO v_existing_count FROM public.media_usage_references
      WHERE target_kind='property' AND slot_key='property-video' AND property_id=v_session.property_id;
    IF v_existing_count>=50 THEN RAISE EXCEPTION 'PROPERTY_VIDEO_LIMIT_REACHED'; END IF;
  ELSE
    SELECT * INTO v_unit FROM public.units WHERE id=v_session.unit_id AND property_id=v_session.property_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PROPERTY_VIDEO_UNIT_SCOPE_INVALID'; END IF;
    v_slot:='unit-video'; v_target:='unit';
    SELECT count(*) INTO v_existing_count FROM public.media_usage_references
      WHERE target_kind='unit' AND slot_key='unit-video' AND unit_id=v_session.unit_id;
    IF v_existing_count>=20 THEN RAISE EXCEPTION 'PROPERTY_VIDEO_LIMIT_REACHED'; END IF;
  END IF;
  v_extension:=lower(split_part(v_session.original_filename,'.',-1));
  IF (v_session.mime_type='video/mp4' AND v_extension<>'mp4')
     OR (v_session.mime_type='video/quicktime' AND v_extension<>'mov')
     OR (v_session.mime_type='video/webm' AND v_extension<>'webm') THEN
    RAISE EXCEPTION 'PROPERTY_VIDEO_TYPE_EXTENSION_MISMATCH';
  END IF;

  INSERT INTO public.media_assets(
    owner_user_id,property_id,unit_id,bucket,object_path,original_filename,mime_type,
    file_size_bytes,sha256_hex,title,category,file_extension,caption,visibility,
    processing_status,publication_status
  ) VALUES (
    p_actor,v_session.property_id,v_session.unit_id,'property-images',v_session.object_path,
    v_session.original_filename,v_session.mime_type,p_actual_size,p_sha256,btrim(p_title),
    'general',v_extension,coalesce(p_caption,''),'private','pending','draft'
  ) RETURNING * INTO v_asset;
  v_asset_id:=v_asset.id;
  INSERT INTO public.media_usage_references(
    asset_id,target_kind,property_id,unit_id,slot_key,target_title,target_category,
    alt_text,caption,position,created_by
  ) VALUES (
    v_asset_id,v_target,v_session.property_id,v_session.unit_id,v_slot,btrim(p_title),'general',
    '',coalesce(p_caption,''),v_existing_count,p_actor
  );
  INSERT INTO public.media_processing_jobs(asset_id,job_type,status,idempotency_key,attempts)
  VALUES(v_asset_id,'inspect','queued','video-inspect:'||v_asset_id::text,0)
  RETURNING id INTO v_job_id;
  UPDATE public.media_upload_sessions SET status='finalized',finalized_asset_id=v_asset_id,
    updated_at=clock_timestamp() WHERE id=v_session.id;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
  VALUES(p_actor,v_asset_id,'upload_confirmed',jsonb_build_object(
    'target_kind',v_target,'property_id',v_session.property_id,'unit_id',v_session.unit_id,
    'processing_job_id',v_job_id,'publication_status','draft'
  ));
  RETURN jsonb_build_object('asset_id',v_asset_id,'job_id',v_job_id,'status','pending');
END $$;
REVOKE ALL ON FUNCTION public.property_video_finalize_upload(uuid,uuid,text,bigint,text,text,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.property_video_finalize_upload(uuid,uuid,text,bigint,text,text,text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.property_video_list(p_actor uuid,p_property uuid,p_unit uuid DEFAULT NULL)
RETURNS TABLE(
  asset_id uuid,title text,mime_type text,file_size_bytes bigint,processing_status text,
  publication_status text,job_status text,created_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT a.id,a.title,a.mime_type,a.file_size_bytes,a.processing_status,a.publication_status,
    j.status,a.created_at
  FROM public.media_assets a
  JOIN public.media_usage_references r ON r.asset_id=a.id
  LEFT JOIN LATERAL (
    SELECT q.status FROM public.media_processing_jobs q
    WHERE q.asset_id=a.id AND q.job_type='inspect'
    ORDER BY q.created_at DESC,q.id DESC LIMIT 1
  ) j ON true
  WHERE a.property_id=p_property AND (p_unit IS NULL OR a.unit_id=p_unit)
    AND a.mime_type IN ('video/mp4','video/quicktime','video/webm')
    AND a.bucket='property-images' AND a.visibility='private'
    AND a.publication_status='draft' AND a.processing_status IN ('pending','processing','failed','quarantined')
    AND a.storage_state='active' AND a.catalog_archived_at IS NULL
    AND r.property_id=p_property
    AND ((p_unit IS NULL AND r.target_kind='property' AND r.slot_key='property-video' AND r.unit_id IS NULL)
      OR (p_unit IS NOT NULL AND r.target_kind='unit' AND r.slot_key='unit-video' AND r.unit_id=p_unit))
    AND public.property_gallery_actor_can_manage(p_property,p_actor)
  ORDER BY a.created_at DESC,a.id DESC
  LIMIT 100
$$;
REVOKE ALL ON FUNCTION public.property_video_list(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.property_video_list(uuid,uuid,uuid) TO service_role;

-- Match the existing image-gallery safety window: wait one hour after the
-- signed-upload authorization expires before removing an unreferenced object.
CREATE OR REPLACE FUNCTION public.property_video_expired_uploads(p_actor uuid,p_property uuid)
RETURNS TABLE(session_id uuid,unit_id uuid,object_path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT s.id,s.unit_id,s.object_path
  FROM public.media_upload_sessions s
  WHERE s.purpose='video' AND s.bucket='property-images'
    AND s.property_id=p_property AND s.status='authorized'
    AND s.expires_at<clock_timestamp()-interval '1 hour'
    AND public.property_gallery_actor_can_manage(p_property,p_actor)
    AND NOT EXISTS (SELECT 1 FROM public.media_assets a
      WHERE a.bucket=s.bucket AND a.object_path=s.object_path)
  ORDER BY s.expires_at,s.id
  LIMIT 100
$$;
REVOKE ALL ON FUNCTION public.property_video_expired_uploads(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.property_video_expired_uploads(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.property_video_complete_expired_upload(p_actor uuid,p_session uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.media_upload_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v FROM public.media_upload_sessions WHERE id=p_session FOR UPDATE;
  IF NOT FOUND OR v.purpose<>'video' OR v.bucket<>'property-images'
     OR v.status<>'authorized' OR v.expires_at>=clock_timestamp()-interval '1 hour'
     OR NOT public.property_gallery_actor_can_manage(v.property_id,p_actor)
     OR EXISTS (SELECT 1 FROM public.media_assets a
       WHERE a.bucket=v.bucket AND a.object_path=v.object_path) THEN
    RETURN false;
  END IF;
  UPDATE public.media_upload_sessions SET status='expired',updated_at=clock_timestamp()
    WHERE id=v.id;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.property_video_complete_expired_upload(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.property_video_complete_expired_upload(uuid,uuid) TO service_role;

INSERT INTO public.media_schema_versions(version,description)
VALUES(5,'Private property and unit video upload sessions, canonical references and inspection queue')
ON CONFLICT(version) DO NOTHING;
COMMIT;
