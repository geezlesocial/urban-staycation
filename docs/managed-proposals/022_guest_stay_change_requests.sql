-- PROPOSAL ONLY. Reconcile with the approved managed schema before applying.
-- Do not run against staging, recovery, or production from this repository.
-- Prerequisites: 001_access_contract.sql and 012_hosted_access_helpers.sql.
-- Approval records a decision only. It never edits a reservation, inventory,
-- payment, refund, deposit, or ledger entry.
begin;

do $$
begin
  if to_regclass('public.bookings') is null
     or to_regclass('public.booking_events') is null
     or to_regclass('public.user_roles') is null
     or to_regprocedure('auth.uid()') is null
     or to_regprocedure('public.access_verified_staff_identity()') is null
     or to_regprocedure('public.access_global_manager()') is null
     or to_regprocedure('public.access_property_manager(uuid)') is null then
    raise exception 'GUEST_STAY_REQUEST_PREREQUISITE_MISSING';
  end if;
  if to_regclass('public.guest_stay_requests') is not null
     or to_regclass('public.guest_stay_request_events') is not null
     or to_regprocedure('public.submit_guest_stay_request(uuid,uuid,text,jsonb)') is not null
     or to_regprocedure('public.review_guest_stay_request(uuid,integer,text,text)') is not null then
    raise exception 'GUEST_STAY_REQUEST_OBJECT_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;
end $$;

create table public.guest_stay_requests (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete restrict,
  property_id uuid not null references public.properties(id) on delete restrict,
  requester_user_id uuid not null references auth.users(id) on delete restrict,
  idempotency_key uuid not null,
  request_type text not null check (request_type in (
    'early_check_in','late_check_out','stay_extension','date_change',
    'unit_change','guest_count','additional_services','cancellation_refund'
  )),
  details jsonb not null check (jsonb_typeof(details)='object' and pg_catalog.octet_length(details::text)<=4096),
  applicant_response text check (applicant_response is null or length(btrim(applicant_response)) between 10 and 2000),
  review_message text check (review_message is null or length(btrim(review_message)) between 1 and 2000),
  status text not null default 'submitted' check (status in (
    'submitted','information_requested','approved_pending_reconciliation','declined','withdrawn'
  )),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique (booking_id,requester_user_id,idempotency_key)
);
create unique index guest_stay_requests_one_open_kind
  on public.guest_stay_requests(booking_id,request_type)
  where status in ('submitted','information_requested');
create index guest_stay_requests_review_queue
  on public.guest_stay_requests(property_id,status,created_at,id);
create index guest_stay_requests_booking_history
  on public.guest_stay_requests(booking_id,created_at,id);

create table public.guest_stay_request_events (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.guest_stay_requests(id) on delete restrict,
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  from_status text check (from_status is null or from_status in (
    'submitted','information_requested','approved_pending_reconciliation','declined','withdrawn'
  )),
  to_status text not null check (to_status in (
    'submitted','information_requested','approved_pending_reconciliation','declined','withdrawn'
  )),
  message text check (message is null or length(btrim(message)) between 1 and 2000),
  request_version integer not null check (request_version>0),
  created_at timestamptz not null default pg_catalog.clock_timestamp()
);
create index guest_stay_request_events_history
  on public.guest_stay_request_events(request_id,created_at,id);

alter table public.guest_stay_requests enable row level security;
alter table public.guest_stay_request_events enable row level security;
revoke all on public.guest_stay_requests,public.guest_stay_request_events
  from public,anon,authenticated,service_role;
grant select on public.guest_stay_requests,public.guest_stay_request_events to authenticated;
grant select on public.guest_stay_requests,public.guest_stay_request_events to service_role;
create policy guest_stay_requests_owner_or_scoped_staff_read
  on public.guest_stay_requests for select to authenticated using (
    requester_user_id=(select auth.uid())
    or (select public.access_global_manager())
    or (select public.access_property_manager(property_id))
  );
create policy guest_stay_request_events_owner_or_scoped_staff_read
  on public.guest_stay_request_events for select to authenticated using (
    exists (select 1 from public.guest_stay_requests r
      where r.id=guest_stay_request_events.request_id
        and (r.requester_user_id=(select auth.uid())
          or (select public.access_global_manager())
          or (select public.access_property_manager(r.property_id))))
  );

