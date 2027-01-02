-- PROPOSAL ONLY. Do not apply to hosted Supabase from this repository.
-- This proposal integrates property_images with the existing private storage
-- and media_upload_sessions/media_assets foundation from proposal 011.
-- Apply only through the approved managed-schema workflow after source review.
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.properties') IS NULL
     OR to_regclass('public.property_images') IS NULL
     OR to_regclass('public.media_assets') IS NULL
     OR to_regclass('public.media_upload_sessions') IS NULL
     OR to_regclass('public.media_usage_references') IS NULL
     OR to_regclass('public.user_roles') IS NULL
     OR to_regprocedure('public.access_verified_staff_identity()') IS NULL
     OR to_regprocedure('public.access_global_manager()') IS NULL
     OR to_regprocedure('public.access_property_manager(uuid)') IS NULL THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_REQUIRED_BASELINE_MISSING';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname='property_images' AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_RLS_REQUIRED';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_policies
    WHERE schemaname='public' AND tablename='property_images'
      AND policyname NOT IN (
        'Signed-in reads images','Public reads images',
        'Admins insert property_images','Admins update property_images','Admins delete property_images',
        'Authenticated read public or assigned property images',
        'Published gallery or verified property manager reads images'
      )
  ) THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_UNREVIEWED_POLICY_PRESENT';
  END IF;
END $$;

ALTER TABLE public.property_images
  ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS caption text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS media_kind text NOT NULL DEFAULT 'image',
  ADD COLUMN IF NOT EXISTS media_asset_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.property_images'::regclass
      AND conname='property_images_category_check') THEN
    ALTER TABLE public.property_images ADD CONSTRAINT property_images_category_check
      CHECK (category IN ('general','exterior','interior','bedroom','bathroom','amenity','view'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.property_images'::regclass
      AND conname='property_images_media_kind_check') THEN
    ALTER TABLE public.property_images ADD CONSTRAINT property_images_media_kind_check
      CHECK (media_kind IN ('image','video','embed'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.property_images'::regclass
      AND conname='property_images_media_asset_id_fkey') THEN
    ALTER TABLE public.property_images ADD CONSTRAINT property_images_media_asset_id_fkey
      FOREIGN KEY (media_asset_id) REFERENCES public.media_assets(id) ON DELETE RESTRICT;
  END IF;
END $$;

UPDATE public.property_images
SET media_kind = CASE
  WHEN url ~* '^https://(www\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com|vimeo\.com|player\.vimeo\.com)/'
    THEN 'embed'
  WHEN url ~* '\.(mp4|webm|ogv)(\?[^#]*)?(#.*)?$' THEN 'video'
  ELSE 'image'
END
WHERE media_kind='image';

CREATE UNIQUE INDEX IF NOT EXISTS property_images_media_asset_uq
  ON public.property_images(media_asset_id) WHERE media_asset_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS media_upload_sessions_property_expiry_idx
  ON public.media_upload_sessions(property_id, expires_at, id)
  WHERE purpose='property-image' AND status IN ('authorized','uploaded');
CREATE TABLE IF NOT EXISTS public.property_gallery_purge_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE RESTRICT,
  asset_id uuid NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  object_path text NOT NULL CHECK (length(object_path) BETWEEN 1 AND 512),
  requested_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','complete')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  CHECK ((status='complete') = (completed_at IS NOT NULL)),
  UNIQUE(asset_id)
);
ALTER TABLE public.property_gallery_purge_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.property_gallery_purge_jobs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.property_gallery_purge_jobs TO service_role;

CREATE TABLE IF NOT EXISTS public.property_gallery_audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  property_id uuid NOT NULL REFERENCES public.properties(id) ON DELETE RESTRICT,
  image_id uuid,
  actor_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN (
    'upload_authorized','upload_finalized','metadata_updated','gallery_reordered','cover_selected',
    'external_media_added','image_removed','image_replaced','purge_completed','upload_expired'
  )),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details)='object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.property_gallery_audit_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.property_gallery_audit_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.property_gallery_audit_events TO service_role;

CREATE OR REPLACE FUNCTION public.property_gallery_can_manage(p_property uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT auth.uid() IS NOT NULL
    AND public.access_verified_staff_identity()
    AND (public.access_global_manager() OR public.access_property_manager(p_property))
$$;
REVOKE ALL ON FUNCTION public.property_gallery_can_manage(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.property_gallery_can_manage(uuid) TO authenticated;

-- Service-only upload finalization cannot use auth.uid() because its service
-- JWT has no end-user subject. It therefore revalidates the signed caller's
-- confirmed, unbanned, MFA-enrolled identity and scoped role; the server action
-- separately requires the current AAL2 session before invoking service-only RPCs.
CREATE OR REPLACE FUNCTION public.property_gallery_actor_can_manage(p_property uuid,p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT p_property IS NOT NULL AND p_actor IS NOT NULL
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id=p_actor
      AND u.email_confirmed_at IS NOT NULL AND coalesce(u.is_anonymous,false)=false
      AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()))
    AND EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=p_actor
      AND f.status='verified')
    AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=p_actor
      AND ((r.property_id IS NULL AND r.role IN ('owner','admin'))
        OR (r.property_id=p_property AND r.role IN ('admin','staff'))))
