-- PROPOSAL ONLY. Apply after proposals 025 and 027 through the managed-schema
-- workflow. This extends the existing task and inventory contracts; it does
-- not replace them. Guest APIs return only a booking-scoped readiness summary
-- and the authenticated guest's own service requests.
begin;

do $$
begin
  if to_regclass('public.unit_operational_status') is null
     or to_regclass('public.unit_operational_tasks') is null
     or to_regclass('public.unit_operational_task_events') is null
     or to_regclass('public.bookings') is null
     or to_regclass('public.booking_units') is null
     or to_regclass('public.units') is null
     or to_regclass('public.unit_allocations') is null
     or to_regclass('public.user_roles') is null
     or to_regclass('auth.users') is null
     or to_regclass('auth.mfa_factors') is null
     or to_regprocedure('public.perform_staff_booking_operation(uuid,text,uuid,boolean)') is null
     or to_regprocedure('public.transition_unit_operational_task(uuid,text,uuid,integer,uuid,text)') is null then
    raise exception 'UNIT_LIFECYCLE_BASELINE_MISSING';
  end if;
  if to_regclass('public.unit_operational_status_events') is not null
     or to_regclass('public.unit_service_requests') is not null
     or to_regprocedure('public.override_unit_operational_state(uuid,text,integer,uuid,text)') is not null
     or to_regprocedure('public.read_my_booking_unit_readiness(uuid)') is not null
     or to_regprocedure('public.submit_my_unit_service_request(uuid,uuid,text,text,uuid)') is not null
     or to_regprocedure('public.transition_unit_service_request(uuid,text,integer,uuid,text)') is not null then
    raise exception 'UNIT_LIFECYCLE_OBJECT_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;
end $$;

alter table public.unit_operational_status
  drop constraint unit_operational_status_state_check;
update public.unit_operational_status s
set state=case
  when exists (
    select 1 from public.booking_units bu
    join public.bookings b on b.id=bu.booking_id
    where bu.unit_id=s.unit_id and b.status='checked_in'
  ) then 'occupied'
  when s.state='turnover' then 'dirty'
  when s.state='maintenance' then 'out_of_service'
  else s.state
end;
alter table public.unit_operational_status
  add constraint unit_operational_status_state_check
  check (state in ('clean','dirty','inspection_pending','ready','occupied','out_of_service'));

create table public.unit_operational_status_events (
  id bigint generated always as identity primary key,
  operation_key uuid not null unique,
  unit_id uuid not null references public.units(id) on delete restrict,
  actor_user_id uuid references auth.users(id) on delete set null,
  source text not null check (source in ('task','booking','manual_override','system')),
  from_state text not null check (from_state in ('clean','dirty','inspection_pending','ready','occupied','out_of_service')),
  to_state text not null check (to_state in ('clean','dirty','inspection_pending','ready','occupied','out_of_service')),
  reason text not null check (length(btrim(reason)) between 1 and 500),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  check (from_state<>to_state)
);
create index unit_operational_status_events_history_idx
  on public.unit_operational_status_events(unit_id,created_at desc,id);
alter table public.unit_operational_status_events enable row level security;
revoke all on public.unit_operational_status_events from public,anon,authenticated;
grant select on public.unit_operational_status_events to authenticated;
create policy unit_operational_status_events_property_read
  on public.unit_operational_status_events for select to authenticated using (
    exists (
      select 1 from public.units u
      join public.user_roles r on r.user_id=(select auth.uid())
      where u.id=unit_operational_status_events.unit_id and (
        (r.property_id is null and r.role in ('owner','admin'))
        or (r.property_id=u.property_id and r.role in ('admin','staff','housekeeping'))
      )
    )
  );

create function public.normalize_unit_operational_state()
returns trigger language plpgsql set search_path='' as $$
begin
  -- Proposal 025 RPCs use these legacy values. Normalize before constraints;
  -- only the expanded vocabulary is persisted.
  if new.state='turnover' then new.state:='dirty'; end if;
  if new.state='maintenance' then new.state:='out_of_service'; end if;
  return new;
