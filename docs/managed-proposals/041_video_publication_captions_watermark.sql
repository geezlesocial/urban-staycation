-- PROPOSAL ONLY. Never execute against Supabase, the persistent Codespace,
-- staging, production, or the quarantined recovery project.
-- Apply only through managed-schema governance and disposable PostgreSQL tests.
-- Depends on Proposals 011, 035, 038, 039 and 040.
-- Reuses media_assets, media_derivatives, media_usage_references,
-- media_processing_jobs and media_audit_events. No second media catalog or queue.
BEGIN;

DO $baseline$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.media_schema_versions WHERE version=6)
     OR to_regprocedure('public.media_stage_video_derivatives(uuid,text,uuid,jsonb)') IS NULL
     OR to_regprocedure('public.media_complete_video_job(uuid,text,uuid,jsonb,jsonb)') IS NULL
     OR to_regprocedure('public.media_complete_video_cleanup_job(uuid,text,uuid,jsonb)') IS NULL
     OR to_regprocedure('public.property_gallery_actor_can_manage(uuid,uuid)') IS NULL
     OR to_regclass('public.media_processing_jobs') IS NULL
     OR to_regclass('public.media_derivatives') IS NULL
     OR to_regclass('public.media_usage_references') IS NULL
     OR to_regclass('public.media_audit_events') IS NULL THEN
    RAISE EXCEPTION 'VIDEO_PUBLICATION_REQUIRED_MEDIA_BASELINE_MISSING';
  END IF;
END
$baseline$;

