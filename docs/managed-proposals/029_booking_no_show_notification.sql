-- PROPOSAL ONLY. Reconcile with the approved managed schema before applying.
-- Never run this proposal directly against a hosted database.
-- Requires proposals 018, 019, 020, 021, and 026 plus the booking lifecycle contract.
-- A customer notice is queued only for a committed no-show booking event. It
-- does not create or reconcile a charge, refund, or payment obligation.
begin;

do $$
begin
  if to_regclass('public.bookings') is null
     or to_regclass('public.booking_events') is null
     or to_regclass('public.properties') is null
     or to_regclass('public.notification_outbox') is null
     or to_regclass('public.notification_email_templates') is null
     or to_regclass('public.notification_delivery_audit') is null
     or to_regprocedure('public.email_notification_template_is_valid(text,text,text)') is null
     or to_regprocedure('public.claim_notification_email_batch(integer,integer)') is null
     or to_regclass('public.notification_outbox_email_ready_idx') is null then
    raise exception 'BOOKING_NO_SHOW_NOTIFICATION_PREREQUISITE_MISSING';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid='public.notification_outbox'::regclass
      and conname='notification_outbox_event_type_check'
  ) or not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid='public.notification_email_templates'::regclass
      and conname='notification_email_templates_event_type_check'
  ) or not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid='public.notification_delivery_audit'::regclass
      and conname='notification_delivery_audit_target_check'
  ) then
    raise exception 'BOOKING_NO_SHOW_NOTIFICATION_CONSTRAINT_BASELINE_MISSING';
  end if;
  if exists (
    select 1 from public.notification_email_templates where event_type='booking.no_show'
  ) or to_regprocedure('public.enqueue_booking_no_show_email()') is not null
     or exists (
       select 1 from pg_catalog.pg_trigger
       where not tgisinternal and tgname='booking_no_show_email_enqueue'
     ) then
    raise exception 'BOOKING_NO_SHOW_NOTIFICATION_OBJECT_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;
  if position('booking.no_show' in pg_catalog.pg_get_constraintdef((
    select oid from pg_catalog.pg_constraint
    where conrelid='public.notification_outbox'::regclass
      and conname='notification_outbox_event_type_check'
  )))>0 or position('booking.no_show' in pg_catalog.pg_get_constraintdef((
    select oid from pg_catalog.pg_constraint
    where conrelid='public.notification_email_templates'::regclass
      and conname='notification_email_templates_event_type_check'
  )))>0 then
    raise exception 'BOOKING_NO_SHOW_NOTIFICATION_EVENT_ALREADY_ALLOWED_REVIEW_SCHEMA';
  end if;
  if position('booking.no_show' in pg_catalog.pg_get_constraintdef((
    select oid from pg_catalog.pg_constraint
    where conrelid='public.notification_delivery_audit'::regclass
      and conname='notification_delivery_audit_target_check'
  )))>0 then
    raise exception 'BOOKING_NO_SHOW_NOTIFICATION_AUDIT_TARGET_ALREADY_ALLOWED_REVIEW_SCHEMA';
  end if;
end $$;

alter table public.notification_outbox
  drop constraint notification_outbox_event_type_check;
alter table public.notification_outbox
  add constraint notification_outbox_event_type_check check (event_type in (
    'payment.confirmed','payment.manual_review','booking.amended','booking.cancelled',
    'booking.confirmed','booking.check_in_reminder','booking.checked_in',
    'booking.check_out_reminder','booking.checked_out','booking.no_show','review.invitation',
    'vendor.application_submitted','vendor.application_needs_information',
    'vendor.application_approved','vendor.application_rejected',
    'support.ticket_updated','message.unread',
    'stay_request.submitted','stay_request.information_requested',
    'stay_request.approved_pending_reconciliation','stay_request.declined',
    'stay_request.withdrawn','operations.task_created','operations.task_assigned',
    'operations.task_ready_for_inspection','operations.task_rework_requested',
    'operations.task_completed'
  ));

alter table public.notification_email_templates
  drop constraint notification_email_templates_event_type_check;
alter table public.notification_email_templates
  add constraint notification_email_templates_event_type_check check (event_type in (
    'payment.confirmed','booking.amended','booking.cancelled','booking.confirmed',
    'booking.check_in_reminder','booking.checked_in','booking.check_out_reminder',
    'booking.checked_out','booking.no_show','review.invitation',
    'vendor.application_submitted','vendor.application_needs_information',
    'vendor.application_approved','vendor.application_rejected',
    'support.ticket_updated','message.unread',
    'stay_request.submitted','stay_request.information_requested',
    'stay_request.approved_pending_reconciliation','stay_request.declined',
    'stay_request.withdrawn','operations.task_created','operations.task_assigned',
    'operations.task_ready_for_inspection','operations.task_rework_requested',
    'operations.task_completed'
  ));

