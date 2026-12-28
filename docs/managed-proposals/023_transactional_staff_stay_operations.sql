-- PROPOSAL ONLY. Reconcile with the managed schema and apply only through the
-- approved hosted workflow. This file was tested only in disposable PostgreSQL.
-- Requires proposals 001_access_contract.sql, 012_hosted_access_helpers.sql,
-- and 022_guest_stay_change_requests.sql. If proposal 018 is installed, its
-- lifecycle trigger consumes checked_in/checked_out/completed booking events.
-- The RPC records guest identity verification as a boolean, not identity data.
-- Checkout is blocked when the existing payment ledger is incomplete or ambiguous.
begin;

do $$
declare
  v_status_check text;
  v_notification_definition text;
begin
  if to_regclass('public.bookings') is null
     or to_regclass('public.booking_events') is null
     or to_regclass('public.unit_allocations') is null
     or to_regclass('public.payments') is null
     or to_regclass('public.booking_units') is null
     or to_regclass('public.units') is null
     or to_regclass('public.guest_stay_requests') is null
     or to_regclass('public.user_roles') is null
     or to_regprocedure('auth.uid()') is null
     or to_regprocedure('auth.jwt()') is null
     or to_regclass('auth.users') is null
     or to_regclass('auth.mfa_factors') is null
     or to_regprocedure('public.bookings_status_guard()') is null
     or to_regprocedure('public.bookings_log_event()') is null then
    raise exception 'STAFF_STAY_OPERATIONS_PREREQUISITE_MISSING';
  end if;
  if not exists(select 1 from pg_catalog.pg_trigger t
      where t.tgrelid='public.bookings'::regclass and t.tgname='bookings_status_guard'
        and not t.tgisinternal and t.tgenabled='O'
        and t.tgfoid='public.bookings_status_guard()'::regprocedure)
     or not exists(select 1 from pg_catalog.pg_trigger t
      where t.tgrelid='public.bookings'::regclass and t.tgname='bookings_log_event'
        and not t.tgisinternal and t.tgenabled='O'
        and t.tgfoid='public.bookings_log_event()'::regprocedure) then
    raise exception 'STAFF_STAY_OPERATIONS_TRIGGER_BASELINE_DRIFT';
  end if;
  if exists (select 1 from information_schema.columns
    where table_schema='public' and table_name='booking_events'
      and column_name='operation_key')
     or exists (select 1 from information_schema.columns
       where table_schema='public' and table_name='bookings'
         and column_name='check_in_guest_verified')
     or to_regprocedure('public.perform_staff_booking_operation(uuid,text,uuid,boolean)') is not null then
    raise exception 'STAFF_STAY_OPERATIONS_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;

  select pg_catalog.pg_get_constraintdef(c.oid)
    into v_status_check
  from pg_catalog.pg_constraint c
  where c.conrelid='public.bookings'::regclass
    and c.conname='bookings_status_check' and c.contype='c';
  if v_status_check is null
     or position('hold' in v_status_check)=0
     or position('pending_request' in v_status_check)=0
     or position('awaiting_payment' in v_status_check)=0
     or position('confirmed' in v_status_check)=0
     or position('declined' in v_status_check)=0
     or position('cancelled' in v_status_check)=0
     or position('expired' in v_status_check)=0
     or position('checked_in' in v_status_check)>0
     or position('checked_out' in v_status_check)>0
     or position('no_show' in v_status_check)>0 then
    raise exception 'STAFF_STAY_OPERATIONS_STATUS_CONSTRAINT_DRIFT';
  end if;
  if to_regprocedure('public.enqueue_booking_lifecycle_email()') is not null then
    select pg_catalog.pg_get_functiondef(
      'public.enqueue_booking_lifecycle_email()'::regprocedure)
      into v_notification_definition;
    if position('checked_out' in v_notification_definition)=0
       or position('review.invitation' in v_notification_definition)=0 then
      raise exception 'STAFF_STAY_OPERATIONS_NOTIFICATION_CONTRACT_DRIFT';
    end if;
  end if;
end $$;