end $$;
create trigger unit_operational_state_normalize
  before insert or update of state on public.unit_operational_status
  for each row execute function public.normalize_unit_operational_state();

create function public.guard_unit_ready_state()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_timezone text;
  v_today date;
begin
  if new.state<>'ready' or old.state='ready' then return new; end if;
  select p.timezone into v_timezone from public.units u
    join public.properties p on p.id=u.property_id where u.id=new.unit_id;
  if v_timezone is null or not exists(
    select 1 from pg_catalog.pg_timezone_names z where z.name=v_timezone
  ) then raise exception 'UNIT_OPERATION_TIMEZONE_INVALID'; end if;
  v_today:=(pg_catalog.clock_timestamp() at time zone v_timezone)::date;
  if exists(select 1 from public.booking_units bu join public.bookings b on b.id=bu.booking_id
    where bu.unit_id=new.unit_id and b.status='checked_in')
    then raise exception 'UNIT_OPERATION_ACTIVE_STAY_BLOCKS_READY'; end if;
  if exists(select 1 from public.unit_allocations a where a.unit_id=new.unit_id
    and a.kind='block' and a.status='active' and a.stay @> v_today)
    then raise exception 'UNIT_OPERATION_ACTIVE_BLOCKS_READY'; end if;
  if exists(select 1 from public.unit_operational_tasks t where t.unit_id=new.unit_id
    and t.status<>'completed')
    then raise exception 'UNIT_OPERATION_OPEN_TASK_BLOCKS_READY'; end if;
  return new;
end $$;
create trigger unit_operational_state_ready_guard
  before update of state on public.unit_operational_status
  for each row execute function public.guard_unit_ready_state();

create function public.record_unit_operational_state_change()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_key uuid;
  v_actor uuid;
  v_source text;
  v_reason text;
begin
  if new.state is not distinct from old.state then return new; end if;
  v_key:=nullif(pg_catalog.current_setting('app.unit_operation_key',true),'')::uuid;
  if v_key is null then v_key:=gen_random_uuid(); end if;
  v_actor:=new.updated_by;
  if v_actor is null then
    v_actor:=nullif(pg_catalog.current_setting('app.actor_id',true),'')::uuid;
  end if;
  v_source:=coalesce(nullif(pg_catalog.current_setting('app.unit_operation_source',true),''),'system');
  if v_source not in ('task','booking','manual_override','system') then v_source:='system'; end if;
  v_reason:=coalesce(nullif(pg_catalog.current_setting('app.unit_operation_reason',true),''),
    'Operational state synchronized by ' || v_source || '.');
  insert into public.unit_operational_status_events(
    operation_key,unit_id,actor_user_id,source,from_state,to_state,reason
  ) values(v_key,new.unit_id,v_actor,v_source,old.state,new.state,left(v_reason,500));
  return new;
end $$;
create trigger unit_operational_state_history_capture
  after update of state on public.unit_operational_status
  for each row execute function public.record_unit_operational_state_change();

-- Serialize check-in against a concurrent task completion or manual override.
create or replace function public.enforce_unit_readiness_for_checkin()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_timezone text;
  v_local_today date;
