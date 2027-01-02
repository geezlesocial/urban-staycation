-- PROPOSAL ONLY. Requires 025, 027, and 033 plus the accepted base schema.
-- Extends the existing operational task system; no hosted execution is implied.
begin;

do $$
begin
  if to_regclass('public.unit_operational_tasks') is null
     or to_regclass('public.unit_operational_task_events') is null
     or to_regclass('public.unit_service_requests') is null
     or to_regclass('public.unit_service_request_events') is null
     or to_regclass('public.unit_operational_status_events') is null
     or to_regprocedure('public.create_unit_maintenance_task(uuid,date,date,text,uuid)') is null
     or to_regprocedure('public.read_my_booking_unit_readiness(uuid)') is null then
    raise exception 'ADVANCED_UNIT_OPERATIONS_BASELINE_MISSING';
  end if;
  if to_regclass('public.property_assets') is not null
     or to_regclass('public.property_asset_events') is not null
     or to_regclass('public.unit_task_assignment_events') is not null
     or to_regclass('public.unit_work_order_attachments') is not null
     or to_regprocedure('public.read_my_unit_service_request_history(uuid)') is not null then
    raise exception 'ADVANCED_UNIT_OPERATIONS_OBJECT_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;
end $$;

-- One helper is shared by the direct-read policies in this proposal. It checks
-- the live JWT assurance and a verified, active, confirmed Auth identity.
create function public.unit_operations_aal2_active()
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null
    and (auth.jwt()->>'aal')='aal2'
    and exists(select 1 from auth.mfa_factors f where f.user_id=auth.uid()
      and f.factor_type='totp' and f.status='verified')
    and exists(select 1 from auth.users u where u.id=auth.uid()
      and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until<=pg_catalog.statement_timestamp()))
$$;
revoke all on function public.unit_operations_aal2_active() from public,anon,service_role;
grant execute on function public.unit_operations_aal2_active() to authenticated;

-- Renter direct table/API reads are removed. Staff reads remain property-scoped
-- and require AAL2; guests use the allowlisted booking-scoped RPC below.
drop policy unit_service_requests_reporter_or_property_read on public.unit_service_requests;
drop policy unit_service_request_events_reporter_or_property_read on public.unit_service_request_events;
create policy unit_service_requests_staff_aal2_read on public.unit_service_requests
  for select to authenticated using (
    public.unit_operations_aal2_active() and exists(
      select 1 from public.units u join public.user_roles r on r.user_id=(select auth.uid())
      where u.id=unit_service_requests.unit_id and (
        (r.property_id is null and r.role in ('owner','admin'))
        or (r.property_id=u.property_id and r.role in ('admin','staff','housekeeping'))
      )
    )
  );
create policy unit_service_request_events_staff_aal2_read
  on public.unit_service_request_events for select to authenticated using (
    public.unit_operations_aal2_active() and exists(
      select 1 from public.unit_service_requests q
      join public.units u on u.id=q.unit_id
      join public.user_roles r on r.user_id=(select auth.uid())
      where q.id=unit_service_request_events.request_id and (
        (r.property_id is null and r.role in ('owner','admin'))
        or (r.property_id=u.property_id and r.role in ('admin','staff','housekeeping'))
      )
    )
  );

drop policy unit_operational_status_events_property_read on public.unit_operational_status_events;
create policy unit_operational_status_events_property_aal2_read
  on public.unit_operational_status_events for select to authenticated using (
    public.unit_operations_aal2_active() and exists(
      select 1 from public.units u join public.user_roles r on r.user_id=(select auth.uid())
      where u.id=unit_operational_status_events.unit_id and (
        (r.property_id is null and r.role in ('owner','admin'))
        or (r.property_id=u.property_id and r.role in ('admin','staff','housekeeping'))
      )
    )
  );
drop policy unit_operational_task_events_scoped_read on public.unit_operational_task_events;
create policy unit_operational_task_events_property_aal2_read
  on public.unit_operational_task_events for select to authenticated using (
    public.unit_operations_aal2_active() and exists(
      select 1 from public.unit_operational_tasks t
      join public.units u on u.id=t.unit_id
      join public.user_roles r on r.user_id=(select auth.uid())
      where t.id=unit_operational_task_events.task_id and (
        (r.property_id is null and r.role in ('owner','admin'))
        or (r.property_id=u.property_id and r.role in ('admin','staff','housekeeping'))
      )
    )
  );
drop policy unit_operational_tasks_scoped_read on public.unit_operational_tasks;
create policy unit_operational_tasks_property_aal2_read on public.unit_operational_tasks
  for select to authenticated using (
    public.unit_operations_aal2_active() and exists(
      select 1 from public.units u join public.user_roles r on r.user_id=(select auth.uid())
      where u.id=unit_operational_tasks.unit_id and (
        (r.property_id is null and r.role in ('owner','admin'))
        or (r.property_id=u.property_id and r.role in ('admin','staff','housekeeping'))
      )
    )
  );
drop policy unit_operation_status_scoped_read on public.unit_operational_status;
create policy unit_operation_status_property_aal2_read on public.unit_operational_status
  for select to authenticated using (
    public.unit_operations_aal2_active() and exists(
      select 1 from public.units u join public.user_roles r on r.user_id=(select auth.uid())
      where u.id=unit_operational_status.unit_id and (
        (r.property_id is null and r.role in ('owner','admin'))
        or (r.property_id=u.property_id and r.role in ('admin','staff','housekeeping'))
      )
    )
  );