alter table public.bookings drop constraint bookings_status_check;
alter table public.bookings add constraint bookings_status_check check (status in (
  'hold','pending_request','awaiting_payment','confirmed','declined','cancelled',
  'expired','checked_in','checked_out','completed','no_show'
));
alter table public.bookings
  add column check_in_guest_verified boolean not null default false;
alter table public.booking_events add column operation_key uuid;
create unique index booking_events_operation_key_unique
  on public.booking_events(booking_id,operation_key) where operation_key is not null;

create or replace function public.bookings_status_guard()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.status is distinct from old.status then
    if not (
      (old.status='hold' and new.status in ('pending_request','awaiting_payment','confirmed','expired','cancelled'))
      or (old.status='pending_request' and new.status in ('confirmed','declined','cancelled'))
      or (old.status='awaiting_payment' and new.status in ('confirmed','expired','cancelled'))
      or (old.status='confirmed' and new.status in ('cancelled','checked_in','no_show'))
      or (old.status='checked_in' and new.status='checked_out')
      or (old.status='checked_out' and new.status='completed')
    ) then
      raise exception 'INVALID_TRANSITION % -> %',old.status,new.status;
    end if;
  end if;
  new.updated_at:=pg_catalog.clock_timestamp();
  return new;
end $$;

create or replace function public.bookings_log_event()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_operation_key uuid;
begin
  v_operation_key:=nullif(pg_catalog.current_setting('app.booking_operation_key',true),'')::uuid;
  if tg_op='INSERT' then
    insert into public.booking_events(booking_id,from_status,to_status,actor_id,note,operation_key)
    values(new.id,null,new.status,
      nullif(pg_catalog.current_setting('app.actor_id',true),'')::uuid,
      nullif(pg_catalog.current_setting('app.note',true),''),v_operation_key);
  elsif new.status is distinct from old.status then
    insert into public.booking_events(booking_id,from_status,to_status,actor_id,note,operation_key)
    values(new.id,old.status,new.status,
      nullif(pg_catalog.current_setting('app.actor_id',true),'')::uuid,
      nullif(pg_catalog.current_setting('app.note',true),''),v_operation_key);
  end if;
  return new;
end $$;

-- This RPC is caller-bound: p_actor is intentionally absent. Property scope,
-- active identity and MFA/AAL2 are checked in the database on every call.
create function public.perform_staff_booking_operation(
  p_booking uuid,
  p_operation text,
  p_idempotency_key uuid,
  p_guest_verified boolean default false
)
returns text language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
  v_booking public.bookings%rowtype;
  v_property_timezone text;
  v_local_today date;
  v_target text;
  v_existing public.booking_events%rowtype;
  v_collected bigint:=0;
  v_refunded_original bigint:=0;
  v_refunded_rows bigint:=0;
  v_pending bigint:=0;
  v_pending_refund bigint:=0;
  v_review_count bigint:=0;
  v_currency_mismatch bigint:=0;
  v_net bigint:=0;
  v_required_units bigint:=0;
  v_active_units bigint:=0;
  v_valid_units bigint:=0;
