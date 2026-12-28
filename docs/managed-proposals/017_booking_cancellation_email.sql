-- PROPOSAL ONLY. Do not add to Supabase migrations or apply to a hosted
-- project until the managed-schema approval workflow accepts this exact file.
-- Requires 004_atomic_payment_settlement.sql, 005_transactional_booking_amendments.sql,
-- and 016_transactional_email_delivery.sql.
begin;

do $$
declare
  v_outbox_check text;
  v_template_check text;
  v_audit_target_check text;
  v_ready_index text;
begin
  if to_regclass('public.notification_outbox') is null
     or to_regclass('public.notification_email_templates') is null
     or to_regclass('public.notification_delivery_audit') is null
     or to_regclass('public.notification_delivery_settings') is null
     or to_regclass('public.booking_events') is null
     or to_regclass('public.bookings') is null
     or to_regprocedure('public.bookings_log_event()') is null
     or to_regprocedure('public.claim_notification_email_batch(integer,integer)') is null
     or to_regprocedure('public.read_notification_delivery_history(integer)') is null
     or to_regprocedure('public.email_notification_template_is_valid(text,text,text)') is null then
    raise exception 'BOOKING_CANCELLED_EMAIL_BASELINE_MISSING';
  end if;

  if not exists (
       select 1 from information_schema.columns
       where table_schema='public' and table_name='bookings' and column_name='is_demo'
     )
     or not exists (
       select 1 from information_schema.columns
       where table_schema='public' and table_name='bookings' and column_name='guest_email'
     )
     or not exists (
       select 1 from information_schema.columns
       where table_schema='public' and table_name='bookings' and column_name='arrival'
     )
     or not exists (
       select 1 from information_schema.columns
       where table_schema='public' and table_name='bookings' and column_name='departure'
     )
     or not exists (
       select 1 from information_schema.columns
       where table_schema='public' and table_name='booking_events' and column_name='to_status'
     )
     or not exists (
       select 1 from pg_catalog.pg_index i
       where i.indrelid='public.notification_outbox'::regclass
         and i.indisunique
         and pg_catalog.pg_get_indexdef(i.indexrelid) like '%(event_key)%'
     ) then
    raise exception 'BOOKING_CANCELLED_EMAIL_COLUMN_OR_IDEMPOTENCY_BASELINE_CHANGED';
  end if;

  if to_regprocedure('public.enqueue_booking_cancelled_email()') is not null
     or exists (
       select 1 from pg_catalog.pg_trigger
       where tgrelid='public.booking_events'::regclass
         and tgname='booking_events_enqueue_cancelled_email'
         and not tgisinternal
     ) then
    raise exception 'BOOKING_CANCELLED_EMAIL_OBJECT_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;

  select pg_catalog.pg_get_constraintdef(c.oid) into v_outbox_check
  from pg_catalog.pg_constraint c
  where c.conrelid='public.notification_outbox'::regclass
    and c.conname='notification_outbox_event_type_check'
    and c.contype='c';
  if v_outbox_check is null
     or v_outbox_check not like '%payment.confirmed%'
     or v_outbox_check not like '%payment.manual_review%'
     or v_outbox_check not like '%booking.amended%'
     or v_outbox_check like '%booking.cancelled%' then
    raise exception 'BOOKING_CANCELLED_EMAIL_OUTBOX_CONTRACT_CHANGED';
  end if;

  select pg_catalog.pg_get_constraintdef(c.oid) into v_template_check
  from pg_catalog.pg_constraint c
  where c.conrelid='public.notification_email_templates'::regclass
    and c.conname='notification_email_templates_event_type_check'
    and c.contype='c';
  if v_template_check is null
     or v_template_check not like '%payment.confirmed%'
     or v_template_check not like '%booking.amended%'
     or v_template_check like '%booking.cancelled%' then
    raise exception 'BOOKING_CANCELLED_EMAIL_TEMPLATE_CONTRACT_CHANGED';
  end if;

  select pg_catalog.pg_get_constraintdef(c.oid) into v_audit_target_check
  from pg_catalog.pg_constraint c
  where c.conrelid='public.notification_delivery_audit'::regclass
    and c.conname='notification_delivery_audit_target_check'
    and c.contype='c';
  if v_audit_target_check is null
     or v_audit_target_check not like '%delivery%'
     or v_audit_target_check not like '%payment.confirmed%'
     or v_audit_target_check not like '%booking.amended%'
     or v_audit_target_check like '%booking.cancelled%' then
    raise exception 'BOOKING_CANCELLED_EMAIL_AUDIT_TARGET_CONTRACT_CHANGED';
  end if;

  select pg_catalog.pg_get_indexdef(i.indexrelid) into v_ready_index
  from pg_catalog.pg_index i
  where i.indexrelid='public.notification_outbox_email_ready_idx'::regclass
    and i.indrelid='public.notification_outbox'::regclass;
  if v_ready_index is null
     or v_ready_index not like '%payment.confirmed%'
     or v_ready_index not like '%booking.amended%'
     or v_ready_index like '%booking.cancelled%' then
    raise exception 'BOOKING_CANCELLED_EMAIL_READY_INDEX_CHANGED';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_trigger t
    join pg_catalog.pg_proc p on p.oid=t.tgfoid
    where t.tgrelid='public.bookings'::regclass
      and t.tgname='bookings_log_event'
      and not t.tgisinternal
      and p.oid='public.bookings_log_event()'::regprocedure
  ) then
    raise exception 'BOOKING_CANCELLED_EMAIL_AUDIT_TRIGGER_MISSING';
  end if;