-- Property video galleries may contain multiple assets. The shared property
-- slot index remains unique for images, CMS-style slots and other references,
-- while the stable property-video slot can repeat for this gallery contract.
-- Unit references already have no property-slot unique index.
DO $video_gallery_slots$
DECLARE v_predicate text; v_valid boolean;
BEGIN
  SELECT i.indisunique AND i.indisvalid
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='property_id'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,2,true)='slot_key',
    pg_catalog.pg_get_expr(i.indpred,i.indrelid)
  INTO v_valid,v_predicate
  FROM pg_catalog.pg_index i
  WHERE i.indexrelid='public.media_usage_property_slot_uq'::regclass
    AND i.indrelid='public.media_usage_references'::regclass;
  IF coalesce(v_valid,false) IS DISTINCT FROM true OR v_predicate IS NULL OR v_predicate NOT IN (
      '(target_kind = ''property''::text)',
      '((target_kind = ''property''::text) AND (slot_key <> ''property-video''::text))'
    ) THEN
    RAISE EXCEPTION 'VIDEO_PUBLICATION_PROPERTY_SLOT_INDEX_BASELINE_MISMATCH';
  END IF;
  IF v_predicate='(target_kind = ''property''::text)' THEN
    EXECUTE 'DROP INDEX public.media_usage_property_slot_uq';
    EXECUTE 'CREATE UNIQUE INDEX media_usage_property_slot_uq
      ON public.media_usage_references(property_id,slot_key)
      WHERE target_kind=''property'' AND slot_key<>''property-video''';
  END IF;
  IF to_regclass('public.media_usage_property_video_gallery_idx') IS NULL THEN
    EXECUTE 'CREATE INDEX media_usage_property_video_gallery_idx
      ON public.media_usage_references(property_id,position,asset_id)
      WHERE target_kind=''property'' AND slot_key=''property-video''';
  ELSIF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index i
    WHERE i.indexrelid='public.media_usage_property_video_gallery_idx'::regclass
      AND i.indrelid='public.media_usage_references'::regclass
      AND i.indisvalid AND i.indisready AND NOT i.indisunique AND i.indnkeyatts=3
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='property_id'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,2,true)='"position"'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,3,true)='asset_id'
      AND pg_catalog.pg_get_expr(i.indpred,i.indrelid)=
        '((target_kind = ''property''::text) AND (slot_key = ''property-video''::text))'
  ) THEN
    RAISE EXCEPTION 'VIDEO_PUBLICATION_PROPERTY_GALLERY_INDEX_MISMATCH: %',
      pg_catalog.pg_get_indexdef('public.media_usage_property_video_gallery_idx'::regclass);
  END IF;
  IF to_regclass('public.media_usage_unit_video_gallery_idx') IS NULL THEN
    EXECUTE 'CREATE INDEX media_usage_unit_video_gallery_idx
      ON public.media_usage_references(property_id,unit_id,position,asset_id)
      WHERE target_kind=''unit'' AND slot_key=''unit-video''';
  ELSIF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index i
    WHERE i.indexrelid='public.media_usage_unit_video_gallery_idx'::regclass
      AND i.indrelid='public.media_usage_references'::regclass
      AND i.indisvalid AND i.indisready AND NOT i.indisunique AND i.indnkeyatts=4
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='property_id'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,2,true)='unit_id'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,3,true)='"position"'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,4,true)='asset_id'
      AND pg_catalog.pg_get_expr(i.indpred,i.indrelid)=
        '((target_kind = ''unit''::text) AND (slot_key = ''unit-video''::text))'
  ) THEN
    RAISE EXCEPTION 'VIDEO_PUBLICATION_UNIT_GALLERY_INDEX_MISMATCH: %',
      pg_catalog.pg_get_indexdef('public.media_usage_unit_video_gallery_idx'::regclass);
  END IF;
END
$video_gallery_slots$;

-- The worker's watermarked outputs use a new immutable profile path. Rewriting
-- only the three known Proposal 040 fencing functions keeps their existing
-- lease, byte-integrity and cleanup logic intact. Unexpected source definitions
-- fail the proposal instead of receiving a broad textual change.
DO $profile$
DECLARE
  v_signature text;
  v_definition text;
  v_legacy text := 'video-derivatives/v1/';
  v_replacement text := 'video-derivatives/v2/';
  v_occurrences integer;
BEGIN
  FOREACH v_signature IN ARRAY ARRAY[
    'public.media_stage_video_derivatives(uuid,text,uuid,jsonb)',
    'public.media_complete_video_job(uuid,text,uuid,jsonb,jsonb)',
    'public.media_complete_video_cleanup_job(uuid,text,uuid,jsonb)'
  ] LOOP
    SELECT pg_catalog.pg_get_functiondef(v_signature::regprocedure) INTO v_definition;
    v_occurrences := (length(v_definition)-length(replace(v_definition,v_legacy,'')))
      / length(v_legacy);
    IF v_occurrences=0 AND EXISTS (
      SELECT 1 FROM public.media_schema_versions WHERE version=7
    ) AND position(v_replacement IN v_definition)>0 THEN
      CONTINUE;
    END IF;
    IF v_occurrences<>1 THEN
      RAISE EXCEPTION 'VIDEO_PUBLICATION_WORKER_PROFILE_DEFINITION_MISMATCH: %',v_signature;
    END IF;
    EXECUTE replace(v_definition,v_legacy,v_replacement);
  END LOOP;
END
$profile$;

ALTER TABLE public.media_assets
  ADD COLUMN IF NOT EXISTS video_muted_autoplay boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.media_video_caption_tracks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  language_tag text NOT NULL CHECK (language_tag ~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$'),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80 AND label !~ '[<>]'),
  is_default boolean NOT NULL DEFAULT false,
  webvtt_content text NOT NULL,
  sha256_hex text NOT NULL CHECK (sha256_hex ~ '^[0-9a-f]{64}$'),
  cue_count integer NOT NULL CHECK (cue_count BETWEEN 1 AND 2000),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- WebVTT cue timing uses the literal --> delimiter. Reject markup delimiters
-- and unsafe URI schemes while allowing that required timing token.
ALTER TABLE public.media_video_caption_tracks
  DROP CONSTRAINT IF EXISTS media_video_caption_tracks_webvtt_content_check,
  DROP CONSTRAINT IF EXISTS media_video_caption_content_ck;
ALTER TABLE public.media_video_caption_tracks
  ADD CONSTRAINT media_video_caption_content_ck CHECK (
    octet_length(webvtt_content) BETWEEN 10 AND 131072
    AND left(webvtt_content,7)=('WEBVTT' || E'\n')
    AND webvtt_content !~ '<'
    AND replace(webvtt_content,'-->','') !~ '>'
    AND webvtt_content !~* '(https?:|javascript:|data:|vbscript:)'
  );
CREATE UNIQUE INDEX IF NOT EXISTS media_video_caption_language_uq
  ON public.media_video_caption_tracks(asset_id,language_tag);
CREATE UNIQUE INDEX IF NOT EXISTS media_video_caption_default_uq
  ON public.media_video_caption_tracks(asset_id) WHERE is_default;
CREATE INDEX IF NOT EXISTS media_video_caption_asset_idx
  ON public.media_video_caption_tracks(asset_id,language_tag,id);
ALTER TABLE public.media_video_caption_tracks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.media_video_caption_tracks FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.media_video_caption_tracks TO service_role;

-- Expand the existing append-only audit action allowlist without changing its
-- preexisting values. Details never include caption body or media bytes.
DO $audit$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM pg_catalog.pg_constraint
  WHERE conrelid='public.media_audit_events'::regclass
    AND conname='media_audit_events_action_check' AND contype='c'
    AND pg_catalog.pg_get_constraintdef(oid) ILIKE '%processing_completed%';
  IF v_count<>1 THEN RAISE EXCEPTION 'VIDEO_PUBLICATION_AUDIT_BASELINE_MISMATCH'; END IF;
  ALTER TABLE public.media_audit_events DROP CONSTRAINT media_audit_events_action_check;
  ALTER TABLE public.media_audit_events ADD CONSTRAINT media_audit_events_action_check CHECK(action IN (
    'upload_authorized','upload_confirmed','metadata_updated','reference_added','reference_removed',
    'archived','restored','replacement_requested','purge_requested','purged',
    'processing_started','processing_derivatives_staged','processing_completed',
    'processing_failed','processing_rejected','processing_retry_requested',
    'processing_cleanup_requested','processing_cleanup_completed','processing_cleanup_failed',
    'video_published','video_unpublished','video_archived','video_replaced',
    'video_caption_saved','video_caption_removed'));
END
$audit$;

CREATE OR REPLACE FUNCTION public.media_video_asset_has_verified_derivatives(p_asset uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.media_assets a
    JOIN LATERAL (
      SELECT j.result_metadata FROM public.media_processing_jobs j
      WHERE j.asset_id=a.id AND j.job_type='inspect' AND j.status='complete'
      ORDER BY j.created_at DESC,j.id DESC LIMIT 1
    ) job ON true
    WHERE a.id=p_asset AND a.property_id IS NOT NULL
      AND a.width BETWEEN 1 AND 1920 AND a.height BETWEEN 1 AND 1080
      AND a.duration_ms BETWEEN 250 AND 300000
      AND job.result_metadata #>> '{processing_profile}'='v2-watermarked-favicon'
      AND job.result_metadata #>> '{watermark,profile}'='my-urban-staycation-favicon-v1'
      AND job.result_metadata #>> '{watermark,asset_sha256_hex}'=
        '65b2deabc2027c3f5c6e95c64c43ef3b712174ffeb7829197c3a0e4c75dd701c'
      AND job.result_metadata #>> '{watermark,position}'='bottom-right'
      AND job.result_metadata #>> '{watermark,opacity}'='0.84'
      AND job.result_metadata #>> '{watermark,size_ratio}'='0.2'
      AND job.result_metadata #>> '{watermark,safe_margin_ratio}'='0.035'
      AND (SELECT count(*) FROM public.media_derivatives d
        WHERE d.asset_id=a.id AND d.variant IN ('video-stream','video-poster','thumbnail')
          AND d.bucket='property-images' AND d.sha256_hex ~ '^[0-9a-f]{64}$'
          AND d.object_path=a.property_id::text||'/'||
            CASE WHEN a.unit_id IS NULL THEN '' ELSE 'units/'||a.unit_id::text||'/' END||
            'video-derivatives/v2/'||a.id::text||'/'||a.sha256_hex||'/'||
            CASE d.variant WHEN 'video-stream' THEN 'video.webm'
              WHEN 'video-poster' THEN 'poster.jpg' ELSE 'thumbnail.jpg' END
          AND d.mime_type=CASE d.variant WHEN 'video-stream' THEN 'video/webm' ELSE 'image/jpeg' END
      )=3
  )
$$;
REVOKE ALL ON FUNCTION public.media_video_asset_has_verified_derivatives(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_video_asset_has_verified_derivatives(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.media_video_asset_is_public(p_asset uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.media_assets a
    JOIN public.properties p ON p.id=a.property_id AND p.status='published'
    JOIN public.media_usage_references r ON r.asset_id=a.id AND r.property_id=a.property_id
    WHERE a.id=p_asset AND a.mime_type IN ('video/mp4','video/quicktime','video/webm')
      AND a.processing_status='ready' AND a.publication_status='published'
      AND a.visibility='published' AND a.storage_state='active'
      AND a.catalog_archived_at IS NULL AND a.property_id IS NOT NULL
      AND ((a.unit_id IS NULL AND r.target_kind='property' AND r.unit_id IS NULL
            AND r.slot_key='property-video')
        OR (a.unit_id IS NOT NULL AND r.target_kind='unit' AND r.unit_id=a.unit_id
            AND r.slot_key='unit-video' AND EXISTS (
              SELECT 1 FROM public.units u
              WHERE u.id=a.unit_id AND u.property_id=a.property_id AND u.is_active=true
            )))
      AND public.media_video_asset_has_verified_derivatives(a.id)
  )
$$;
REVOKE ALL ON FUNCTION public.media_video_asset_is_public(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_video_asset_is_public(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.media_video_publish(
  p_actor uuid,p_asset uuid,p_expected_updated_at timestamptz,p_muted_autoplay boolean DEFAULT false
) RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_asset public.media_assets%ROWTYPE; v_property_status text;
BEGIN
  SELECT * INTO v_asset FROM public.media_assets WHERE id=p_asset FOR UPDATE;
  IF NOT FOUND OR v_asset.property_id IS NULL
     OR NOT public.property_gallery_actor_can_manage(v_asset.property_id,p_actor) THEN
    RAISE EXCEPTION 'VIDEO_PUBLICATION_FORBIDDEN';
  END IF;
  IF v_asset.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'VIDEO_PUBLICATION_STALE_VERSION';
  END IF;
  IF v_asset.mime_type NOT IN ('video/mp4','video/quicktime','video/webm')
     OR v_asset.processing_status<>'ready' OR v_asset.publication_status NOT IN ('draft','published')
     OR v_asset.storage_state<>'active' OR v_asset.catalog_archived_at IS NOT NULL
     OR v_asset.width NOT BETWEEN 1 AND 1920 OR v_asset.height NOT BETWEEN 1 AND 1080
     OR v_asset.duration_ms NOT BETWEEN 250 AND 300000
     OR NOT EXISTS (SELECT 1 FROM public.properties p
       WHERE p.id=v_asset.property_id AND p.status='published') THEN
    RAISE EXCEPTION 'VIDEO_PUBLICATION_TARGET_NOT_READY';
  END IF;
  IF v_asset.unit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.units u
    WHERE u.id=v_asset.unit_id AND u.property_id=v_asset.property_id AND u.is_active=true) THEN
    RAISE EXCEPTION 'VIDEO_PUBLICATION_UNIT_INACTIVE';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.media_usage_references r WHERE r.asset_id=v_asset.id
      AND r.property_id=v_asset.property_id
      AND ((v_asset.unit_id IS NULL AND r.target_kind='property' AND r.unit_id IS NULL
            AND r.slot_key='property-video')
        OR (v_asset.unit_id IS NOT NULL AND r.target_kind='unit' AND r.unit_id=v_asset.unit_id
            AND r.slot_key='unit-video'))) THEN
    RAISE EXCEPTION 'VIDEO_PUBLICATION_REFERENCE_MISSING';
  END IF;
  IF NOT public.media_video_asset_has_verified_derivatives(v_asset.id) THEN
    RAISE EXCEPTION 'VIDEO_PUBLICATION_WATERMARKED_DERIVATIVE_REQUIRED';
  END IF;
  UPDATE public.media_assets SET publication_status='published',visibility='published',
    video_muted_autoplay=p_muted_autoplay,updated_at=clock_timestamp()
  WHERE id=v_asset.id RETURNING updated_at INTO v_asset.updated_at;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
  VALUES(p_actor,v_asset.id,'video_published',jsonb_build_object(
    'property_id',v_asset.property_id,'unit_id',v_asset.unit_id,
    'muted_autoplay',p_muted_autoplay,'watermark_profile','my-urban-staycation-favicon-v1'));
  RETURN v_asset.updated_at;
END
$$;
REVOKE ALL ON FUNCTION public.media_video_publish(uuid,uuid,timestamptz,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_video_publish(uuid,uuid,timestamptz,boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.media_video_unpublish(
  p_actor uuid,p_asset uuid,p_expected_updated_at timestamptz,p_archive boolean DEFAULT false
) RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_asset public.media_assets%ROWTYPE; v_updated timestamptz;
BEGIN
  SELECT * INTO v_asset FROM public.media_assets WHERE id=p_asset FOR UPDATE;
  IF NOT FOUND OR v_asset.property_id IS NULL
     OR NOT public.property_gallery_actor_can_manage(v_asset.property_id,p_actor) THEN
    RAISE EXCEPTION 'VIDEO_UNPUBLICATION_FORBIDDEN';
  END IF;
  IF v_asset.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'VIDEO_UNPUBLICATION_STALE_VERSION';
  END IF;
  IF v_asset.mime_type NOT IN ('video/mp4','video/quicktime','video/webm')
     OR v_asset.publication_status='archived' THEN RAISE EXCEPTION 'VIDEO_UNPUBLICATION_TARGET_INVALID'; END IF;
  UPDATE public.media_assets SET publication_status=CASE WHEN p_archive THEN 'archived' ELSE 'draft' END,
    archived_at=CASE WHEN p_archive THEN clock_timestamp() ELSE NULL END,
    visibility='private',video_muted_autoplay=false,updated_at=clock_timestamp()
  WHERE id=v_asset.id RETURNING updated_at INTO v_updated;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
  VALUES(p_actor,v_asset.id,CASE WHEN p_archive THEN 'video_archived' ELSE 'video_unpublished' END,
    jsonb_build_object('property_id',v_asset.property_id,'unit_id',v_asset.unit_id));
  RETURN v_updated;
END
$$;
REVOKE ALL ON FUNCTION public.media_video_unpublish(uuid,uuid,timestamptz,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_video_unpublish(uuid,uuid,timestamptz,boolean) TO service_role;

-- Atomically switch one published video to a fully processed replacement in
-- the same property/unit slot. Both catalog references remain for history;
-- the previous bytes are not deleted by this operation.
CREATE OR REPLACE FUNCTION public.media_video_replace(
  p_actor uuid,p_old_asset uuid,p_old_expected_updated_at timestamptz,
  p_new_asset uuid,p_new_expected_updated_at timestamptz,p_muted_autoplay boolean DEFAULT false
) RETURNS TABLE(old_updated_at timestamptz,new_updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_old public.media_assets%ROWTYPE; v_new public.media_assets%ROWTYPE;
BEGIN
  IF p_old_asset IS NULL OR p_new_asset IS NULL OR p_old_asset=p_new_asset THEN
    RAISE EXCEPTION 'VIDEO_REPLACEMENT_TARGET_INVALID';
  END IF;
  PERFORM 1 FROM public.media_assets WHERE id IN (p_old_asset,p_new_asset) ORDER BY id FOR UPDATE;
  SELECT * INTO v_old FROM public.media_assets WHERE id=p_old_asset;
  SELECT * INTO v_new FROM public.media_assets WHERE id=p_new_asset;
  IF NOT FOUND OR v_old.id IS NULL OR v_new.id IS NULL OR v_old.property_id IS NULL
     OR v_old.property_id IS DISTINCT FROM v_new.property_id
     OR v_old.unit_id IS DISTINCT FROM v_new.unit_id
     OR NOT public.property_gallery_actor_can_manage(v_old.property_id,p_actor) THEN
    RAISE EXCEPTION 'VIDEO_REPLACEMENT_FORBIDDEN';
  END IF;
  IF v_old.updated_at IS DISTINCT FROM p_old_expected_updated_at
     OR v_new.updated_at IS DISTINCT FROM p_new_expected_updated_at THEN
    RAISE EXCEPTION 'VIDEO_REPLACEMENT_STALE_VERSION';
  END IF;
  IF v_old.publication_status<>'published' OR v_new.publication_status<>'draft'
     OR v_old.processing_status<>'ready' OR v_new.processing_status<>'ready'
     OR v_old.storage_state<>'active' OR v_new.storage_state<>'active'
     OR v_old.catalog_archived_at IS NOT NULL OR v_new.catalog_archived_at IS NOT NULL
     OR NOT public.media_video_asset_is_public(v_old.id)
     OR v_new.mime_type NOT IN ('video/mp4','video/quicktime','video/webm')
     OR v_new.width NOT BETWEEN 1 AND 1920 OR v_new.height NOT BETWEEN 1 AND 1080
     OR v_new.duration_ms NOT BETWEEN 250 AND 300000
     OR NOT public.media_video_asset_has_verified_derivatives(v_new.id)
     OR NOT EXISTS (SELECT 1 FROM public.properties p
       WHERE p.id=v_old.property_id AND p.status='published')
     OR (v_old.unit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.units u
       WHERE u.id=v_old.unit_id AND u.property_id=v_old.property_id AND u.is_active=true)) THEN
    RAISE EXCEPTION 'VIDEO_REPLACEMENT_TARGET_NOT_READY';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.media_usage_references r
      WHERE r.asset_id=v_old.id AND r.property_id=v_old.property_id
        AND ((v_old.unit_id IS NULL AND r.target_kind='property' AND r.unit_id IS NULL
              AND r.slot_key='property-video')
          OR (v_old.unit_id IS NOT NULL AND r.target_kind='unit' AND r.unit_id=v_old.unit_id
              AND r.slot_key='unit-video')))
     OR NOT EXISTS (SELECT 1 FROM public.media_usage_references r
      WHERE r.asset_id=v_new.id AND r.property_id=v_new.property_id
        AND ((v_new.unit_id IS NULL AND r.target_kind='property' AND r.unit_id IS NULL
              AND r.slot_key='property-video')
          OR (v_new.unit_id IS NOT NULL AND r.target_kind='unit' AND r.unit_id=v_new.unit_id
              AND r.slot_key='unit-video'))) THEN
    RAISE EXCEPTION 'VIDEO_REPLACEMENT_REFERENCE_MISSING';
  END IF;
  UPDATE public.media_assets SET publication_status='draft',visibility='private',
    video_muted_autoplay=false,updated_at=clock_timestamp()
  WHERE id=v_old.id RETURNING updated_at INTO v_old.updated_at;
  UPDATE public.media_assets SET publication_status='published',visibility='published',
    video_muted_autoplay=p_muted_autoplay,updated_at=clock_timestamp()
  WHERE id=v_new.id RETURNING updated_at INTO v_new.updated_at;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
  VALUES(p_actor,v_old.id,'video_replaced',jsonb_build_object(
    'property_id',v_old.property_id,'unit_id',v_old.unit_id,'replacement_asset_id',v_new.id,
    'muted_autoplay',p_muted_autoplay));
  RETURN QUERY SELECT v_old.updated_at,v_new.updated_at;
END
$$;
REVOKE ALL ON FUNCTION public.media_video_replace(uuid,uuid,timestamptz,uuid,timestamptz,boolean)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_video_replace(uuid,uuid,timestamptz,uuid,timestamptz,boolean)
  TO service_role;

CREATE OR REPLACE FUNCTION public.media_video_staff_list(p_actor uuid,p_property uuid,p_unit uuid DEFAULT NULL)
RETURNS TABLE(
  asset_id uuid,title text,description text,mime_type text,file_size_bytes bigint,
  processing_status text,publication_status text,job_status text,safe_error_code text,
  attempts integer,width integer,height integer,duration_ms bigint,updated_at timestamptz,
  muted_autoplay boolean,watermark_verified boolean,retry_available boolean,
  cleanup_status text,cleanup_error_code text,created_at timestamptz,usage_references jsonb
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT a.id,a.title,a.caption,a.mime_type,a.file_size_bytes,a.processing_status,
    a.publication_status,j.status,j.safe_error_code,j.attempts,a.width,a.height,a.duration_ms,
    a.updated_at,a.video_muted_autoplay,public.media_video_asset_has_verified_derivatives(a.id),
    (j.status='failed' AND j.attempts<5 AND a.processing_status='failed'
      AND NOT EXISTS (SELECT 1 FROM public.media_video_cleanup_jobs c
        WHERE c.asset_id=a.id AND c.status<>'complete')),
    c.status,c.safe_error_code,a.created_at,coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'target_kind',rr.target_kind,'unit_id',rr.unit_id,'slot_key',rr.slot_key,
        'position',rr.position
      ) ORDER BY rr.target_kind,rr.slot_key,rr.position)
      FROM public.media_usage_references rr
      WHERE rr.asset_id=a.id AND rr.property_id=a.property_id
    ),'[]'::jsonb)
  FROM public.media_assets a
  JOIN public.media_usage_references r ON r.asset_id=a.id AND r.property_id=p_property
  LEFT JOIN LATERAL (SELECT q.status,q.safe_error_code,q.attempts
    FROM public.media_processing_jobs q WHERE q.asset_id=a.id AND q.job_type='inspect'
    ORDER BY q.created_at DESC,q.id DESC LIMIT 1) j ON true
  LEFT JOIN LATERAL (SELECT q.status,q.safe_error_code
    FROM public.media_video_cleanup_jobs q WHERE q.asset_id=a.id
    ORDER BY q.created_at DESC,q.id DESC LIMIT 1) c ON true
  WHERE a.property_id=p_property AND a.unit_id IS NOT DISTINCT FROM p_unit
    AND a.mime_type IN ('video/mp4','video/quicktime','video/webm')
    AND a.bucket='property-images' AND a.processing_status IN ('pending','processing','ready','failed','quarantined')
    AND a.storage_state='active' AND a.catalog_archived_at IS NULL
    AND ((p_unit IS NULL AND r.target_kind='property' AND r.unit_id IS NULL AND r.slot_key='property-video')
      OR (p_unit IS NOT NULL AND r.target_kind='unit' AND r.unit_id=p_unit AND r.slot_key='unit-video'))
    AND public.property_gallery_actor_can_manage(p_property,p_actor)
  ORDER BY a.created_at DESC,a.id DESC LIMIT 100
$$;
REVOKE ALL ON FUNCTION public.media_video_staff_list(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_video_staff_list(uuid,uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.media_video_caption_list(p_actor uuid,p_asset uuid)
RETURNS TABLE(track_id uuid,language_tag text,label text,is_default boolean,cue_count integer,version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT c.id,c.language_tag,c.label,c.is_default,c.cue_count,c.version
  FROM public.media_assets a JOIN public.media_video_caption_tracks c ON c.asset_id=a.id
  WHERE a.id=p_asset AND a.property_id IS NOT NULL
    AND public.property_gallery_actor_can_manage(a.property_id,p_actor)
  ORDER BY c.is_default DESC,c.language_tag,c.id LIMIT 16
$$;
REVOKE ALL ON FUNCTION public.media_video_caption_list(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_video_caption_list(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.media_video_public_gallery(p_property uuid,p_unit uuid DEFAULT NULL)
RETURNS TABLE(
  asset_id uuid,title text,description text,"position" integer,width integer,height integer,
  duration_ms bigint,muted_autoplay boolean,poster_ready boolean,caption_tracks jsonb
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT a.id,a.title,a.caption,r.position,a.width,a.height,a.duration_ms,
    a.video_muted_autoplay,true,coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'track_id',c.id,'language_tag',c.language_tag,'label',c.label,'is_default',c.is_default
      ) ORDER BY c.is_default DESC,c.language_tag,c.id)
      FROM public.media_video_caption_tracks c WHERE c.asset_id=a.id
    ),'[]'::jsonb)
  FROM public.media_assets a
  JOIN public.properties p ON p.id=a.property_id AND p.status='published'
  JOIN public.media_usage_references r ON r.asset_id=a.id AND r.property_id=a.property_id
  WHERE a.property_id=p_property AND a.unit_id IS NOT DISTINCT FROM p_unit
    AND a.mime_type IN ('video/mp4','video/quicktime','video/webm')
    AND public.media_video_asset_is_public(a.id)
  ORDER BY r.position,a.created_at,a.id
  LIMIT 50
$$;
REVOKE ALL ON FUNCTION public.media_video_public_gallery(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.media_video_public_gallery(uuid,uuid) TO anon,authenticated,service_role;

-- Load property and active-unit videos for one stay in one catalog request.
-- This keeps a listing with many units from issuing an N+1 RPC fan-out.
CREATE OR REPLACE FUNCTION public.media_video_public_gallery_all(p_property uuid)
RETURNS TABLE(
  asset_id uuid,property_id uuid,unit_id uuid,title text,description text,"position" integer,
  width integer,height integer,duration_ms bigint,muted_autoplay boolean,poster_ready boolean,
  caption_tracks jsonb
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT a.id,a.property_id,a.unit_id,a.title,a.caption,r.position,a.width,a.height,
    a.duration_ms,a.video_muted_autoplay,true,coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'track_id',c.id,'language_tag',c.language_tag,'label',c.label,'is_default',c.is_default
      ) ORDER BY c.is_default DESC,c.language_tag,c.id)
      FROM public.media_video_caption_tracks c WHERE c.asset_id=a.id
    ),'[]'::jsonb)
  FROM public.media_assets a
  JOIN public.properties p ON p.id=a.property_id AND p.status='published'
  JOIN public.media_usage_references r ON r.asset_id=a.id AND r.property_id=a.property_id
  WHERE a.property_id=p_property
    AND a.mime_type IN ('video/mp4','video/quicktime','video/webm')
    AND public.media_video_asset_is_public(a.id)
  ORDER BY (a.unit_id IS NOT NULL),r.position,a.created_at,a.id
  LIMIT 250
$$;
REVOKE ALL ON FUNCTION public.media_video_public_gallery_all(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.media_video_public_gallery_all(uuid) TO anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.media_video_public_delivery(p_asset uuid,p_variant text)
RETURNS TABLE(bucket text,object_path text,mime_type text,file_size_bytes bigint,sha256_hex text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT d.bucket,d.object_path,d.mime_type,d.file_size_bytes,d.sha256_hex
  FROM public.media_derivatives d WHERE d.asset_id=p_asset AND d.variant=p_variant
    AND p_variant IN ('video-stream','video-poster','thumbnail')
    AND public.media_video_asset_is_public(p_asset)
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.media_video_public_delivery(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_video_public_delivery(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.media_video_admin_delivery(p_actor uuid,p_asset uuid)
RETURNS TABLE(bucket text,object_path text,mime_type text,file_size_bytes bigint,sha256_hex text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT d.bucket,d.object_path,d.mime_type,d.file_size_bytes,d.sha256_hex
  FROM public.media_assets a JOIN public.media_derivatives d
    ON d.asset_id=a.id AND d.variant='video-stream'
  WHERE a.id=p_asset AND a.property_id IS NOT NULL
    AND a.mime_type IN ('video/mp4','video/quicktime','video/webm')
    AND a.processing_status='ready' AND a.publication_status<>'archived'
    AND a.storage_state='active' AND a.catalog_archived_at IS NULL
    AND public.media_video_asset_has_verified_derivatives(a.id)
    AND public.property_gallery_actor_can_manage(a.property_id,p_actor)
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.media_video_admin_delivery(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_video_admin_delivery(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.media_video_public_caption_tracks(p_asset uuid)
RETURNS TABLE(track_id uuid,language_tag text,label text,is_default boolean,version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT c.id,c.language_tag,c.label,c.is_default,c.version
  FROM public.media_video_caption_tracks c
  WHERE c.asset_id=p_asset AND public.media_video_asset_is_public(p_asset)
  ORDER BY c.is_default DESC,c.language_tag,c.id
  LIMIT 16
$$;
REVOKE ALL ON FUNCTION public.media_video_public_caption_tracks(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.media_video_public_caption_tracks(uuid) TO anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.media_video_public_caption_content(p_asset uuid,p_track uuid)
RETURNS TABLE(language_tag text,label text,is_default boolean,webvtt_content text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT c.language_tag,c.label,c.is_default,c.webvtt_content
  FROM public.media_video_caption_tracks c
  WHERE c.asset_id=p_asset AND c.id=p_track AND public.media_video_asset_is_public(p_asset)
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.media_video_public_caption_content(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.media_video_public_caption_content(uuid,uuid) TO anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.media_video_save_caption(
  p_actor uuid,p_asset uuid,p_track uuid,p_expected_version integer,
  p_language_tag text,p_label text,p_is_default boolean,p_webvtt_content text,
  p_sha256_hex text,p_cue_count integer
) RETURNS TABLE(track_id uuid,version integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_asset public.media_assets%ROWTYPE; v_track public.media_video_caption_tracks%ROWTYPE;
  v_id uuid:=coalesce(p_track,gen_random_uuid());
BEGIN
  SELECT * INTO v_asset FROM public.media_assets WHERE id=p_asset FOR UPDATE;
  IF NOT FOUND OR v_asset.property_id IS NULL
     OR NOT public.property_gallery_actor_can_manage(v_asset.property_id,p_actor) THEN
    RAISE EXCEPTION 'VIDEO_CAPTION_FORBIDDEN';
  END IF;
  IF v_asset.mime_type NOT IN ('video/mp4','video/quicktime','video/webm')
     OR v_asset.processing_status<>'ready' OR v_asset.publication_status<>'draft'
     OR v_asset.storage_state<>'active' OR v_asset.catalog_archived_at IS NOT NULL
     OR v_asset.duration_ms NOT BETWEEN 250 AND 300000 THEN
    RAISE EXCEPTION 'VIDEO_CAPTION_ASSET_NOT_EDITABLE';
  END IF;
  IF p_language_tag IS NULL OR p_language_tag !~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$'
     OR p_label IS NULL OR length(p_label) NOT BETWEEN 1 AND 80 OR p_label ~ '[<>]'
     OR p_is_default IS NULL OR p_webvtt_content IS NULL
     OR octet_length(p_webvtt_content) NOT BETWEEN 10 AND 131072
     OR left(p_webvtt_content,7) <> ('WEBVTT'||E'\n')
     OR p_webvtt_content ~ '<'
     OR replace(p_webvtt_content,'-->','') ~ '>'
     OR p_webvtt_content ~* '(https?:|javascript:|data:|vbscript:)'
     OR p_sha256_hex IS NULL OR p_sha256_hex !~ '^[0-9a-f]{64}$'
     OR p_cue_count NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'VIDEO_CAPTION_CONTENT_INVALID';
  END IF;
  IF p_track IS NULL THEN
    IF p_expected_version<>0 THEN RAISE EXCEPTION 'VIDEO_CAPTION_STALE_VERSION'; END IF;
    INSERT INTO public.media_video_caption_tracks(
      id,asset_id,language_tag,label,is_default,webvtt_content,sha256_hex,cue_count,created_by
    ) VALUES(v_id,v_asset.id,p_language_tag,p_label,false,p_webvtt_content,p_sha256_hex,p_cue_count,p_actor)
      RETURNING * INTO v_track;
  ELSE
    SELECT * INTO v_track FROM public.media_video_caption_tracks
      WHERE id=p_track AND asset_id=v_asset.id FOR UPDATE;
    IF NOT FOUND OR v_track.version<>p_expected_version THEN
      RAISE EXCEPTION 'VIDEO_CAPTION_STALE_VERSION';
    END IF;
    UPDATE public.media_video_caption_tracks AS caption_track
    SET language_tag=p_language_tag,label=p_label,
      webvtt_content=p_webvtt_content,sha256_hex=p_sha256_hex,cue_count=p_cue_count,
      is_default=false,version=caption_track.version+1,updated_at=clock_timestamp()
    WHERE caption_track.id=p_track RETURNING caption_track.* INTO v_track;
  END IF;
  IF p_is_default THEN
    UPDATE public.media_video_caption_tracks SET is_default=false,updated_at=clock_timestamp()
      WHERE asset_id=v_asset.id AND id<>v_id AND is_default;
    UPDATE public.media_video_caption_tracks SET is_default=true,updated_at=clock_timestamp()
      WHERE id=v_id RETURNING * INTO v_track;
  END IF;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(p_actor,v_asset.id,'video_caption_saved',jsonb_build_object(
      'track_id',v_track.id,'language_tag',v_track.language_tag,'version',v_track.version,
      'cue_count',v_track.cue_count,'sha256_hex',v_track.sha256_hex));
  RETURN QUERY SELECT v_track.id,v_track.version;
END
$$;

REVOKE ALL ON FUNCTION public.media_video_save_caption(uuid,uuid,uuid,integer,text,text,boolean,text,text,integer)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_video_save_caption(uuid,uuid,uuid,integer,text,text,boolean,text,text,integer)
  TO service_role;

CREATE OR REPLACE FUNCTION public.media_video_remove_caption(
  p_actor uuid,p_asset uuid,p_track uuid,p_expected_version integer
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_asset public.media_assets%ROWTYPE; v_track public.media_video_caption_tracks%ROWTYPE;
BEGIN
  SELECT * INTO v_asset FROM public.media_assets WHERE id=p_asset FOR UPDATE;
  IF NOT FOUND OR v_asset.property_id IS NULL
     OR NOT public.property_gallery_actor_can_manage(v_asset.property_id,p_actor) THEN
    RAISE EXCEPTION 'VIDEO_CAPTION_FORBIDDEN';
  END IF;
  IF v_asset.publication_status<>'draft' OR v_asset.processing_status<>'ready' THEN
    RAISE EXCEPTION 'VIDEO_CAPTION_ASSET_NOT_EDITABLE';
  END IF;
  SELECT * INTO v_track FROM public.media_video_caption_tracks
    WHERE id=p_track AND asset_id=v_asset.id FOR UPDATE;
  IF NOT FOUND OR v_track.version<>p_expected_version THEN
    RAISE EXCEPTION 'VIDEO_CAPTION_STALE_VERSION';
  END IF;
  DELETE FROM public.media_video_caption_tracks WHERE id=v_track.id;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(p_actor,v_asset.id,'video_caption_removed',jsonb_build_object(
      'track_id',v_track.id,'language_tag',v_track.language_tag,'version',v_track.version));
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION public.media_video_remove_caption(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_video_remove_caption(uuid,uuid,uuid,integer) TO service_role;

INSERT INTO public.media_schema_versions(version,description)
VALUES(7,'Watermarked video derivative profile, private captions and audited property-scoped publication')
ON CONFLICT(version) DO NOTHING;
COMMIT;