create or replace function public.read_my_booking_unit_readiness(p_booking uuid)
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
      when count(s.unit_id)<>count(bu.unit_id) then 'preparing'
      when bool_and(coalesce(s.state='ready',false)) then 'ready'
      else 'preparing'
    end,
    max(s.updated_at)
    from public.booking_units bu
    left join public.unit_operational_status s on s.unit_id=bu.unit_id
    where bu.booking_id=p_booking;
end $$;

create function public.read_my_unit_service_request_history(p_booking uuid)
returns table(
  request_id uuid,booking_id uuid,unit_id uuid,request_type text,description text,
  status text,created_at timestamptz,updated_at timestamptz,history jsonb
)
language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid:=auth.uid();
begin
  if v_actor is null or p_booking is null or not exists(
    select 1 from public.bookings b where b.id=p_booking and b.user_id=v_actor
  ) then raise exception 'BOOKING_NOT_FOUND'; end if;
  return query
  select q.id,q.booking_id,q.unit_id,q.request_type,q.description,q.status,q.created_at,q.updated_at,
    coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'action',case e.action
        when 'submitted' then 'submitted' when 'acknowledge' then 'acknowledged'
        when 'start' then 'in_progress' when 'resolve' then 'resolved'
        when 'close' then 'closed' when 'reopen' then 'reopened' else 'updated' end,
      'status',e.to_status,'created_at',e.created_at
    ) order by e.request_version,e.id)
      from public.unit_service_request_events e where e.request_id=q.id),'[]'::jsonb)
  from public.unit_service_requests q
  where q.booking_id=p_booking and q.requester_id=v_actor
  order by q.created_at desc,q.id;
end $$;
revoke all on function public.read_my_unit_service_request_history(uuid) from public,anon,service_role;
grant execute on function public.read_my_unit_service_request_history(uuid) to authenticated;

-- Retain one task table. The generated reference is present for maintenance
-- work orders and null for checkout-created housekeeping tasks.
alter table public.unit_operational_tasks
  add column category text,
  add column priority text not null default 'normal',
  add column severity text,
  add column due_at timestamptz,
  add column estimated_minutes integer not null default 60,
  add column started_at timestamptz,
  add column completed_at timestamptz,
  add column cancelled_at timestamptz,
  add column cancellation_reason text,
  add column property_timezone text,
  add column inspection_required boolean not null default true,
  add column work_order_fingerprint text,
  add column source_service_request_id uuid references public.unit_service_requests(id) on delete restrict,
  add column work_order_reference text generated always as (
    case when task_type='maintenance'
      then 'WO-' || pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(id::text,'-',''),1,16))
      else null end
  ) stored,
  add column work_order_state text generated always as (
    case when cancelled_at is not null then 'cancelled' else status end
  ) stored;
update public.unit_operational_tasks t set
  category=case when t.task_type='housekeeping' then 'turnover' else 'general' end,
  due_at=t.scheduled_for + interval '8 hours',
  property_timezone=coalesce(p.timezone,'UTC')
from public.units u left join public.properties p on p.id=u.property_id
where u.id=t.unit_id;
alter table public.unit_operational_task_events
  add column command_fingerprint text
    check(command_fingerprint is null or length(command_fingerprint)=32);
alter table public.unit_operational_tasks
  alter column category set not null,
  alter column due_at set not null,
  alter column property_timezone set not null,
  add constraint unit_operational_tasks_priority_check
    check(priority in ('low','normal','high','urgent')),
  add constraint unit_operational_tasks_severity_check
    check(severity is null or severity in ('low','medium','high','critical')),
  add constraint unit_operational_tasks_duration_check
    check(estimated_minutes between 1 and 10080),
  add constraint unit_operational_tasks_category_check
    check(length(btrim(category)) between 2 and 40),
  add constraint unit_operational_tasks_severity_type_check
    check(task_type='maintenance' or severity is null),
  add constraint unit_operational_tasks_cancel_reason_check
    check((cancelled_at is null and cancellation_reason is null)
       or (cancelled_at is not null and length(btrim(coalesce(cancellation_reason,''))) between 1 and 500)),
  add constraint unit_operational_tasks_work_order_fingerprint_check
    check(work_order_fingerprint is null or length(work_order_fingerprint)=32);
create unique index unit_operational_tasks_work_order_reference_uidx
  on public.unit_operational_tasks(work_order_reference) where work_order_reference is not null;
create unique index unit_operational_tasks_source_request_uidx
  on public.unit_operational_tasks(source_service_request_id) where source_service_request_id is not null;
create index unit_operational_tasks_due_queue_idx
  on public.unit_operational_tasks(property_timezone,due_at,priority,status);

create function public.normalize_unit_work_order_defaults()
returns trigger language plpgsql set search_path='' as $$
declare v_timezone text;
begin
  new.category:=coalesce(nullif(new.category,''),case when new.task_type='housekeeping' then 'turnover' else 'general' end);
  select p.timezone into v_timezone from public.units u
    join public.properties p on p.id=u.property_id where u.id=new.unit_id;
  new.property_timezone:=coalesce(nullif(new.property_timezone,''),v_timezone);
  if new.property_timezone is null or not exists(select 1 from pg_catalog.pg_timezone_names z
      where z.name=new.property_timezone) then raise exception 'UNIT_OPERATION_TIMEZONE_INVALID'; end if;
  new.due_at:=coalesce(new.due_at,new.scheduled_for+interval '8 hours');
  return new;
end $$;
create trigger unit_work_order_defaults before insert on public.unit_operational_tasks
  for each row execute function public.normalize_unit_work_order_defaults();
