-- PROPOSAL ONLY. Not a Supabase migration. Do not apply to Lovable, staging,
-- recovery, or production. Apply only to a newly initialized disposable DB.
-- Prerequisites: approved access helpers and Supabase Storage schema.
begin;

do $$
declare v_helper regprocedure;
begin
  if to_regclass('auth.users') is null
     or to_regprocedure('auth.uid()') is null
     or to_regprocedure('public.access_verified_staff_identity()') is null
     or to_regprocedure('public.access_global_manager()') is null
     or to_regclass('storage.buckets') is null
     or to_regclass('storage.objects') is null then
    raise exception 'VENDOR_FOUNDATION_PREREQUISITE_MISSING';
  end if;
  foreach v_helper in array array[
    to_regprocedure('public.access_verified_staff_identity()'),
    to_regprocedure('public.access_global_manager()')
  ] loop
    if not exists (
      select 1 from pg_catalog.pg_proc p
      where p.oid=v_helper and p.prosecdef
        and coalesce(p.proconfig,array[]::text[]) @> array['search_path=""']::text[]
    ) then raise exception 'VENDOR_FOUNDATION_INSECURE_ACCESS_HELPER'; end if;
  end loop;
  if to_regclass('public.vendor_foundation_schema_versions') is not null
     or to_regclass('public.vendor_applications') is not null
     or to_regclass('public.vendors') is not null
     or to_regclass('public.vendor_memberships') is not null
     or to_regclass('public.vendor_application_documents') is not null
     or to_regclass('public.vendor_application_events') is not null then
    raise exception 'VENDOR_FOUNDATION_OBJECTS_ALREADY_EXIST';
  end if;
  if exists (select 1 from pg_catalog.pg_policies
    where schemaname='storage' and tablename='objects'
      and policyname in ('vendor_application_documents_select','vendor_application_documents_insert')) then
    raise exception 'VENDOR_FOUNDATION_STORAGE_POLICY_NAME_IN_USE';
  end if;
end $$;

create table public.vendor_foundation_schema_versions (
  version integer primary key check (version=1),
  applied_at timestamptz not null default clock_timestamp(),
  contract text not null check (contract='010_vendor_marketplace_contract')
);
create table public.vendor_applications (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  applicant_user_id uuid not null references auth.users(id) on delete restrict,
  submission_key uuid not null,
  legal_name text not null check (length(btrim(legal_name)) between 2 and 160),
  display_name text not null check (length(btrim(display_name)) between 2 and 120),
  contact_email text not null check (length(btrim(contact_email)) between 3 and 254),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  business_description text not null check (length(btrim(business_description)) between 20 and 4000),
  status text not null default 'under_review'
    check (status in ('under_review','needs_information','approved','rejected','withdrawn')),
  version integer not null default 1 check (version>0),
  information_request text check (information_request is null or length(btrim(information_request)) between 10 and 2000),
  applicant_response text check (applicant_response is null or length(btrim(applicant_response)) between 5 and 4000),
  submitted_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  reviewed_by uuid references auth.users(id) on delete restrict,
  reviewed_at timestamptz,
  decision_reason text check (decision_reason is null or length(btrim(decision_reason)) between 10 and 2000),
  unique (applicant_user_id,submission_key),
  check ((status in ('approved','rejected'))=(reviewed_at is not null)),
  check ((status in ('approved','rejected'))=(reviewed_by is not null)),
  check ((status in ('approved','rejected'))=(decision_reason is not null)),
  check ((status='needs_information')=(information_request is not null))
);
create unique index vendor_applications_one_open_per_applicant
  on public.vendor_applications(applicant_user_id)
  where status in ('under_review','needs_information');
create index vendor_applications_review_queue on public.vendor_applications(status,submitted_at,id);

