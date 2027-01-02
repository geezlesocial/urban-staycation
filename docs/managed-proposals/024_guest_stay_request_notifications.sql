-- PROPOSAL ONLY. Apply only through the reviewed managed-schema workflow.
-- Requires proposals 016-022. This queues email after an authorized request
-- event; it does not change a booking, payment, refund, or inventory.
begin;

do $$
declare
  v_outbox_check text;
  v_template_check text;
  v_audit_check text;
  v_ready_index text;
begin
  if to_regclass('public.notification_outbox') is null
     or to_regclass('public.notification_email_templates') is null
     or to_regclass('public.notification_delivery_audit') is null
     or to_regclass('public.guest_stay_requests') is null
     or to_regclass('public.guest_stay_request_events') is null
     or to_regclass('public.bookings') is null
     or to_regclass('public.properties') is null
     or to_regprocedure('public.email_notification_template_is_valid(text,text,text)') is null then
    raise exception 'GUEST_STAY_REQUEST_EMAIL_BASELINE_MISSING';
  end if;
  if exists (select 1 from pg_catalog.pg_trigger
    where tgrelid='public.guest_stay_request_events'::regclass
      and tgname='guest_stay_request_email_enqueue' and not tgisinternal)
     or exists(select 1 from public.notification_email_templates
       where event_type like 'stay_request.%') then
    raise exception 'GUEST_STAY_REQUEST_EMAIL_OBJECT_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;

  select pg_catalog.pg_get_constraintdef(oid) into v_outbox_check
    from pg_catalog.pg_constraint
   where conrelid='public.notification_outbox'::regclass
     and conname='notification_outbox_event_type_check' and contype='c';
  select pg_catalog.pg_get_constraintdef(oid) into v_template_check
    from pg_catalog.pg_constraint
   where conrelid='public.notification_email_templates'::regclass
     and conname='notification_email_templates_event_type_check' and contype='c';
  select pg_catalog.pg_get_constraintdef(oid) into v_audit_check
    from pg_catalog.pg_constraint
   where conrelid='public.notification_delivery_audit'::regclass
     and conname='notification_delivery_audit_target_check' and contype='c';
  select pg_catalog.pg_get_indexdef(indexrelid) into v_ready_index
    from pg_catalog.pg_index
   where indexrelid='public.notification_outbox_email_ready_idx'::regclass;
  if v_outbox_check is null or position('message.unread' in v_outbox_check)=0
     or v_template_check is null or position('message.unread' in v_template_check)=0
     or v_audit_check is null or position('message.unread' in v_audit_check)=0
     or v_ready_index is null or position('message.unread' in v_ready_index)=0 then
    raise exception 'GUEST_STAY_REQUEST_EMAIL_CONTRACT_DRIFT';
  end if;
end $$;

alter table public.notification_outbox
  drop constraint notification_outbox_event_type_check;
alter table public.notification_outbox
  add constraint notification_outbox_event_type_check check (event_type in (
    'payment.confirmed','payment.manual_review','booking.amended','booking.cancelled',
    'booking.confirmed','booking.check_in_reminder','booking.checked_in',
    'booking.check_out_reminder','booking.checked_out','review.invitation',
    'vendor.application_submitted','vendor.application_needs_information',
    'vendor.application_approved','vendor.application_rejected',
    'support.ticket_updated','message.unread',
    'stay_request.submitted','stay_request.information_requested',
    'stay_request.approved_pending_reconciliation','stay_request.declined',
    'stay_request.withdrawn'
  ));

alter table public.notification_outbox
  drop constraint notification_outbox_non_booking_recipient_check;
alter table public.notification_outbox
  add constraint notification_outbox_non_booking_recipient_check check (
    event_type not in (
      'vendor.application_submitted','vendor.application_needs_information',
      'vendor.application_approved','vendor.application_rejected',
      'support.ticket_updated','message.unread',
      'stay_request.submitted','stay_request.information_requested',
      'stay_request.approved_pending_reconciliation','stay_request.declined',
      'stay_request.withdrawn'
    ) or (booking_id is null and recipient_user_id is not null)
  );

alter table public.notification_email_templates
  drop constraint notification_email_templates_event_type_check;
alter table public.notification_email_templates
  add constraint notification_email_templates_event_type_check check (event_type in (
    'payment.confirmed','booking.amended','booking.cancelled','booking.confirmed',
    'booking.check_in_reminder','booking.checked_in','booking.check_out_reminder',
    'booking.checked_out','review.invitation','vendor.application_submitted',
    'vendor.application_needs_information','vendor.application_approved',
    'vendor.application_rejected','support.ticket_updated','message.unread',
    'stay_request.submitted','stay_request.information_requested',
    'stay_request.approved_pending_reconciliation','stay_request.declined',
    'stay_request.withdrawn'
  ));

