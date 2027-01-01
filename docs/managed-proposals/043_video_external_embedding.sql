-- PROPOSAL ONLY. Never execute against hosted, persistent preview, production,
-- or the quarantined recovery project. Apply through managed-schema governance
-- only in the approved disposable PostgreSQL test environment.
-- Depends on Proposals 011, 035, 036, 039, 040, 041, and 042 (media schema v8).
-- Embedding is per-asset, disabled by default, and only serves verified public
-- watermarked derivatives through the first-party player route.
BEGIN;

DO $baseline$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.media_schema_versions WHERE version=8)
     OR to_regclass('public.media_assets') IS NULL
     OR to_regclass('public.media_usage_references') IS NULL
     OR to_regclass('public.media_audit_events') IS NULL
     OR to_regclass('public.media_video_caption_tracks') IS NULL
     OR to_regprocedure('public.media_video_asset_is_public(uuid)') IS NULL
     OR to_regprocedure('public.media_video_asset_has_verified_derivatives(uuid)') IS NULL
     OR to_regprocedure('public.property_gallery_actor_can_manage(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'VIDEO_EXTERNAL_EMBED_REQUIRED_MEDIA_BASELINE_MISSING';
  END IF;
END
$baseline$;

ALTER TABLE public.media_assets
  ADD COLUMN IF NOT EXISTS video_external_embed_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.media_video_embed_domains (
  asset_id uuid NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  frame_origin text NOT NULL CHECK (
    length(frame_origin) BETWEEN 12 AND 320
    AND frame_origin=lower(frame_origin)
    AND frame_origin ~ '^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+(:[1-9][0-9]{0,4})?$'
    AND frame_origin !~ '^https://([0-9]{1,3}[.]){3}[0-9]{1,3}(:[1-9][0-9]{0,4})?$'
    AND (frame_origin !~ ':[0-9]+$' OR (
      substring(frame_origin from ':([0-9]+)$')::integer BETWEEN 1 AND 65535
      AND substring(frame_origin from ':([0-9]+)$') <> '443'
    ))
  ),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(asset_id,frame_origin)
);
ALTER TABLE public.media_video_embed_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_video_embed_domains FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.media_video_embed_domains FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.media_video_embed_domains TO service_role;

-- Add one narrowly scoped audit action without changing Proposal 041's list.
DO $audit$
DECLARE v_definition text;
BEGIN
  SELECT pg_catalog.pg_get_constraintdef(oid) INTO v_definition
  FROM pg_catalog.pg_constraint
  WHERE conrelid='public.media_audit_events'::regclass
    AND conname='media_audit_events_action_check' AND contype='c';
  IF v_definition IS NULL OR position('video_caption_removed' IN v_definition)=0 THEN
    RAISE EXCEPTION 'VIDEO_EXTERNAL_EMBED_AUDIT_BASELINE_MISMATCH';
  END IF;
  IF position('video_external_embedding_updated' IN v_definition)=0 THEN
    ALTER TABLE public.media_audit_events DROP CONSTRAINT media_audit_events_action_check;
    ALTER TABLE public.media_audit_events ADD CONSTRAINT media_audit_events_action_check CHECK(action IN (
      'upload_authorized','upload_confirmed','metadata_updated','reference_added','reference_removed',
      'archived','restored','replacement_requested','purge_requested','purged',
      'processing_started','processing_derivatives_staged','processing_completed',
      'processing_failed','processing_rejected','processing_retry_requested',
      'processing_cleanup_requested','processing_cleanup_completed','processing_cleanup_failed',
      'video_published','video_unpublished','video_archived','video_replaced',
      'video_caption_saved','video_caption_removed','video_external_embedding_updated'));
  END IF;
END
$audit$;

CREATE OR REPLACE FUNCTION public.media_video_embedding_update(
  p_actor uuid,p_asset uuid,p_expected_updated_at timestamptz,
  p_enabled boolean,p_frame_origins text[]
) RETURNS TABLE(updated_at timestamptz,external_embed_enabled boolean,frame_origins text[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_asset public.media_assets%ROWTYPE; v_origins text[]; v_property uuid;
BEGIN
  IF p_actor IS NULL OR p_asset IS NULL OR p_enabled IS NULL OR p_frame_origins IS NULL
     OR cardinality(p_frame_origins)>50 OR cardinality(p_frame_origins)<0 THEN
    RAISE EXCEPTION 'VIDEO_EXTERNAL_EMBED_INVALID_INPUT';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(p_frame_origins) AS supplied(origin)
    WHERE origin IS NULL OR length(origin) NOT BETWEEN 12 AND 320 OR origin<>lower(origin)
      OR origin !~ '^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+(:[1-9][0-9]{0,4})?$'
      OR origin ~ '^https://([0-9]{1,3}[.]){3}[0-9]{1,3}(:[1-9][0-9]{0,4})?$'
      OR (origin ~ ':[0-9]+$' AND (
        substring(origin from ':([0-9]+)$')::integer NOT BETWEEN 1 AND 65535
        OR substring(origin from ':([0-9]+)$') = '443'
      ))
  ) OR cardinality(p_frame_origins)<>(
    SELECT count(DISTINCT supplied.origin) FROM unnest(p_frame_origins) AS supplied(origin)
  ) THEN
    RAISE EXCEPTION 'VIDEO_EXTERNAL_EMBED_INVALID_ORIGIN';
  END IF;
  IF p_enabled AND cardinality(p_frame_origins)=0 THEN
    RAISE EXCEPTION 'VIDEO_EXTERNAL_EMBED_DOMAIN_REQUIRED';
  END IF;

  SELECT a.* INTO v_asset FROM public.media_assets a WHERE a.id=p_asset FOR UPDATE;
  IF NOT FOUND OR v_asset.property_id IS NULL OR v_asset.mime_type NOT IN
       ('video/mp4','video/quicktime','video/webm') OR v_asset.bucket<>'property-images'
     OR v_asset.storage_state<>'active' OR v_asset.catalog_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'VIDEO_EXTERNAL_EMBED_ASSET_UNAVAILABLE';
  END IF;
  v_property:=v_asset.property_id;
  IF NOT public.property_gallery_actor_can_manage(v_property,p_actor) OR NOT EXISTS (
    SELECT 1 FROM public.media_usage_references r
    WHERE r.asset_id=p_asset AND r.property_id=v_asset.property_id
      AND ((v_asset.unit_id IS NULL AND r.target_kind='property' AND r.unit_id IS NULL
            AND r.slot_key='property-video')
        OR (v_asset.unit_id IS NOT NULL AND r.target_kind='unit'
            AND r.unit_id=v_asset.unit_id AND r.slot_key='unit-video'))
  ) THEN
    RAISE EXCEPTION 'VIDEO_EXTERNAL_EMBED_SCOPE_DENIED';
  END IF;
  IF v_asset.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'VIDEO_EXTERNAL_EMBED_VERSION_CONFLICT';
  END IF;
  IF p_enabled AND (v_asset.processing_status<>'ready'
       OR v_asset.publication_status<>'published' OR v_asset.visibility<>'published'
       OR NOT public.media_video_asset_is_public(p_asset)
       OR NOT public.media_video_asset_has_verified_derivatives(p_asset)) THEN
    RAISE EXCEPTION 'VIDEO_EXTERNAL_EMBED_PUBLIC_WATERMARKED_VIDEO_REQUIRED';
  END IF;

  UPDATE public.media_assets SET video_external_embed_enabled=p_enabled,
    updated_at=clock_timestamp() WHERE id=p_asset
    RETURNING media_assets.updated_at,media_assets.video_external_embed_enabled
      INTO updated_at,external_embed_enabled;
  DELETE FROM public.media_video_embed_domains WHERE asset_id=p_asset;
  INSERT INTO public.media_video_embed_domains(asset_id,frame_origin,created_by)
    SELECT p_asset,origin,p_actor FROM unnest(p_frame_origins) AS origin;
  SELECT coalesce(array_agg(d.frame_origin ORDER BY d.frame_origin),'{}'::text[])
    INTO v_origins FROM public.media_video_embed_domains d WHERE d.asset_id=p_asset;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(p_actor,p_asset,'video_external_embedding_updated',jsonb_build_object(
      'enabled',p_enabled,'origin_count',cardinality(v_origins)));
  frame_origins:=v_origins;
  RETURN NEXT;
END
$$;
REVOKE ALL ON FUNCTION public.media_video_embedding_update(uuid,uuid,timestamptz,boolean,text[])
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_video_embedding_update(uuid,uuid,timestamptz,boolean,text[])
  TO service_role;

CREATE OR REPLACE FUNCTION public.media_video_embedding_staff_config(p_actor uuid,p_asset uuid)
RETURNS TABLE(
  asset_id uuid,property_id uuid,unit_id uuid,title text,publication_status text,
  processing_status text,watermark_verified boolean,external_embed_enabled boolean,
  frame_origins text[],updated_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT a.id,a.property_id,a.unit_id,a.title,a.publication_status,a.processing_status,
    public.media_video_asset_has_verified_derivatives(a.id),a.video_external_embed_enabled,
    coalesce((SELECT array_agg(d.frame_origin ORDER BY d.frame_origin)
      FROM public.media_video_embed_domains d WHERE d.asset_id=a.id),'{}'::text[]),a.updated_at
  FROM public.media_assets a
  JOIN public.media_usage_references r ON r.asset_id=a.id AND r.property_id=a.property_id
  WHERE a.id=p_asset AND a.property_id IS NOT NULL
    AND a.mime_type IN ('video/mp4','video/quicktime','video/webm')
    AND a.bucket='property-images' AND a.storage_state='active'
    AND a.catalog_archived_at IS NULL
    AND ((a.unit_id IS NULL AND r.target_kind='property' AND r.unit_id IS NULL
          AND r.slot_key='property-video')
      OR (a.unit_id IS NOT NULL AND r.target_kind='unit' AND r.unit_id=a.unit_id
          AND r.slot_key='unit-video'))
    AND public.property_gallery_actor_can_manage(a.property_id,p_actor)
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.media_video_embedding_staff_config(uuid,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.media_video_embedding_staff_config(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.media_video_public_embed_config(p_asset uuid)
RETURNS TABLE(
  asset_id uuid,title text,description text,property_slug text,muted_autoplay boolean,
  frame_origins text[],poster_ready boolean,caption_tracks jsonb
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT a.id,a.title,a.caption,p.slug,a.video_muted_autoplay,
    coalesce((SELECT array_agg(d.frame_origin ORDER BY d.frame_origin)
      FROM public.media_video_embed_domains d WHERE d.asset_id=a.id),'{}'::text[]),
    true,coalesce((SELECT jsonb_agg(jsonb_build_object(
      'track_id',c.id,'language_tag',c.language_tag,'label',c.label,'is_default',c.is_default
    ) ORDER BY c.is_default DESC,c.language_tag,c.id)
      FROM public.media_video_caption_tracks c WHERE c.asset_id=a.id),'[]'::jsonb)
  FROM public.media_assets a
  JOIN public.properties p ON p.id=a.property_id AND p.status='published'
  WHERE a.id=p_asset AND a.video_external_embed_enabled
    AND cardinality(ARRAY(SELECT d.frame_origin FROM public.media_video_embed_domains d
      WHERE d.asset_id=a.id))>0
    AND public.media_video_asset_is_public(a.id)
    AND public.media_video_asset_has_verified_derivatives(a.id)
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.media_video_public_embed_config(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.media_video_public_embed_config(uuid)
  TO anon,authenticated,service_role;

INSERT INTO public.media_schema_versions(version,description)
VALUES(9,'Per-video origin allowlists and revocable first-party watermarked player embeds')
ON CONFLICT(version) DO NOTHING;
COMMIT;