create table public.vendors (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  source_application_id uuid not null unique references public.vendor_applications(id) on delete restrict,
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  legal_name text not null check (length(btrim(legal_name)) between 2 and 160),
  display_name text not null check (length(btrim(display_name)) between 2 and 120),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  state text not null default 'active' check (state in ('active','suspended')),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create index vendors_owner_state on public.vendors(owner_user_id,state,id);

create table public.vendor_memberships (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  vendor_id uuid not null references public.vendors(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  membership_role text not null check (membership_role='owner'),
  state text not null default 'active' check (state in ('active','revoked')),
  version integer not null default 1 check (version>0),
  granted_by uuid not null references auth.users(id) on delete restrict,
  granted_at timestamptz not null default clock_timestamp(),
  revoked_by uuid references auth.users(id) on delete restrict,
  revoked_at timestamptz,
  revocation_reason text check (revocation_reason is null or length(btrim(revocation_reason)) between 10 and 1000),
  unique (vendor_id,user_id),
  check ((state='revoked')=(revoked_by is not null)),
  check ((state='revoked')=(revoked_at is not null)),
  check ((state='revoked')=(revocation_reason is not null))
);
create index vendor_memberships_user_state on public.vendor_memberships(user_id,state,vendor_id);

create table public.vendor_application_documents (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  application_id uuid not null references public.vendor_applications(id) on delete restrict,
  object_name text not null check (length(object_name)<=512 and object_name !~ '(^/|//|\\.\\.|\\\\)'),
  original_filename text not null check (length(btrim(original_filename)) between 1 and 180 and original_filename !~ '[/\\\\]'),
  mime_type text not null check (mime_type in ('application/pdf','image/jpeg','image/png','image/webp')),
  size_bytes bigint not null check (size_bytes between 1 and 20971520),
  sha256_hex text not null check (sha256_hex ~ '^[0-9a-f]{64}$'),
  uploaded_at timestamptz not null default clock_timestamp(),
  unique(object_name)
);
comment on column public.vendor_application_documents.sha256_hex is
  'Client-declared checksum for accidental transfer checks; it is not a trusted signature or authorization signal.';
create index vendor_application_documents_app on public.vendor_application_documents(application_id,uploaded_at,id);

create table public.vendor_application_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  application_id uuid references public.vendor_applications(id) on delete restrict,
  vendor_id uuid references public.vendors(id) on delete restrict,
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  actor_scope text not null check (actor_scope in ('applicant','global_manager')),
  mfa_assurance text check (mfa_assurance is null or mfa_assurance='aal2'),
  operation text not null check (operation in (
    'application_submitted','application_withdrawn','information_requested',
    'information_responded','application_approved','application_rejected',
    'document_registered','membership_revoked'
  )),
  application_version integer check (application_version is null or application_version>0),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details)='object'),
  reason text check (reason is null or length(btrim(reason)) between 10 and 2000),
  created_at timestamptz not null default clock_timestamp(),
  check (application_id is not null or vendor_id is not null),
  check ((actor_scope='global_manager')=coalesce(mfa_assurance='aal2',false))
);
create index vendor_application_events_app on public.vendor_application_events(application_id,created_at,id);
create index vendor_application_events_vendor on public.vendor_application_events(vendor_id,created_at,id)
  where vendor_id is not null;

alter table public.vendor_foundation_schema_versions enable row level security;
alter table public.vendor_applications enable row level security;
alter table public.vendors enable row level security;
alter table public.vendor_memberships enable row level security;
alter table public.vendor_application_documents enable row level security;
alter table public.vendor_application_events enable row level security;

create policy vendor_foundation_version_manager_select on public.vendor_foundation_schema_versions
  for select to authenticated using ((select public.access_global_manager()));
create policy vendor_applications_applicant_or_manager_select on public.vendor_applications
  for select to authenticated using (applicant_user_id=(select auth.uid()) or (select public.access_global_manager()));
create policy vendors_member_or_manager_select on public.vendors for select to authenticated using (
  (select public.access_global_manager()) or exists (
    select 1 from public.vendor_memberships m
    where m.vendor_id=vendors.id and m.user_id=(select auth.uid()) and m.state='active'
  )
);
create policy vendor_memberships_self_or_manager_select on public.vendor_memberships
  for select to authenticated using (user_id=(select auth.uid()) or (select public.access_global_manager()));
