-- PROPOSAL ONLY. Never execute this file in Supabase SQL Editor or against Lovable.
-- Depends on Proposals 011 and 035 plus the existing private cms-media bucket.
-- Apply only through the approved managed-schema workflow after review.
-- All DDL and backfills are one transaction. A successful managed apply is forward-only.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.media_assets') IS NULL
     OR to_regclass('public.media_usage_references') IS NULL
     OR to_regclass('public.property_images') IS NULL
     OR to_regclass('public.site_settings') IS NULL
     OR to_regclass('storage.objects') IS NULL THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_REQUIRED_BASELINE_MISSING';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.media_usage_references
    WHERE (target_kind='cms' AND cms_key IS NULL)
       OR (target_kind='property' AND property_id IS NULL)
  ) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_EXISTING_REFERENCE_INVALID';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.media_usage_references
    WHERE target_kind='cms'
    GROUP BY cms_key,slot_key HAVING count(*)>1
  ) OR EXISTS (
    SELECT 1 FROM public.media_usage_references
    WHERE target_kind='property'
    GROUP BY property_id,slot_key HAVING count(*)>1
  ) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_DUPLICATE_REFERENCE_REQUIRES_REVIEW';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.site_settings s
    WHERE s.key LIKE 'media:v1:%'
      AND (
        jsonb_typeof(s.value)<>'object'
        OR s.value->>'id' IS DISTINCT FROM substring(s.key FROM 10)
        OR s.value->>'createdBy' IS NULL
        OR s.value->>'objectPath' IS NULL
        OR s.value->>'name' IS NULL
        OR s.value->>'type' NOT IN ('image/jpeg','image/png','image/webp')
        OR coalesce(s.value->>'size','') !~ '^[1-9][0-9]*$'
        OR (s.value->>'size')::bigint>5242880
        OR length(s.value->>'name') NOT BETWEEN 1 AND 180
      )
  ) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_LEGACY_RECORD_INVALID';
  END IF;
  IF EXISTS (SELECT 1 FROM public.site_settings WHERE key LIKE 'media:v1:%')
     AND to_regclass('storage.objects') IS NULL THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_STORAGE_CATALOG_UNAVAILABLE';
  END IF;
  IF to_regclass('storage.objects') IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.site_settings s
    LEFT JOIN storage.objects o
      ON o.bucket_id='cms-media' AND o.name=s.value->>'objectPath'
    WHERE s.key LIKE 'media:v1:%' AND o.name IS NULL
  ) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_LEGACY_OBJECT_MISSING';
  END IF;
END $$;

ALTER TABLE public.media_assets
  ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS file_extension text,
  ADD COLUMN IF NOT EXISTS catalog_version bigint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS catalog_archived_at timestamptz;

UPDATE public.media_assets
SET title=coalesce(nullif(title,''),original_filename),
    file_extension=coalesce(file_extension,lower(split_part(original_filename,'.',-1)))
WHERE title='' OR file_extension IS NULL;

CREATE OR REPLACE FUNCTION public.media_catalog_default_title()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF nullif(btrim(NEW.title),'') IS NULL THEN NEW.title:=NEW.original_filename; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.media_catalog_default_title() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS media_catalog_default_title ON public.media_assets;
CREATE TRIGGER media_catalog_default_title
  BEFORE INSERT OR UPDATE OF title,original_filename ON public.media_assets
  FOR EACH ROW EXECUTE FUNCTION public.media_catalog_default_title();

CREATE OR REPLACE FUNCTION public.media_catalog_tags_valid(p_tags text[])
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT cardinality(coalesce(p_tags,ARRAY[]::text[]))<=20
    AND coalesce((SELECT bool_and(length(t.value) BETWEEN 1 AND 32)
      FROM unnest(coalesce(p_tags,ARRAY[]::text[])) AS t(value)),true)
