-- PROPOSAL ONLY. Do not apply to Codespace preview, hosted Supabase, or production.
-- Depends on Proposals 011, 035, 036 and 037. Reuses media_assets and
-- media_usage_references; no second asset or object-storage system is created.
-- Apply only to an approved disposable database until separately authorized.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.units') IS NULL
     OR to_regclass('public.media_assets') IS NULL
     OR to_regclass('public.media_usage_references') IS NULL
     OR to_regclass('public.media_upload_sessions') IS NULL
     OR to_regclass('public.media_audit_events') IS NULL
     OR to_regprocedure('public.property_gallery_can_manage(uuid)') IS NULL
     OR to_regprocedure('public.property_gallery_actor_can_manage(uuid,uuid)') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.media_schema_versions WHERE version=3)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
       WHERE attrelid='public.media_assets'::regclass AND attname='catalog_archived_at' AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
       WHERE attrelid='public.media_assets'::regclass AND attname='storage_state' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'UNIT_GALLERY_REQUIRED_MEDIA_BASELINE_MISSING';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.media_usage_references
    WHERE target_kind='unit' AND slot_key='unit-gallery'
    GROUP BY unit_id,asset_id HAVING count(*)>1
  ) THEN RAISE EXCEPTION 'UNIT_GALLERY_DUPLICATE_REFERENCE_REQUIRES_REVIEW'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.media_usage_references
    WHERE target_kind='unit' AND slot_key='unit-gallery'
    GROUP BY unit_id
    HAVING min(position)<>0 OR max(position)<>count(*)-1
  ) THEN RAISE EXCEPTION 'UNIT_GALLERY_POSITION_REQUIRES_REVIEW'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.media_usage_references r
    JOIN public.media_assets a ON a.id=r.asset_id
    JOIN public.units u ON u.id=r.unit_id
    WHERE r.target_kind='unit'
      AND (r.property_id IS DISTINCT FROM u.property_id
        OR a.property_id IS DISTINCT FROM u.property_id
        OR (a.unit_id IS NOT NULL AND a.unit_id IS DISTINCT FROM u.id))
  ) THEN RAISE EXCEPTION 'UNIT_GALLERY_EXISTING_SCOPE_MISMATCH'; END IF;
END $$;