create policy vendor_application_documents_applicant_or_manager_select on public.vendor_application_documents
  for select to authenticated using (
    (select public.access_global_manager()) or exists (
      select 1 from public.vendor_applications a
      where a.id=vendor_application_documents.application_id and a.applicant_user_id=(select auth.uid())
    )
  );
create policy vendor_application_events_applicant_or_manager_select on public.vendor_application_events
  for select to authenticated using (
    (select public.access_global_manager()) or exists (
      select 1 from public.vendor_applications a
      where a.id=vendor_application_events.application_id and a.applicant_user_id=(select auth.uid())
    )
  );

revoke all on public.vendor_foundation_schema_versions,public.vendor_applications,public.vendors,
  public.vendor_memberships,public.vendor_application_documents,public.vendor_application_events
  from public,anon,authenticated;
grant select on public.vendor_foundation_schema_versions,public.vendor_applications,public.vendors,
  public.vendor_memberships,public.vendor_application_documents,public.vendor_application_events to authenticated;
grant all on public.vendor_foundation_schema_versions,public.vendor_applications,public.vendors,
  public.vendor_memberships,public.vendor_application_documents,public.vendor_application_events to service_role;

create function public.submit_vendor_application(
  p_submission_key uuid,p_legal_name text,p_display_name text,p_country_code text,p_business_description text
) returns uuid language plpgsql volatile security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_email text; v_id uuid; v_version integer;
begin
  if v_user is null or p_submission_key is null then raise exception 'VENDOR_APPLICANT_REQUIRED'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text,731014));
  select u.email into v_email from auth.users u
    where u.id=v_user and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false);
  if v_email is null then raise exception 'VENDOR_CONFIRMED_IDENTITY_REQUIRED'; end if;
  if length(btrim(coalesce(p_legal_name,''))) not between 2 and 160
     or length(btrim(coalesce(p_display_name,''))) not between 2 and 120
     or coalesce(p_country_code,'') !~ '^[A-Z]{2}$'
     or length(btrim(coalesce(p_business_description,''))) not between 20 and 4000 then
    raise exception 'VENDOR_APPLICATION_INPUT_INVALID';
  end if;
  select a.id into v_id from public.vendor_applications a
    where a.applicant_user_id=v_user and a.submission_key=p_submission_key;
  if v_id is not null then return v_id; end if;
  if exists(select 1 from public.vendor_applications a where a.applicant_user_id=v_user
    and a.status in ('under_review','needs_information')) then raise exception 'VENDOR_APPLICATION_ALREADY_OPEN'; end if;
  insert into public.vendor_applications(
    applicant_user_id,submission_key,legal_name,display_name,contact_email,country_code,business_description
  ) values(v_user,p_submission_key,btrim(p_legal_name),btrim(p_display_name),lower(btrim(v_email)),
    p_country_code,btrim(p_business_description)) returning id,version into v_id,v_version;
  insert into public.vendor_application_events(
    application_id,actor_user_id,actor_scope,operation,application_version,details
  ) values(v_id,v_user,'applicant','application_submitted',v_version,'{"status":"under_review"}'::jsonb);
  return v_id;
end $$;

create function public.withdraw_vendor_application(p_application uuid,p_expected_version integer)
returns integer language plpgsql volatile security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_app public.vendor_applications%rowtype; v_version integer;
begin
  if v_user is null then raise exception 'VENDOR_APPLICANT_REQUIRED'; end if;
  if p_expected_version is null or p_expected_version<1 then raise exception 'VENDOR_APPLICATION_VERSION_REQUIRED'; end if;
  select a.* into v_app from public.vendor_applications a
    where a.id=p_application and a.applicant_user_id=v_user for update;
  if not found then raise exception 'VENDOR_APPLICATION_NOT_FOUND'; end if;
  if v_app.version<>p_expected_version then raise exception 'VENDOR_APPLICATION_VERSION_CONFLICT'; end if;
  if v_app.status not in ('under_review','needs_information') then raise exception 'VENDOR_APPLICATION_NOT_OPEN'; end if;
  update public.vendor_applications set status='withdrawn',version=version+1,information_request=null,
    updated_at=clock_timestamp() where id=p_application returning version into v_version;
  insert into public.vendor_application_events(
    application_id,actor_user_id,actor_scope,operation,application_version,details
  ) values(p_application,v_user,'applicant','application_withdrawn',v_version,'{"status":"withdrawn"}'::jsonb);
  return v_version;