begin
  if new.status<>'checked_in' or old.status='checked_in' then return new; end if;
  select p.timezone into v_timezone from public.properties p where p.id=new.property_id;
  if v_timezone is null or not exists(
    select 1 from pg_catalog.pg_timezone_names z where z.name=v_timezone
  ) then raise exception 'UNIT_OPERATION_PROPERTY_TIMEZONE_INVALID'; end if;
  v_local_today:=(pg_catalog.clock_timestamp() at time zone v_timezone)::date;
  perform s.unit_id from public.booking_units bu
    join public.unit_operational_status s on s.unit_id=bu.unit_id
    where bu.booking_id=new.id order by s.unit_id for update of s;
  if exists(select 1 from public.booking_units bu
      left join public.unit_operational_status s on s.unit_id=bu.unit_id
      where bu.booking_id=new.id and (s.state is distinct from 'ready'
        or exists(select 1 from public.unit_allocations a where a.unit_id=bu.unit_id
          and a.kind='block' and a.status='active' and a.stay @> v_local_today))) then
    raise exception 'UNIT_OPERATION_UNIT_NOT_READY';
  end if;
  return new;
end $$;

create function public.sync_booking_unit_operational_state()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_state text;
  v_actor uuid;
  v_unit uuid;
begin
  if new.status is not distinct from old.status
     or new.status not in ('checked_in','checked_out') then return new; end if;
  v_state:=case when new.status='checked_in' then 'occupied' else 'dirty' end;
  v_actor:=nullif(pg_catalog.current_setting('app.actor_id',true),'')::uuid;
  perform pg_catalog.set_config('app.unit_operation_source','booking',true);
  perform pg_catalog.set_config('app.unit_operation_reason',
    case when new.status='checked_in' then 'Reservation check-in confirmed.'
      else 'Reservation check-out confirmed; turnover is required.' end,true);
  for v_unit in select bu.unit_id from public.booking_units bu
    where bu.booking_id=new.id order by bu.unit_id
  loop
    update public.unit_operational_status
    set state=case when v_state='dirty' and state='out_of_service'
        then 'out_of_service' else v_state end,
        updated_by=v_actor,updated_at=pg_catalog.clock_timestamp(),version=version+1
    where unit_id=v_unit and state is distinct from
      case when v_state='dirty' and state='out_of_service'
        then 'out_of_service' else v_state end;
  end loop;
  perform pg_catalog.set_config('app.unit_operation_source','',true);
  perform pg_catalog.set_config('app.unit_operation_reason','',true);
  return new;
end $$;
create trigger booking_unit_operational_state_sync
  after update of status on public.bookings
  for each row execute function public.sync_booking_unit_operational_state();

create function public.sync_unit_state_from_task_event()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_task public.unit_operational_tasks%rowtype;
  v_target text;
  v_timezone text;
  v_today date;
  v_after text;
begin
  select t.* into v_task from public.unit_operational_tasks t where t.id=new.task_id;
  if not found then raise exception 'UNIT_OPERATION_TASK_NOT_FOUND'; end if;
  v_target:=case
    when new.action='work_completed' and v_task.task_type='housekeeping' then 'inspection_pending'
    when new.action='inspection_fail' and v_task.task_type='housekeeping' then 'dirty'
    when new.action='start' and v_task.task_type='maintenance' then 'out_of_service'
    else null
  end;
  if v_target is not null then
    select p.timezone into v_timezone from public.units u
      join public.properties p on p.id=u.property_id where u.id=v_task.unit_id;
    v_today:=(pg_catalog.clock_timestamp() at time zone v_timezone)::date;
    if v_target<>'out_of_service' or exists(
      select 1 from public.unit_allocations a where a.id=v_task.blocked_allocation_id
        and a.status='active' and a.stay @> v_today
    ) then
      perform pg_catalog.set_config('app.unit_operation_source','task',true);
      perform pg_catalog.set_config('app.unit_operation_reason',
        'Operational task transition: ' || new.action || '.',true);
      update public.unit_operational_status
      set state=v_target,updated_by=new.actor_user_id,updated_at=pg_catalog.clock_timestamp(),
          version=version+1
      where unit_id=v_task.unit_id and state is distinct from v_target;
      perform pg_catalog.set_config('app.unit_operation_source','',true);
      perform pg_catalog.set_config('app.unit_operation_reason','',true);
    end if;
  end if;
  v_after:=case
    when v_target is not null then v_target
    when new.unit_state_after='turnover' then 'dirty'
    when new.unit_state_after='maintenance' then 'out_of_service'
    else new.unit_state_after end;
  update public.unit_operational_task_events
  set unit_state_before=case unit_state_before
        when 'turnover' then 'dirty' when 'maintenance' then 'out_of_service'
        else unit_state_before end,
      unit_state_after=v_after
  where id=new.id;
  return new;