alter table public.notification_delivery_audit
  drop constraint notification_delivery_audit_target_check;
alter table public.notification_delivery_audit
  add constraint notification_delivery_audit_target_check check (target in (
    'delivery','payment.confirmed','payment.manual_review','booking.amended',
    'booking.cancelled','booking.confirmed','booking.check_in_reminder',
    'booking.checked_in','booking.check_out_reminder','booking.checked_out',
    'booking.no_show','review.invitation','vendor.application_submitted',
    'vendor.application_needs_information','vendor.application_approved',
    'vendor.application_rejected','support.ticket_updated','message.unread',
    'stay_request.submitted','stay_request.information_requested',
    'stay_request.approved_pending_reconciliation','stay_request.declined',
    'stay_request.withdrawn','operations.task_created','operations.task_assigned',
    'operations.task_ready_for_inspection','operations.task_rework_requested',
    'operations.task_completed'
  ));

drop index public.notification_outbox_email_ready_idx;
create index notification_outbox_email_ready_idx
  on public.notification_outbox(available_at,id)
  where delivered_at is null and failed_at is null and event_type in (
    'payment.confirmed','booking.amended','booking.cancelled','booking.confirmed',
    'booking.check_in_reminder','booking.checked_in','booking.check_out_reminder',
    'booking.checked_out','booking.no_show','review.invitation',
    'vendor.application_submitted','vendor.application_needs_information',
    'vendor.application_approved','vendor.application_rejected',
    'support.ticket_updated','message.unread',
    'stay_request.submitted','stay_request.information_requested',
    'stay_request.approved_pending_reconciliation','stay_request.declined',
    'stay_request.withdrawn','operations.task_created','operations.task_assigned',
    'operations.task_ready_for_inspection','operations.task_rework_requested',
    'operations.task_completed'
  );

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
  elsif p_event_type in ('booking.checked_out','booking.no_show','review.invitation') then
    v_allowed:=array['bookingReference','propertyName'];
  elsif p_event_type='booking.confirmed' then
    v_allowed:=array['bookingReference','propertyName','arrival','departure','checkInTime','checkOutTime'];
  elsif p_event_type='booking.check_in_reminder' then
    v_allowed:=array['bookingReference','propertyName','arrival','checkInTime'];
  elsif p_event_type in ('booking.checked_in','booking.check_out_reminder') then
    v_allowed:=array['bookingReference','propertyName','departure','checkOutTime'];
  elsif p_event_type in (
    'vendor.application_submitted','vendor.application_needs_information',
    'vendor.application_approved','vendor.application_rejected'
  ) then
    v_allowed:=array['applicationReference'];
  elsif p_event_type='support.ticket_updated' then
    v_allowed:=array['supportReference','status'];
  elsif p_event_type='message.unread' then
    v_allowed:=array['supportReference'];
  elsif p_event_type in (
    'stay_request.submitted','stay_request.information_requested',
    'stay_request.approved_pending_reconciliation','stay_request.declined',
    'stay_request.withdrawn'
  ) then
    v_allowed:=array['bookingReference','propertyName','requestReference','requestType','status','version'];
  elsif p_event_type in (
    'operations.task_created','operations.task_assigned',
    'operations.task_ready_for_inspection','operations.task_rework_requested',
    'operations.task_completed'
  ) then
    v_allowed:=array['taskReference','taskType'];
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

insert into public.notification_email_templates(event_type,subject_template,text_template)
values (
  'booking.no_show',
  'No-show recorded for reservation {{bookingReference}}',
  'The property recorded reservation {{bookingReference}} at {{propertyName}} as a no-show. Contact the property team if you believe this is incorrect. Any payment or refund update will be shared separately after reconciliation.'
);

create function public.enqueue_booking_no_show_email()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.to_status<>'no_show' then return new; end if;
  insert into public.notification_outbox(event_key,event_type,booking_id,payload)
  select 'booking-no-show:' || b.id::text,'booking.no_show',b.id,
    jsonb_build_object('propertyName',p.name)
  from public.bookings b
  join public.properties p on p.id=b.property_id
  where b.id=new.booking_id and not b.is_demo and not p.is_demo
  on conflict (event_key) do nothing;
  return new;
end $$;
revoke all on function public.enqueue_booking_no_show_email() from public,anon,authenticated,service_role;

create trigger booking_no_show_email_enqueue
  after insert on public.booking_events
  for each row when (new.to_status='no_show')
  execute function public.enqueue_booking_no_show_email();

commit;