revoke all on function public.normalize_unit_work_order_defaults() from public,anon,authenticated,service_role;

create table public.property_assets (
  id uuid primary key default gen_random_uuid(),
  creation_operation_key uuid not null unique,
  creation_fingerprint text not null check(length(creation_fingerprint)=32),
  property_id uuid not null references public.properties(id) on delete restrict,
  unit_id uuid references public.units(id) on delete restrict,
  asset_name text not null check(length(btrim(asset_name)) between 1 and 120),
  category text not null check(length(btrim(category)) between 1 and 50),
  location text check(location is null or length(btrim(location))<=160),
  condition text not null default 'unknown'
    check(condition in ('unknown','good','fair','poor','unsafe')),
  operational_status text not null default 'active'
    check(operational_status in ('active','needs_service','out_of_service','retired')),
  warranty_reference text check(warranty_reference is null or length(warranty_reference)<=160),
  service_reference text check(service_reference is null or length(service_reference)<=160),
  last_inspected_at timestamptz,
  next_service_at timestamptz,
  service_interval_days integer check(service_interval_days is null or service_interval_days between 1 and 3650),
  retired_at timestamptz,
  version integer not null default 1 check(version>0),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  check((operational_status='retired')=(retired_at is not null))
);
alter table public.unit_operational_tasks
  add column asset_id uuid references public.property_assets(id) on delete restrict;
create index property_assets_property_status_idx
  on public.property_assets(property_id,operational_status,category,asset_name);
create index property_assets_service_due_idx
  on public.property_assets(next_service_at) where operational_status='active';

create function public.validate_property_asset_unit()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.unit_id is not null and not exists(select 1 from public.units u
    where u.id=new.unit_id and u.property_id=new.property_id) then
    raise exception 'PROPERTY_ASSET_UNIT_SCOPE_MISMATCH';
  end if;
  return new;
end $$;
create trigger property_asset_unit_scope_guard before insert or update of property_id,unit_id
  on public.property_assets for each row execute function public.validate_property_asset_unit();
revoke all on function public.validate_property_asset_unit() from public,anon,authenticated,service_role;

create table public.property_asset_events (
  id bigint generated always as identity primary key,
  asset_id uuid not null references public.property_assets(id) on delete restrict,
  operation_key uuid not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null check(action in ('created','updated','inspected','service_scheduled','retired')),
  operation_fingerprint text not null check(length(operation_fingerprint)=32),
  from_condition text,
  to_condition text not null,
  from_status text,
  to_status text not null,
  reason text not null check(length(btrim(reason)) between 1 and 500),
  asset_version integer not null check(asset_version>0),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique(asset_id,operation_key)
);
alter table public.property_assets enable row level security;
alter table public.property_asset_events enable row level security;
revoke all on public.property_assets,public.property_asset_events from public,anon,authenticated,service_role;
grant select on public.property_assets,public.property_asset_events to authenticated;
create policy property_assets_aal2_scope_read on public.property_assets
  for select to authenticated using (public.unit_operations_aal2_active() and exists(
    select 1 from public.user_roles r where r.user_id=(select auth.uid()) and (
      (r.property_id is null and r.role in ('owner','admin'))
      or (r.property_id=property_assets.property_id and r.role in ('admin','staff','housekeeping'))
    )
  ));
create policy property_asset_events_aal2_scope_read on public.property_asset_events
  for select to authenticated using (public.unit_operations_aal2_active() and exists(
    select 1 from public.property_assets a join public.user_roles r
      on r.user_id=(select auth.uid()) where a.id=property_asset_events.asset_id and (
        (r.property_id is null and r.role in ('owner','admin'))
        or (r.property_id=a.property_id and r.role in ('admin','staff','housekeeping'))
      )
  ));

create function public.record_property_asset_event()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_action text; v_reason text;
begin
  if tg_op='INSERT' then
    v_action:='created'; v_reason:=coalesce(nullif(current_setting('app.asset_reason',true),''),'Asset registered.');
    insert into public.property_asset_events(asset_id,operation_key,actor_user_id,action,
      operation_fingerprint,from_condition,to_condition,from_status,to_status,reason,asset_version)
    values(new.id,coalesce(nullif(current_setting('app.asset_operation_key',true),'')::uuid,gen_random_uuid()),
      new.created_by,v_action,coalesce(nullif(current_setting('app.asset_fingerprint',true),''),
      pg_catalog.md5(new.id::text)),null,new.condition,null,new.operational_status,v_reason,new.version);
    return new;
  end if;
  if row(new.asset_name,new.category,new.location,new.condition,new.operational_status,
    new.warranty_reference,new.service_reference,new.last_inspected_at,new.next_service_at,
    new.service_interval_days,new.retired_at,new.version) is not distinct from row(old.asset_name,old.category,
    old.location,old.condition,old.operational_status,old.warranty_reference,old.service_reference,
    old.last_inspected_at,old.next_service_at,old.service_interval_days,old.retired_at,old.version) then
    return new;
  end if;
  v_action:=case when old.operational_status<>'retired' and new.operational_status='retired'
      then 'retired'
    when new.last_inspected_at is distinct from old.last_inspected_at then 'inspected'
    when new.next_service_at is distinct from old.next_service_at then 'service_scheduled'
    else 'updated' end;
  v_reason:=coalesce(nullif(current_setting('app.asset_reason',true),''),'Asset record updated.');
  insert into public.property_asset_events(asset_id,operation_key,actor_user_id,action,
    operation_fingerprint,from_condition,to_condition,from_status,to_status,reason,asset_version)
  values(new.id,coalesce(nullif(current_setting('app.asset_operation_key',true),'')::uuid,gen_random_uuid()),
    new.updated_by,v_action,coalesce(nullif(current_setting('app.asset_fingerprint',true),''),
    pg_catalog.md5(new.id::text||new.version::text)),old.condition,new.condition,old.operational_status,
    new.operational_status,v_reason,new.version);
  return new;