$$;
REVOKE ALL ON FUNCTION public.media_catalog_tags_valid(text[]) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.media_catalog_tags_valid(text[]) TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.media_assets'::regclass AND conname='media_assets_catalog_category_check') THEN
    ALTER TABLE public.media_assets ADD CONSTRAINT media_assets_catalog_category_check
      CHECK (category IN ('general','property','interior','amenity','brand','destination','offer','editorial'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.media_assets'::regclass AND conname='media_assets_catalog_title_check') THEN
    ALTER TABLE public.media_assets ADD CONSTRAINT media_assets_catalog_title_check
      CHECK (length(title) BETWEEN 1 AND 180);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.media_assets'::regclass AND conname='media_assets_catalog_tags_check') THEN
    ALTER TABLE public.media_assets ADD CONSTRAINT media_assets_catalog_tags_check
      CHECK (public.media_catalog_tags_valid(tags));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.media_assets'::regclass AND conname='media_assets_catalog_extension_check') THEN
    ALTER TABLE public.media_assets ADD CONSTRAINT media_assets_catalog_extension_check CHECK (
      file_extension IS NULL OR file_extension IN ('jpg','png','webp','avif','mp4','mov','webm','mp3','m4a','ogg','pdf')
    );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS media_assets_catalog_category_created_idx
  ON public.media_assets(category,created_at DESC,id);
CREATE INDEX IF NOT EXISTS media_assets_catalog_tags_idx
  ON public.media_assets USING gin(tags);
CREATE UNIQUE INDEX IF NOT EXISTS media_usage_cms_slot_uq
  ON public.media_usage_references(cms_key,slot_key) WHERE target_kind='cms';
CREATE UNIQUE INDEX IF NOT EXISTS media_usage_property_slot_uq
  ON public.media_usage_references(property_id,slot_key) WHERE target_kind='property';

CREATE OR REPLACE FUNCTION public.media_catalog_refresh_cms_assets(p_asset_ids uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_asset uuid; v_is_published boolean; v_is_archived boolean;
BEGIN
  FOREACH v_asset IN ARRAY coalesce(p_asset_ids,ARRAY[]::uuid[]) LOOP
    IF v_asset IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.media_assets WHERE id=v_asset AND bucket='cms-media'
    ) THEN CONTINUE; END IF;
    SELECT EXISTS (
      SELECT 1
      FROM public.media_usage_references r
      JOIN public.site_settings s ON s.key=r.cms_key
      WHERE r.target_kind='cms' AND r.asset_id=v_asset
        AND (s.value->>'status'='published'
          OR (s.value->>'status'='scheduled'
            AND nullif(s.value->>'scheduledAt','')::timestamptz<=clock_timestamp()))
    ) INTO v_is_published;
    SELECT catalog_archived_at IS NOT NULL INTO v_is_archived
      FROM public.media_assets WHERE id=v_asset FOR UPDATE;
    UPDATE public.media_assets SET
      publication_status=CASE WHEN v_is_published THEN 'published'
        WHEN v_is_archived THEN 'archived' ELSE 'draft' END,
      visibility=CASE WHEN v_is_published THEN 'published' ELSE 'private' END,
      archived_at=CASE WHEN v_is_published THEN NULL
        WHEN v_is_archived THEN coalesce(archived_at,catalog_archived_at,clock_timestamp())
        ELSE NULL END,
      updated_at=clock_timestamp()
    WHERE id=v_asset AND bucket='cms-media'
      AND (publication_status,visibility,archived_at) IS DISTINCT FROM
        (CASE WHEN v_is_published THEN 'published' WHEN v_is_archived THEN 'archived' ELSE 'draft' END,
         CASE WHEN v_is_published THEN 'published' ELSE 'private' END,
         CASE WHEN v_is_published THEN NULL::timestamptz
           WHEN v_is_archived THEN coalesce(archived_at,catalog_archived_at,clock_timestamp())
           ELSE NULL::timestamptz END);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.media_catalog_refresh_cms_assets(uuid[]) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.media_catalog_upsert_cms_reference(
  p_asset uuid,p_key text,p_slot text,p_alt text,p_caption text,p_position integer,p_actor uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_existing public.media_usage_references%ROWTYPE; v_asset_row public.media_assets%ROWTYPE;
BEGIN
  SELECT * INTO v_asset_row FROM public.media_assets WHERE id=p_asset FOR UPDATE;
  IF NOT FOUND OR v_asset_row.bucket<>'cms-media' OR v_asset_row.processing_status<>'ready' THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CMS_ASSET_UNAVAILABLE';
  END IF;
  SELECT * INTO v_existing FROM public.media_usage_references
    WHERE target_kind='cms' AND cms_key=p_key AND slot_key=p_slot FOR UPDATE;
  IF v_asset_row.catalog_archived_at IS NOT NULL
     AND (NOT FOUND OR v_existing.asset_id IS DISTINCT FROM p_asset) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_ARCHIVED_ASSET_CANNOT_BE_ATTACHED';
  END IF;
  IF NOT FOUND THEN
    INSERT INTO public.media_usage_references(
      asset_id,target_kind,cms_key,slot_key,alt_text,caption,position,created_by
    ) VALUES (p_asset,'cms',p_key,p_slot,coalesce(p_alt,''),coalesce(p_caption,''),p_position,p_actor);
    INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
      VALUES(p_actor,p_asset,'reference_added',jsonb_build_object('target_kind','cms','cms_key',p_key,'slot_key',p_slot));
  ELSE
    IF v_existing.asset_id IS DISTINCT FROM p_asset THEN
      INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
        VALUES(p_actor,v_existing.asset_id,'reference_removed',jsonb_build_object('target_kind','cms','cms_key',p_key,'slot_key',p_slot));
      INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
        VALUES(p_actor,p_asset,'reference_added',jsonb_build_object('target_kind','cms','cms_key',p_key,'slot_key',p_slot));
    END IF;
    UPDATE public.media_usage_references SET asset_id=p_asset,alt_text=coalesce(p_alt,''),
      caption=coalesce(p_caption,''),position=p_position,created_by=p_actor
      WHERE id=v_existing.id;
  END IF;
  RETURN p_asset;
END $$;
REVOKE ALL ON FUNCTION public.media_catalog_upsert_cms_reference(uuid,text,text,text,text,integer,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.media_catalog_setting_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_id uuid; v_owner uuid; v_actor uuid; v_record jsonb; v_path text;
  v_name text; v_type text; v_ext text; v_size bigint; v_category text;
  v_tags text[]; v_archived timestamptz; v_prior_archived timestamptz;
  v_touched uuid[]:=ARRAY[]::uuid[];
  v_seen text[]:=ARRAY[]::text[]; v_slot text; v_url text; v_alt text; v_caption text;
  v_entry record; v_asset uuid; v_old public.media_usage_references%ROWTYPE;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.key LIKE 'media:v1:%' THEN
      RAISE EXCEPTION 'CENTRAL_MEDIA_CATALOG_DELETE_REQUIRES_ARCHIVE';
    END IF;
    IF OLD.key !~ '^cms:v1:(page|post|category):[a-z0-9]+(-[a-z0-9]+)*$' THEN RETURN OLD; END IF;
    v_record:=OLD.value;
    v_actor:=nullif(coalesce(v_record->>'updatedBy',v_record->>'createdBy'),'')::uuid;
    FOR v_old IN SELECT * FROM public.media_usage_references
      WHERE target_kind='cms' AND cms_key=OLD.key FOR UPDATE LOOP
      v_touched:=array_append(v_touched,v_old.asset_id);
      DELETE FROM public.media_usage_references WHERE id=v_old.id;
      INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
        VALUES(v_actor,v_old.asset_id,'reference_removed',jsonb_build_object('target_kind','cms','cms_key',OLD.key,'slot_key',v_old.slot_key));
    END LOOP;
    PERFORM public.media_catalog_refresh_cms_assets(v_touched);
    RETURN OLD;
  END IF;

  IF NEW.key LIKE 'media:v1:%' THEN
    IF NEW.key !~ '^media:v1:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR jsonb_typeof(NEW.value)<>'object' THEN RAISE EXCEPTION 'CENTRAL_MEDIA_RECORD_INVALID'; END IF;
    v_record:=NEW.value;
    v_id:=(v_record->>'id')::uuid; v_owner:=(v_record->>'createdBy')::uuid;
    v_actor:=coalesce(nullif(v_record->>'updatedBy','')::uuid,v_owner);
    v_path:=v_record->>'objectPath'; v_name:=v_record->>'name'; v_type:=v_record->>'type';
    v_size:=(v_record->>'size')::bigint;
    v_ext:=CASE v_type WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' END;
    IF substring(NEW.key FROM 10)<>v_id::text OR v_path<>v_owner::text||'/'||v_id::text||'.'||v_ext
       OR v_name IS NULL OR length(v_name) NOT BETWEEN 1 AND 180
       OR v_type IS NULL OR v_ext IS NULL OR v_size NOT BETWEEN 1 AND 5242880
       OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=v_owner)
       OR (v_record->>'alt') IS NULL OR length(v_record->>'alt') NOT BETWEEN 1 AND 120 THEN
      RAISE EXCEPTION 'CENTRAL_MEDIA_RECORD_IDENTITY_INVALID';
    END IF;
    v_category:=coalesce(v_record->>'category','general');
    IF v_category NOT IN ('general','property','interior','amenity','brand','destination','offer','editorial') THEN
      RAISE EXCEPTION 'CENTRAL_MEDIA_CATEGORY_INVALID';
    END IF;
    SELECT coalesce(array_agg(value::text),ARRAY[]::text[]) INTO v_tags
      FROM jsonb_array_elements_text(coalesce(v_record->'tags','[]'::jsonb));
    IF cardinality(v_tags)>20 OR EXISTS(SELECT 1 FROM unnest(v_tags) t WHERE length(t) NOT BETWEEN 1 AND 32) THEN
      RAISE EXCEPTION 'CENTRAL_MEDIA_TAGS_INVALID';
    END IF;
    v_archived:=nullif(v_record->>'archivedAt','')::timestamptz;
    IF EXISTS(SELECT 1 FROM public.media_assets a WHERE a.id=v_id
      AND (a.bucket<>'cms-media' OR a.owner_user_id<>v_owner OR a.object_path<>v_path
        OR a.property_id IS NOT NULL OR a.unit_id IS NOT NULL)) THEN
      RAISE EXCEPTION 'CENTRAL_MEDIA_ASSET_ID_COLLISION';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM storage.objects o WHERE o.bucket_id='cms-media' AND o.name=v_path) THEN
      RAISE EXCEPTION 'CENTRAL_MEDIA_OBJECT_NOT_VERIFIED';
    END IF;
    SELECT catalog_archived_at INTO v_prior_archived FROM public.media_assets WHERE id=v_id;
    INSERT INTO public.media_assets(
      id,owner_user_id,bucket,object_path,original_filename,mime_type,file_size_bytes,
      title,category,tags,file_extension,alt_text,caption,processing_status,
      publication_status,visibility,catalog_archived_at,archived_at
    ) VALUES (
      v_id,v_owner,'cms-media',v_path,v_name,v_type,v_size,
      coalesce(nullif(v_record->>'title',''),v_name),v_category,v_tags,v_ext,
      v_record->>'alt',coalesce(v_record->>'caption',''),'ready',
      CASE WHEN v_archived IS NULL THEN 'draft' ELSE 'archived' END,
      'private',v_archived,v_archived
    ) ON CONFLICT(id) DO UPDATE SET
      original_filename=excluded.original_filename,title=excluded.title,category=excluded.category,
      tags=excluded.tags,alt_text=excluded.alt_text,caption=excluded.caption,
      catalog_version=public.media_assets.catalog_version+1,
      catalog_archived_at=excluded.catalog_archived_at,
      publication_status=CASE WHEN EXISTS(
        SELECT 1 FROM public.media_usage_references r JOIN public.site_settings s ON s.key=r.cms_key
        WHERE r.target_kind='cms' AND r.asset_id=v_id
          AND (s.value->>'status'='published' OR (s.value->>'status'='scheduled'
            AND nullif(s.value->>'scheduledAt','')::timestamptz<=clock_timestamp()))
      ) THEN 'published' WHEN excluded.catalog_archived_at IS NOT NULL THEN 'archived' ELSE 'draft' END,
      visibility=CASE WHEN EXISTS(
        SELECT 1 FROM public.media_usage_references r JOIN public.site_settings s ON s.key=r.cms_key
        WHERE r.target_kind='cms' AND r.asset_id=v_id
          AND (s.value->>'status'='published' OR (s.value->>'status'='scheduled'
            AND nullif(s.value->>'scheduledAt','')::timestamptz<=clock_timestamp()))
      ) THEN 'published' ELSE 'private' END,
      archived_at=CASE WHEN excluded.catalog_archived_at IS NULL THEN NULL
        WHEN EXISTS(SELECT 1 FROM public.media_usage_references r JOIN public.site_settings s ON s.key=r.cms_key
          WHERE r.target_kind='cms' AND r.asset_id=v_id AND s.value->>'status'='published')
          THEN NULL ELSE excluded.catalog_archived_at END,
      updated_at=clock_timestamp()
    RETURNING id INTO v_asset;
    INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
      VALUES(v_actor,v_asset,CASE WHEN TG_OP='INSERT' THEN 'upload_confirmed'
        WHEN v_prior_archived IS NULL AND v_archived IS NOT NULL THEN 'archived'
        WHEN v_prior_archived IS NOT NULL AND v_archived IS NULL THEN 'restored'
        ELSE 'metadata_updated' END,
        jsonb_build_object('source','cms_catalog','category',v_category));
    RETURN NEW;
  END IF;

  IF NEW.key !~ '^cms:v1:(page|post|category):[a-z0-9]+(-[a-z0-9]+)*$' THEN RETURN NEW; END IF;
  v_record:=NEW.value;
  IF jsonb_typeof(v_record)<>'object' OR v_record->>'kind'<>split_part(NEW.key,':',3) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CMS_RECORD_INVALID';
  END IF;
  v_actor:=nullif(coalesce(v_record->>'updatedBy',v_record->>'createdBy'),'')::uuid;
  IF v_actor IS NULL OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=v_actor) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CMS_ACTOR_INVALID';
  END IF;
  SELECT coalesce(array_agg(asset_id),ARRAY[]::uuid[]) INTO v_touched
    FROM public.media_usage_references WHERE target_kind='cms' AND cms_key=NEW.key;

  v_url:=v_record->>'imageUrl'; v_slot:='featured-image'; v_alt:=coalesce(v_record->>'imageAlt',''); v_caption:='';
  IF v_url LIKE '/api/public/cms-media/%' THEN
    IF v_url !~ '^/api/public/cms-media/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'CENTRAL_MEDIA_CMS_URL_INVALID';
    END IF;
    v_asset:=substring(v_url FROM 23)::uuid;
    v_touched:=array_append(v_touched,public.media_catalog_upsert_cms_reference(
      v_asset,NEW.key,v_slot,v_alt,v_caption,0,v_actor));
    v_seen:=array_append(v_seen,v_slot);
  END IF;
  IF jsonb_typeof(coalesce(v_record->'gallery','[]'::jsonb))<>'array'
     OR jsonb_typeof(coalesce(v_record->'blocks','[]'::jsonb))<>'array' THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CMS_COLLECTION_INVALID';
  END IF;
  FOR v_entry IN SELECT value,ordinality FROM jsonb_array_elements(coalesce(v_record->'gallery','[]'::jsonb)) WITH ORDINALITY LOOP
    v_url:=v_entry.value->>'url'; v_slot:='gallery:'||(v_entry.ordinality-1)::text;
    IF v_url LIKE '/api/public/cms-media/%' THEN
      IF v_url !~ '^/api/public/cms-media/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'CENTRAL_MEDIA_CMS_URL_INVALID'; END IF;
      v_asset:=substring(v_url FROM 23)::uuid;
      v_touched:=array_append(v_touched,public.media_catalog_upsert_cms_reference(
        v_asset,NEW.key,v_slot,coalesce(v_entry.value->>'alt',''),'',(v_entry.ordinality-1)::integer,v_actor));
      v_seen:=array_append(v_seen,v_slot);
    END IF;
  END LOOP;
  FOR v_entry IN SELECT value,ordinality FROM jsonb_array_elements(coalesce(v_record->'blocks','[]'::jsonb)) WITH ORDINALITY LOOP
    IF v_entry.value->>'type'='image' THEN
      v_url:=v_entry.value->>'url'; v_slot:='block:'||(v_entry.ordinality-1)::text;
      IF v_url LIKE '/api/public/cms-media/%' THEN
        IF v_url !~ '^/api/public/cms-media/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'CENTRAL_MEDIA_CMS_URL_INVALID'; END IF;
        v_asset:=substring(v_url FROM 23)::uuid;
        v_touched:=array_append(v_touched,public.media_catalog_upsert_cms_reference(
          v_asset,NEW.key,v_slot,coalesce(v_entry.value->>'alt',''),coalesce(v_entry.value->>'caption',''),(v_entry.ordinality-1)::integer,v_actor));
        v_seen:=array_append(v_seen,v_slot);
      END IF;
    END IF;
  END LOOP;
  FOR v_old IN SELECT * FROM public.media_usage_references
    WHERE target_kind='cms' AND cms_key=NEW.key AND NOT(slot_key=ANY(v_seen)) FOR UPDATE LOOP
    v_touched:=array_append(v_touched,v_old.asset_id);
    DELETE FROM public.media_usage_references WHERE id=v_old.id;
    INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
      VALUES(v_actor,v_old.asset_id,'reference_removed',jsonb_build_object('target_kind','cms','cms_key',NEW.key,'slot_key',v_old.slot_key));
  END LOOP;
  PERFORM public.media_catalog_refresh_cms_assets(v_touched);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.media_catalog_setting_sync() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS media_catalog_setting_sync ON public.site_settings;
CREATE TRIGGER media_catalog_setting_sync
  AFTER INSERT OR UPDATE OR DELETE ON public.site_settings
  FOR EACH ROW EXECUTE FUNCTION public.media_catalog_setting_sync();

CREATE OR REPLACE FUNCTION public.media_catalog_property_reference_sync()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_slot text; v_owner uuid; v_existing uuid;
BEGIN
  IF TG_OP='DELETE' OR (TG_OP='UPDATE' AND
     (OLD.property_id IS DISTINCT FROM NEW.property_id OR OLD.media_asset_id IS DISTINCT FROM NEW.media_asset_id)) THEN
    IF OLD.media_asset_id IS NOT NULL THEN
      v_slot:='property-image:'||OLD.id::text;
      DELETE FROM public.media_usage_references
        WHERE target_kind='property' AND property_id=OLD.property_id AND slot_key=v_slot;
      INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
        SELECT owner_user_id,OLD.media_asset_id,'reference_removed',jsonb_build_object('target_kind','property','property_id',OLD.property_id,'slot_key',v_slot)
        FROM public.media_assets WHERE id=OLD.media_asset_id;
    END IF;
  END IF;
  IF TG_OP<>'DELETE' AND NEW.media_asset_id IS NOT NULL THEN
    SELECT owner_user_id INTO v_owner FROM public.media_assets
      WHERE id=NEW.media_asset_id AND bucket='property-images' AND property_id=NEW.property_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'CENTRAL_MEDIA_PROPERTY_SCOPE_INVALID'; END IF;
    v_slot:='property-image:'||NEW.id::text;
    SELECT asset_id INTO v_existing FROM public.media_usage_references
      WHERE target_kind='property' AND property_id=NEW.property_id AND slot_key=v_slot FOR UPDATE;
    INSERT INTO public.media_usage_references(
      asset_id,target_kind,property_id,slot_key,alt_text,caption,position,created_by
    ) VALUES(NEW.media_asset_id,'property',NEW.property_id,v_slot,NEW.alt,NEW.caption,NEW.sort_order,v_owner)
    ON CONFLICT (property_id,slot_key)
      WHERE target_kind='property' AND slot_key<>'property-video'
      DO UPDATE SET asset_id=excluded.asset_id,alt_text=excluded.alt_text,
        caption=excluded.caption,position=excluded.position,created_by=excluded.created_by;
    IF v_existing IS NULL OR v_existing IS DISTINCT FROM NEW.media_asset_id THEN
      INSERT INTO public.media_audit_events(actor_user_id,asset_id,action,details)
        VALUES(v_owner,NEW.media_asset_id,'reference_added',jsonb_build_object('target_kind','property','property_id',NEW.property_id,'slot_key',v_slot));
    END IF;
  ELSIF TG_OP='UPDATE' AND OLD.media_asset_id IS NOT NULL AND
        OLD.property_id IS NOT DISTINCT FROM NEW.property_id AND
        OLD.media_asset_id IS NOT DISTINCT FROM NEW.media_asset_id THEN
    UPDATE public.media_usage_references SET alt_text=NEW.alt,caption=NEW.caption,position=NEW.sort_order
      WHERE target_kind='property' AND property_id=NEW.property_id
        AND slot_key='property-image:'||NEW.id::text;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.media_catalog_property_reference_sync() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS media_catalog_property_reference_insert ON public.property_images;
DROP TRIGGER IF EXISTS media_catalog_property_reference_update ON public.property_images;
DROP TRIGGER IF EXISTS media_catalog_property_reference_delete ON public.property_images;
CREATE TRIGGER media_catalog_property_reference_insert
  AFTER INSERT ON public.property_images FOR EACH ROW
  EXECUTE FUNCTION public.media_catalog_property_reference_sync();
CREATE TRIGGER media_catalog_property_reference_update
  AFTER UPDATE OF property_id,media_asset_id,alt,caption,sort_order ON public.property_images FOR EACH ROW
  EXECUTE FUNCTION public.media_catalog_property_reference_sync();
CREATE TRIGGER media_catalog_property_reference_delete
  AFTER DELETE ON public.property_images FOR EACH ROW
  EXECUTE FUNCTION public.media_catalog_property_reference_sync();

-- Validate and backfill legacy CMS metadata into the canonical catalog without
-- moving or deleting storage objects. Every legacy object must already exist.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.site_settings s
    LEFT JOIN storage.objects o ON o.bucket_id='cms-media' AND o.name=s.value->>'objectPath'
    WHERE s.key LIKE 'media:v1:%' AND o.name IS NULL
  ) THEN RAISE EXCEPTION 'CENTRAL_MEDIA_BACKFILL_OBJECT_MISSING'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.site_settings s
    WHERE s.key LIKE 'media:v1:%'
      AND (s.value->>'objectPath'<>(s.value->>'createdBy')||'/'||(s.value->>'id')||'.'||
        CASE s.value->>'type' WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' ELSE 'invalid' END
        OR coalesce(s.value->>'category','general') NOT IN ('general','property','interior','amenity','brand','destination','offer','editorial')
        OR jsonb_typeof(coalesce(s.value->'tags','[]'::jsonb))<>'array')
  ) THEN RAISE EXCEPTION 'CENTRAL_MEDIA_BACKFILL_METADATA_INVALID'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.site_settings s JOIN public.media_assets a
      ON a.id=(s.value->>'id')::uuid
    WHERE s.key LIKE 'media:v1:%'
      AND (a.bucket<>'cms-media' OR a.owner_user_id<>(s.value->>'createdBy')::uuid
        OR a.object_path<>s.value->>'objectPath'
        OR a.original_filename<>s.value->>'name' OR a.mime_type<>s.value->>'type'
        OR a.file_size_bytes<>(s.value->>'size')::bigint)
  ) THEN RAISE EXCEPTION 'CENTRAL_MEDIA_BACKFILL_ID_COLLISION'; END IF;
