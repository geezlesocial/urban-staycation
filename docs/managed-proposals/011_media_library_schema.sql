-- PROPOSAL ONLY. Never run this file in Supabase SQL Editor or against Lovable.
-- Apply only through the approved managed-schema workflow after review.
-- Tested locally only against scripts/database-check.mjs disposable PostgreSQL.
-- Additive transactional DDL: a failed apply rolls back as one transaction. Treat a successful
-- hosted apply as forward-only; do not drop these tables to roll back after data is written.
begin;

create table if not exists public.media_schema_versions (
  version integer primary key check (version > 0),
  installed_at timestamptz not null default now(),
  description text not null
);

create table if not exists public.media_assets (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  property_id uuid references public.properties(id) on delete restrict,
  unit_id uuid references public.units(id) on delete restrict,
  storage_provider text not null default 'supabase' check (storage_provider = 'supabase'),
  bucket text not null check (bucket in ('cms-media','property-images','chat-attachments')),
  object_path text not null check (length(object_path) between 1 and 512),
  original_filename text not null check (length(original_filename) between 1 and 180),
  mime_type text not null check (mime_type in (
    'image/jpeg','image/png','image/webp','image/avif',
    'video/mp4','video/quicktime','video/webm',
    'audio/mpeg','audio/mp4','audio/ogg','application/pdf'
  )),
  file_size_bytes bigint not null check (file_size_bytes > 0),
  sha256_hex text check (sha256_hex is null or sha256_hex ~ '^[0-9a-f]{64}$'),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  duration_ms bigint check (duration_ms is null or duration_ms >= 0),
  alt_text text not null default '' check (length(alt_text) <= 120),
  caption text not null default '' check (length(caption) <= 2000),
  visibility text not null default 'private' check (visibility in ('private','published')),
  processing_status text not null default 'pending'
    check (processing_status in ('pending','processing','ready','failed','quarantined')),
  publication_status text not null default 'draft'
    check (publication_status in ('draft','published','archived')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bucket, object_path),
  check (unit_id is null or property_id is not null),
  check ((publication_status = 'archived') = (archived_at is not null)),
  check (visibility <> 'published' or publication_status = 'published')
);

create table if not exists public.media_upload_sessions (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  purpose text not null check (purpose in (
    'cms-image','property-image','unit-image','destination-image',
    'appearance-image','document','video','audio'
  )),
  property_id uuid references public.properties(id) on delete restrict,
  unit_id uuid references public.units(id) on delete restrict,
  bucket text not null check (bucket in ('cms-media','property-images','chat-attachments')),
  object_path text not null check (length(object_path) between 1 and 512),
  original_filename text not null check (length(original_filename) between 1 and 180),
  mime_type text not null check (length(mime_type) between 1 and 120),
  expected_size_bytes bigint not null check (expected_size_bytes > 0),
  token_sha256_hex text not null check (token_sha256_hex ~ '^[0-9a-f]{64}$'),
  status text not null default 'authorized'
    check (status in ('authorized','uploaded','finalized','expired','failed','cancelled')),
  expires_at timestamptz not null,
  finalized_asset_id uuid references public.media_assets(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bucket, object_path),
  check (expires_at > created_at),
  check ((status = 'finalized') = (finalized_asset_id is not null)),
  check (unit_id is null or property_id is not null),
  check (
    (purpose = 'cms-image' and bucket = 'cms-media' and property_id is null and unit_id is null)
    or (purpose = 'property-image' and bucket = 'property-images' and property_id is not null and unit_id is null)
    or (purpose = 'unit-image' and bucket = 'property-images' and property_id is not null and unit_id is not null)
    or (purpose in ('destination-image','appearance-image','document','video','audio') and property_id is null and unit_id is null)
  )
);

create table if not exists public.media_derivatives (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references public.media_assets(id) on delete restrict,
  variant text not null check (variant in (
    'thumbnail','small','medium','large','hero','video-poster','video-stream','audio-preview'
  )),
  bucket text not null check (bucket in ('cms-media','property-images','chat-attachments')),
  object_path text not null check (length(object_path) between 1 and 512),
  mime_type text not null check (length(mime_type) between 1 and 120),
  file_size_bytes bigint not null check (file_size_bytes > 0),
  sha256_hex text check (sha256_hex is null or sha256_hex ~ '^[0-9a-f]{64}$'),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  duration_ms bigint check (duration_ms is null or duration_ms >= 0),
  created_at timestamptz not null default now(),
  unique (asset_id, variant),
  unique (bucket, object_path)
);

create table if not exists public.media_usage_references (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references public.media_assets(id) on delete restrict,
  target_kind text not null check (target_kind in ('property','unit','cms')),
  property_id uuid references public.properties(id) on delete restrict,
  unit_id uuid references public.units(id) on delete restrict,
  cms_key text check (cms_key is null or length(cms_key) between 1 and 255),
  slot_key text not null check (length(slot_key) between 1 and 100),
  alt_text text not null default '' check (length(alt_text) <= 120),
  caption text not null default '' check (length(caption) <= 2000),
  position integer not null default 0 check (position between 0 and 9999),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  check (
    (target_kind = 'property' and property_id is not null and unit_id is null and cms_key is null)
    or (target_kind = 'unit' and property_id is not null and unit_id is not null and cms_key is null)
    or (target_kind = 'cms' and property_id is null and unit_id is null and cms_key is not null)
  )
);

