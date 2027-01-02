-- PROPOSAL ONLY. Requires proposals 001, 012, 022, and 023 plus the base schema.
-- Checkout creates turnover work in the same transaction. A unit cannot be
-- checked in until turnover is inspected, and maintenance blocks use the
-- existing exclusion constraint so they cannot overlap a reservation.
begin;

do $$
begin
  if to_regclass('public.units') is null
     or to_regclass('public.bookings') is null
     or to_regclass('public.booking_units') is null
     or to_regclass('public.booking_events') is null
     or to_regclass('public.unit_allocations') is null
     or to_regclass('public.user_roles') is null
     or to_regclass('auth.users') is null
     or to_regclass('auth.mfa_factors') is null
     or to_regprocedure('auth.uid()') is null
     or to_regprocedure('auth.jwt()') is null then
    raise exception 'UNIT_OPERATIONS_BASELINE_MISSING';
  end if;
  if to_regclass('public.unit_operational_status') is not null
     or to_regclass('public.unit_operational_tasks') is not null
     or to_regclass('public.unit_operational_task_events') is not null
     or to_regprocedure('public.transition_unit_operational_task(uuid,text,uuid,integer,uuid,text)') is not null
     or to_regprocedure('public.create_unit_maintenance_task(uuid,date,date,text,uuid)') is not null
     or exists(select 1 from pg_catalog.pg_trigger
       where tgrelid='public.booking_events'::regclass
         and tgname='booking_checkout_housekeeping' and not tgisinternal) then
    raise exception 'UNIT_OPERATIONS_OBJECT_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;
end $$;

create table public.unit_operational_status (
  unit_id uuid primary key references public.units(id) on delete cascade,
  state text not null default 'ready'
    check (state in ('ready','turnover','maintenance')),
  version integer not null default 1 check (version > 0),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default pg_catalog.clock_timestamp()
);
insert into public.unit_operational_status(unit_id)
select u.id from public.units u
on conflict(unit_id) do nothing;