$$;
REVOKE ALL ON FUNCTION public.property_gallery_actor_can_manage(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.property_gallery_media_kind(p_url text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT CASE
    WHEN p_url ~* '^https://(www\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com|vimeo\.com|player\.vimeo\.com)/'
      THEN 'embed'
    WHEN p_url ~* '\.(mp4|webm|ogv)(\?[^#]*)?(#.*)?$' THEN 'video'
    ELSE 'image'
  END
$$;
REVOKE ALL ON FUNCTION public.property_gallery_media_kind(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.property_gallery_media_kind(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.property_gallery_external_url_valid(p_url text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE v_authority text; v_host text;
BEGIN
  IF p_url IS NULL OR length(p_url)>2048 OR p_url ~ '[[:space:]@]'
     OR p_url !~ '^https://' THEN RETURN false; END IF;
  v_authority := split_part(split_part(substr(p_url,9), '/', 1), '?', 1);
  v_authority := split_part(v_authority, '#', 1);
  v_host := regexp_replace(v_authority, ':443$', '', 'i');
  IF v_host !~ '^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$'
     OR v_host !~ '\.'
     OR v_host ~* '(^|\.)(localhost|local|internal)$'
     OR v_host ~ '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'
     OR (v_authority ~ ':[0-9]+$' AND v_authority !~* ':443$') THEN
    RETURN false;
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.property_gallery_external_url_valid(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.property_gallery_can_read(p_property uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT public.property_gallery_can_manage(p_property)
    OR EXISTS (SELECT 1 FROM public.properties p WHERE p.id=p_property AND p.status='published')
$$;
REVOKE ALL ON FUNCTION public.property_gallery_can_read(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.property_gallery_can_read(uuid) TO anon, authenticated;

DROP POLICY IF EXISTS "Signed-in reads images" ON public.property_images;
DROP POLICY IF EXISTS "Public reads images" ON public.property_images;
DROP POLICY IF EXISTS "Admins insert property_images" ON public.property_images;
DROP POLICY IF EXISTS "Admins update property_images" ON public.property_images;
DROP POLICY IF EXISTS "Admins delete property_images" ON public.property_images;
DROP POLICY IF EXISTS "Authenticated read public or assigned property images" ON public.property_images;
DROP POLICY IF EXISTS "Published gallery or verified property manager reads images" ON public.property_images;
CREATE POLICY "Published gallery or verified property manager reads images"
  ON public.property_images FOR SELECT TO anon, authenticated
  USING (public.property_gallery_can_read(property_id));

DO $$
BEGIN
  IF (SELECT count(*) FROM pg_catalog.pg_policies
      WHERE schemaname='public' AND tablename='property_images') <> 1
     OR NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_policies
       WHERE schemaname='public' AND tablename='property_images'
         AND policyname='Published gallery or verified property manager reads images'
         AND cmd='SELECT' AND permissive='PERMISSIVE'
         AND roles @> ARRAY['anon','authenticated']::name[]
         AND cardinality(roles)=2
         AND position('property_gallery_can_read' IN lower(coalesce(qual,'')))>0
     ) THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_POLICY_RECONCILIATION_FAILED';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.property_gallery_validate_asset_reference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_asset public.media_assets%ROWTYPE;
  v_property_status text;
BEGIN
  IF NEW.media_asset_id IS NOT NULL THEN
    SELECT * INTO v_asset FROM public.media_assets WHERE id=NEW.media_asset_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PROPERTY_GALLERY_ASSET_SCOPE_MISMATCH' USING ERRCODE='23514';
    END IF;
    SELECT status INTO v_property_status FROM public.properties WHERE id=NEW.property_id;
    IF NOT FOUND OR v_asset.bucket <> 'property-images'
       OR v_asset.property_id IS DISTINCT FROM NEW.property_id
       OR v_asset.publication_status IS DISTINCT FROM (
         CASE WHEN v_property_status='published' THEN 'published' ELSE 'draft' END)
       OR v_asset.visibility IS DISTINCT FROM (
         CASE WHEN v_property_status='published' THEN 'published' ELSE 'private' END)
       OR v_asset.processing_status <> 'ready'
       OR NEW.url <> '/api/public/photos/' || NEW.property_id::text || '/' || split_part(v_asset.object_path,'/',2) THEN
      RAISE EXCEPTION 'PROPERTY_GALLERY_ASSET_SCOPE_MISMATCH' USING ERRCODE='23514';
    END IF;
    IF NEW.media_kind <> 'image' THEN
      RAISE EXCEPTION 'PROPERTY_GALLERY_UPLOADED_ASSET_MUST_BE_IMAGE' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.url LIKE '/api/public/photos/%' THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_PRIVATE_URL_REQUIRES_ASSET_RECORD' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.property_gallery_validate_asset_reference() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS property_gallery_asset_reference_guard ON public.property_images;
CREATE TRIGGER property_gallery_asset_reference_guard
  BEFORE INSERT OR UPDATE OF property_id,url,media_kind,media_asset_id ON public.property_images
  FOR EACH ROW EXECUTE FUNCTION public.property_gallery_validate_asset_reference();

CREATE OR REPLACE FUNCTION public.property_gallery_validate_cover()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.cover_image IS NOT NULL AND NEW.cover_image LIKE '/api/public/photos/%'
     AND NOT EXISTS (
       SELECT 1 FROM public.property_images i
       JOIN public.media_assets a ON a.id=i.media_asset_id
       WHERE i.property_id=NEW.id AND i.url=NEW.cover_image
         AND i.media_kind='image' AND a.processing_status='ready'
         AND a.publication_status=CASE WHEN NEW.status='published' THEN 'published' ELSE 'draft' END
         AND a.visibility=CASE WHEN NEW.status='published' THEN 'published' ELSE 'private' END
    ) AND NOT EXISTS (
      SELECT 1 FROM public.property_images i
      WHERE i.property_id=NEW.id AND i.url=NEW.cover_image
        AND i.media_kind='image' AND i.media_asset_id IS NULL
     ) THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_COVER_NOT_AN_ACTIVE_IMAGE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.property_gallery_validate_cover() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS property_gallery_cover_guard ON public.properties;
CREATE TRIGGER property_gallery_cover_guard
  BEFORE INSERT OR UPDATE OF cover_image ON public.properties
  FOR EACH ROW EXECUTE FUNCTION public.property_gallery_validate_cover();

CREATE OR REPLACE FUNCTION public.property_gallery_sync_publication()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE public.media_assets a SET
      publication_status=CASE WHEN NEW.status='published' THEN 'published' ELSE 'draft' END,
      visibility=CASE WHEN NEW.status='published' THEN 'published' ELSE 'private' END,
      updated_at=clock_timestamp()
    WHERE a.property_id=NEW.id AND a.bucket='property-images'
      AND a.publication_status<>'archived'
      AND EXISTS (SELECT 1 FROM public.property_images i
        WHERE i.property_id=NEW.id AND i.media_asset_id=a.id);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.property_gallery_sync_publication() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS property_gallery_sync_publication ON public.properties;
CREATE TRIGGER property_gallery_sync_publication
  AFTER UPDATE OF status ON public.properties
  FOR EACH ROW EXECUTE FUNCTION public.property_gallery_sync_publication();

-- A purge first archives and locks an asset. These guards prevent another
-- collection or CMS/property reference from racing the storage deletion.
CREATE OR REPLACE FUNCTION public.property_gallery_guard_asset_reference()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_status text;
BEGIN
  SELECT publication_status INTO v_status FROM public.media_assets
    WHERE id=NEW.asset_id FOR UPDATE;
  IF NOT FOUND OR v_status='archived' THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_ASSET_UNAVAILABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.property_gallery_guard_asset_reference() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS property_gallery_media_usage_guard ON public.media_usage_references;
CREATE TRIGGER property_gallery_media_usage_guard
  BEFORE INSERT OR UPDATE OF asset_id ON public.media_usage_references
  FOR EACH ROW EXECUTE FUNCTION public.property_gallery_guard_asset_reference();
DROP TRIGGER IF EXISTS property_gallery_collection_item_guard ON public.media_collection_items;
CREATE TRIGGER property_gallery_collection_item_guard
  BEFORE INSERT OR UPDATE OF asset_id ON public.media_collection_items
  FOR EACH ROW EXECUTE FUNCTION public.property_gallery_guard_asset_reference();

-- Preserve the current state of existing linked property assets when the
-- proposal is first installed. Unreferenced assets remain private drafts.
UPDATE public.media_assets a SET
  publication_status=CASE WHEN p.status='published' THEN 'published' ELSE 'draft' END,
  visibility=CASE WHEN p.status='published' THEN 'published' ELSE 'private' END,
  updated_at=clock_timestamp()
FROM public.properties p
WHERE a.property_id=p.id AND a.bucket='property-images'
  AND a.publication_status<>'archived'
  AND EXISTS (SELECT 1 FROM public.property_images i
    WHERE i.property_id=p.id AND i.media_asset_id=a.id);

CREATE OR REPLACE FUNCTION public.property_gallery_begin_upload(
  p_session_id uuid, p_property uuid, p_object_path text, p_original_filename text,
  p_content_type text, p_size_bytes bigint, p_ticket_sha256 text, p_expires_at timestamptz
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid := auth.uid();
BEGIN
  IF NOT public.property_gallery_can_manage(p_property) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF p_session_id IS NULL OR p_object_path !~ ('^'||p_property::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$')
     OR p_object_path IS NULL OR p_content_type IS NULL
     OR p_content_type NOT IN ('image/jpeg','image/png','image/webp')
     OR p_size_bytes IS NULL OR p_size_bytes < 1 OR p_size_bytes > 5242880
     OR p_ticket_sha256 IS NULL OR p_ticket_sha256 !~ '^[0-9a-f]{64}$'
     OR p_expires_at IS NULL OR p_expires_at <= clock_timestamp()
     OR p_expires_at > clock_timestamp()+interval '30 minutes'
     OR p_original_filename IS NULL OR length(p_original_filename) NOT BETWEEN 1 AND 180 THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_UPLOAD_REQUEST_INVALID';
  END IF;
  INSERT INTO public.media_upload_sessions(
    id,actor_user_id,purpose,property_id,bucket,object_path,original_filename,mime_type,
    expected_size_bytes,token_sha256_hex,status,expires_at
  ) VALUES (
    p_session_id,v_actor,'property-image',p_property,'property-images',p_object_path,
    p_original_filename,p_content_type,p_size_bytes,p_ticket_sha256,'authorized',p_expires_at
  );
  INSERT INTO public.property_gallery_audit_events(
    property_id,actor_user_id,action,details
  ) VALUES (
    p_property,v_actor,'upload_authorized',jsonb_build_object('session_id',p_session_id)
  );
  RETURN p_session_id;
END $$;
REVOKE ALL ON FUNCTION public.property_gallery_begin_upload(uuid,uuid,text,text,text,bigint,text,timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.property_gallery_begin_upload(uuid,uuid,text,text,text,bigint,text,timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.property_gallery_maybe_queue_purge(
  p_asset uuid, p_property uuid, p_actor uuid
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_asset public.media_assets%ROWTYPE; v_job uuid;
BEGIN
  SELECT * INTO v_asset FROM public.media_assets WHERE id=p_asset FOR UPDATE;
  IF NOT FOUND OR v_asset.bucket <> 'property-images'
     OR v_asset.property_id IS DISTINCT FROM p_property THEN RETURN NULL; END IF;
  IF v_asset.publication_status='archived' THEN
    SELECT id INTO v_job FROM public.property_gallery_purge_jobs
      WHERE asset_id=p_asset AND status='pending';
    RETURN v_job;
  END IF;
  IF EXISTS (SELECT 1 FROM public.property_images WHERE media_asset_id=p_asset)
     OR EXISTS (SELECT 1 FROM public.media_usage_references WHERE asset_id=p_asset)
     OR EXISTS (SELECT 1 FROM public.media_collection_items WHERE asset_id=p_asset)
     OR EXISTS (SELECT 1 FROM public.media_derivatives WHERE asset_id=p_asset)
     OR EXISTS (SELECT 1 FROM public.properties WHERE cover_image='/api/public/photos/'||v_asset.property_id::text||'/'||split_part(v_asset.object_path,'/',2)) THEN
    RETURN NULL;
  END IF;
  UPDATE public.media_assets SET publication_status='archived',archived_at=clock_timestamp(),
    visibility='private',updated_at=clock_timestamp() WHERE id=p_asset AND publication_status<>'archived';
  INSERT INTO public.property_gallery_purge_jobs(property_id,asset_id,object_path,requested_by)
  VALUES(v_asset.property_id,p_asset,v_asset.object_path,p_actor)
  ON CONFLICT (asset_id) DO UPDATE SET status='pending',completed_at=NULL,attempts=0
  RETURNING id INTO v_job;
  RETURN v_job;
END $$;
REVOKE ALL ON FUNCTION public.property_gallery_maybe_queue_purge(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.property_gallery_finalize_upload(
  p_actor_user_id uuid,p_session_id uuid,p_ticket_sha256 text,p_input_size_bytes bigint,
  p_output_size_bytes bigint, p_output_sha256 text, p_width integer, p_height integer,
  p_expected_updated_at timestamptz, p_alt text, p_title text, p_caption text,
  p_category text, p_sort_order integer, p_replace_image_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_actor uuid := p_actor_user_id; v_session public.media_upload_sessions%ROWTYPE;
  v_property public.properties%ROWTYPE; v_asset uuid := gen_random_uuid();
  v_image public.property_images%ROWTYPE; v_old_asset uuid; v_old_url text;
  v_new_url text; v_image_id uuid; v_purge uuid; v_existing public.media_assets%ROWTYPE;
  v_existing_found boolean;
BEGIN
  SELECT * INTO v_session FROM public.media_upload_sessions WHERE id=p_session_id FOR UPDATE;
  IF NOT FOUND OR v_session.purpose<>'property-image' OR v_session.bucket<>'property-images'
     OR v_actor IS NULL OR v_session.actor_user_id IS DISTINCT FROM v_actor
     OR v_session.token_sha256_hex IS DISTINCT FROM p_ticket_sha256
     OR v_session.expected_size_bytes IS DISTINCT FROM p_input_size_bytes
     OR v_session.expires_at<=clock_timestamp() THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_UPLOAD_SESSION_INVALID';
  END IF;
  IF NOT public.property_gallery_actor_can_manage(v_session.property_id,v_actor) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF v_session.status='finalized' THEN
    SELECT * INTO v_existing FROM public.media_assets WHERE id=v_session.finalized_asset_id;
    v_existing_found := FOUND;
    SELECT * INTO v_image FROM public.property_images WHERE media_asset_id=v_existing.id
      AND property_id=v_session.property_id;
    IF NOT v_existing_found OR NOT FOUND OR v_existing.sha256_hex IS DISTINCT FROM p_output_sha256
       OR v_existing.file_size_bytes IS DISTINCT FROM p_output_size_bytes
       OR v_existing.width IS DISTINCT FROM p_width OR v_existing.height IS DISTINCT FROM p_height
       OR v_image.alt IS DISTINCT FROM btrim(p_alt)
       OR v_image.title IS DISTINCT FROM coalesce(nullif(btrim(p_title),''),v_session.original_filename)
       OR v_image.caption IS DISTINCT FROM coalesce(p_caption,'')
       OR v_image.category IS DISTINCT FROM p_category
       OR v_image.sort_order IS DISTINCT FROM p_sort_order
       OR (p_replace_image_id IS NOT NULL AND v_image.id IS DISTINCT FROM p_replace_image_id)
       OR NOT EXISTS (
         SELECT 1 FROM public.property_gallery_audit_events e
         WHERE e.property_id=v_session.property_id AND e.image_id=v_image.id
           AND e.action=CASE WHEN p_replace_image_id IS NULL
             THEN 'upload_finalized' ELSE 'image_replaced' END
           AND e.details->>'asset_id'=v_existing.id::text
       ) THEN
      RAISE EXCEPTION 'PROPERTY_GALLERY_FINALIZE_IDEMPOTENCY_CONFLICT';
    END IF;
    SELECT updated_at INTO v_property.updated_at FROM public.properties WHERE id=v_session.property_id;
    RETURN jsonb_build_object('image_id',v_image.id,'updated_at',v_property.updated_at,'purge_job_id',NULL);
  END IF;
  IF v_session.status<>'uploaded' THEN RAISE EXCEPTION 'PROPERTY_GALLERY_UPLOAD_SESSION_INVALID'; END IF;
  IF p_output_size_bytes<1 OR p_output_size_bytes>5242880
     OR p_output_sha256 !~ '^[0-9a-f]{64}$'
     OR p_width<1 OR p_height<1 OR p_width>8192 OR p_height>8192
     OR p_width::bigint*p_height::bigint>25000000
     OR p_alt IS NULL OR length(btrim(p_alt)) NOT BETWEEN 1 AND 120
     OR length(coalesce(p_title,''))>180 OR length(coalesce(p_caption,''))>2000
     OR p_category IS NULL OR p_category NOT IN ('general','exterior','interior','bedroom','bathroom','amenity','view')
     OR p_sort_order<0 OR p_sort_order>9999 THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_IMAGE_METADATA_INVALID';
  END IF;
  SELECT * INTO v_property FROM public.properties WHERE id=v_session.property_id FOR UPDATE;
  IF NOT FOUND OR v_property.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_STALE_VERSION';
  END IF;
  v_new_url := '/api/public/photos/'||v_session.property_id::text||'/'||split_part(v_session.object_path,'/',2);
  IF p_replace_image_id IS NOT NULL THEN
    SELECT * INTO v_image FROM public.property_images
      WHERE id=p_replace_image_id AND property_id=v_session.property_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PROPERTY_GALLERY_IMAGE_NOT_FOUND'; END IF;
    IF v_image.media_asset_id IS NULL AND v_image.url LIKE '/api/public/photos/%' THEN
      RAISE EXCEPTION 'PROPERTY_GALLERY_LEGACY_ASSET_REQUIRES_REGISTRATION';
    END IF;
    v_old_asset := v_image.media_asset_id; v_old_url := v_image.url; v_image_id := v_image.id;
  ELSE
    v_image_id := gen_random_uuid();
  END IF;

  INSERT INTO public.media_assets(
    id,owner_user_id,property_id,bucket,object_path,original_filename,mime_type,file_size_bytes,
    sha256_hex,width,height,alt_text,caption,visibility,processing_status,publication_status
  ) VALUES (
    v_asset,v_actor,v_session.property_id,'property-images',v_session.object_path,
    v_session.original_filename,v_session.mime_type,p_output_size_bytes,p_output_sha256,
    p_width,p_height,btrim(p_alt),coalesce(p_caption,''),
    CASE WHEN v_property.status='published' THEN 'published' ELSE 'private' END,
    'ready',CASE WHEN v_property.status='published' THEN 'published' ELSE 'draft' END
  );

  IF p_replace_image_id IS NULL THEN
    INSERT INTO public.property_images(
      id,property_id,url,alt,sort_order,title,caption,category,media_kind,media_asset_id
    ) VALUES (
      v_image_id,v_session.property_id,v_new_url,btrim(p_alt),p_sort_order,
      coalesce(nullif(btrim(p_title),''),v_session.original_filename),coalesce(p_caption,''),
      p_category,'image',v_asset
    );
  ELSE
    UPDATE public.property_images SET url=v_new_url,alt=btrim(p_alt),
      title=coalesce(nullif(btrim(p_title),''),v_session.original_filename),
      caption=coalesce(p_caption,''),category=p_category,media_kind='image',media_asset_id=v_asset
      WHERE id=v_image_id AND property_id=v_session.property_id;
    IF v_property.cover_image=v_old_url THEN
      UPDATE public.properties SET cover_image=v_new_url WHERE id=v_session.property_id;
    END IF;
    IF v_old_asset IS NOT NULL THEN
      v_purge := public.property_gallery_maybe_queue_purge(v_old_asset,v_session.property_id,v_actor);
    END IF;
  END IF;
  UPDATE public.media_upload_sessions SET status='finalized',finalized_asset_id=v_asset,updated_at=clock_timestamp()
    WHERE id=v_session.id;
  UPDATE public.properties SET updated_at=clock_timestamp() WHERE id=v_session.property_id
    RETURNING updated_at INTO v_property.updated_at;
  INSERT INTO public.property_gallery_audit_events(property_id,image_id,actor_user_id,action,details)
  VALUES(v_session.property_id,v_image_id,v_actor,
    CASE WHEN p_replace_image_id IS NULL THEN 'upload_finalized' ELSE 'image_replaced' END,
    jsonb_build_object('asset_id',v_asset,'category',p_category,'replacement',p_replace_image_id IS NOT NULL));
  RETURN jsonb_build_object('image_id',v_image_id,'updated_at',v_property.updated_at,
    'purge_job_id',v_purge);
END $$;
REVOKE ALL ON FUNCTION public.property_gallery_finalize_upload(uuid,uuid,text,bigint,bigint,text,integer,integer,timestamptz,text,text,text,text,integer,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.property_gallery_finalize_upload(uuid,uuid,text,bigint,bigint,text,integer,integer,timestamptz,text,text,text,text,integer,uuid) TO service_role;

-- Claim a short finalization lease after the uploaded object has passed binary
-- and image-decoder checks. The row lock prevents concurrent retries from
-- sanitizing and overwriting the same object at the same time.
CREATE OR REPLACE FUNCTION public.property_gallery_claim_upload_finalization(
  p_actor_user_id uuid,p_session_id uuid,p_ticket_sha256 text
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_session public.media_upload_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_session FROM public.media_upload_sessions WHERE id=p_session_id FOR UPDATE;
  IF NOT FOUND OR v_session.purpose<>'property-image' OR v_session.bucket<>'property-images'
     OR p_actor_user_id IS NULL OR v_session.actor_user_id IS DISTINCT FROM p_actor_user_id
     OR v_session.token_sha256_hex IS DISTINCT FROM p_ticket_sha256
     OR v_session.expires_at<=clock_timestamp()
     OR NOT public.property_gallery_actor_can_manage(v_session.property_id,p_actor_user_id) THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_UPLOAD_SESSION_INVALID';
  END IF;
  IF v_session.status='finalized' THEN RETURN false; END IF;
  IF v_session.status='authorized' OR
     (v_session.status='uploaded' AND v_session.updated_at<=clock_timestamp()-interval '15 minutes') THEN
    UPDATE public.media_upload_sessions SET status='uploaded',updated_at=clock_timestamp()
      WHERE id=p_session_id;
    RETURN true;
  END IF;
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.property_gallery_claim_upload_finalization(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.property_gallery_claim_upload_finalization(uuid,uuid,text) TO service_role;

-- A retry after a committed finalization returns the already persisted row
-- before touching Storage. This prevents a retried JPEG from being recompressed
-- and overwriting bytes whose checksum is already recorded in media_assets.
CREATE OR REPLACE FUNCTION public.property_gallery_get_finalized_upload(
  p_session_id uuid,p_ticket_sha256 text,p_alt text,p_title text,p_caption text,
  p_category text,p_sort_order integer,p_replace_image_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_session public.media_upload_sessions%ROWTYPE;
  v_image public.property_images%ROWTYPE;
  v_asset public.media_assets%ROWTYPE;
  v_updated_at timestamptz;
BEGIN
  SELECT * INTO v_session FROM public.media_upload_sessions WHERE id=p_session_id;
  IF NOT FOUND OR v_session.purpose<>'property-image' OR v_session.bucket<>'property-images'
     OR v_session.actor_user_id IS DISTINCT FROM auth.uid()
     OR v_session.token_sha256_hex IS DISTINCT FROM p_ticket_sha256
     OR NOT public.property_gallery_can_manage(v_session.property_id) THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_UPLOAD_SESSION_INVALID';
  END IF;
  IF v_session.status<>'finalized' THEN RETURN NULL; END IF;
  SELECT * INTO v_asset FROM public.media_assets WHERE id=v_session.finalized_asset_id;
  SELECT * INTO v_image FROM public.property_images
    WHERE media_asset_id=v_session.finalized_asset_id AND property_id=v_session.property_id;
  IF NOT FOUND OR v_asset.id IS NULL OR v_asset.property_id IS DISTINCT FROM v_session.property_id
     OR v_asset.bucket<>'property-images' OR v_asset.object_path IS DISTINCT FROM v_session.object_path
     OR v_asset.processing_status<>'ready' OR v_image.alt IS DISTINCT FROM btrim(p_alt)
     OR v_image.title IS DISTINCT FROM coalesce(nullif(btrim(p_title),''),v_session.original_filename)
     OR v_image.caption IS DISTINCT FROM coalesce(p_caption,'')
     OR v_image.category IS DISTINCT FROM p_category OR v_image.sort_order IS DISTINCT FROM p_sort_order
     OR (p_replace_image_id IS NOT NULL AND v_image.id IS DISTINCT FROM p_replace_image_id) THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_FINALIZE_IDEMPOTENCY_CONFLICT';
  END IF;
  SELECT updated_at INTO v_updated_at FROM public.properties WHERE id=v_session.property_id;
  RETURN jsonb_build_object('image_id',v_image.id,'updated_at',v_updated_at,'already_finalized',true);
END $$;
REVOKE ALL ON FUNCTION public.property_gallery_get_finalized_upload(uuid,text,text,text,text,text,integer,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.property_gallery_get_finalized_upload(uuid,text,text,text,text,text,integer,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.manage_property_gallery(
  p_property uuid, p_expected_updated_at timestamptz, p_action text,
  p_image_id uuid DEFAULT NULL, p_image_ids uuid[] DEFAULT NULL,
  p_ordered_ids uuid[] DEFAULT NULL, p_url text DEFAULT NULL,
  p_alt text DEFAULT NULL, p_title text DEFAULT NULL, p_caption text DEFAULT NULL,
  p_category text DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_property public.properties%ROWTYPE;
  v_image public.property_images%ROWTYPE; v_ids uuid[]; v_unique_ids uuid[];
  v_purge_ids uuid[]:='{}'; v_asset uuid; v_job uuid; v_url text; v_kind text;
BEGIN
  IF NOT public.property_gallery_can_manage(p_property) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT * INTO v_property FROM public.properties WHERE id=p_property FOR UPDATE;
  IF NOT FOUND OR v_property.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_STALE_VERSION';
  END IF;

  IF p_action='add_external' THEN
    IF NOT public.property_gallery_external_url_valid(p_url)
       OR p_alt IS NULL OR length(btrim(p_alt)) NOT BETWEEN 1 AND 120
       OR length(coalesce(p_title,''))>180 OR length(coalesce(p_caption,''))>2000
       OR p_category IS NULL OR p_category NOT IN ('general','exterior','interior','bedroom','bathroom','amenity','view') THEN
      RAISE EXCEPTION 'PROPERTY_GALLERY_EXTERNAL_MEDIA_INVALID';
    END IF;
    v_kind:=public.property_gallery_media_kind(p_url);
    INSERT INTO public.property_images(property_id,url,alt,sort_order,title,caption,category,media_kind)
      SELECT p_property,p_url,btrim(p_alt),coalesce(max(sort_order)+1,0),
        coalesce(nullif(btrim(p_title),''),''),coalesce(p_caption,''),p_category,v_kind
      FROM public.property_images WHERE property_id=p_property
      RETURNING id INTO v_image.id;
    INSERT INTO public.property_gallery_audit_events(property_id,image_id,actor_user_id,action,details)
      VALUES(p_property,v_image.id,v_actor,'external_media_added',jsonb_build_object('kind',v_kind));
  ELSIF p_action='update_metadata' THEN
    IF p_image_id IS NULL OR p_alt IS NULL OR length(btrim(p_alt)) NOT BETWEEN 1 AND 120
       OR length(coalesce(p_title,''))>180 OR length(coalesce(p_caption,''))>2000
       OR p_category IS NULL OR p_category NOT IN ('general','exterior','interior','bedroom','bathroom','amenity','view') THEN
      RAISE EXCEPTION 'PROPERTY_GALLERY_METADATA_INVALID';
    END IF;
    UPDATE public.property_images SET title=coalesce(btrim(p_title),''),alt=btrim(p_alt),
      caption=coalesce(p_caption,''),category=p_category
      WHERE id=p_image_id AND property_id=p_property RETURNING * INTO v_image;
    IF NOT FOUND THEN RAISE EXCEPTION 'PROPERTY_GALLERY_IMAGE_NOT_FOUND'; END IF;
    IF v_image.media_asset_id IS NOT NULL THEN
      UPDATE public.media_assets SET alt_text=btrim(p_alt),caption=coalesce(p_caption,''),updated_at=clock_timestamp()
        WHERE id=v_image.media_asset_id;
    END IF;
    INSERT INTO public.property_gallery_audit_events(property_id,image_id,actor_user_id,action,details)
      VALUES(p_property,p_image_id,v_actor,'metadata_updated',jsonb_build_object('category',p_category));
  ELSIF p_action='reorder' THEN
    IF p_ordered_ids IS NULL OR cardinality(p_ordered_ids)>10000
       OR array_position(p_ordered_ids,NULL) IS NOT NULL THEN
      RAISE EXCEPTION 'PROPERTY_GALLERY_ORDER_REQUIRED';
    END IF;
    SELECT array_agg(id ORDER BY id) INTO v_ids FROM public.property_images WHERE property_id=p_property;
    SELECT array_agg(DISTINCT item ORDER BY item) INTO v_unique_ids FROM unnest(p_ordered_ids) item;
    IF coalesce(cardinality(v_ids),0)<>coalesce(cardinality(p_ordered_ids),0)
       OR coalesce(v_unique_ids,'{}') IS DISTINCT FROM coalesce(v_ids,'{}') THEN
      RAISE EXCEPTION 'PROPERTY_GALLERY_ORDER_STALE_OR_INCOMPLETE';
    END IF;
    UPDATE public.property_images i SET sort_order=ordered.ordinality-1
      FROM unnest(p_ordered_ids) WITH ORDINALITY AS ordered(id,ordinality)
      WHERE i.property_id=p_property AND i.id=ordered.id;
    INSERT INTO public.property_gallery_audit_events(property_id,actor_user_id,action,details)
      VALUES(p_property,v_actor,'gallery_reordered',jsonb_build_object('count',cardinality(p_ordered_ids)));
  ELSIF p_action='select_cover' THEN
    SELECT * INTO v_image FROM public.property_images
      WHERE id=p_image_id AND property_id=p_property AND media_kind='image' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PROPERTY_GALLERY_COVER_NOT_FOUND'; END IF;
    UPDATE public.properties SET cover_image=v_image.url WHERE id=p_property;
    INSERT INTO public.property_gallery_audit_events(property_id,image_id,actor_user_id,action,details)
      VALUES(p_property,v_image.id,v_actor,'cover_selected','{}'::jsonb);
  ELSIF p_action='remove' THEN
    IF p_image_ids IS NULL OR cardinality(p_image_ids)<1 OR cardinality(p_image_ids)>50 THEN
      RAISE EXCEPTION 'PROPERTY_GALLERY_REMOVE_SELECTION_INVALID';
    END IF;
    IF EXISTS (SELECT 1 FROM public.property_images i
      WHERE i.property_id=p_property AND i.id=ANY(p_image_ids) AND i.url=v_property.cover_image) THEN
      RAISE EXCEPTION 'PROPERTY_GALLERY_SELECT_NEW_COVER_BEFORE_REMOVAL';
    END IF;
    IF array_position(p_image_ids,NULL) IS NOT NULL
       OR (SELECT count(DISTINCT selected.image_id) FROM unnest(p_image_ids) AS selected(image_id))<>cardinality(p_image_ids)
       OR (SELECT count(*) FROM public.property_images WHERE property_id=p_property AND id=ANY(p_image_ids))<>cardinality(p_image_ids) THEN
      RAISE EXCEPTION 'PROPERTY_GALLERY_REMOVE_SELECTION_STALE';
    END IF;
    IF EXISTS (SELECT 1 FROM public.property_images i
      WHERE i.property_id=p_property AND i.id=ANY(p_image_ids)
        AND i.media_asset_id IS NULL AND i.url LIKE '/api/public/photos/%') THEN
      RAISE EXCEPTION 'PROPERTY_GALLERY_LEGACY_ASSET_REQUIRES_REGISTRATION';
    END IF;
    FOR v_image IN SELECT * FROM public.property_images
      WHERE property_id=p_property AND id=ANY(p_image_ids) FOR UPDATE LOOP
      v_asset:=v_image.media_asset_id; v_url:=v_image.url;
      DELETE FROM public.property_images WHERE id=v_image.id AND property_id=p_property;
      IF v_asset IS NOT NULL THEN
        v_job:=public.property_gallery_maybe_queue_purge(v_asset,p_property,v_actor);
        IF v_job IS NOT NULL THEN v_purge_ids:=array_append(v_purge_ids,v_job); END IF;
      END IF;
      INSERT INTO public.property_gallery_audit_events(property_id,image_id,actor_user_id,action,details)
        VALUES(p_property,v_image.id,v_actor,'image_removed',jsonb_build_object('asset_backed',v_asset IS NOT NULL));
    END LOOP;
  ELSE
    RAISE EXCEPTION 'PROPERTY_GALLERY_ACTION_INVALID';
  END IF;

  UPDATE public.properties SET updated_at=clock_timestamp() WHERE id=p_property
    RETURNING updated_at INTO v_property.updated_at;
  RETURN jsonb_build_object('updated_at',v_property.updated_at,
    'image_id',v_image.id,'purge_job_ids',to_jsonb(v_purge_ids));
END $$;
REVOKE ALL ON FUNCTION public.manage_property_gallery(uuid,timestamptz,text,uuid,uuid[],uuid[],text,text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manage_property_gallery(uuid,timestamptz,text,uuid,uuid[],uuid[],text,text,text,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.property_gallery_pending_purges(p_property uuid)
RETURNS TABLE(job_id uuid,object_path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT j.id,j.object_path FROM public.property_gallery_purge_jobs j
  WHERE j.property_id=p_property AND j.status='pending'
    AND public.property_gallery_can_manage(j.property_id)
  ORDER BY j.created_at,j.id
$$;
REVOKE ALL ON FUNCTION public.property_gallery_pending_purges(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.property_gallery_pending_purges(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.property_gallery_complete_purge(p_job uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_job public.property_gallery_purge_jobs%ROWTYPE; v_asset public.media_assets%ROWTYPE;
BEGIN
  SELECT * INTO v_job FROM public.property_gallery_purge_jobs WHERE id=p_job FOR UPDATE;
  IF NOT FOUND OR NOT public.property_gallery_can_manage(v_job.property_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF v_job.status='complete' THEN RETURN true; END IF;
  SELECT * INTO v_asset FROM public.media_assets WHERE id=v_job.asset_id FOR UPDATE;
  IF NOT FOUND OR v_asset.property_id IS DISTINCT FROM v_job.property_id
     OR v_asset.bucket<>'property-images' OR v_asset.object_path IS DISTINCT FROM v_job.object_path
     OR v_asset.publication_status<>'archived' THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_PURGE_ASSET_STATE_INVALID';
  END IF;
  IF EXISTS (SELECT 1 FROM public.property_images WHERE media_asset_id=v_job.asset_id)
     OR EXISTS (SELECT 1 FROM public.media_usage_references WHERE asset_id=v_job.asset_id)
     OR EXISTS (SELECT 1 FROM public.media_collection_items WHERE asset_id=v_job.asset_id)
     OR EXISTS (SELECT 1 FROM public.media_derivatives WHERE asset_id=v_job.asset_id)
     OR EXISTS (SELECT 1 FROM public.properties
       WHERE cover_image='/api/public/photos/'||v_job.property_id::text||'/'||split_part(v_job.object_path,'/',2)) THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_OBJECT_STILL_REFERENCED';
  END IF;
  UPDATE public.property_gallery_purge_jobs SET status='complete',completed_at=clock_timestamp(),attempts=attempts+1
    WHERE id=p_job;
  INSERT INTO public.property_gallery_audit_events(property_id,actor_user_id,action,details)
    VALUES(v_job.property_id,auth.uid(),'purge_completed',jsonb_build_object('job_id',p_job));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.property_gallery_complete_purge(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.property_gallery_complete_purge(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.property_gallery_expired_uploads(p_property uuid)
RETURNS TABLE(session_id uuid,object_path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT s.id,s.object_path FROM public.media_upload_sessions s
  WHERE s.property_id=p_property AND s.purpose='property-image' AND s.bucket='property-images'
    AND s.status IN ('authorized','uploaded')
    AND s.expires_at < clock_timestamp()-interval '1 hour'
    AND public.property_gallery_can_manage(s.property_id)
    AND NOT EXISTS (SELECT 1 FROM public.media_assets a WHERE a.bucket=s.bucket AND a.object_path=s.object_path)
  ORDER BY s.expires_at,s.id LIMIT 100
$$;
REVOKE ALL ON FUNCTION public.property_gallery_expired_uploads(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.property_gallery_expired_uploads(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.property_gallery_complete_expired_upload(p_session uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_session public.media_upload_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_session FROM public.media_upload_sessions WHERE id=p_session FOR UPDATE;
  IF NOT FOUND OR v_session.purpose<>'property-image'
     OR v_session.bucket<>'property-images'
     OR NOT public.property_gallery_can_manage(v_session.property_id) THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF v_session.status='expired' THEN RETURN true; END IF;
  IF v_session.status NOT IN ('authorized','uploaded')
     OR v_session.expires_at>=clock_timestamp()-interval '1 hour'
     OR EXISTS (SELECT 1 FROM public.media_assets a WHERE a.bucket=v_session.bucket AND a.object_path=v_session.object_path) THEN
    RAISE EXCEPTION 'PROPERTY_GALLERY_UPLOAD_NOT_EXPIRED';
  END IF;
  UPDATE public.media_upload_sessions SET status='expired',updated_at=clock_timestamp() WHERE id=p_session;
  INSERT INTO public.property_gallery_audit_events(property_id,actor_user_id,action,details)
    VALUES(v_session.property_id,auth.uid(),'upload_expired',jsonb_build_object('session_id',p_session));
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.property_gallery_complete_expired_upload(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.property_gallery_complete_expired_upload(uuid) TO authenticated;

REVOKE INSERT,UPDATE,DELETE ON public.property_images FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.property_images TO anon,authenticated;
REVOKE ALL ON public.media_upload_sessions,public.media_assets FROM PUBLIC,anon,authenticated;

INSERT INTO public.media_schema_versions(version,description)
VALUES(2,'Property gallery lifecycle, safe upload finalization, ordering and purge acceptance')
ON CONFLICT(version) DO NOTHING;

COMMIT;