end $$;

create function public.request_vendor_application_information(p_application uuid,p_expected_version integer,p_request text)
returns integer language plpgsql volatile security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_app public.vendor_applications%rowtype; v_version integer;
begin
  if v_user is null or not public.access_global_manager() then raise exception 'VENDOR_MANAGER_AAL2_REQUIRED'; end if;
  if p_expected_version is null or p_expected_version<1 then raise exception 'VENDOR_APPLICATION_VERSION_REQUIRED'; end if;
  if length(btrim(coalesce(p_request,''))) not between 10 and 2000 then raise exception 'VENDOR_INFORMATION_REQUEST_INVALID'; end if;
  select a.* into v_app from public.vendor_applications a where a.id=p_application for update;
  if not found then raise exception 'VENDOR_APPLICATION_NOT_FOUND'; end if;
  if v_app.version<>p_expected_version then raise exception 'VENDOR_APPLICATION_VERSION_CONFLICT'; end if;
  if v_app.status<>'under_review' then raise exception 'VENDOR_APPLICATION_NOT_REVIEWABLE'; end if;
  update public.vendor_applications set status='needs_information',version=version+1,
    information_request=btrim(p_request),applicant_response=null,updated_at=clock_timestamp()
    where id=p_application returning version into v_version;
  insert into public.vendor_application_events(
    application_id,actor_user_id,actor_scope,mfa_assurance,operation,application_version,details
  ) values(p_application,v_user,'global_manager','aal2','information_requested',v_version,
    jsonb_build_object('status','needs_information','request_length',length(btrim(p_request))));
  return v_version;
end $$;

create function public.respond_vendor_application(p_application uuid,p_expected_version integer,p_response text)
returns integer language plpgsql volatile security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_app public.vendor_applications%rowtype; v_version integer;
begin
  if v_user is null then raise exception 'VENDOR_APPLICANT_REQUIRED'; end if;
  if p_expected_version is null or p_expected_version<1 then raise exception 'VENDOR_APPLICATION_VERSION_REQUIRED'; end if;
  if length(btrim(coalesce(p_response,''))) not between 5 and 4000 then raise exception 'VENDOR_RESPONSE_INVALID'; end if;
  select a.* into v_app from public.vendor_applications a
    where a.id=p_application and a.applicant_user_id=v_user for update;
  if not found then raise exception 'VENDOR_APPLICATION_NOT_FOUND'; end if;
  if v_app.version<>p_expected_version then raise exception 'VENDOR_APPLICATION_VERSION_CONFLICT'; end if;
  if v_app.status<>'needs_information' then raise exception 'VENDOR_INFORMATION_NOT_REQUESTED'; end if;
  update public.vendor_applications set status='under_review',version=version+1,
    applicant_response=btrim(p_response),information_request=null,updated_at=clock_timestamp()
    where id=p_application returning version into v_version;
  insert into public.vendor_application_events(
    application_id,actor_user_id,actor_scope,operation,application_version,details
  ) values(p_application,v_user,'applicant','information_responded',v_version,
    jsonb_build_object('status','under_review','response_length',length(btrim(p_response))));
  return v_version;
end $$;