create table public.unit_operational_tasks (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete restrict,
  booking_id uuid references public.bookings(id) on delete restrict,
  source_event_id bigint references public.booking_events(id) on delete restrict,
  task_type text not null check (task_type in ('housekeeping','maintenance')),
  status text not null default 'pending'
    check (status in ('pending','assigned','in_progress','needs_inspection','completed')),
  title text not null check (length(btrim(title)) between 1 and 120),
  scheduled_for timestamptz not null,
  assigned_user_id uuid references auth.users(id) on delete set null,
  blocked_allocation_id uuid references public.unit_allocations(id) on delete restrict,
  creation_key uuid unique,
  request_fingerprint text,
  version integer not null default 1 check (version > 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  check ((task_type='housekeeping' and booking_id is not null and source_event_id is not null)
      or (task_type='maintenance' and booking_id is null and source_event_id is null)),
  check ((task_type='maintenance' and blocked_allocation_id is not null and creation_key is not null)
      or (task_type='housekeeping' and blocked_allocation_id is null and creation_key is null))
);
create unique index unit_operational_tasks_checkout_unit_uidx
  on public.unit_operational_tasks(source_event_id,unit_id)
  where task_type='housekeeping';
create index unit_operational_tasks_property_queue_idx
  on public.unit_operational_tasks(status,scheduled_for,id);
create index unit_operational_tasks_unit_history_idx
  on public.unit_operational_tasks(unit_id,created_at desc,id);

create table public.unit_operational_task_events (
  id bigint generated always as identity primary key,
  task_id uuid not null references public.unit_operational_tasks(id) on delete restrict,
  operation_key uuid not null unique,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  from_status text,
  to_status text not null,
  unit_state_before text,
  unit_state_after text,
  note text,
  task_version integer not null check (task_version > 0),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  check (note is null or length(note) <= 500)
);
create index unit_operational_task_events_history_idx
  on public.unit_operational_task_events(task_id,created_at,id);

alter table public.unit_operational_status enable row level security;
alter table public.unit_operational_tasks enable row level security;
alter table public.unit_operational_task_events enable row level security;
revoke all on public.unit_operational_status,public.unit_operational_tasks,
  public.unit_operational_task_events from public,anon,authenticated;
grant select on public.unit_operational_status,public.unit_operational_tasks,
  public.unit_operational_task_events to authenticated;
grant all on public.unit_operational_status,public.unit_operational_tasks,
  public.unit_operational_task_events to service_role;

create policy unit_operation_status_scoped_read on public.unit_operational_status
  for select to authenticated using (exists(
    select 1 from public.units u join public.user_roles r on r.user_id=(select auth.uid())
     where u.id=unit_operational_status.unit_id and (
       (r.property_id is null and r.role in ('owner','admin'))
       or (r.property_id=u.property_id and r.role in ('admin','staff','housekeeping'))
     )
  ));
create policy unit_operational_tasks_scoped_read on public.unit_operational_tasks
  for select to authenticated using (
    assigned_user_id=(select auth.uid()) or exists(
      select 1 from public.units u join public.user_roles r on r.user_id=(select auth.uid())
       where u.id=unit_operational_tasks.unit_id and (
         (r.property_id is null and r.role in ('owner','admin'))
         or (r.property_id=u.property_id and r.role in ('admin','staff','housekeeping'))
       )
    )
  );
create policy unit_operational_task_events_scoped_read on public.unit_operational_task_events
  for select to authenticated using (exists(
    select 1 from public.unit_operational_tasks t
    join public.units u on u.id=t.unit_id
    where t.id=unit_operational_task_events.task_id and (
      t.assigned_user_id=(select auth.uid()) or exists(
        select 1 from public.user_roles r where r.user_id=(select auth.uid()) and (
          (r.property_id is null and r.role in ('owner','admin'))
          or (r.property_id=u.property_id and r.role in ('admin','staff','housekeeping'))
        )
      )
    )
  ));

create function public.initialize_unit_operational_status()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.unit_operational_status(unit_id) values(new.id)
  on conflict(unit_id) do nothing;
  return new;
end $$;
create trigger unit_operational_status_initialize after insert on public.units
  for each row execute function public.initialize_unit_operational_status();

create function public.create_checkout_housekeeping_tasks()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_booking public.bookings%rowtype;
  v_unit record;
  v_task uuid;
  v_key uuid;
  v_due timestamptz;
  v_state_before text;
begin
  if new.to_status<>'checked_out' then return new; end if;
  select b.* into v_booking from public.bookings b where b.id=new.booking_id;
  if not found then raise exception 'UNIT_OPERATIONS_BOOKING_MISSING'; end if;
  for v_unit in
    select bu.unit_id,u.property_id,p.timezone,p.check_out_time
      from public.booking_units bu join public.units u on u.id=bu.unit_id
      join public.properties p on p.id=u.property_id
     where bu.booking_id=new.booking_id order by bu.unit_id
  loop
    v_due:=((v_booking.departure::text || ' ' ||
      case when v_unit.check_out_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        then v_unit.check_out_time else '11:00' end)::timestamp at time zone v_unit.timezone);
    v_key:=(pg_catalog.md5('checkout-housekeeping:' || new.id::text || ':' || v_unit.unit_id::text))::uuid;
    select s.state into v_state_before from public.unit_operational_status s where s.unit_id=v_unit.unit_id;
    update public.unit_operational_status s set
      state=case when s.state='maintenance' then 'maintenance' else 'turnover' end,
      version=s.version+1,updated_by=new.actor_id,updated_at=pg_catalog.clock_timestamp()
      where s.unit_id=v_unit.unit_id;
    insert into public.unit_operational_tasks(
      unit_id,booking_id,source_event_id,task_type,status,title,scheduled_for
    ) values(
      v_unit.unit_id,new.booking_id,new.id,'housekeeping','pending',
      'Turnover cleaning and inspection',v_due
    ) on conflict(source_event_id,unit_id) where task_type='housekeeping' do nothing
    returning id into v_task;
    if v_task is not null then
      insert into public.unit_operational_task_events(
        task_id,operation_key,actor_user_id,action,from_status,to_status,
        unit_state_before,unit_state_after,note,task_version
      ) values(
        v_task,v_key,new.actor_id,'created_from_checkout',null,'pending',
        v_state_before,'turnover','Created transactionally after reservation check-out.',1
      );
    end if;
    v_task:=null;
  end loop;
  return new;
end $$;
create trigger booking_checkout_housekeeping after insert on public.booking_events
  for each row execute function public.create_checkout_housekeeping_tasks();

create function public.create_unit_maintenance_task(
  p_unit uuid,p_starts_on date,p_ends_on date,p_title text,p_idempotency_key uuid
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_property uuid;
  v_timezone text;
  v_today date;
  v_task public.unit_operational_tasks%rowtype;
  v_allocation uuid;
  v_key_fingerprint text;
  v_state text;
  v_state_before text;
begin
  if v_actor is null or p_unit is null or p_idempotency_key is null
     or p_starts_on is null or p_ends_on is null or p_ends_on<=p_starts_on
     or p_ends_on-p_starts_on>366 or p_title is null
     or length(btrim(p_title)) not between 1 and 120 then
    raise exception 'UNIT_MAINTENANCE_INPUT_INVALID';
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
      or (r.property_id=v_property and r.role in ('admin','staff'))
    )) then raise exception 'UNIT_OPERATIONS_FORBIDDEN'; end if;
  if v_timezone is null or not exists(select 1 from pg_catalog.pg_timezone_names z where z.name=v_timezone) then
    raise exception 'UNIT_OPERATIONS_TIMEZONE_INVALID';
  end if;
  v_today:=(pg_catalog.clock_timestamp() at time zone v_timezone)::date;
  if p_starts_on<v_today then raise exception 'UNIT_MAINTENANCE_START_IN_PAST'; end if;
  v_key_fingerprint:=pg_catalog.md5(p_unit::text || ':' || p_starts_on::text || ':' || p_ends_on::text || ':' || btrim(p_title));
  select * into v_task from public.unit_operational_tasks t where t.creation_key=p_idempotency_key;
  if found then
    if v_task.unit_id<>p_unit or v_task.request_fingerprint<>v_key_fingerprint then
      raise exception 'UNIT_OPERATIONS_IDEMPOTENCY_CONFLICT';
    end if;
    return v_task.id;
  end if;
  select s.state into v_state_before from public.unit_operational_status s where s.unit_id=p_unit;

  begin
    insert into public.unit_allocations(unit_id,booking_id,stay,kind,status,note)
      values(p_unit,null,pg_catalog.daterange(p_starts_on,p_ends_on,'[)'),'block','active',
        'Maintenance work order; release only after completed inspection.')
      returning id into v_allocation;
  exception when exclusion_violation then
    raise exception 'UNIT_MAINTENANCE_INVENTORY_CONFLICT';
  end;
  insert into public.unit_operational_tasks(
    unit_id,task_type,status,title,scheduled_for,blocked_allocation_id,
    creation_key,request_fingerprint,created_by
  ) values(
    p_unit,'maintenance','pending',btrim(p_title),
    (p_starts_on::timestamp at time zone v_timezone),v_allocation,
    p_idempotency_key,v_key_fingerprint,v_actor
  ) returning * into v_task;
  insert into public.unit_operational_task_events(
    task_id,operation_key,actor_user_id,action,from_status,to_status,
    unit_state_before,unit_state_after,note,task_version
  ) values(v_task.id,p_idempotency_key,v_actor,'maintenance_scheduled',null,'pending',
    v_state_before,
    case when p_starts_on<=v_today then 'maintenance'
      else v_state_before end,
    'Maintenance inventory block created atomically.',v_task.version);
  if p_starts_on<=v_today then
    update public.unit_operational_status set state='maintenance',version=version+1,
      updated_by=v_actor,updated_at=pg_catalog.clock_timestamp() where unit_id=p_unit;
  end if;
  return v_task.id;