end $$;

alter table public.notification_outbox
  drop constraint notification_outbox_event_type_check;
alter table public.notification_outbox
  add constraint notification_outbox_event_type_check
  check (event_type in ('payment.confirmed','payment.manual_review','booking.amended','booking.cancelled'));

alter table public.notification_email_templates
  drop constraint notification_email_templates_event_type_check;
alter table public.notification_email_templates
  add constraint notification_email_templates_event_type_check
  check (event_type in ('payment.confirmed','booking.amended','booking.cancelled'));

alter table public.notification_delivery_audit
  drop constraint notification_delivery_audit_target_check;
alter table public.notification_delivery_audit
  add constraint notification_delivery_audit_target_check
  check (target in ('delivery','payment.confirmed','booking.amended','booking.cancelled'));

insert into public.notification_email_templates(event_type,subject_template,text_template)
values (
  'booking.cancelled',
  'Reservation {{bookingReference}} was cancelled',
  'Reservation {{bookingReference}} for {{arrival}} to {{departure}} was cancelled.'
);

drop index public.notification_outbox_email_ready_idx;
create index notification_outbox_email_ready_idx
  on public.notification_outbox(available_at,id)
  where delivered_at is null and failed_at is null
    and event_type in ('payment.confirmed','booking.amended','booking.cancelled');

create or replace function public.email_notification_template_is_valid(
  p_event_type text,p_subject text,p_body text
) returns boolean
language plpgsql immutable set search_path='' as $$
declare
  v_allowed text[];
  v_all text;
  v_match text;
begin
  if p_event_type='payment.confirmed' then
    v_allowed:=array['bookingReference','amount'];
  elsif p_event_type='booking.amended' then
    v_allowed:=array['bookingReference','arrival','departure','total'];
  elsif p_event_type='booking.cancelled' then
    v_allowed:=array['bookingReference','arrival','departure'];
  else
    return false;
  end if;
  if p_subject is null or p_body is null or length(p_subject) not between 1 and 180
     or length(p_body) not between 1 and 10000 or p_subject ~ '[[:cntrl:]]' then
    return false;
  end if;
  v_all:=p_subject || E'\n' || p_body;
  if pg_catalog.regexp_replace(v_all,'\{\{[A-Za-z][A-Za-z0-9]*\}\}','','g') ~ '[{}]' then
    return false;
  end if;
  for v_match in select m[1] from pg_catalog.regexp_matches(
    v_all,'\{\{([A-Za-z][A-Za-z0-9]*)\}\}','g') as m
  loop
    if not (v_match=any(v_allowed)) then return false; end if;
  end loop;
  return true;
end $$;