end $$;
create trigger property_asset_history_capture after insert or update on public.property_assets
  for each row execute function public.record_property_asset_event();
revoke all on function public.record_property_asset_event() from public,anon,authenticated,service_role;

create function public.stamp_unit_task_lifecycle()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.status is distinct from old.status then
    if new.status='in_progress' then new.started_at:=coalesce(new.started_at,pg_catalog.clock_timestamp()); end if;
    if new.status='completed' and new.cancelled_at is null then
      new.completed_at:=pg_catalog.clock_timestamp();
    end if;
  end if;
  return new;
end $$;
create trigger unit_task_lifecycle_timestamps before update of status
  on public.unit_operational_tasks for each row execute function public.stamp_unit_task_lifecycle();
revoke all on function public.stamp_unit_task_lifecycle() from public,anon,authenticated,service_role;

create function public.manage_property_asset(
  p_action text,p_property uuid,p_asset uuid,p_unit uuid,p_name text,p_category text,p_location text,
  p_condition text,p_status text,p_warranty text,p_service_reference text,p_next_service timestamptz,
  p_interval_days integer,p_expected_version integer,p_operation_key uuid,p_reason text
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_asset public.property_assets%rowtype;
  v_property uuid; v_fingerprint text; v_existing_event public.property_asset_events%rowtype;
begin
  if v_actor is null or p_action not in ('create','update','inspect','service_schedule','retire')
     or p_operation_key is null or nullif(btrim(coalesce(p_reason,'')),'') is null
     or length(p_reason)>500
     or (p_action<>'create' and (p_asset is null or p_expected_version is null))
     or (p_action='create' and (p_asset is not null or p_expected_version is not null))
     or (p_action='inspect' and (p_condition is null or p_unit is not null or p_name is not null
       or p_category is not null or p_location is not null or p_status is not null
       or p_warranty is not null or p_service_reference is not null
       or p_next_service is not null or p_interval_days is not null))
     or (p_action='service_schedule' and (p_next_service is null or p_unit is not null
       or p_name is not null or p_category is not null or p_location is not null
       or p_condition is not null or p_status is not null or p_warranty is not null))
     or (p_action='retire' and (p_unit is not null or p_name is not null or p_category is not null
       or p_location is not null or p_condition is not null or p_status is not null
       or p_warranty is not null or p_service_reference is not null or p_next_service is not null
       or p_interval_days is not null)) then
    raise exception 'PROPERTY_ASSET_INPUT_INVALID'; end if;
  if not public.unit_operations_aal2_active() then raise exception 'UNIT_OPERATIONS_MFA_ACTIVE_IDENTITY_REQUIRED'; end if;
  if p_action='create' then
    v_property:=p_property;
    v_fingerprint:=pg_catalog.md5(concat_ws('|',p_property::text,coalesce(p_unit::text,''),
      btrim(coalesce(p_name,'')),btrim(coalesce(p_category,'')),btrim(coalesce(p_location,'')),
      coalesce(p_condition,'unknown'),coalesce(p_status,'active'),btrim(coalesce(p_warranty,'')),
      btrim(coalesce(p_service_reference,'')),coalesce(p_next_service::text,''),coalesce(p_interval_days::text,''),
      btrim(p_reason)));
  else
    select * into v_asset from public.property_assets where id=p_asset for update;
    if not found then raise exception 'PROPERTY_ASSET_NOT_FOUND'; end if;
    v_property:=v_asset.property_id;
  end if;
  if not exists(select 1 from public.user_roles r where r.user_id=v_actor and (
    (r.property_id is null and r.role in ('owner','admin'))
    or (r.property_id=v_property and r.role in ('owner','admin','staff'))
  )) then raise exception 'PROPERTY_ASSET_FORBIDDEN'; end if;
  if p_action<>'create' then
    v_fingerprint:=pg_catalog.md5(concat_ws('|',p_action,p_asset::text,
      coalesce(p_unit::text,''),btrim(coalesce(p_name,'')),btrim(coalesce(p_category,'')),
      btrim(coalesce(p_location,'')),coalesce(p_condition,''),coalesce(p_status,''),
      btrim(coalesce(p_warranty,'')),btrim(coalesce(p_service_reference,'')),
      coalesce(p_next_service::text,''),coalesce(p_interval_days::text,''),btrim(p_reason)));
    select * into v_existing_event from public.property_asset_events
      where asset_id=p_asset and operation_key=p_operation_key;
    if found then
      if v_existing_event.actor_user_id is distinct from v_actor
        or v_existing_event.operation_fingerprint<>v_fingerprint then
        raise exception 'PROPERTY_ASSET_IDEMPOTENCY_CONFLICT';
      end if;
      return p_asset;
    end if;
    if v_asset.version<>p_expected_version then raise exception 'PROPERTY_ASSET_VERSION_CONFLICT'; end if;
  end if;
  if p_action='create' then
    select * into v_asset from public.property_assets where creation_operation_key=p_operation_key;
    if found then
      if v_asset.property_id<>p_property or v_asset.creation_fingerprint<>v_fingerprint then
        raise exception 'PROPERTY_ASSET_IDEMPOTENCY_CONFLICT';
      end if;
      return v_asset.id;
    end if;
  end if;
  perform pg_catalog.set_config('app.asset_operation_key',p_operation_key::text,true);
  perform pg_catalog.set_config('app.asset_reason',btrim(p_reason),true);
  perform pg_catalog.set_config('app.asset_fingerprint',v_fingerprint,true);
  if p_action='create' then
    if nullif(btrim(coalesce(p_name,'')),'') is null or nullif(btrim(coalesce(p_category,'')),'') is null then
      raise exception 'PROPERTY_ASSET_INPUT_INVALID'; end if;
    insert into public.property_assets(creation_operation_key,creation_fingerprint,
      property_id,unit_id,asset_name,category,location,condition,
      operational_status,warranty_reference,service_reference,next_service_at,service_interval_days,created_by,updated_by)
    values(p_operation_key,v_fingerprint,v_property,p_unit,btrim(p_name),btrim(p_category),nullif(btrim(p_location),''),
      coalesce(p_condition,'unknown'),coalesce(p_status,'active'),nullif(btrim(p_warranty),''),
      nullif(btrim(p_service_reference),''),p_next_service,p_interval_days,v_actor,v_actor)
    returning * into v_asset;
  else
    if v_asset.operational_status='retired' then raise exception 'PROPERTY_ASSET_RETIRED'; end if;
    update public.property_assets set
      asset_name=coalesce(nullif(btrim(p_name),''),asset_name),
      category=coalesce(nullif(btrim(p_category),''),category),
      location=case when p_action='update' then nullif(btrim(p_location),'') else location end,
      condition=case when p_action='inspect' then p_condition else coalesce(p_condition,condition) end,
      operational_status=case when p_action='retire' then 'retired'
        when p_status is not null then p_status else operational_status end,
      warranty_reference=coalesce(nullif(btrim(p_warranty),''),warranty_reference),
      service_reference=coalesce(nullif(btrim(p_service_reference),''),service_reference),
      next_service_at=case when p_action='service_schedule' then p_next_service else coalesce(p_next_service,next_service_at) end,
      service_interval_days=coalesce(p_interval_days,service_interval_days),
      last_inspected_at=case when p_action='inspect' then pg_catalog.clock_timestamp() else last_inspected_at end,
      retired_at=case when p_action='retire' then pg_catalog.clock_timestamp() else retired_at end,
      version=version+1,updated_by=v_actor,updated_at=pg_catalog.clock_timestamp()
    where id=p_asset returning * into v_asset;
  end if;
  perform pg_catalog.set_config('app.asset_operation_key','',true);
  perform pg_catalog.set_config('app.asset_reason','',true);
  perform pg_catalog.set_config('app.asset_fingerprint','',true);
  return v_asset.id;
end $$;
revoke all on function public.manage_property_asset(text,uuid,uuid,uuid,text,text,text,text,text,text,text,timestamptz,integer,integer,uuid,text)
  from public,anon,service_role;
grant execute on function public.manage_property_asset(text,uuid,uuid,uuid,text,text,text,text,text,text,text,timestamptz,integer,integer,uuid,text)
  to authenticated;

-- Work-order creation wraps the existing maintenance allocator, preserving its
-- reservation exclusion constraint and idempotent creation key.
create function public.create_unit_work_order(
  p_unit uuid,p_starts_on date,p_ends_on date,p_title text,p_category text,p_priority text,
  p_severity text,p_due_at_local timestamp without time zone,p_estimated_minutes integer,p_inspection_required boolean,
  p_asset uuid,p_idempotency_key uuid
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid(); v_timezone text; v_task uuid; v_existing public.unit_operational_tasks%rowtype;
  v_fingerprint text; v_asset_property uuid;
begin
  if not public.unit_operations_aal2_active() then raise exception 'UNIT_OPERATIONS_MFA_ACTIVE_IDENTITY_REQUIRED'; end if;
  if p_category is null or length(btrim(p_category)) not between 2 and 40
     or p_priority not in ('low','normal','high','urgent')
     or p_severity is null or p_severity not in ('low','medium','high','critical')
     or p_due_at_local is null or p_estimated_minutes not between 1 and 10080
     or p_inspection_required is null then raise exception 'UNIT_WORK_ORDER_INPUT_INVALID'; end if;
  select p.timezone into v_timezone from public.units u join public.properties p on p.id=u.property_id
    where u.id=p_unit;
  if v_timezone is null or not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=v_timezone)
    then raise exception 'UNIT_OPERATION_TIMEZONE_INVALID'; end if;
  if p_due_at_local<=p_starts_on::timestamp then raise exception 'UNIT_WORK_ORDER_DUE_INVALID'; end if;
  if (p_due_at_local at time zone v_timezone) at time zone v_timezone is distinct from p_due_at_local then
    raise exception 'UNIT_WORK_ORDER_LOCAL_TIME_INVALID';
  end if;
  if p_asset is not null then
    select a.property_id into v_asset_property from public.property_assets a
      join public.units u on u.id=p_unit and u.property_id=a.property_id
    where a.id=p_asset and (a.unit_id is null or a.unit_id=p_unit)
      and a.operational_status='active';
    if not found then raise exception 'UNIT_WORK_ORDER_ASSET_SCOPE_INVALID'; end if;
  end if;
  v_fingerprint:=pg_catalog.md5(concat_ws('|',p_unit::text,p_starts_on::text,p_ends_on::text,
    btrim(p_title),btrim(p_category),p_priority,p_severity,p_due_at_local::text,p_estimated_minutes::text,
    p_inspection_required::text,coalesce(p_asset::text,'')));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_idempotency_key::text,0));
  v_task:=public.create_unit_maintenance_task(p_unit,p_starts_on,p_ends_on,p_title,p_idempotency_key);
  select * into v_existing from public.unit_operational_tasks where id=v_task for update;
  if v_existing.work_order_fingerprint is not null and v_existing.work_order_fingerprint<>v_fingerprint then
    raise exception 'UNIT_WORK_ORDER_IDEMPOTENCY_CONFLICT';
  end if;
  if v_existing.work_order_fingerprint is null then
    update public.unit_operational_tasks set category=btrim(p_category),priority=p_priority,
      severity=p_severity,due_at=(p_due_at_local at time zone v_timezone),estimated_minutes=p_estimated_minutes,
      inspection_required=p_inspection_required,asset_id=p_asset,property_timezone=v_timezone,
      work_order_fingerprint=v_fingerprint,updated_at=pg_catalog.clock_timestamp()
    where id=v_task;
  end if;
  return v_task;