end $$;

create function public.transition_unit_operational_task(
  p_task uuid,p_action text,p_assignee uuid,p_expected_version integer,
  p_operation_key uuid,p_note text
) returns text language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_task public.unit_operational_tasks%rowtype;
  v_property uuid;
  v_timezone text;
  v_existing public.unit_operational_task_events%rowtype;
  v_manager boolean;
  v_housekeeping boolean;
  v_target text;
  v_state_before text;
  v_state_after text;
  v_from_status text;
begin
  if v_actor is null or p_task is null or p_operation_key is null or p_expected_version is null
     or p_action is null
     or p_action not in ('assign','start','work_completed','inspection_pass','inspection_fail')
     or (p_note is not null and length(p_note)>500)
     or (p_action<>'assign' and p_assignee is not null) then
    raise exception 'UNIT_OPERATION_TASK_INPUT_INVALID';
  end if;
  if (auth.jwt()->>'aal') is distinct from 'aal2'
     or not exists(select 1 from auth.mfa_factors f where f.user_id=v_actor
       and f.factor_type='totp' and f.status='verified')
     or not exists(select 1 from auth.users u where u.id=v_actor
       and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
       and (u.banned_until is null or u.banned_until<=pg_catalog.statement_timestamp())) then
    raise exception 'UNIT_OPERATIONS_MFA_ACTIVE_IDENTITY_REQUIRED';
  end if;
  select t.* into v_task from public.unit_operational_tasks t
   where t.id=p_task for update;
  if not found then raise exception 'UNIT_OPERATION_TASK_NOT_FOUND'; end if;
  select u.property_id,p.timezone into v_property,v_timezone
    from public.units u join public.properties p on p.id=u.property_id where u.id=v_task.unit_id;
  select exists(select 1 from public.user_roles r where r.user_id=v_actor and (
    (r.property_id is null and r.role in ('owner','admin'))
    or (r.property_id=v_property and r.role in ('owner','admin','staff'))
  )),exists(select 1 from public.user_roles r where r.user_id=v_actor and (
    (r.property_id is null and r.role in ('owner','admin'))
    or (r.property_id=v_property and r.role='housekeeping')
  )) into v_manager,v_housekeeping;
  if not v_manager and not v_housekeeping then raise exception 'UNIT_OPERATION_TASK_FORBIDDEN'; end if;

  select * into v_existing from public.unit_operational_task_events e
   where e.operation_key=p_operation_key;
  if found then
    if v_existing.task_id<>p_task or v_existing.actor_user_id is distinct from v_actor
       or v_existing.action<>p_action then raise exception 'UNIT_OPERATION_TASK_IDEMPOTENCY_CONFLICT'; end if;
    return v_existing.to_status;
  end if;
  if v_task.version<>p_expected_version then raise exception 'UNIT_OPERATION_TASK_VERSION_CONFLICT'; end if;
  v_from_status:=v_task.status;

  v_state_before:=(select s.state from public.unit_operational_status s where s.unit_id=v_task.unit_id);
  v_state_after:=v_state_before;
  if p_action='assign' then
    if not v_manager or p_assignee is null or v_task.status not in ('pending','assigned') then
      raise exception 'UNIT_OPERATION_TASK_ASSIGNMENT_INVALID';
    end if;
    if not exists(select 1 from auth.users u where u.id=p_assignee
      and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until<=pg_catalog.statement_timestamp()))
       or not exists(select 1 from public.user_roles r where r.user_id=p_assignee and (
         (r.property_id is null and r.role in ('owner','admin'))
         or (r.property_id=v_property and r.role in ('admin','staff','housekeeping'))
       )) then raise exception 'UNIT_OPERATION_TASK_ASSIGNEE_NOT_ELIGIBLE'; end if;
    v_target:='assigned';
  elsif p_action='start' then
    if v_task.status not in ('pending','assigned')
       or (not v_manager and (v_task.assigned_user_id is distinct from v_actor or not v_housekeeping)) then
      raise exception 'UNIT_OPERATION_TASK_START_INVALID';
    end if;
    if pg_catalog.clock_timestamp() < v_task.scheduled_for then
      raise exception 'UNIT_OPERATION_TASK_NOT_DUE';
    end if;
    v_target:='in_progress';
  elsif p_action='work_completed' then
    if v_task.status<>'in_progress'
       or (not v_manager and v_task.assigned_user_id is distinct from v_actor) then
      raise exception 'UNIT_OPERATION_TASK_COMPLETION_INVALID';
    end if;
    v_target:='needs_inspection';
  else
    if not v_manager or v_task.status<>'needs_inspection'
       or v_task.assigned_user_id=v_actor then
      raise exception 'UNIT_OPERATION_TASK_INSPECTION_FORBIDDEN';
    end if;
    if p_action='inspection_fail' and nullif(btrim(coalesce(p_note,'')),'') is null then
      raise exception 'UNIT_OPERATION_TASK_INSPECTION_NOTE_REQUIRED';
    end if;
    v_target:=case when p_action='inspection_pass' then 'completed' else 'in_progress' end;
  end if;

  update public.unit_operational_tasks set status=v_target,
    assigned_user_id=case when p_action='assign' then p_assignee else assigned_user_id end,
    version=version+1,updated_at=pg_catalog.clock_timestamp()
   where id=p_task returning * into v_task;
  if p_action='inspection_pass' then
    if v_task.task_type='maintenance' then
      update public.unit_allocations set status='released'
       where id=v_task.blocked_allocation_id and status='active';
    end if;
    if not exists(select 1 from public.unit_operational_tasks t where t.unit_id=v_task.unit_id
       and t.id<>v_task.id and t.status<>'completed' and (
         t.task_type='housekeeping' or (t.task_type='maintenance' and exists(
           select 1 from public.unit_allocations a where a.id=t.blocked_allocation_id
             and a.status='active' and a.stay @> (pg_catalog.clock_timestamp() at time zone v_timezone)::date
         ))
       ))
       and not exists(select 1 from public.unit_allocations a where a.unit_id=v_task.unit_id
         and a.kind='block' and a.status='active'
         and a.stay @> (pg_catalog.clock_timestamp() at time zone v_timezone)::date) then
      v_state_after:='ready';
      update public.unit_operational_status set state='ready',version=version+1,
        updated_by=v_actor,updated_at=pg_catalog.clock_timestamp() where unit_id=v_task.unit_id;
    end if;
  elsif p_action in ('inspection_fail','work_completed') and v_task.task_type='housekeeping' then
    v_state_after:='turnover';
  end if;
  insert into public.unit_operational_task_events(
    task_id,operation_key,actor_user_id,action,from_status,to_status,
    unit_state_before,unit_state_after,note,task_version
  ) values(p_task,p_operation_key,v_actor,p_action,v_from_status,
    v_target,v_state_before,v_state_after,nullif(btrim(p_note),''),v_task.version);
  return v_target;