end $$;
create trigger unit_operational_task_state_sync
  after insert on public.unit_operational_task_events
  for each row execute function public.sync_unit_state_from_task_event();

create function public.override_unit_operational_state(
  p_unit uuid,p_state text,p_expected_version integer,p_operation_key uuid,p_reason text
) returns text language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_property uuid;
  v_status public.unit_operational_status%rowtype;
  v_existing public.unit_operational_status_events%rowtype;
  v_timezone text;
  v_today date;
begin
  if v_actor is null or p_unit is null or p_operation_key is null
     or p_expected_version is null or p_state is null
     or p_state not in ('clean','dirty','ready','out_of_service')
     or nullif(btrim(coalesce(p_reason,'')),'') is null or length(p_reason)>500 then
    raise exception 'UNIT_OPERATION_OVERRIDE_INPUT_INVALID';
  end if;
  if (auth.jwt()->>'aal') is distinct from 'aal2'
     or not exists(select 1 from auth.mfa_factors f where f.user_id=v_actor
       and f.factor_type='totp' and f.status='verified')
     or not exists(select 1 from auth.users u where u.id=v_actor
       and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
       and (u.banned_until is null or u.banned_until<=pg_catalog.statement_timestamp())) then
    raise exception 'UNIT_OPERATIONS_MFA_ACTIVE_IDENTITY_REQUIRED';
  end if;
  select u.property_id,p.timezone into v_property,v_timezone
  from public.units u join public.properties p on p.id=u.property_id
  where u.id=p_unit for update of u;
  if not found then raise exception 'UNIT_OPERATIONS_UNIT_NOT_FOUND'; end if;
  if not exists(select 1 from public.user_roles r where r.user_id=v_actor and (
      (r.property_id is null and r.role in ('owner','admin'))
      or (r.property_id=v_property and r.role in ('owner','admin'))
    )) then raise exception 'UNIT_OPERATIONS_OVERRIDE_FORBIDDEN'; end if;
  select * into v_status from public.unit_operational_status where unit_id=p_unit for update;
  select * into v_existing from public.unit_operational_status_events where operation_key=p_operation_key;
  if found then
    if v_existing.unit_id<>p_unit or v_existing.actor_user_id is distinct from v_actor
       or v_existing.to_state<>p_state or v_existing.reason<>btrim(p_reason) then
      raise exception 'UNIT_OPERATION_OVERRIDE_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.to_state;
  end if;
  if v_status.version<>p_expected_version then raise exception 'UNIT_OPERATION_OVERRIDE_VERSION_CONFLICT'; end if;
  if v_timezone is null or not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=v_timezone) then
    raise exception 'UNIT_OPERATION_TIMEZONE_INVALID';
  end if;
  v_today:=(pg_catalog.clock_timestamp() at time zone v_timezone)::date;
  if p_state='ready' and (
      exists(select 1 from public.unit_operational_tasks t
        where t.unit_id=p_unit and t.status<>'completed'
          and (t.task_type='housekeeping' or exists(
            select 1 from public.unit_allocations a where a.id=t.blocked_allocation_id
              and a.status='active' and a.stay @> v_today)))
      or exists(select 1 from public.unit_allocations a
        where a.unit_id=p_unit and a.kind='block' and a.status='active' and a.stay @> v_today)
      or exists(select 1 from public.booking_units bu join public.bookings b on b.id=bu.booking_id
        where bu.unit_id=p_unit and b.status='checked_in')
    ) then raise exception 'UNIT_OPERATION_OVERRIDE_READY_UNSAFE'; end if;
  if p_state='out_of_service' and not exists(
      select 1 from public.unit_operational_tasks t
      join public.unit_allocations a on a.id=t.blocked_allocation_id
      where t.unit_id=p_unit and t.task_type='maintenance' and t.status<>'completed'
        and a.status='active' and a.stay @> v_today
    ) then raise exception 'UNIT_OPERATION_OVERRIDE_REQUIRES_ACTIVE_MAINTENANCE_BLOCK'; end if;
  if exists(select 1 from public.booking_units bu join public.bookings b on b.id=bu.booking_id
      where bu.unit_id=p_unit and b.status='checked_in') then
    raise exception 'UNIT_OPERATION_OVERRIDE_ACTIVE_STAY'; end if;
  if v_status.state=p_state then return p_state; end if;
  perform pg_catalog.set_config('app.unit_operation_key',p_operation_key::text,true);
  perform pg_catalog.set_config('app.unit_operation_source','manual_override',true);
  perform pg_catalog.set_config('app.unit_operation_reason',btrim(p_reason),true);
  update public.unit_operational_status
  set state=p_state,version=version+1,updated_by=v_actor,updated_at=pg_catalog.clock_timestamp()
  where unit_id=p_unit;
  perform pg_catalog.set_config('app.unit_operation_key','',true);
  perform pg_catalog.set_config('app.unit_operation_source','',true);
  perform pg_catalog.set_config('app.unit_operation_reason','',true);
  return p_state;