create or replace function public.claim_notification_email_batch(
  p_limit integer default 10,p_lease_seconds integer default 90
) returns table(id bigint,event_key text,event_type text,booking_reference text,
  recipient_email text,payload jsonb,attempt_number integer,lease_token uuid)
language plpgsql security definer set search_path='' as $$
begin
  if p_limit is null or p_limit not between 1 and 25
     or p_lease_seconds is null or p_lease_seconds not between 30 and 300 then
    raise exception 'EMAIL_DELIVERY_CLAIM_LIMIT_INVALID';
  end if;
  update public.notification_outbox o set failed_at=clock_timestamp(),
    last_error='attempt_limit_reached',lease_token=null,lease_expires_at=null
    where o.event_type in ('payment.confirmed','booking.amended','booking.cancelled')
      and o.delivered_at is null and o.failed_at is null and o.attempts>=8
      and o.available_at<=clock_timestamp()
      and (o.lease_expires_at is null or o.lease_expires_at<=clock_timestamp());
  return query
    with candidates as (
      select o.id from public.notification_outbox o
      join public.bookings b on b.id=o.booking_id
      where o.event_type in ('payment.confirmed','booking.amended','booking.cancelled')
        and o.delivered_at is null and o.failed_at is null
        and o.attempts<8
        and o.available_at<=clock_timestamp()
        and (o.lease_expires_at is null or o.lease_expires_at<=clock_timestamp())
      order by o.available_at,o.id
      for update of o skip locked limit p_limit
    ), claimed as (
      update public.notification_outbox o set lease_token=pg_catalog.gen_random_uuid(),
        lease_expires_at=clock_timestamp()+pg_catalog.make_interval(secs=>p_lease_seconds),
        claimed_at=clock_timestamp(),attempts=o.attempts+1
      from candidates c where o.id=c.id
      returning o.id,o.event_key,o.event_type,o.booking_id,o.payload,o.attempts,o.lease_token
    )
    select c.id,c.event_key,c.event_type,b.reference,b.guest_email,c.payload,
      c.attempts,c.lease_token from claimed c
      join public.bookings b on b.id=c.booking_id;
end $$;

create or replace function public.read_notification_delivery_history(p_limit integer default 50)
returns table(event_key text,event_type text,delivery_status text,attempts integer,
  created_at timestamptz,delivered_at timestamptz,failed_at timestamptz,
  provider text,provider_message_id text,error_code text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.access_global_manager() or auth.jwt()->>'aal' is distinct from 'aal2' then
    raise exception 'EMAIL_DELIVERY_ADMIN_MFA_REQUIRED';
  end if;
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'EMAIL_DELIVERY_LIMIT_INVALID';
  end if;
  return query
    select o.event_key,o.event_type,
      case when o.delivered_at is not null then 'sent'
        when o.failed_at is not null then 'failed'
        when o.lease_token is not null then 'processing' else 'queued' end,
      o.attempts,o.created_at,o.delivered_at,o.failed_at,a.provider,a.provider_message_id,
      coalesce(a.error_code,o.last_error)
    from public.notification_outbox o
    left join lateral (select x.provider,x.provider_message_id,x.error_code
      from public.notification_delivery_attempts x where x.outbox_id=o.id
      order by x.attempt_number desc limit 1) a on true
    where o.event_type in ('payment.confirmed','booking.amended','booking.cancelled')
    order by o.created_at desc,o.id desc limit p_limit;
end $$;

create function public.enqueue_booking_cancelled_email()
returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.to_status='cancelled' then
    insert into public.notification_outbox(event_key,event_type,booking_id,payload)
    select 'booking-cancelled:' || new.id::text,'booking.cancelled',b.id,
      jsonb_build_object('arrival',b.arrival::text,'departure',b.departure::text)
    from public.bookings b
    where b.id=new.booking_id and not b.is_demo
    on conflict (event_key) do nothing;
  end if;
  return new;
end $$;

create trigger booking_events_enqueue_cancelled_email
  after insert on public.booking_events
  for each row execute function public.enqueue_booking_cancelled_email();

revoke all on function public.enqueue_booking_cancelled_email() from public,anon,authenticated,service_role;

commit;