end $$;

create function public.enforce_unit_readiness_for_checkin()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_timezone text;
  v_local_today date;
begin
  if new.status<>'checked_in' or old.status='checked_in' then return new; end if;
  select p.timezone into v_timezone from public.properties p where p.id=new.property_id;
  if v_timezone is null then raise exception 'UNIT_OPERATION_PROPERTY_TIMEZONE_INVALID'; end if;
  v_local_today:=(pg_catalog.clock_timestamp() at time zone v_timezone)::date;
  if exists(select 1 from public.booking_units bu
      left join public.unit_operational_status s on s.unit_id=bu.unit_id
      where bu.booking_id=new.id and (s.state is distinct from 'ready'
        or exists(select 1 from public.unit_allocations a where a.unit_id=bu.unit_id
          and a.kind='block' and a.status='active' and a.stay @> v_local_today))) then
    raise exception 'UNIT_OPERATION_UNIT_NOT_READY';
  end if;
  return new;
end $$;
create trigger booking_unit_readiness_guard before update of status on public.bookings
  for each row execute function public.enforce_unit_readiness_for_checkin();

revoke all on function public.initialize_unit_operational_status(),
  public.create_checkout_housekeeping_tasks(),public.enforce_unit_readiness_for_checkin()
  from public,anon,authenticated,service_role;
revoke all on function public.create_unit_maintenance_task(uuid,date,date,text,uuid),
  public.transition_unit_operational_task(uuid,text,uuid,integer,uuid,text)
  from public,anon,service_role;
grant execute on function public.create_unit_maintenance_task(uuid,date,date,text,uuid),
  public.transition_unit_operational_task(uuid,text,uuid,integer,uuid,text) to authenticated;

commit;