create function public.guest_stay_request_details_valid(p_kind text,p_details jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare v_date_from date; v_date_to date; v_value jsonb;
begin
  if p_details is null or jsonb_typeof(p_details)<>'object'
     or pg_catalog.octet_length(p_details::text)>4096 then return false; end if;
  if p_kind in ('early_check_in','late_check_out') then
    return p_details ? 'requested_time'
      and p_details->>'requested_time' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      and (select count(*) from jsonb_object_keys(p_details) as keys(key)
        where key not in ('requested_time','note'))=0
      and (not p_details ? 'note' or (jsonb_typeof(p_details->'note')='string'
        and length(p_details->>'note')<=1000));
  elsif p_kind in ('stay_extension','date_change') then
    if not (p_details ? 'arrival' and p_details ? 'departure')
       or p_details->>'arrival' !~ '^\d{4}-\d{2}-\d{2}$'
       or p_details->>'departure' !~ '^\d{4}-\d{2}-\d{2}$'
       or (select count(*) from jsonb_object_keys(p_details) as keys(key)
         where key not in ('arrival','departure','note'))>0 then return false; end if;
    begin
      v_date_from:=(p_details->>'arrival')::date;
      v_date_to:=(p_details->>'departure')::date;
    exception when others then return false;
    end;
    return v_date_to>v_date_from
      and (not p_details ? 'note' or (jsonb_typeof(p_details->'note')='string'
        and length(p_details->>'note')<=1000));
  elsif p_kind='unit_change' or p_kind='additional_services' then
    v_value:=p_details->case when p_kind='unit_change' then 'unit_ids' else 'service_ids' end;
    if jsonb_typeof(v_value) is distinct from 'array' then return false; end if;
    if jsonb_array_length(v_value) not between 1 and 10 then return false; end if;
    return not exists (select 1 from jsonb_array_elements(v_value) e
        where jsonb_typeof(e)<>'string' or e#>>'{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
      and (select count(*) from jsonb_array_elements(v_value))=(
        select count(distinct e#>>'{}') from jsonb_array_elements(v_value) e)
      and (select count(*) from jsonb_object_keys(p_details) as keys(key)
        where key not in (case when p_kind='unit_change' then 'unit_ids' else 'service_ids' end,'note'))=0
      and (not p_details ? 'note' or (jsonb_typeof(p_details->'note')='string'
        and length(p_details->>'note')<=1000));
  elsif p_kind='guest_count' then
    return case when jsonb_typeof(p_details->'adults')='number'
        and p_details->>'adults' ~ '^[1-9][0-9]?$'
      then (p_details->>'adults')::integer between 1 and 20 else false end
      and case when jsonb_typeof(p_details->'children')='number'
        and p_details->>'children' ~ '^(0|[1-9][0-9]?)$'
      then (p_details->>'children')::integer between 0 and 20 else false end
      and case when jsonb_typeof(p_details->'infants')='number'
        and p_details->>'infants' ~ '^(0|[1-9][0-9]?)$'
      then (p_details->>'infants')::integer between 0 and 20 else false end
      and (select count(*) from jsonb_object_keys(p_details) as keys(key)
        where key not in ('adults','children','infants','note'))=0
      and (not p_details ? 'note' or (jsonb_typeof(p_details->'note')='string'
        and length(p_details->>'note')<=1000));
  elsif p_kind='cancellation_refund' then
    return jsonb_typeof(p_details->'reason')='string'
      and length(btrim(p_details->>'reason')) between 10 and 1000
      and (select count(*) from jsonb_object_keys(p_details) as keys(key) where key<>'reason')=0;
  end if;
  return false;
end $$;

create function public.submit_guest_stay_request(
  p_booking uuid,p_idempotency_key uuid,p_request_type text,p_details jsonb
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_booking public.bookings%rowtype; v_existing public.guest_stay_requests%rowtype;
  v_id uuid; v_user uuid:=auth.uid();
begin
  if v_user is null or p_booking is null or p_idempotency_key is null
     or not public.guest_stay_request_details_valid(p_request_type,p_details) then
    raise exception 'GUEST_STAY_REQUEST_INPUT_INVALID';
  end if;
  if not exists (select 1 from auth.users u where u.id=v_user
    and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
    and (u.banned_until is null or u.banned_until<=pg_catalog.statement_timestamp())) then
    raise exception 'GUEST_STAY_REQUEST_VERIFIED_IDENTITY_REQUIRED';
  end if;
  select * into v_booking from public.bookings b where b.id=p_booking for update;
  if not found or v_booking.user_id is distinct from v_user then
    raise exception 'GUEST_STAY_REQUEST_FORBIDDEN';
  end if;
  if v_booking.status not in ('confirmed','checked_in') or exists (
    select 1 from public.booking_events e where e.booking_id=p_booking
      and e.to_status in ('completed','no_show')
  ) then raise exception 'GUEST_STAY_REQUEST_STAY_NOT_OPEN'; end if;
  select * into v_existing from public.guest_stay_requests r
    where r.booking_id=p_booking and r.requester_user_id=v_user
      and r.idempotency_key=p_idempotency_key;
  if found then
    if v_existing.request_type<>p_request_type or v_existing.details is distinct from p_details then
      raise exception 'GUEST_STAY_REQUEST_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.id;
  end if;
  insert into public.guest_stay_requests(booking_id,property_id,requester_user_id,
    idempotency_key,request_type,details)
  values(p_booking,v_booking.property_id,v_user,p_idempotency_key,p_request_type,p_details)
  returning id into v_id;
  insert into public.guest_stay_request_events(request_id,actor_user_id,from_status,to_status,request_version)
    values(v_id,v_user,null,'submitted',1);
  return v_id;
exception when unique_violation then
  raise exception 'GUEST_STAY_REQUEST_ALREADY_OPEN_OR_DUPLICATE';
end $$;

create function public.review_guest_stay_request(
  p_request uuid,p_expected_version integer,p_decision text,p_message text default null
) returns integer language plpgsql security definer set search_path='' as $$
declare v_request public.guest_stay_requests%rowtype; v_booking public.bookings%rowtype;
  v_booking_id uuid; v_actor uuid:=auth.uid(); v_next text;
begin
  if v_actor is null or p_expected_version is null or p_expected_version<1
     or p_decision is null
     or p_decision not in ('request_information','approve_pending_reconciliation','decline')
     or (p_message is not null and length(btrim(p_message))>2000) then
    raise exception 'GUEST_STAY_REVIEW_INPUT_INVALID';
  end if;
  if not public.access_verified_staff_identity() then raise exception 'GUEST_STAY_REVIEW_MFA_REQUIRED'; end if;
  select booking_id into v_booking_id from public.guest_stay_requests where id=p_request;
  if not found then raise exception 'GUEST_STAY_REQUEST_NOT_FOUND'; end if;
  select * into v_booking from public.bookings where id=v_booking_id for update;
  if not found or v_booking.status not in ('confirmed','checked_in') then
    raise exception 'GUEST_STAY_REQUEST_STAY_NOT_OPEN';
  end if;
  select * into v_request from public.guest_stay_requests where id=p_request for update;
  if not found then raise exception 'GUEST_STAY_REQUEST_NOT_FOUND'; end if;
  perform r.id from public.user_roles r where r.user_id=v_actor and (
    (r.property_id is null and r.role in ('owner','admin'))
    or (r.property_id=v_request.property_id and r.role in ('admin','staff'))
  ) order by r.id for share;
  if not found then
    raise exception 'GUEST_STAY_REVIEW_FORBIDDEN';
  end if;
  if v_request.version<>p_expected_version then raise exception 'GUEST_STAY_REQUEST_VERSION_CONFLICT'; end if;
  if v_request.status not in ('submitted','information_requested') then
    raise exception 'GUEST_STAY_REQUEST_NOT_REVIEWABLE';
  end if;
  if p_decision in ('request_information','decline')
     and length(btrim(coalesce(p_message,''))) not between 10 and 2000 then
    raise exception 'GUEST_STAY_REVIEW_MESSAGE_REQUIRED';
  end if;
  v_next:=case p_decision when 'request_information' then 'information_requested'
    when 'approve_pending_reconciliation' then 'approved_pending_reconciliation' else 'declined' end;
  update public.guest_stay_requests set status=v_next,review_message=nullif(btrim(p_message),''),
    version=version+1,updated_at=pg_catalog.clock_timestamp()
    where id=v_request.id;
  insert into public.guest_stay_request_events(request_id,actor_user_id,from_status,to_status,message,request_version)
    values(v_request.id,v_actor,v_request.status,v_next,nullif(btrim(p_message),''),v_request.version+1);
  return v_request.version+1;
end $$;

create function public.respond_guest_stay_request(
  p_request uuid,p_expected_version integer,p_response text
) returns integer language plpgsql security definer set search_path='' as $$
declare v_request public.guest_stay_requests%rowtype; v_actor uuid:=auth.uid();
begin
  if v_actor is null or p_expected_version is null or p_expected_version<1
     or length(btrim(coalesce(p_response,''))) not between 10 and 2000 then
    raise exception 'GUEST_STAY_RESPONSE_INPUT_INVALID';
  end if;
  select * into v_request from public.guest_stay_requests where id=p_request for update;
  if not found or v_request.requester_user_id is distinct from v_actor then
    raise exception 'GUEST_STAY_RESPONSE_FORBIDDEN';
  end if;
  if v_request.version<>p_expected_version then raise exception 'GUEST_STAY_REQUEST_VERSION_CONFLICT'; end if;
  if v_request.status<>'information_requested' then raise exception 'GUEST_STAY_RESPONSE_NOT_REQUESTED'; end if;
  update public.guest_stay_requests set status='submitted',applicant_response=btrim(p_response),
    version=version+1,updated_at=pg_catalog.clock_timestamp() where id=v_request.id;
  insert into public.guest_stay_request_events(request_id,actor_user_id,from_status,to_status,message,request_version)
    values(v_request.id,v_actor,'information_requested','submitted',btrim(p_response),v_request.version+1);
  return v_request.version+1;
end $$;

create function public.withdraw_guest_stay_request(p_request uuid,p_expected_version integer)
returns integer language plpgsql security definer set search_path='' as $$
declare v_request public.guest_stay_requests%rowtype; v_actor uuid:=auth.uid();
begin
  if v_actor is null or p_expected_version is null or p_expected_version<1 then
    raise exception 'GUEST_STAY_WITHDRAW_INPUT_INVALID';
  end if;
  select * into v_request from public.guest_stay_requests where id=p_request for update;
  if not found or v_request.requester_user_id is distinct from v_actor then
    raise exception 'GUEST_STAY_WITHDRAW_FORBIDDEN';
  end if;
  if v_request.version<>p_expected_version then raise exception 'GUEST_STAY_REQUEST_VERSION_CONFLICT'; end if;
  if v_request.status not in ('submitted','information_requested') then
    raise exception 'GUEST_STAY_REQUEST_NOT_WITHDRAWABLE';
  end if;
  update public.guest_stay_requests set status='withdrawn',version=version+1,
    updated_at=pg_catalog.clock_timestamp() where id=v_request.id;
  insert into public.guest_stay_request_events(request_id,actor_user_id,from_status,to_status,request_version)
    values(v_request.id,v_actor,v_request.status,'withdrawn',v_request.version+1);
  return v_request.version+1;
end $$;

revoke all on function public.guest_stay_request_details_valid(text,jsonb) from public,anon,authenticated;
revoke all on function public.submit_guest_stay_request(uuid,uuid,text,jsonb),
  public.review_guest_stay_request(uuid,integer,text,text),
  public.respond_guest_stay_request(uuid,integer,text),
  public.withdraw_guest_stay_request(uuid,integer) from public,anon;
grant execute on function public.submit_guest_stay_request(uuid,uuid,text,jsonb),
  public.review_guest_stay_request(uuid,integer,text,text),
  public.respond_guest_stay_request(uuid,integer,text),
  public.withdraw_guest_stay_request(uuid,integer) to authenticated;

commit;