END $$;

INSERT INTO public.media_assets(
  id,owner_user_id,bucket,object_path,original_filename,mime_type,file_size_bytes,
  title,category,tags,file_extension,alt_text,caption,processing_status,
  publication_status,visibility,catalog_archived_at,archived_at
)
SELECT (s.value->>'id')::uuid,(s.value->>'createdBy')::uuid,'cms-media',s.value->>'objectPath',
  s.value->>'name',s.value->>'type',(s.value->>'size')::bigint,
  coalesce(nullif(s.value->>'title',''),s.value->>'name'),coalesce(s.value->>'category','general'),
  ARRAY(SELECT jsonb_array_elements_text(coalesce(s.value->'tags','[]'::jsonb))),
  CASE s.value->>'type' WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' WHEN 'image/webp' THEN 'webp' END,
  s.value->>'alt',coalesce(s.value->>'caption',''),'ready',
  CASE WHEN nullif(s.value->>'archivedAt','') IS NULL THEN 'draft' ELSE 'archived' END,
  'private',nullif(s.value->>'archivedAt','')::timestamptz,nullif(s.value->>'archivedAt','')::timestamptz
FROM public.site_settings s WHERE s.key LIKE 'media:v1:%'
ON CONFLICT(id) DO UPDATE SET
  title=excluded.title,category=excluded.category,tags=excluded.tags,alt_text=excluded.alt_text,
  caption=excluded.caption,catalog_archived_at=excluded.catalog_archived_at,
  publication_status=excluded.publication_status,visibility=excluded.visibility,
  archived_at=excluded.archived_at