end $$;

create function public.convert_unit_service_request_to_work_order(
  p_request uuid,p_starts_on date,p_ends_on date,p_category text,p_priority text,p_severity text,
  p_due_at_local timestamp without time zone,p_estimated_minutes integer,p_idempotency_key uuid
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_request public.unit_service_requests%rowtype;
  v_property uuid; v_task uuid; v_existing_task uuid; v_timezone text; v_from text;
begin
  if not public.unit_operations_aal2_active() then raise exception 'UNIT_OPERATIONS_MFA_ACTIVE_IDENTITY_REQUIRED'; end if;
  select q.* into v_request from public.unit_service_requests q where q.id=p_request for update;
  if not found then raise exception 'UNIT_SERVICE_REQUEST_NOT_FOUND'; end if;
  select u.property_id,p.timezone into v_property,v_timezone from public.units u
    join public.properties p on p.id=u.property_id where u.id=v_request.unit_id;
  if not exists(select 1 from public.user_roles r where r.user_id=v_actor and (
    (r.property_id is null and r.role in ('owner','admin'))
    or (r.property_id=v_property and r.role in ('owner','admin','staff'))
  )) then raise exception 'UNIT_SERVICE_REQUEST_FORBIDDEN'; end if;
  select t.id into v_existing_task from public.unit_operational_tasks t
    where t.source_service_request_id=p_request;
  if found then return v_existing_task; end if;
  if v_request.status not in ('open','acknowledged') then raise exception 'UNIT_SERVICE_REQUEST_CONVERSION_INVALID'; end if;
  v_from:=v_request.status;
  v_task:=public.create_unit_work_order(v_request.unit_id,p_starts_on,p_ends_on,
    'Guest request: ' || v_request.request_type,p_category,p_priority,p_severity,p_due_at_local,
    p_estimated_minutes,true,null,p_idempotency_key);
  update public.unit_operational_tasks set source_service_request_id=p_request where id=v_task
    and (source_service_request_id is null or source_service_request_id=p_request);
  if not found then raise exception 'UNIT_SERVICE_REQUEST_ALREADY_CONVERTED'; end if;
  update public.unit_service_requests set status='in_progress',version=version+1,
    updated_at=pg_catalog.clock_timestamp() where id=p_request returning * into v_request;
  insert into public.unit_service_request_events(request_id,operation_key,actor_user_id,action,
    from_status,to_status,note,request_version)
  values(p_request,p_idempotency_key,v_actor,'converted_to_work_order',v_from,'in_progress',
    'Work order created.',v_request.version);
  return v_task;
end $$;

create function public.update_unit_work_order_schedule(
  p_task uuid,p_scheduled_local timestamp without time zone,p_due_local timestamp without time zone,p_priority text,p_severity text,
  p_estimated_minutes integer,p_expected_version integer,p_operation_key uuid,p_reason text
) returns integer language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_task public.unit_operational_tasks%rowtype;
  v_property uuid; v_fingerprint text; v_old public.unit_operational_task_events%rowtype;
  v_start_date date; v_end_date date; v_scheduled_at timestamptz; v_due_at timestamptz;
begin
  if not public.unit_operations_aal2_active() then raise exception 'UNIT_OPERATIONS_MFA_ACTIVE_IDENTITY_REQUIRED'; end if;
  if p_priority not in ('low','normal','high','urgent') or p_severity is null
     or p_severity not in ('low','medium','high','critical')
     or p_estimated_minutes not between 1 and 10080 or p_due_local<=p_scheduled_local
     or nullif(btrim(coalesce(p_reason,'')),'') is null or length(p_reason)>500
     or p_operation_key is null then raise exception 'UNIT_WORK_ORDER_SCHEDULE_INPUT_INVALID'; end if;
  select * into v_task from public.unit_operational_tasks where id=p_task for update;
  if not found or v_task.task_type<>'maintenance' then raise exception 'UNIT_WORK_ORDER_NOT_FOUND'; end if;
  v_scheduled_at:=p_scheduled_local at time zone v_task.property_timezone;
  v_due_at:=p_due_local at time zone v_task.property_timezone;
  if v_scheduled_at at time zone v_task.property_timezone is distinct from p_scheduled_local
     or v_due_at at time zone v_task.property_timezone is distinct from p_due_local then
    raise exception 'UNIT_WORK_ORDER_LOCAL_TIME_INVALID';
  end if;
  select u.property_id into v_property from public.units u where u.id=v_task.unit_id;
  if not exists(select 1 from public.user_roles r where r.user_id=v_actor and (
    (r.property_id is null and r.role in ('owner','admin')) or
    (r.property_id=v_property and r.role in ('owner','admin','staff'))
  )) then raise exception 'UNIT_OPERATION_TASK_FORBIDDEN'; end if;
  v_fingerprint:=pg_catalog.md5(concat_ws('|',p_scheduled_local::text,p_due_local::text,p_priority,p_severity,
    p_estimated_minutes::text,btrim(p_reason)));
  select * into v_old from public.unit_operational_task_events where operation_key=p_operation_key;
  if found then
    if v_old.task_id<>p_task or v_old.actor_user_id is distinct from v_actor or v_old.action<>'schedule'
       or v_old.command_fingerprint is distinct from v_fingerprint then raise exception 'UNIT_OPERATION_TASK_IDEMPOTENCY_CONFLICT'; end if;
    return v_old.task_version;
  end if;
  if v_task.version<>p_expected_version then raise exception 'UNIT_OPERATION_TASK_VERSION_CONFLICT'; end if;
  if v_task.status not in ('pending','assigned') or v_task.cancelled_at is not null then
    raise exception 'UNIT_WORK_ORDER_SCHEDULE_STATE_INVALID'; end if;
  v_start_date:=p_scheduled_local::date;
  v_end_date:=p_due_local::date+1;
  begin
    update public.unit_allocations set stay=pg_catalog.daterange(v_start_date,v_end_date,'[)')
      where id=v_task.blocked_allocation_id and status='active';
  exception when exclusion_violation then raise exception 'UNIT_MAINTENANCE_INVENTORY_CONFLICT'; end;
  update public.unit_operational_tasks set scheduled_for=v_scheduled_at,due_at=v_due_at,
    priority=p_priority,severity=p_severity,estimated_minutes=p_estimated_minutes,
    version=version+1,updated_at=pg_catalog.clock_timestamp() where id=p_task returning * into v_task;
  insert into public.unit_operational_task_events(task_id,operation_key,actor_user_id,action,
    from_status,to_status,note,command_fingerprint,task_version)
  values(p_task,p_operation_key,v_actor,'schedule',v_task.status,v_task.status,btrim(p_reason),v_fingerprint,v_task.version);
  return v_task.version;
end $$;

create function public.control_unit_work_order(
  p_task uuid,p_action text,p_expected_version integer,p_operation_key uuid,p_reason text
) returns text language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_task public.unit_operational_tasks%rowtype;
  v_property uuid; v_target text; v_from text; v_event public.unit_operational_task_events%rowtype;
begin
  if not public.unit_operations_aal2_active() then raise exception 'UNIT_OPERATIONS_MFA_ACTIVE_IDENTITY_REQUIRED'; end if;
  if p_action not in ('cancel','reopen') or p_operation_key is null
     or nullif(btrim(coalesce(p_reason,'')),'') is null or length(p_reason)>500 then
    raise exception 'UNIT_WORK_ORDER_CONTROL_INPUT_INVALID'; end if;
  select * into v_task from public.unit_operational_tasks where id=p_task for update;
  if not found or v_task.task_type<>'maintenance' then raise exception 'UNIT_WORK_ORDER_NOT_FOUND'; end if;
  select u.property_id into v_property from public.units u where u.id=v_task.unit_id;
  if not exists(select 1 from public.user_roles r where r.user_id=v_actor and (
    (r.property_id is null and r.role in ('owner','admin')) or
    (r.property_id=v_property and r.role in ('owner','admin','staff'))
  )) then raise exception 'UNIT_OPERATION_TASK_FORBIDDEN'; end if;
  select * into v_event from public.unit_operational_task_events where operation_key=p_operation_key;
  if found then
    if v_event.task_id<>p_task or v_event.actor_user_id is distinct from v_actor
       or v_event.action<>p_action or v_event.note is distinct from btrim(p_reason) then
      raise exception 'UNIT_OPERATION_TASK_IDEMPOTENCY_CONFLICT'; end if;
    return v_event.to_status;
  end if;
  if v_task.version<>p_expected_version then raise exception 'UNIT_OPERATION_TASK_VERSION_CONFLICT'; end if;
  v_from:=v_task.status;
  if p_action='cancel' then
    if v_task.status not in ('pending','assigned') or v_task.cancelled_at is not null then
      raise exception 'UNIT_WORK_ORDER_CANCEL_STATE_INVALID'; end if;
    v_target:='cancelled';
    update public.unit_allocations set status='released'
      where id=v_task.blocked_allocation_id and status='active';
    update public.unit_operational_tasks set status='completed',cancelled_at=pg_catalog.clock_timestamp(),
      cancellation_reason=btrim(p_reason),version=version+1,updated_at=pg_catalog.clock_timestamp()
      where id=p_task returning * into v_task;
  else
    if v_task.cancelled_at is null then raise exception 'UNIT_WORK_ORDER_REOPEN_STATE_INVALID'; end if;
    v_target:='pending';
    begin
      update public.unit_allocations set status='active'
        where id=v_task.blocked_allocation_id and status='released';
    exception when exclusion_violation then raise exception 'UNIT_MAINTENANCE_INVENTORY_CONFLICT'; end;
    update public.unit_operational_tasks set status='pending',cancelled_at=null,cancellation_reason=null,
      completed_at=null,version=version+1,updated_at=pg_catalog.clock_timestamp()
      where id=p_task returning * into v_task;
  end if;
  insert into public.unit_operational_task_events(task_id,operation_key,actor_user_id,action,
    from_status,to_status,note,task_version)
  values(p_task,p_operation_key,v_actor,p_action,v_from,
    v_target,btrim(p_reason),v_task.version);
  return v_target;
end $$;

create table public.unit_task_assignment_events (
  id bigint generated always as identity primary key,
  task_id uuid not null references public.unit_operational_tasks(id) on delete restrict,
  property_id uuid not null references public.properties(id) on delete restrict,
  previous_assignee_id uuid references auth.users(id) on delete set null,
  assignee_id uuid references auth.users(id) on delete set null,
  actor_user_id uuid references auth.users(id) on delete set null,
  task_version integer not null check(task_version>0),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  check(previous_assignee_id is distinct from assignee_id)
);
create index unit_task_assignment_events_property_time_idx
  on public.unit_task_assignment_events(property_id,created_at desc,id);
alter table public.unit_task_assignment_events enable row level security;
revoke all on public.unit_task_assignment_events from public,anon,authenticated,service_role;
grant select on public.unit_task_assignment_events to authenticated;
create policy unit_task_assignment_events_aal2_read on public.unit_task_assignment_events
  for select to authenticated using(public.unit_operations_aal2_active() and exists(
    select 1 from public.user_roles r where r.user_id=(select auth.uid()) and (
      (r.property_id is null and r.role in ('owner','admin')) or
      (r.property_id=unit_task_assignment_events.property_id and r.role in ('owner','admin','staff','housekeeping'))
    )
  ));
create function public.capture_unit_task_assignment()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_property uuid;
begin
  if new.assigned_user_id is not distinct from old.assigned_user_id then return new; end if;
  select u.property_id into v_property from public.units u where u.id=new.unit_id;
  insert into public.unit_task_assignment_events(task_id,property_id,previous_assignee_id,
    assignee_id,actor_user_id,task_version)
  values(new.id,v_property,old.assigned_user_id,new.assigned_user_id,
    coalesce(nullif(current_setting('app.actor_id',true),'')::uuid,auth.uid()),new.version);
  return new;
end $$;
create trigger unit_task_assignment_history after update of assigned_user_id
  on public.unit_operational_tasks for each row execute function public.capture_unit_task_assignment();
revoke all on function public.capture_unit_task_assignment() from public,anon,authenticated,service_role;

create function public.validate_unit_task_asset_scope()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.asset_id is not null and not exists(select 1 from public.property_assets a
    join public.units u on u.id=new.unit_id where a.id=new.asset_id and a.property_id=u.property_id
      and (a.unit_id is null or a.unit_id=new.unit_id) and a.operational_status<>'retired') then
    raise exception 'UNIT_WORK_ORDER_ASSET_SCOPE_INVALID';
  end if;
  return new;
end $$;
create trigger unit_task_asset_scope_guard before insert or update of asset_id,unit_id
  on public.unit_operational_tasks for each row execute function public.validate_unit_task_asset_scope();
revoke all on function public.validate_unit_task_asset_scope() from public,anon,authenticated,service_role;

-- Private attachment metadata only. No bucket, upload, signed URL, or storage
-- policy is created here; those remain behind the media acceptance gate.
create table public.unit_work_order_attachments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.unit_operational_tasks(id) on delete restrict,
  property_id uuid not null references public.properties(id) on delete restrict,
  object_key text not null unique,
  media_type text not null check(media_type in ('image/jpeg','image/png','image/webp','application/pdf')),
  byte_size bigint not null check(byte_size between 1 and 15728640),
  sha256 text check(sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'pending_upload' check(state in ('pending_upload','verified','quarantined','deleted')),
  created_by uuid not null references auth.users(id) on delete restrict,
  deleted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  deleted_at timestamptz
);
alter table public.unit_work_order_attachments enable row level security;
revoke all on public.unit_work_order_attachments from public,anon,authenticated,service_role;
grant select on public.unit_work_order_attachments to authenticated;
create policy unit_work_order_attachments_staff_aal2_read on public.unit_work_order_attachments
  for select to authenticated using(public.unit_operations_aal2_active() and exists(
    select 1 from public.user_roles r where r.user_id=(select auth.uid()) and (
      (r.property_id is null and r.role in ('owner','admin')) or
      (r.property_id=unit_work_order_attachments.property_id and r.role in ('owner','admin','staff'))
    )
  ));

revoke all on function public.create_unit_work_order(uuid,date,date,text,text,text,text,timestamp,integer,boolean,uuid,uuid),
  public.convert_unit_service_request_to_work_order(uuid,date,date,text,text,text,timestamp,integer,uuid),
  public.update_unit_work_order_schedule(uuid,timestamp,timestamp,text,text,integer,integer,uuid,text),
  public.control_unit_work_order(uuid,text,integer,uuid,text)
  from public,anon,service_role;
grant execute on function public.create_unit_work_order(uuid,date,date,text,text,text,text,timestamp,integer,boolean,uuid,uuid),
  public.convert_unit_service_request_to_work_order(uuid,date,date,text,text,text,timestamp,integer,uuid),
  public.update_unit_work_order_schedule(uuid,timestamp,timestamp,text,text,integer,integer,uuid,text),
  public.control_unit_work_order(uuid,text,integer,uuid,text)
  to authenticated;

comment on table public.property_assets is
  'Tenant-scoped equipment inventory; retired assets are retained and never hard-deleted.';
comment on table public.unit_work_order_attachments is
  'Private attachment metadata only. Storage access remains disabled pending bucket and policy acceptance.';

commit;