end $$;

create function public.read_my_booking_unit_readiness(p_booking uuid)
returns table(readiness text,updated_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_status text;
begin
  if v_actor is null or p_booking is null then raise exception 'BOOKING_NOT_FOUND'; end if;
  select b.status into v_status from public.bookings b
    where b.id=p_booking and b.user_id=v_actor;
  if not found then raise exception 'BOOKING_NOT_FOUND'; end if;
  return query
    select case
      when v_status='checked_in' then 'occupied'
      when v_status in ('checked_out','completed') then 'post_stay'
      when count(bu.unit_id)=0 then 'unavailable'
      when bool_and(s.state='ready') then 'ready'
      else 'preparing'
    end,
    max(s.updated_at)
    from public.booking_units bu
    left join public.unit_operational_status s on s.unit_id=bu.unit_id
    where bu.booking_id=p_booking;
end $$;

create table public.unit_service_requests (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete restrict,
  unit_id uuid not null references public.units(id) on delete restrict,
  requester_id uuid not null references auth.users(id) on delete restrict,
  request_type text not null check (request_type in ('maintenance','housekeeping','amenity','other')),
  description text not null check (length(btrim(description)) between 1 and 1200),
  status text not null default 'open' check (status in ('open','acknowledged','in_progress','resolved','closed')),
  idempotency_key uuid not null unique,
  request_fingerprint text not null check (length(request_fingerprint)=32),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp()
);
create index unit_service_requests_property_queue_idx
  on public.unit_service_requests(status,created_at desc,id);
create table public.unit_service_request_events (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.unit_service_requests(id) on delete restrict,
  operation_key uuid not null unique,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  from_status text,
  to_status text not null check (to_status in ('open','acknowledged','in_progress','resolved','closed')),
  note text,
  request_version integer not null check (request_version>0),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  check (note is null or length(note)<=500)
);
create index unit_service_request_events_history_idx
  on public.unit_service_request_events(request_id,created_at,id);
alter table public.unit_service_requests enable row level security;
alter table public.unit_service_request_events enable row level security;
revoke all on public.unit_service_requests,public.unit_service_request_events from public,anon,authenticated;
grant select on public.unit_service_requests,public.unit_service_request_events to authenticated;
create policy unit_service_requests_reporter_or_property_read
  on public.unit_service_requests for select to authenticated using (
    requester_id=(select auth.uid()) or exists(
      select 1 from public.units u join public.user_roles r on r.user_id=(select auth.uid())
      where u.id=unit_service_requests.unit_id and (
        (r.property_id is null and r.role in ('owner','admin'))
        or (r.property_id=u.property_id and r.role in ('admin','staff','housekeeping'))
      )
    )
  );
create policy unit_service_request_events_reporter_or_property_read
  on public.unit_service_request_events for select to authenticated using (
    exists(select 1 from public.unit_service_requests q
      where q.id=unit_service_request_events.request_id and q.requester_id=(select auth.uid()))
    or exists(
      select 1 from public.unit_service_requests q
      join public.units u on u.id=q.unit_id
      join public.user_roles r on r.user_id=(select auth.uid())
      where q.id=unit_service_request_events.request_id and (
        (r.property_id is null and r.role in ('owner','admin'))
        or (r.property_id=u.property_id and r.role in ('admin','staff','housekeeping'))
      )
    )
  );

create function public.submit_my_unit_service_request(
  p_booking uuid,p_unit uuid,p_type text,p_description text,p_idempotency_key uuid
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_fingerprint text;
  v_existing public.unit_service_requests%rowtype;
  v_id uuid;
begin
  if v_actor is null or p_booking is null or p_unit is null or p_idempotency_key is null
     or p_type is null or p_type not in ('maintenance','housekeeping','amenity','other')
     or nullif(btrim(coalesce(p_description,'')),'') is null or length(p_description)>1200 then
    raise exception 'UNIT_SERVICE_REQUEST_INPUT_INVALID';
  end if;
  if not exists(select 1 from auth.users u where u.id=v_actor
      and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until<=pg_catalog.statement_timestamp())) then
    raise exception 'UNIT_SERVICE_REQUEST_ACTIVE_IDENTITY_REQUIRED';
  end if;
  if not exists(select 1 from public.bookings b join public.booking_units bu on bu.booking_id=b.id
      where b.id=p_booking and b.user_id=v_actor and b.status in ('confirmed','checked_in')
        and bu.unit_id=p_unit) then
    raise exception 'UNIT_SERVICE_REQUEST_BOOKING_FORBIDDEN';
  end if;
  v_fingerprint:=pg_catalog.md5(p_booking::text || '|' || p_unit::text || '|' || p_type || '|' || btrim(p_description));
  insert into public.unit_service_requests(
    booking_id,unit_id,requester_id,request_type,description,idempotency_key,request_fingerprint
  ) values(p_booking,p_unit,v_actor,p_type,btrim(p_description),p_idempotency_key,v_fingerprint)
  on conflict(idempotency_key) do nothing returning id into v_id;
  if v_id is null then
    select * into v_existing from public.unit_service_requests where idempotency_key=p_idempotency_key;
    if not found or v_existing.requester_id<>v_actor or v_existing.request_fingerprint<>v_fingerprint then
      raise exception 'UNIT_SERVICE_REQUEST_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.id;
  end if;
  insert into public.unit_service_request_events(
    request_id,operation_key,actor_user_id,action,from_status,to_status,note,request_version
  ) values(v_id,p_idempotency_key,v_actor,'submitted',null,'open',null,1);
  return v_id;
end $$;

create function public.transition_unit_service_request(
  p_request uuid,p_action text,p_expected_version integer,p_operation_key uuid,p_note text
) returns text language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_request public.unit_service_requests%rowtype;
  v_property uuid;
  v_existing public.unit_service_request_events%rowtype;
  v_target text;
  v_from text;
begin
  if v_actor is null or p_request is null or p_expected_version is null or p_operation_key is null
     or p_action is null or p_action not in ('acknowledge','start','resolve','close','reopen')
     or (p_note is not null and length(p_note)>500) then
    raise exception 'UNIT_SERVICE_REQUEST_INPUT_INVALID';
  end if;
  if (auth.jwt()->>'aal') is distinct from 'aal2'
     or not exists(select 1 from auth.mfa_factors f where f.user_id=v_actor
       and f.factor_type='totp' and f.status='verified')
     or not exists(select 1 from auth.users u where u.id=v_actor
       and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
       and (u.banned_until is null or u.banned_until<=pg_catalog.statement_timestamp())) then
    raise exception 'UNIT_OPERATIONS_MFA_ACTIVE_IDENTITY_REQUIRED';
  end if;
  select q.* into v_request from public.unit_service_requests q
    where q.id=p_request for update;
  if not found then raise exception 'UNIT_SERVICE_REQUEST_NOT_FOUND'; end if;
  select u.property_id into v_property from public.units u where u.id=v_request.unit_id;
  if not exists(select 1 from public.user_roles r where r.user_id=v_actor and (
      (r.property_id is null and r.role in ('owner','admin'))
      or (r.property_id=v_property and r.role in ('owner','admin','staff'))
    )) then raise exception 'UNIT_SERVICE_REQUEST_FORBIDDEN'; end if;
  select * into v_existing from public.unit_service_request_events e
    where e.operation_key=p_operation_key;
  if found then
    if v_existing.request_id<>p_request or v_existing.actor_user_id is distinct from v_actor
       or v_existing.action<>p_action
       or v_existing.note is distinct from nullif(btrim(coalesce(p_note,'')), '') then
      raise exception 'UNIT_SERVICE_REQUEST_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.to_status;
  end if;
  if v_request.version<>p_expected_version then raise exception 'UNIT_SERVICE_REQUEST_VERSION_CONFLICT'; end if;
  v_from:=v_request.status;
  v_target:=case
    when p_action='acknowledge' and v_from='open' then 'acknowledged'
    when p_action='start' and v_from in ('open','acknowledged') then 'in_progress'
    when p_action='resolve' and v_from='in_progress' then 'resolved'
    when p_action='close' and v_from='resolved' then 'closed'
    when p_action='reopen' and v_from in ('resolved','closed') then 'in_progress'
    else null end;
  if v_target is null then raise exception 'UNIT_SERVICE_REQUEST_TRANSITION_INVALID'; end if;
  if p_action in ('resolve','reopen') and nullif(btrim(coalesce(p_note,'')),'') is null then
    raise exception 'UNIT_SERVICE_REQUEST_NOTE_REQUIRED';
  end if;
  update public.unit_service_requests set status=v_target,version=version+1,
    updated_at=pg_catalog.clock_timestamp() where id=p_request returning * into v_request;
  insert into public.unit_service_request_events(
    request_id,operation_key,actor_user_id,action,from_status,to_status,note,request_version
  ) values(p_request,p_operation_key,v_actor,p_action,v_from,v_target,
    nullif(btrim(p_note),''),v_request.version);
  return v_target;
end $$;

revoke all on function public.normalize_unit_operational_state(),
  public.guard_unit_ready_state(),public.record_unit_operational_state_change(),
  public.sync_booking_unit_operational_state(),public.sync_unit_state_from_task_event()
  from public,anon,authenticated,service_role;
revoke all on function public.override_unit_operational_state(uuid,text,integer,uuid,text),
  public.read_my_booking_unit_readiness(uuid),
  public.submit_my_unit_service_request(uuid,uuid,text,text,uuid),
  public.transition_unit_service_request(uuid,text,integer,uuid,text)
  from public,anon,service_role;
grant execute on function public.override_unit_operational_state(uuid,text,integer,uuid,text)
  to authenticated;
grant execute on function public.read_my_booking_unit_readiness(uuid),
  public.submit_my_unit_service_request(uuid,uuid,text,text,uuid)
  to authenticated;
grant execute on function public.transition_unit_service_request(uuid,text,integer,uuid,text)
  to authenticated;

commit;