WHERE (public.media_assets.title,public.media_assets.category,public.media_assets.tags,
       public.media_assets.alt_text,public.media_assets.caption,public.media_assets.catalog_archived_at,
       public.media_assets.publication_status,public.media_assets.visibility,public.media_assets.archived_at)
  IS DISTINCT FROM
      (excluded.title,excluded.category,excluded.tags,excluded.alt_text,excluded.caption,
       excluded.catalog_archived_at,excluded.publication_status,excluded.visibility,excluded.archived_at);

-- Fire the same transactional reference synchronizer for pre-existing CMS rows.
UPDATE public.site_settings SET value=value WHERE key LIKE 'cms:v1:%';

-- Proposal 035 keeps the property_images rows authoritative. These references
-- are catalog indexes only and are updated in the same row transaction.
INSERT INTO public.media_usage_references(
  asset_id,target_kind,property_id,slot_key,alt_text,caption,position,created_by
)
SELECT i.media_asset_id,'property',i.property_id,'property-image:'||i.id::text,
  i.alt,i.caption,i.sort_order,a.owner_user_id
FROM public.property_images i JOIN public.media_assets a ON a.id=i.media_asset_id
WHERE i.media_asset_id IS NOT NULL AND a.bucket='property-images'
ON CONFLICT (property_id,slot_key)
  WHERE target_kind='property' AND slot_key<>'property-video' DO UPDATE
  SET asset_id=excluded.asset_id,alt_text=excluded.alt_text,caption=excluded.caption,
      position=excluded.position,created_by=excluded.created_by;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.site_settings s
    WHERE s.key LIKE 'cms:v1:%'
      AND s.value::text ~ '/api/public/cms-media/[0-9a-f-]{36}'
      AND NOT EXISTS (SELECT 1 FROM public.media_usage_references r WHERE r.cms_key=s.key AND r.target_kind='cms')
  ) THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_CMS_REFERENCE_BACKFILL_INCOMPLETE';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_policies WHERE schemaname='public'
      AND tablename IN ('media_assets','media_usage_references') AND roles @> ARRAY['anon','authenticated']::name[]
      AND cmd IN ('INSERT','UPDATE','DELETE','ALL'))>0 THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_DIRECT_MUTATION_POLICY_PRESENT';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN ('media_assets','media_usage_references')
      AND NOT c.relrowsecurity
  ) OR has_table_privilege('anon','public.media_assets','select,insert,update,delete')
     OR has_table_privilege('authenticated','public.media_assets','select,insert,update,delete')
     OR has_table_privilege('anon','public.media_usage_references','select,insert,update,delete')
     OR has_table_privilege('authenticated','public.media_usage_references','select,insert,update,delete') THEN
    RAISE EXCEPTION 'CENTRAL_MEDIA_PRIVATE_CATALOG_ACL_INVALID';
  END IF;
END $$;

INSERT INTO public.media_schema_versions(version,description)
VALUES(3,'CMS metadata bridge, durable CMS/property references, and transactional publication synchronization')
ON CONFLICT(version) DO NOTHING;
COMMIT;