ALTER TABLE public.units
  ADD COLUMN IF NOT EXISTS media_gallery_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS media_cover_asset_id uuid;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.units'::regclass AND conname='units_media_cover_asset_id_fkey') THEN
    ALTER TABLE public.units ADD CONSTRAINT units_media_cover_asset_id_fkey
      FOREIGN KEY (media_cover_asset_id) REFERENCES public.media_assets(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.units'::regclass AND conname='units_media_gallery_version_check') THEN
    ALTER TABLE public.units ADD CONSTRAINT units_media_gallery_version_check
      CHECK (media_gallery_version > 0);
  END IF;
END $$;

ALTER TABLE public.media_usage_references
  ADD COLUMN IF NOT EXISTS target_title text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS target_category text NOT NULL DEFAULT 'general';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.media_usage_references'::regclass AND conname='media_usage_target_title_check') THEN
    ALTER TABLE public.media_usage_references ADD CONSTRAINT media_usage_target_title_check
      CHECK (length(target_title)<=180);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.media_usage_references'::regclass AND conname='media_usage_target_category_check') THEN
    ALTER TABLE public.media_usage_references ADD CONSTRAINT media_usage_target_category_check
      CHECK (target_category IN ('general','exterior','interior','bedroom','bathroom','amenity','view'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS media_usage_unit_asset_uq
  ON public.media_usage_references(unit_id,asset_id)
  WHERE target_kind='unit' AND slot_key='unit-gallery';
CREATE INDEX IF NOT EXISTS media_usage_unit_gallery_order_idx
  ON public.media_usage_references(unit_id,position,asset_id)
  WHERE target_kind='unit' AND slot_key='unit-gallery';

CREATE OR REPLACE FUNCTION public.unit_gallery_can_read(p_unit uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.units u JOIN public.properties p ON p.id=u.property_id
    WHERE u.id=p_unit AND u.is_active AND p.status='published'
  ) OR EXISTS (
    SELECT 1 FROM public.units u
    WHERE u.id=p_unit AND public.property_gallery_can_manage(u.property_id)
  )
$$;
REVOKE ALL ON FUNCTION public.unit_gallery_can_read(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.unit_gallery_can_read(uuid) TO anon,authenticated;

CREATE OR REPLACE FUNCTION public.unit_gallery_items(p_unit uuid)
RETURNS TABLE(
  unit_id uuid, asset_id uuid, object_path text, title text, category text,
  alt_text text, caption text, "position" integer, is_cover boolean, public_url text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT u.id,a.id,a.object_path,
    coalesce(nullif(r.target_title,''),a.title,a.original_filename),r.target_category,
    r.alt_text,r.caption,r.position,coalesce(u.media_cover_asset_id=a.id,false),
    CASE WHEN p.status='published' AND u.is_active
      AND a.publication_status='published' AND a.visibility='published'
      THEN '/api/public/unit-photos/'||u.id::text||'/'||split_part(a.object_path,'/',array_length(string_to_array(a.object_path,'/'),1))
      ELSE NULL END
  FROM public.units u JOIN public.properties p ON p.id=u.property_id
  JOIN public.media_usage_references r
    ON r.unit_id=u.id AND r.target_kind='unit' AND r.slot_key='unit-gallery'
  JOIN public.media_assets a ON a.id=r.asset_id
  WHERE u.id=p_unit AND public.unit_gallery_can_read(u.id)
    AND a.bucket='property-images' AND a.processing_status='ready'
    AND a.storage_state='active' AND a.catalog_archived_at IS NULL
    AND (public.property_gallery_can_manage(u.property_id)
      OR (p.status='published' AND u.is_active
        AND a.publication_status='published' AND a.visibility='published'))
  ORDER BY r.position,r.asset_id
$$;
REVOKE ALL ON FUNCTION public.unit_gallery_items(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.unit_gallery_items(uuid) TO anon,authenticated;

CREATE OR REPLACE FUNCTION public.unit_gallery_available_assets(p_unit uuid,p_search text DEFAULT '')
RETURNS TABLE(asset_id uuid,title text,category text,alt_text text,caption text,object_path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT a.id,a.title,a.category,a.alt_text,a.caption,a.object_path
  FROM public.units u JOIN public.media_assets a ON a.property_id=u.property_id
  WHERE u.id=p_unit AND public.property_gallery_can_manage(u.property_id)
    AND a.bucket='property-images' AND (a.unit_id IS NULL OR a.unit_id=u.id)
    AND a.processing_status='ready' AND a.storage_state='active' AND a.catalog_archived_at IS NULL
    AND a.mime_type IN ('image/jpeg','image/png','image/webp')
    AND NOT EXISTS (SELECT 1 FROM public.media_usage_references r
      WHERE r.target_kind='unit' AND r.slot_key='unit-gallery'
        AND r.unit_id=u.id AND r.asset_id=a.id)
    AND (coalesce(btrim(p_search),'')='' OR a.original_filename ILIKE '%'||btrim(p_search)||'%'
      OR a.title ILIKE '%'||btrim(p_search)||'%')
  ORDER BY a.created_at DESC,a.id LIMIT 100
$$;
REVOKE ALL ON FUNCTION public.unit_gallery_available_assets(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.unit_gallery_available_assets(uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.unit_gallery_version(p_unit uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT u.media_gallery_version FROM public.units u
  WHERE u.id=p_unit AND public.property_gallery_can_manage(u.property_id)
$$;
REVOKE ALL ON FUNCTION public.unit_gallery_version(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.unit_gallery_version(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.unit_gallery_public_asset(p_unit uuid,p_name text)
RETURNS TABLE(object_path text,is_demo boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT a.object_path,p.is_demo
  FROM public.units u JOIN public.properties p ON p.id=u.property_id
  JOIN public.media_usage_references r
    ON r.unit_id=u.id AND r.target_kind='unit' AND r.slot_key='unit-gallery'
  JOIN public.media_assets a ON a.id=r.asset_id
  WHERE u.id=p_unit AND u.is_active AND p.status='published'
    AND p_name ~ '^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(?:jpg|png|webp)$'
    AND split_part(a.object_path,'/',array_length(string_to_array(a.object_path,'/'),1))=p_name
    AND a.property_id=p.id AND (a.unit_id IS NULL OR a.unit_id=u.id)
    AND (a.object_path=p.id::text||'/'||p_name
      OR a.object_path=p.id::text||'/units/'||u.id::text||'/'||p_name)
    AND a.bucket='property-images' AND a.mime_type IN ('image/jpeg','image/png','image/webp')
    AND a.processing_status='ready' AND a.publication_status='published'
    AND a.visibility='published' AND a.storage_state='active' AND a.catalog_archived_at IS NULL
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.unit_gallery_public_asset(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.unit_gallery_public_asset(uuid,text) TO anon,authenticated;

CREATE OR REPLACE FUNCTION public.unit_gallery_manage(
  p_unit uuid,p_expected_version integer,p_action text,p_asset uuid DEFAULT NULL,
  p_asset_ids uuid[] DEFAULT NULL,p_ordered_assets uuid[] DEFAULT NULL,p_position integer DEFAULT NULL,
  p_title text DEFAULT NULL,p_category text DEFAULT NULL,p_alt text DEFAULT NULL,p_caption text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_unit public.units%ROWTYPE; v_asset public.media_assets%ROWTYPE;
  v_ids uuid[]; v_unique uuid[]; v_count integer; v_actor uuid:=auth.uid();
BEGIN
  SELECT * INTO v_unit FROM public.units WHERE id=p_unit FOR UPDATE;
  IF NOT FOUND OR NOT public.property_gallery_can_manage(v_unit.property_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF p_expected_version IS NULL OR v_unit.media_gallery_version<>p_expected_version THEN
    RAISE EXCEPTION 'UNIT_GALLERY_STALE_VERSION' USING ERRCODE='40001';
  END IF;
  IF p_action='attach' THEN
    IF p_asset IS NULL OR length(coalesce(p_title,''))>180 OR length(coalesce(p_caption,''))>2000
      OR p_alt IS NULL OR length(btrim(p_alt)) NOT BETWEEN 1 AND 120
      OR p_category IS NULL OR p_category NOT IN ('general','exterior','interior','bedroom','bathroom','amenity','view') THEN
      RAISE EXCEPTION 'UNIT_GALLERY_METADATA_INVALID'; END IF;
    SELECT * INTO v_asset FROM public.media_assets WHERE id=p_asset FOR UPDATE;
    IF NOT FOUND OR v_asset.property_id IS DISTINCT FROM v_unit.property_id
      OR (v_asset.unit_id IS NOT NULL AND v_asset.unit_id IS DISTINCT FROM v_unit.id)
      OR v_asset.bucket<>'property-images' OR v_asset.mime_type NOT IN ('image/jpeg','image/png','image/webp')
      OR v_asset.processing_status<>'ready' OR v_asset.storage_state<>'active'
      OR v_asset.catalog_archived_at IS NOT NULL THEN RAISE EXCEPTION 'UNIT_GALLERY_ASSET_UNAVAILABLE'; END IF;
    IF EXISTS (SELECT 1 FROM public.media_usage_references r
      WHERE r.target_kind='unit' AND r.slot_key='unit-gallery'
        AND r.unit_id=v_unit.id AND r.asset_id=v_asset.id) THEN
      RETURN jsonb_build_object('media_gallery_version',v_unit.media_gallery_version,'already_attached',true);
    END IF;
    SELECT count(*) INTO v_count FROM public.media_usage_references r
      WHERE r.target_kind='unit' AND r.slot_key='unit-gallery' AND r.unit_id=v_unit.id;
    IF p_position IS DISTINCT FROM v_count OR v_count>=100 THEN RAISE EXCEPTION 'UNIT_GALLERY_POSITION_STALE'; END IF;
    INSERT INTO public.media_usage_references(asset_id,target_kind,property_id,unit_id,slot_key,
      target_title,target_category,alt_text,caption,position,created_by)
    VALUES(v_asset.id,'unit',v_unit.property_id,v_unit.id,'unit-gallery',
      coalesce(nullif(btrim(p_title),''),v_asset.title,v_asset.original_filename),
      coalesce(p_category,'general'),coalesce(p_alt,''),coalesce(p_caption,''),v_count,v_actor);
    INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
      VALUES(v_actor,v_asset.id,'reference_added',jsonb_build_object('target_kind','unit','unit_id',v_unit.id));
  ELSIF p_action='update_metadata' THEN
    IF p_alt IS NULL OR length(btrim(p_alt)) NOT BETWEEN 1 AND 120 OR length(coalesce(p_title,''))>180
      OR length(coalesce(p_caption,''))>2000 OR p_category IS NULL
      OR p_category NOT IN ('general','exterior','interior','bedroom','bathroom','amenity','view') THEN
      RAISE EXCEPTION 'UNIT_GALLERY_METADATA_INVALID'; END IF;
    UPDATE public.media_usage_references SET target_title=coalesce(btrim(p_title),''),target_category=p_category,
      alt_text=btrim(p_alt),caption=coalesce(p_caption,'')
      WHERE target_kind='unit' AND slot_key='unit-gallery' AND unit_id=v_unit.id AND asset_id=p_asset;
    IF NOT FOUND THEN RAISE EXCEPTION 'UNIT_GALLERY_ASSET_NOT_FOUND'; END IF;
    INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
      VALUES(v_actor,p_asset,'metadata_updated',jsonb_build_object('target_kind','unit','unit_id',v_unit.id));
  ELSIF p_action='reorder' THEN
    IF p_ordered_assets IS NULL OR cardinality(p_ordered_assets)>100 OR array_position(p_ordered_assets,NULL) IS NOT NULL THEN
      RAISE EXCEPTION 'UNIT_GALLERY_ORDER_REQUIRED'; END IF;
    SELECT array_agg(asset_id ORDER BY asset_id) INTO v_ids FROM public.media_usage_references
      WHERE target_kind='unit' AND slot_key='unit-gallery' AND unit_id=v_unit.id;
    SELECT array_agg(DISTINCT x ORDER BY x) INTO v_unique FROM unnest(p_ordered_assets) x;
    IF coalesce(cardinality(v_ids),0)<>cardinality(p_ordered_assets)
      OR coalesce(v_ids,'{}') IS DISTINCT FROM coalesce(v_unique,'{}') THEN
      RAISE EXCEPTION 'UNIT_GALLERY_ORDER_STALE_OR_INCOMPLETE'; END IF;
    UPDATE public.media_usage_references r SET position=o.ordinality-1
      FROM unnest(p_ordered_assets) WITH ORDINALITY o(asset_id,ordinality)
      WHERE r.target_kind='unit' AND r.slot_key='unit-gallery'
        AND r.unit_id=v_unit.id AND r.asset_id=o.asset_id;
    INSERT INTO public.media_audit_events(actor_user_id,action,details)
      VALUES(v_actor,'metadata_updated',jsonb_build_object('target_kind','unit','unit_id',v_unit.id,'action','reorder'));
  ELSIF p_action='select_cover' THEN
    IF p_asset IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.media_usage_references r JOIN public.media_assets a ON a.id=r.asset_id
      WHERE r.target_kind='unit' AND r.slot_key='unit-gallery'
        AND r.unit_id=v_unit.id AND r.asset_id=p_asset
        AND a.mime_type IN ('image/jpeg','image/png','image/webp') AND a.processing_status='ready'
        AND a.storage_state='active' AND a.catalog_archived_at IS NULL) THEN
      RAISE EXCEPTION 'UNIT_GALLERY_COVER_NOT_FOUND'; END IF;
    UPDATE public.units SET media_cover_asset_id=p_asset WHERE id=v_unit.id;
    INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
      VALUES(v_actor,p_asset,'metadata_updated',jsonb_build_object('target_kind','unit','unit_id',v_unit.id,'action','select_cover'));
  ELSIF p_action='remove' THEN
    IF p_asset_ids IS NULL OR cardinality(p_asset_ids) NOT BETWEEN 1 AND 50
      OR array_position(p_asset_ids,NULL) IS NOT NULL THEN RAISE EXCEPTION 'UNIT_GALLERY_REMOVE_INVALID'; END IF;
    IF v_unit.media_cover_asset_id=ANY(p_asset_ids) THEN RAISE EXCEPTION 'UNIT_GALLERY_SELECT_NEW_COVER_BEFORE_REMOVAL'; END IF;
    IF (SELECT count(DISTINCT x) FROM unnest(p_asset_ids) x)<>cardinality(p_asset_ids)
      OR (SELECT count(*) FROM public.media_usage_references r WHERE r.target_kind='unit'
        AND r.slot_key='unit-gallery'
        AND r.unit_id=v_unit.id AND r.asset_id=ANY(p_asset_ids))<>cardinality(p_asset_ids) THEN
      RAISE EXCEPTION 'UNIT_GALLERY_REMOVE_STALE'; END IF;
    DELETE FROM public.media_usage_references WHERE target_kind='unit' AND slot_key='unit-gallery'
      AND unit_id=v_unit.id AND asset_id=ANY(p_asset_ids);
    WITH ordered AS (
      SELECT id,row_number() OVER (ORDER BY position,asset_id)-1 AS next_position
      FROM public.media_usage_references
      WHERE target_kind='unit' AND slot_key='unit-gallery' AND unit_id=v_unit.id
    )
    UPDATE public.media_usage_references r SET position=o.next_position
    FROM ordered o WHERE r.id=o.id AND r.position<>o.next_position;
    INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
      SELECT v_actor,x,'reference_removed',jsonb_build_object('target_kind','unit','unit_id',v_unit.id)
      FROM unnest(p_asset_ids) x;
  ELSE RAISE EXCEPTION 'UNIT_GALLERY_ACTION_INVALID'; END IF;
  UPDATE public.units SET media_gallery_version=media_gallery_version+1 WHERE id=v_unit.id
    RETURNING media_gallery_version INTO v_unit.media_gallery_version;
  RETURN jsonb_build_object('media_gallery_version',v_unit.media_gallery_version,'already_attached',false);
END $$;
REVOKE ALL ON FUNCTION public.unit_gallery_manage(uuid,integer,text,uuid,uuid[],uuid[],integer,text,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.unit_gallery_manage(uuid,integer,text,uuid,uuid[],uuid[],integer,text,text,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.unit_gallery_validate_cover()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.media_cover_asset_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.media_usage_references r JOIN public.media_assets a ON a.id=r.asset_id
    WHERE r.target_kind='unit' AND r.slot_key='unit-gallery'
      AND r.unit_id=NEW.id AND r.asset_id=NEW.media_cover_asset_id
      AND a.property_id=NEW.property_id AND (a.unit_id IS NULL OR a.unit_id=NEW.id)
      AND a.bucket='property-images' AND a.mime_type IN ('image/jpeg','image/png','image/webp')
      AND a.processing_status='ready' AND a.storage_state='active' AND a.catalog_archived_at IS NULL
  ) THEN RAISE EXCEPTION 'UNIT_GALLERY_COVER_SCOPE_MISMATCH' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.unit_gallery_validate_cover() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS unit_gallery_cover_guard ON public.units;
CREATE TRIGGER unit_gallery_cover_guard BEFORE INSERT OR UPDATE OF property_id,media_cover_asset_id
  ON public.units FOR EACH ROW EXECUTE FUNCTION public.unit_gallery_validate_cover();

-- Unit images uploaded while a property is still a draft must become visible
-- only when the parent property is published. The property bucket stays private;
-- publication is served only through the scoped public unit-photo contract.
CREATE OR REPLACE FUNCTION public.unit_gallery_sync_property_publication()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE public.media_assets
    SET publication_status=CASE WHEN NEW.status='published' THEN 'published' ELSE 'draft' END,
        visibility=CASE WHEN NEW.status='published' THEN 'published' ELSE 'private' END,
        updated_at=clock_timestamp()
    WHERE property_id=NEW.id AND unit_id IS NOT NULL AND bucket='property-images'
      AND processing_status='ready' AND storage_state='active'
      AND catalog_archived_at IS NULL AND publication_status<>'archived'
      AND (publication_status,visibility) IS DISTINCT FROM
        (CASE WHEN NEW.status='published' THEN 'published' ELSE 'draft' END,
         CASE WHEN NEW.status='published' THEN 'published' ELSE 'private' END);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.unit_gallery_sync_property_publication() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS unit_gallery_property_visibility_sync ON public.properties;
CREATE TRIGGER unit_gallery_property_visibility_sync
  AFTER UPDATE OF status ON public.properties
  FOR EACH ROW EXECUTE FUNCTION public.unit_gallery_sync_property_publication();

CREATE OR REPLACE FUNCTION public.unit_gallery_begin_upload(
  p_session uuid,p_unit uuid,p_object_path text,p_name text,p_mime text,p_size bigint,
  p_ticket_hash text,p_expires_at timestamptz
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid(); v_property uuid;
BEGIN
  SELECT property_id INTO v_property FROM public.units WHERE id=p_unit;
  IF NOT FOUND OR NOT public.property_gallery_can_manage(v_property) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF p_session IS NULL OR p_object_path !~ ('^'||v_property::text||'/units/'||p_unit::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$')
    OR p_name IS NULL OR length(p_name) NOT BETWEEN 1 AND 180
    OR p_mime NOT IN ('image/jpeg','image/png','image/webp') OR p_size NOT BETWEEN 1 AND 5242880
    OR p_ticket_hash !~ '^[0-9a-f]{64}$' OR p_expires_at<=clock_timestamp()
    OR p_expires_at>clock_timestamp()+interval '30 minutes' THEN RAISE EXCEPTION 'UNIT_GALLERY_UPLOAD_INVALID'; END IF;
  INSERT INTO public.media_upload_sessions(id,actor_user_id,purpose,property_id,unit_id,bucket,object_path,
    original_filename,mime_type,expected_size_bytes,token_sha256_hex,expires_at)
  VALUES(p_session,v_actor,'unit-image',v_property,p_unit,'property-images',p_object_path,p_name,p_mime,p_size,p_ticket_hash,p_expires_at);
  INSERT INTO public.media_audit_events(actor_user_id,action,details)
    VALUES(v_actor,'upload_authorized',jsonb_build_object('target_kind','unit','unit_id',p_unit,'session_id',p_session));
  RETURN p_session;
END $$;
REVOKE ALL ON FUNCTION public.unit_gallery_begin_upload(uuid,uuid,text,text,text,bigint,text,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.unit_gallery_begin_upload(uuid,uuid,text,text,text,bigint,text,timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.unit_gallery_claim_upload_finalization(p_actor uuid,p_session uuid,p_ticket_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.media_upload_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v FROM public.media_upload_sessions WHERE id=p_session FOR UPDATE;
  IF NOT FOUND OR v.purpose<>'unit-image' OR v.actor_user_id IS DISTINCT FROM p_actor
    OR v.token_sha256_hex IS DISTINCT FROM p_ticket_hash OR v.expires_at<=clock_timestamp()
    OR NOT public.property_gallery_actor_can_manage(v.property_id,p_actor) THEN RAISE EXCEPTION 'UNIT_GALLERY_UPLOAD_INVALID'; END IF;
  IF v.status='finalized' THEN RETURN false; END IF;
  IF v.status='authorized' OR (v.status='uploaded' AND v.updated_at<=clock_timestamp()-interval '15 minutes') THEN
    UPDATE public.media_upload_sessions SET status='uploaded',updated_at=clock_timestamp() WHERE id=p_session;
    RETURN true;
  END IF;
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.unit_gallery_claim_upload_finalization(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.unit_gallery_claim_upload_finalization(uuid,uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.unit_gallery_get_finalized_upload(p_session uuid,p_ticket_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.media_upload_sessions%ROWTYPE; v_version integer;
BEGIN
  SELECT * INTO v FROM public.media_upload_sessions WHERE id=p_session;
  IF NOT FOUND OR v.purpose<>'unit-image' OR v.actor_user_id IS DISTINCT FROM auth.uid()
    OR v.token_sha256_hex IS DISTINCT FROM p_ticket_hash
    OR NOT public.property_gallery_can_manage(v.property_id) THEN RAISE EXCEPTION 'UNIT_GALLERY_UPLOAD_INVALID'; END IF;
  IF v.status<>'finalized' THEN RETURN NULL; END IF;
  SELECT media_gallery_version INTO v_version FROM public.units WHERE id=v.unit_id AND property_id=v.property_id;
  IF v.finalized_asset_id IS NULL OR v_version IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.media_assets a JOIN public.media_usage_references r ON r.asset_id=a.id
    WHERE a.id=v.finalized_asset_id AND r.target_kind='unit' AND r.slot_key='unit-gallery'
      AND r.unit_id=v.unit_id
  ) THEN RAISE EXCEPTION 'UNIT_GALLERY_FINALIZE_IDEMPOTENCY_CONFLICT'; END IF;
  RETURN jsonb_build_object('asset_id',v.finalized_asset_id,'media_gallery_version',v_version);
END $$;
REVOKE ALL ON FUNCTION public.unit_gallery_get_finalized_upload(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.unit_gallery_get_finalized_upload(uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.unit_gallery_finalize_upload(
  p_actor uuid,p_session uuid,p_ticket_hash text,p_input_size bigint,p_output_size bigint,p_sha text,
  p_width integer,p_height integer,p_expected_version integer,p_alt text,p_title text,p_caption text,
  p_category text,p_replace_asset uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.media_upload_sessions%ROWTYPE; v_unit public.units%ROWTYPE; v_property public.properties%ROWTYPE;
  v_asset uuid:=gen_random_uuid(); v_position integer; v_old_cover boolean:=false; v_ref public.media_usage_references%ROWTYPE;
BEGIN
  SELECT * INTO v FROM public.media_upload_sessions WHERE id=p_session FOR UPDATE;
  IF NOT FOUND OR v.purpose<>'unit-image' OR v.actor_user_id IS DISTINCT FROM p_actor
    OR v.token_sha256_hex IS DISTINCT FROM p_ticket_hash OR v.expected_size_bytes IS DISTINCT FROM p_input_size
    OR v.expires_at<=clock_timestamp() OR NOT public.property_gallery_actor_can_manage(v.property_id,p_actor) THEN
    RAISE EXCEPTION 'UNIT_GALLERY_UPLOAD_INVALID'; END IF;
  IF p_output_size NOT BETWEEN 1 AND 5242880 OR p_sha !~ '^[0-9a-f]{64}$'
    OR p_width NOT BETWEEN 1 AND 8192 OR p_height NOT BETWEEN 1 AND 8192 OR p_width::bigint*p_height::bigint>25000000
    OR p_alt IS NULL OR length(btrim(p_alt)) NOT BETWEEN 1 AND 120 OR length(coalesce(p_title,''))>180
    OR length(coalesce(p_caption,''))>2000 OR p_category IS NULL
    OR p_category NOT IN ('general','exterior','interior','bedroom','bathroom','amenity','view') THEN
    RAISE EXCEPTION 'UNIT_GALLERY_METADATA_INVALID'; END IF;
  SELECT * INTO v_unit FROM public.units WHERE id=v.unit_id AND property_id=v.property_id FOR UPDATE;
  SELECT * INTO v_property FROM public.properties WHERE id=v.property_id;
  IF v_unit.id IS NULL OR v_property.id IS NULL THEN RAISE EXCEPTION 'UNIT_GALLERY_UPLOAD_INVALID'; END IF;
  IF v.status='finalized' THEN
    IF v.finalized_asset_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.media_assets a JOIN public.media_usage_references r ON r.asset_id=a.id
      WHERE a.id=v.finalized_asset_id AND r.target_kind='unit' AND r.slot_key='unit-gallery'
        AND r.unit_id=v.unit_id
        AND a.sha256_hex=p_sha AND a.file_size_bytes=p_output_size AND r.alt_text=btrim(p_alt)
        AND r.target_title=coalesce(nullif(btrim(p_title),''),v.original_filename)
        AND r.caption=coalesce(p_caption,'') AND r.target_category=p_category) THEN
      RAISE EXCEPTION 'UNIT_GALLERY_FINALIZE_IDEMPOTENCY_CONFLICT'; END IF;
    RETURN jsonb_build_object('asset_id',v.finalized_asset_id,'media_gallery_version',v_unit.media_gallery_version);
  END IF;
  IF v_unit.media_gallery_version<>p_expected_version THEN RAISE EXCEPTION 'UNIT_GALLERY_STALE_VERSION'; END IF;
  IF v.status<>'uploaded' THEN RAISE EXCEPTION 'UNIT_GALLERY_UPLOAD_INVALID'; END IF;
  SELECT count(*) INTO v_position FROM public.media_usage_references
    WHERE target_kind='unit' AND slot_key='unit-gallery' AND unit_id=v.unit_id;
  IF p_replace_asset IS NOT NULL THEN
    SELECT * INTO v_ref FROM public.media_usage_references
      WHERE target_kind='unit' AND slot_key='unit-gallery'
        AND unit_id=v.unit_id AND asset_id=p_replace_asset FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'UNIT_GALLERY_REPLACE_ASSET_NOT_FOUND'; END IF;
    v_position:=v_ref.position;
    v_old_cover:=v_unit.media_cover_asset_id=p_replace_asset;
  ELSIF v_position>=100 THEN RAISE EXCEPTION 'UNIT_GALLERY_LIMIT_REACHED'; END IF;
  INSERT INTO public.media_assets(id,owner_user_id,property_id,unit_id,bucket,object_path,original_filename,
    mime_type,file_size_bytes,sha256_hex,width,height,alt_text,caption,title,category,visibility,
    processing_status,publication_status)
  VALUES(v_asset,p_actor,v.property_id,v.unit_id,'property-images',v.object_path,v.original_filename,
    v.mime_type,p_output_size,p_sha,p_width,p_height,btrim(p_alt),coalesce(p_caption,''),
    coalesce(nullif(btrim(p_title),''),v.original_filename),
    CASE WHEN p_category='amenity' THEN 'amenity'
      WHEN p_category IN ('interior','bedroom','bathroom','view') THEN 'interior'
      WHEN p_category='exterior' THEN 'property' ELSE 'general' END,
    CASE WHEN v_property.status='published' THEN 'published' ELSE 'private' END,'ready',
    CASE WHEN v_property.status='published' THEN 'published' ELSE 'draft' END);
  IF p_replace_asset IS NULL THEN
    INSERT INTO public.media_usage_references(asset_id,target_kind,property_id,unit_id,slot_key,target_title,
      target_category,alt_text,caption,position,created_by)
    VALUES(v_asset,'unit',v.property_id,v.unit_id,'unit-gallery',coalesce(nullif(btrim(p_title),''),v.original_filename),
      p_category,btrim(p_alt),coalesce(p_caption,''),v_position,p_actor);
  ELSE
    UPDATE public.media_usage_references SET asset_id=v_asset,target_title=coalesce(nullif(btrim(p_title),''),v.original_filename),
      target_category=p_category,alt_text=btrim(p_alt),caption=coalesce(p_caption,'')
      WHERE id=v_ref.id;
  END IF;
  IF v_old_cover THEN UPDATE public.units SET media_cover_asset_id=v_asset WHERE id=v.unit_id; END IF;
  UPDATE public.units SET media_gallery_version=media_gallery_version+1 WHERE id=v.unit_id
    RETURNING media_gallery_version INTO v_unit.media_gallery_version;
  UPDATE public.media_upload_sessions SET status='finalized',finalized_asset_id=v_asset,updated_at=clock_timestamp() WHERE id=v.id;
  INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
    VALUES(p_actor,v_asset,CASE WHEN p_replace_asset IS NULL THEN 'upload_confirmed' ELSE 'replacement_requested' END,
      jsonb_build_object('target_kind','unit','unit_id',v.unit_id,'replaced_asset_id',p_replace_asset));
  RETURN jsonb_build_object('asset_id',v_asset,'media_gallery_version',v_unit.media_gallery_version);
END $$;
REVOKE ALL ON FUNCTION public.unit_gallery_finalize_upload(uuid,uuid,text,bigint,bigint,text,integer,integer,integer,text,text,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.unit_gallery_finalize_upload(uuid,uuid,text,bigint,bigint,text,integer,integer,integer,text,text,text,text,uuid) TO service_role;

-- Expired, unfinalized private uploads can be safely removed after their signed
-- session has been expired for an hour and the canonical catalog confirms that
-- no asset references the object path.
CREATE OR REPLACE FUNCTION public.unit_gallery_expired_uploads(p_unit uuid)
RETURNS TABLE(session_id uuid,object_path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT s.id,s.object_path FROM public.media_upload_sessions s
  WHERE s.unit_id=p_unit AND s.purpose='unit-image' AND s.bucket='property-images'
    AND s.status IN ('authorized','uploaded')
    AND s.expires_at < clock_timestamp()-interval '1 hour'
    AND public.property_gallery_can_manage(s.property_id)
    AND NOT EXISTS (SELECT 1 FROM public.media_assets a WHERE a.bucket=s.bucket AND a.object_path=s.object_path)
  ORDER BY s.expires_at,s.id LIMIT 100
$$;
REVOKE ALL ON FUNCTION public.unit_gallery_expired_uploads(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.unit_gallery_expired_uploads(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.unit_gallery_complete_expired_upload(p_session uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_session public.media_upload_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_session FROM public.media_upload_sessions WHERE id=p_session FOR UPDATE;
  IF NOT FOUND OR v_session.purpose<>'unit-image' OR v_session.bucket<>'property-images'
     OR NOT public.property_gallery_can_manage(v_session.property_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF v_session.status='expired' THEN RETURN true; END IF;
  IF v_session.status NOT IN ('authorized','uploaded')
     OR v_session.expires_at>=clock_timestamp()-interval '1 hour'
     OR EXISTS (SELECT 1 FROM public.media_assets a WHERE a.bucket=v_session.bucket AND a.object_path=v_session.object_path) THEN
    RAISE EXCEPTION 'UNIT_GALLERY_UPLOAD_NOT_EXPIRED';
  END IF;
  UPDATE public.media_upload_sessions SET status='expired',updated_at=clock_timestamp() WHERE id=p_session;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.unit_gallery_complete_expired_upload(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.unit_gallery_complete_expired_upload(uuid) TO authenticated;

INSERT INTO public.media_schema_versions(version,description)
VALUES(4,'Unit-scoped image gallery references, safe upload finalization, cover selection, ordering and privacy')
ON CONFLICT(version) DO NOTHING;
COMMIT;