begin
  if v_actor is null or p_booking is null or p_idempotency_key is null
     or p_operation is null or p_operation not in ('check_in','check_out','complete','no_show') then
    raise exception 'STAFF_STAY_OPERATION_INPUT_INVALID';
  end if;
  if p_operation<>'check_in' and p_guest_verified is distinct from false then
    raise exception 'STAFF_STAY_OPERATION_INPUT_INVALID';
  end if;
  if not exists (select 1 from auth.users u where u.id=v_actor
      and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until<=pg_catalog.statement_timestamp())) then
    raise exception 'STAFF_STAY_OPERATION_ACTIVE_IDENTITY_REQUIRED';
  end if;
  if (auth.jwt()->>'aal') is distinct from 'aal2'
     or not exists(select 1 from auth.mfa_factors f where f.user_id=v_actor
       and f.factor_type='totp' and f.status='verified') then
    raise exception 'STAFF_STAY_OPERATION_MFA_REQUIRED';
  end if;

  select * into v_booking from public.bookings b where b.id=p_booking for update;
  if not found then raise exception 'STAFF_STAY_OPERATION_BOOKING_NOT_FOUND'; end if;
  if not exists(select 1 from public.user_roles r where r.user_id=v_actor and (
      (r.property_id is null and r.role in ('owner','admin'))
      or (r.property_id=v_booking.property_id and r.role in ('admin','staff'))
    )) then
    raise exception 'STAFF_STAY_OPERATION_FORBIDDEN';
  end if;

  v_target:=case p_operation
    when 'check_in' then 'checked_in'
    when 'check_out' then 'checked_out'
    when 'complete' then 'completed'
    when 'no_show' then 'no_show' end;

  select * into v_existing from public.booking_events e
    where e.booking_id=p_booking and e.operation_key=p_idempotency_key;
  if found then
    if v_existing.actor_id is distinct from v_actor or v_existing.to_status is distinct from v_target then
      raise exception 'STAFF_STAY_OPERATION_IDEMPOTENCY_CONFLICT';
    end if;
    return v_existing.to_status;
  end if;

  select p.timezone into v_property_timezone
    from public.properties p where p.id=v_booking.property_id;
  if v_property_timezone is null or not exists (
      select 1 from pg_catalog.pg_timezone_names z where z.name=v_property_timezone) then
    raise exception 'STAFF_STAY_OPERATION_PROPERTY_TIMEZONE_INVALID';
  end if;
  v_local_today:=(pg_catalog.clock_timestamp() at time zone v_property_timezone)::date;

  if p_operation='check_in' then
    if v_booking.status<>'confirmed' then raise exception 'STAFF_STAY_OPERATION_STATUS_CONFLICT'; end if;
    if v_local_today<v_booking.arrival or v_local_today>=v_booking.departure then
      raise exception 'STAFF_STAY_OPERATION_OUTSIDE_CHECKIN_WINDOW';
    end if;
    if p_guest_verified is distinct from true then
      raise exception 'STAFF_STAY_OPERATION_GUEST_VERIFICATION_REQUIRED';
    end if;
    perform a.id from public.unit_allocations a
      where a.booking_id=p_booking and a.status='active'
      order by a.unit_id,a.id for update;
    select count(*) into v_required_units from public.booking_units bu
      where bu.booking_id=p_booking;
    select count(*) into v_active_units from public.unit_allocations a
      where a.booking_id=p_booking and a.status='active';
    select count(*) into v_valid_units
      from public.booking_units bu
      join public.units u on u.id=bu.unit_id
      join public.unit_allocations a on a.booking_id=bu.booking_id and a.unit_id=bu.unit_id
      where bu.booking_id=p_booking and u.property_id=v_booking.property_id and u.is_active
        and a.kind='booking' and a.status='active'
        and a.stay=pg_catalog.daterange(v_booking.arrival,v_booking.departure,'[)');
    if v_required_units=0 or v_required_units<>v_active_units
       or v_required_units<>v_valid_units then
      raise exception 'STAFF_STAY_OPERATION_INVENTORY_NOT_ALLOCATED';
    end if;
  elsif p_operation in ('check_out','complete') then
    if (p_operation='check_out' and v_booking.status<>'checked_in')
       or (p_operation='complete' and v_booking.status<>'checked_out') then
      raise exception 'STAFF_STAY_OPERATION_STATUS_CONFLICT';
    end if;
    if v_local_today<v_booking.departure then
      raise exception 'STAFF_STAY_OPERATION_BEFORE_DEPARTURE';
    end if;
    if exists(select 1 from public.guest_stay_requests r where r.booking_id=p_booking
        and r.status in ('submitted','information_requested','approved_pending_reconciliation')) then
      raise exception 'STAFF_STAY_OPERATION_OPEN_GUEST_REQUEST';
    end if;

    select
      coalesce(sum(p.amount_minor) filter(where p.kind<>'refund' and p.status in ('paid','refunded')),0),
      coalesce(sum(p.amount_minor) filter(where p.kind<>'refund' and p.status='refunded'),0),
      coalesce(sum(p.amount_minor) filter(where p.kind='refund' and p.status in ('paid','refunded')),0),
      coalesce(sum(p.amount_minor) filter(where p.kind<>'refund' and p.status='pending'),0),
      coalesce(sum(p.amount_minor) filter(where p.kind='refund' and p.status='pending'),0),
      count(*) filter(where p.status='review'),
      count(*) filter(where p.currency is distinct from v_booking.currency)
    into v_collected,v_refunded_original,v_refunded_rows,v_pending,
      v_pending_refund,v_review_count,v_currency_mismatch
    from public.payments p where p.booking_id=p_booking;

    if v_currency_mismatch>0 or v_review_count>0
       or (v_refunded_original>0 and v_refunded_rows>0 and v_refunded_original<>v_refunded_rows)
       or greatest(v_refunded_original,v_refunded_rows)>v_collected
       or greatest(v_refunded_original,v_refunded_rows)+v_pending_refund>v_collected then
      raise exception 'STAFF_STAY_OPERATION_LEDGER_AMBIGUOUS';
    end if;
    v_net:=v_collected-greatest(v_refunded_original,v_refunded_rows);
    if v_pending>0 or v_pending_refund>0 or v_net<>v_booking.total_minor then
      raise exception 'STAFF_STAY_OPERATION_FINANCIAL_RECONCILIATION_REQUIRED';
    end if;
  else
    if v_booking.status<>'confirmed' then raise exception 'STAFF_STAY_OPERATION_STATUS_CONFLICT'; end if;
    if v_local_today<v_booking.departure then raise exception 'STAFF_STAY_OPERATION_NO_SHOW_TOO_EARLY'; end if;
  end if;

  perform pg_catalog.set_config('app.actor_id',v_actor::text,true);
  perform pg_catalog.set_config('app.booking_operation_key',p_idempotency_key::text,true);
  perform pg_catalog.set_config('app.note',case p_operation
    when 'check_in' then 'Staff check-in completed; guest identity verified.'
    when 'check_out' then 'Staff check-out completed after financial reconciliation.'
    when 'complete' then 'Stay marked complete after check-out and request reconciliation.'
    else 'No-show recorded after the reservation departure date.' end,true);

  update public.bookings set
    status=v_target,
    check_in_guest_verified=case when p_operation='check_in' then true else check_in_guest_verified end,
    hold_expires_at=null
  where id=p_booking;

  if p_operation='no_show' then
    update public.unit_allocations set status='released'
      where booking_id=p_booking and status='active';
  end if;
  return v_target;