create table if not exists public.media_collections (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  property_id uuid references public.properties(id) on delete restrict,
  name text not null check (length(name) between 1 and 120),
  description text not null default '' check (length(description) <= 1000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.media_collection_items (
  collection_id uuid not null references public.media_collections(id) on delete restrict,
  asset_id uuid not null references public.media_assets(id) on delete restrict,
  position integer not null default 0 check (position between 0 and 9999),
  added_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key (collection_id, asset_id)
);

create table if not exists public.media_processing_jobs (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references public.media_assets(id) on delete restrict,
  job_type text not null check (job_type in (
    'inspect','image-derivatives','video-transcode','video-watermark','document-scan'
  )),
  status text not null default 'queued' check (status in ('queued','running','complete','failed','cancelled')),
  idempotency_key text not null unique check (length(idempotency_key) between 1 and 200),
  attempts integer not null default 0 check (attempts between 0 and 20),
  available_at timestamptz not null default now(),
  lease_expires_at timestamptz,
  safe_error_code text check (safe_error_code is null or safe_error_code ~ '^[a-z0-9_-]{1,80}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.media_audit_events (
  id bigint generated always as identity primary key,
  actor_user_id uuid references auth.users(id) on delete restrict,
  asset_id uuid references public.media_assets(id) on delete restrict,
  action text not null check (action in (
    'upload_authorized','upload_confirmed','metadata_updated','reference_added',
    'reference_removed','archived','restored','replacement_requested','purge_requested','purged'
  )),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);

create or replace function public.media_assert_unit_property_scope()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.unit_id is not null and not exists (
    select 1 from public.units u where u.id = new.unit_id and u.property_id = new.property_id
  ) then
    raise exception 'MEDIA_UNIT_PROPERTY_SCOPE_MISMATCH' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.media_assert_unit_property_scope() from public, anon, authenticated;
grant execute on function public.media_assert_unit_property_scope() to service_role;

drop trigger if exists media_asset_unit_scope on public.media_assets;
create trigger media_asset_unit_scope before insert or update of property_id, unit_id
  on public.media_assets for each row execute function public.media_assert_unit_property_scope();
drop trigger if exists media_upload_unit_scope on public.media_upload_sessions;
create trigger media_upload_unit_scope before insert or update of property_id, unit_id
  on public.media_upload_sessions for each row execute function public.media_assert_unit_property_scope();
drop trigger if exists media_usage_unit_scope on public.media_usage_references;
create trigger media_usage_unit_scope before insert or update of property_id, unit_id
  on public.media_usage_references for each row execute function public.media_assert_unit_property_scope();

create index if not exists media_assets_owner_created_idx
  on public.media_assets (owner_user_id, created_at desc, id);
create index if not exists media_assets_scope_created_idx
  on public.media_assets (property_id, unit_id, created_at desc, id);
create index if not exists media_assets_status_created_idx
  on public.media_assets (publication_status, processing_status, created_at desc, id);
create index if not exists media_assets_mime_created_idx
  on public.media_assets (mime_type, created_at desc, id);
create index if not exists media_assets_search_idx
  on public.media_assets using gin (to_tsvector('simple', original_filename || ' ' || alt_text || ' ' || caption));
create index if not exists media_upload_sessions_actor_expiry_idx
  on public.media_upload_sessions (actor_user_id, expires_at desc, id);
create index if not exists media_upload_sessions_cleanup_idx
  on public.media_upload_sessions (status, expires_at);
create index if not exists media_derivatives_asset_idx
  on public.media_derivatives (asset_id, variant);
create index if not exists media_usage_asset_idx
  on public.media_usage_references (asset_id, created_at desc);
create index if not exists media_usage_property_idx
  on public.media_usage_references (property_id, unit_id, target_kind, position);
create index if not exists media_usage_cms_idx
  on public.media_usage_references (cms_key, slot_key, position) where target_kind = 'cms';
create index if not exists media_collections_owner_updated_idx
  on public.media_collections (owner_user_id, updated_at desc, id);
create unique index if not exists media_collections_global_name_uq
  on public.media_collections (owner_user_id, name) where property_id is null;
create unique index if not exists media_collections_property_name_uq
  on public.media_collections (owner_user_id, property_id, name) where property_id is not null;
create index if not exists media_collection_items_asset_idx
  on public.media_collection_items (asset_id, collection_id);
create index if not exists media_jobs_queue_idx
  on public.media_processing_jobs (available_at, created_at, id) where status = 'queued';
create index if not exists media_jobs_asset_idx
  on public.media_processing_jobs (asset_id, created_at desc);
create index if not exists media_audit_asset_idx
  on public.media_audit_events (asset_id, created_at desc, id);
create index if not exists media_audit_actor_idx
  on public.media_audit_events (actor_user_id, created_at desc, id);

alter table public.media_schema_versions enable row level security;
alter table public.media_assets enable row level security;
alter table public.media_upload_sessions enable row level security;
alter table public.media_derivatives enable row level security;
alter table public.media_usage_references enable row level security;
alter table public.media_collections enable row level security;
alter table public.media_collection_items enable row level security;
alter table public.media_processing_jobs enable row level security;
alter table public.media_audit_events enable row level security;

revoke all on public.media_schema_versions, public.media_assets, public.media_upload_sessions,
  public.media_derivatives, public.media_usage_references, public.media_collections,
  public.media_collection_items, public.media_processing_jobs, public.media_audit_events
  from public, anon, authenticated;
grant all on public.media_schema_versions, public.media_assets, public.media_upload_sessions,
  public.media_derivatives, public.media_usage_references, public.media_collections,
  public.media_collection_items, public.media_processing_jobs, public.media_audit_events
  to service_role;
grant usage, select on sequence public.media_audit_events_id_seq to service_role;

insert into public.media_schema_versions(version, description)
values (1, 'Private indexed media assets, upload sessions, references, collections and processing jobs')
on conflict (version) do nothing;

commit;