create function public.review_vendor_application(p_application uuid,p_expected_version integer,p_decision text,p_reason text)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_app public.vendor_applications%rowtype; v_vendor uuid; v_version integer;
begin
  if v_user is null or not public.access_global_manager() then raise exception 'VENDOR_MANAGER_AAL2_REQUIRED'; end if;
  if p_expected_version is null or p_expected_version<1 then raise exception 'VENDOR_APPLICATION_VERSION_REQUIRED'; end if;
  if p_decision is null or p_decision not in ('approved','rejected')
     or length(btrim(coalesce(p_reason,''))) not between 10 and 2000 then raise exception 'VENDOR_REVIEW_INPUT_INVALID'; end if;
  select a.* into v_app from public.vendor_applications a where a.id=p_application for update;
  if not found then raise exception 'VENDOR_APPLICATION_NOT_FOUND'; end if;
  if v_app.version<>p_expected_version then raise exception 'VENDOR_APPLICATION_VERSION_CONFLICT'; end if;
  if v_app.status<>'under_review' then raise exception 'VENDOR_APPLICATION_NOT_REVIEWABLE'; end if;
  if p_decision='approved' then
    insert into public.vendors(source_application_id,owner_user_id,legal_name,display_name,country_code,created_by)
      values(p_application,v_app.applicant_user_id,v_app.legal_name,v_app.display_name,v_app.country_code,v_user)
      returning id into v_vendor;
    insert into public.vendor_memberships(vendor_id,user_id,membership_role,granted_by)
      values(v_vendor,v_app.applicant_user_id,'owner',v_user);
  end if;
  update public.vendor_applications set status=p_decision,version=version+1,reviewed_by=v_user,
    reviewed_at=clock_timestamp(),decision_reason=btrim(p_reason),information_request=null,updated_at=clock_timestamp()
    where id=p_application returning version into v_version;
  insert into public.vendor_application_events(
    application_id,vendor_id,actor_user_id,actor_scope,mfa_assurance,operation,application_version,details,reason
  ) values(p_application,v_vendor,v_user,'global_manager','aal2',
    case when p_decision='approved' then 'application_approved' else 'application_rejected' end,
    v_version,jsonb_build_object('status',p_decision,'vendor_created',p_decision='approved'),btrim(p_reason));
  return v_vendor;
end $$;

create function public.revoke_vendor_membership(p_vendor uuid,p_user uuid,p_expected_version integer,p_reason text)
returns integer language plpgsql volatile security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_membership public.vendor_memberships%rowtype; v_version integer;
begin
  if v_actor is null or not public.access_global_manager() then raise exception 'VENDOR_MANAGER_AAL2_REQUIRED'; end if;
  if p_expected_version is null or p_expected_version<1 then raise exception 'VENDOR_MEMBERSHIP_VERSION_REQUIRED'; end if;
  if length(btrim(coalesce(p_reason,''))) not between 10 and 1000 then raise exception 'VENDOR_REVOCATION_REASON_INVALID'; end if;
  select m.* into v_membership from public.vendor_memberships m where m.vendor_id=p_vendor and m.user_id=p_user for update;
  if not found then raise exception 'VENDOR_MEMBERSHIP_NOT_FOUND'; end if;
  if v_membership.version<>p_expected_version then raise exception 'VENDOR_MEMBERSHIP_VERSION_CONFLICT'; end if;
  if v_membership.state<>'active' then raise exception 'VENDOR_MEMBERSHIP_NOT_ACTIVE'; end if;
  update public.vendor_memberships set state='revoked',version=version+1,revoked_by=v_actor,
    revoked_at=clock_timestamp(),revocation_reason=btrim(p_reason) where id=v_membership.id returning version into v_version;
  insert into public.vendor_application_events(vendor_id,actor_user_id,actor_scope,mfa_assurance,operation,details,reason)
  values(p_vendor,v_actor,'global_manager','aal2','membership_revoked',
    jsonb_build_object('target_user',p_user,'membership_version',v_version),btrim(p_reason));
  return v_version;
end $$;