alter table public.notification_delivery_audit
  drop constraint notification_delivery_audit_target_check;
alter table public.notification_delivery_audit
  add constraint notification_delivery_audit_target_check check (target in (
    'delivery','payment.confirmed','booking.amended','booking.cancelled',
    'booking.confirmed','booking.check_in_reminder','booking.checked_in',
    'booking.check_out_reminder','booking.checked_out','review.invitation',
    'vendor.application_submitted','vendor.application_needs_information',
    'vendor.application_approved','vendor.application_rejected',
    'support.ticket_updated','message.unread',
    'stay_request.submitted','stay_request.information_requested',
    'stay_request.approved_pending_reconciliation','stay_request.declined',
    'stay_request.withdrawn'
  ));

drop index public.notification_outbox_email_ready_idx;
create index notification_outbox_email_ready_idx
  on public.notification_outbox(available_at,id)
  where delivered_at is null and failed_at is null and event_type in (
    'payment.confirmed','booking.amended','booking.cancelled','booking.confirmed',
    'booking.check_in_reminder','booking.checked_in','booking.check_out_reminder',
    'booking.checked_out','review.invitation','vendor.application_submitted',
    'vendor.application_needs_information','vendor.application_approved',
    'vendor.application_rejected','support.ticket_updated','message.unread',
    'stay_request.submitted','stay_request.information_requested',
    'stay_request.approved_pending_reconciliation','stay_request.declined',
    'stay_request.withdrawn'
  );

create or replace function public.email_notification_template_is_valid(
  p_event_type text,p_subject text,p_body text
) returns boolean language plpgsql immutable set search_path='' as $$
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
  elsif p_event_type in ('booking.checked_out','review.invitation') then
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
values
  ('stay_request.submitted','Stay request {{requestReference}} received',
   'We received your {{requestType}} request for reservation {{bookingReference}} at {{propertyName}}. Sign in to track its status.'),
  ('stay_request.information_requested','More information requested for {{requestReference}}',
   'Our team needs more information about your {{requestType}} request for reservation {{bookingReference}}. Sign in to respond.'),
  ('stay_request.approved_pending_reconciliation','Request {{requestReference}} approved for review',
   'Your {{requestType}} request for reservation {{bookingReference}} was approved pending pricing and availability reconciliation. No reservation change has been made yet.'),
  ('stay_request.declined','Update to stay request {{requestReference}}',
   'A decision was recorded for your {{requestType}} request for reservation {{bookingReference}}. Sign in to review the status and staff message.'),
  ('stay_request.withdrawn','Stay request {{requestReference}} withdrawn',
   'Your {{requestType}} request for reservation {{bookingReference}} was withdrawn.');

create function public.enqueue_guest_stay_request_email()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_event_type text;
begin
  v_event_type:=case
    when new.from_status is null and new.to_status='submitted'
      then 'stay_request.submitted'
    when new.to_status='information_requested'
      and new.from_status in ('submitted','information_requested')
      then 'stay_request.information_requested'
    when new.to_status='approved_pending_reconciliation'
      and new.from_status in ('submitted','information_requested')
      then 'stay_request.approved_pending_reconciliation'
    when new.to_status='declined'
      and new.from_status in ('submitted','information_requested')
      then 'stay_request.declined'
    when new.to_status='withdrawn'
      and new.from_status in ('submitted','information_requested')
      then 'stay_request.withdrawn'
    else null
  end;
  if v_event_type is null then return new; end if;
  insert into public.notification_outbox(event_key,event_type,recipient_user_id,payload)
  select 'stay-request-event:' || new.id::text,v_event_type,r.requester_user_id,
    jsonb_build_object(
      'bookingReference',b.reference,
      'propertyName',p.name,
      'requestReference','REQ-' || upper(substr(replace(r.id::text,'-',''),1,10)),
      'requestType',r.request_type,
      'status',new.to_status,
      'version',new.request_version
    )
  from public.guest_stay_requests r
  join public.bookings b on b.id=r.booking_id
  join public.properties p on p.id=r.property_id
  where r.id=new.request_id and not b.is_demo and not p.is_demo
  on conflict(event_key) do nothing;
  return new;
end $$;
create trigger guest_stay_request_email_enqueue
  after insert on public.guest_stay_request_events
  for each row execute function public.enqueue_guest_stay_request_email();

revoke all on function public.enqueue_guest_stay_request_email() from public,anon,authenticated,service_role;

commit;