end $$;

-- Keep the legacy manager decision RPC from bypassing the new checkout gate.
create or replace function public.staff_decide_booking(
  p_booking uuid,p_next text,p_actor uuid,p_note text
)
returns text language plpgsql security definer set search_path='' as $$
declare b public.bookings;
begin
  if not public.is_staff(p_actor) then raise exception 'FORBIDDEN'; end if;
  select * into b from public.bookings where id=p_booking for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_next not in ('confirmed','declined','cancelled') then raise exception 'INVALID_NEXT'; end if;
  perform pg_catalog.set_config('app.actor_id',p_actor::text,true);
  perform pg_catalog.set_config('app.note',coalesce(p_note,''),true);
  update public.bookings set status=p_next,hold_expires_at=null where id=b.id;
  if p_next in ('declined','cancelled') then
    update public.unit_allocations set status='released' where booking_id=b.id and status='active';
    if b.promotion_id is not null then
    update public.promotions set redeemed_count=pg_catalog.greatest(redeemed_count-1,0)
        where id=b.promotion_id;
    end if;
  else
    update public.unit_allocations set kind='booking',expires_at=null
      where booking_id=b.id and status='active';
  end if;
  return p_next;
end $$;

revoke all on function public.perform_staff_booking_operation(uuid,text,uuid,boolean)
  from public,anon,service_role;
grant execute on function public.perform_staff_booking_operation(uuid,text,uuid,boolean)
  to authenticated;

commit;