create function public.register_vendor_application_document(
  p_application uuid,p_object_name text,p_original_filename text,p_mime_type text,p_size_bytes bigint,p_sha256_hex text
) returns uuid language plpgsql volatile security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); v_document uuid; v_status text;
begin
  if v_user is null then raise exception 'VENDOR_APPLICANT_REQUIRED'; end if;
  if p_object_name is null or p_object_name !~ ('^'||p_application::text||'/[0-9a-f-]{36}/[^/]{1,180}$')
     or p_object_name like '%..%' or p_object_name like '%\\%'
     or length(btrim(coalesce(p_original_filename,''))) not between 1 and 180
     or p_original_filename ~ '[/\\\\]'
     or p_mime_type is null or p_mime_type not in ('application/pdf','image/jpeg','image/png','image/webp')
     or p_size_bytes is null or p_size_bytes not between 1 and 20971520
     or p_sha256_hex is null or p_sha256_hex !~ '^[0-9a-f]{64}$' then
    raise exception 'VENDOR_DOCUMENT_METADATA_INVALID';
  end if;
  select a.status into v_status from public.vendor_applications a
    where a.id=p_application and a.applicant_user_id=v_user for update;
  if not found or v_status not in ('under_review','needs_information') then
    raise exception 'VENDOR_APPLICATION_DOCUMENTS_CLOSED';
  end if;
  if not exists(select 1 from storage.objects o
    where o.bucket_id='vendor-application-documents' and o.name=p_object_name) then
    raise exception 'VENDOR_DOCUMENT_OBJECT_NOT_FOUND';
  end if;
  insert into public.vendor_application_documents(application_id,object_name,original_filename,mime_type,size_bytes,sha256_hex)
  values(p_application,p_object_name,btrim(p_original_filename),p_mime_type,p_size_bytes,p_sha256_hex)
  returning id into v_document;
  insert into public.vendor_application_events(application_id,actor_user_id,actor_scope,operation,details)
  values(p_application,v_user,'applicant','document_registered',
    jsonb_build_object('document_id',v_document,'mime_type',p_mime_type,'size_bytes',p_size_bytes));
  return v_document;
end $$;

revoke all on function public.submit_vendor_application(uuid,text,text,text,text),
  public.withdraw_vendor_application(uuid,integer),
  public.request_vendor_application_information(uuid,integer,text),
  public.respond_vendor_application(uuid,integer,text),
  public.review_vendor_application(uuid,integer,text,text),
  public.revoke_vendor_membership(uuid,uuid,integer,text),
  public.register_vendor_application_document(uuid,text,text,text,bigint,text)
  from public,anon,service_role;
grant execute on function public.submit_vendor_application(uuid,text,text,text,text),
  public.withdraw_vendor_application(uuid,integer),
  public.request_vendor_application_information(uuid,integer,text),
  public.respond_vendor_application(uuid,integer,text),
  public.review_vendor_application(uuid,integer,text,text),
  public.revoke_vendor_membership(uuid,uuid,integer,text),
  public.register_vendor_application_document(uuid,text,text,text,bigint,text) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('vendor-application-documents','vendor-application-documents',false,20971520,
  array['application/pdf','image/jpeg','image/png','image/webp']::text[])
on conflict (id) do nothing;
do $$
begin
  if not exists(select 1 from storage.buckets b where b.id='vendor-application-documents'
    and b.name='vendor-application-documents' and b.public=false and b.file_size_limit=20971520
    and b.allowed_mime_types=array['application/pdf','image/jpeg','image/png','image/webp']::text[]) then
    raise exception 'VENDOR_DOCUMENT_BUCKET_CONFIGURATION_MISMATCH';
  end if;
end $$;
alter table storage.objects enable row level security;
create policy vendor_application_documents_select on storage.objects for select to authenticated using (
  bucket_id='vendor-application-documents' and (
    (select public.access_global_manager()) or exists(select 1 from public.vendor_applications a
      where a.applicant_user_id=(select auth.uid()) and name like a.id::text||'/%')
  )
);
create policy vendor_application_documents_insert on storage.objects for insert to authenticated with check (
  bucket_id='vendor-application-documents' and position('..' in name)=0 and exists(
    select 1 from public.vendor_applications a where a.applicant_user_id=(select auth.uid())
      and a.status in ('under_review','needs_information') and name like a.id::text||'/%'
  )
);
create policy vendor_application_documents_delete_unregistered on storage.objects for delete to authenticated using (
  bucket_id='vendor-application-documents' and exists(
    select 1 from public.vendor_applications a where a.applicant_user_id=(select auth.uid())
      and a.status in ('under_review','needs_information') and name like a.id::text||'/%'
  ) and not exists(
    select 1 from public.vendor_application_documents d where d.object_name=storage.objects.name
  )
);

insert into public.vendor_foundation_schema_versions(version,contract)
values(1,'010_vendor_marketplace_contract');
commit;
