-- PROPOSAL ONLY. Do not apply to a hosted database until this exact proposal
-- is reconciled and approved through the managed-schema workflow.
-- Requires proposals 019, 020, 021, 024, 025 and the existing booking contract.
begin;

do $$
begin
  if to_regclass('public.unit_operational_tasks') is null
     or to_regclass('public.unit_operational_task_events') is null
     or to_regclass('public.notification_outbox') is null
     or to_regclass('public.notification_email_templates') is null
     or to_regclass('public.notification_delivery_audit') is null
     or to_regprocedure('public.email_notification_template_is_valid(text,text,text)') is null
     or to_regprocedure('public.email_notification_preference_enabled(uuid,text)') is null
     or to_regprocedure('public.claim_notification_email_batch(integer,integer)') is null
     or to_regprocedure('public.enqueue_guest_stay_request_email()') is null then
    raise exception 'UNIT_OPERATIONS_EMAIL_PREREQUISITE_MISSING';
  end if;
  if exists (
    select 1 from public.notification_email_templates
    where event_type in (
      'operations.task_created','operations.task_assigned',
      'operations.task_ready_for_inspection','operations.task_rework_requested',
      'operations.task_completed'
    )
  ) or to_regprocedure('public.enqueue_unit_operation_email()') is not null
     or to_regprocedure('public.enqueue_housekeeping_task_created_email()') is not null then
    raise exception 'UNIT_OPERATIONS_EMAIL_OBJECT_ALREADY_EXISTS_REVIEW_SCHEMA';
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
    'stay_request.withdrawn','operations.task_created','operations.task_assigned',
    'operations.task_ready_for_inspection','operations.task_rework_requested',
    'operations.task_completed'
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
      'stay_request.withdrawn','operations.task_created','operations.task_assigned',
      'operations.task_ready_for_inspection','operations.task_rework_requested',
      'operations.task_completed'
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
    'review.invitation','vendor.application_submitted',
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
    'booking.checked_out','review.invitation','vendor.application_submitted',
    'vendor.application_needs_information','vendor.application_approved',
    'vendor.application_rejected','support.ticket_updated','message.unread',
    'stay_request.submitted','stay_request.information_requested',
    'stay_request.approved_pending_reconciliation','stay_request.declined',
    'stay_request.withdrawn','operations.task_created','operations.task_assigned',
    'operations.task_ready_for_inspection','operations.task_rework_requested',
    'operations.task_completed'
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
values
  ('operations.task_created','Housekeeping task {{taskReference}} ready for assignment',
   'A completed check-out created a housekeeping task. Sign in to assign and track the unit turnover.'),
  ('operations.task_assigned','Operational task {{taskReference}} assigned',
   'A {{taskType}} task was assigned to you. Sign in to view its schedule and status.'),
  ('operations.task_ready_for_inspection','Task {{taskReference}} needs inspection',
   'A {{taskType}} task is ready for an independent inspection. Sign in to review the unit.'),
  ('operations.task_rework_requested','Task {{taskReference}} needs more work',
   'The {{taskType}} task needs additional work before it can be marked ready. Sign in to review the task.'),
  ('operations.task_completed','Task {{taskReference}} passed inspection',
   'The {{taskType}} task passed inspection. Sign in to review the updated unit readiness.' );

create function public.enqueue_housekeeping_task_created_email()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_property uuid;
  v_booking_reference text;
  v_suppressed boolean;
  v_task_reference text;
begin
  if new.task_type<>'housekeeping' or new.source_event_id is null then return new; end if;
  select u.property_id,b.reference,(coalesce(b.is_demo,false) or coalesce(p.is_demo,false))
    into v_property,v_booking_reference,v_suppressed
  from public.units u
  join public.bookings b on b.id=new.booking_id
  join public.properties p on p.id=u.property_id
  where u.id=new.unit_id;
  if v_property is null or v_suppressed then return new; end if;
  v_task_reference:='OPS-' || upper(substr(replace(new.id::text,'-',''),1,10));
  insert into public.notification_outbox(event_key,event_type,recipient_user_id,payload)
  select 'unit-task-created:' || new.id::text || ':' || r.user_id::text,
    'operations.task_created',r.user_id,
    jsonb_build_object(
      'bookingReference',v_task_reference,
      'taskReference',v_task_reference,
      'taskType',new.task_type
    )
  from (
    select distinct ur.user_id from public.user_roles ur
    where (ur.property_id is null and ur.role in ('owner','admin'))
       or (ur.property_id=v_property and ur.role in ('owner','admin','staff'))
  ) r
  on conflict(event_key) do nothing;
  return new;
end $$;

create trigger unit_operational_task_created_email_enqueue
  after insert on public.unit_operational_tasks
  for each row execute function public.enqueue_housekeeping_task_created_email();

create function public.enqueue_unit_operation_email()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_task public.unit_operational_tasks%rowtype;
  v_property uuid;
  v_suppressed boolean;
  v_event_type text;
  v_task_reference text;
begin
  v_event_type:=case new.action
    when 'assign' then 'operations.task_assigned'
    when 'work_completed' then 'operations.task_ready_for_inspection'
    when 'inspection_fail' then 'operations.task_rework_requested'
    when 'inspection_pass' then 'operations.task_completed'
    else null
  end;
  if v_event_type is null then return new; end if;
  select t.* into v_task from public.unit_operational_tasks t where t.id=new.task_id;
  if not found then raise exception 'UNIT_OPERATION_EMAIL_TASK_MISSING'; end if;
  select u.property_id,coalesce(p.is_demo,false) into v_property,v_suppressed
    from public.units u join public.properties p on p.id=u.property_id
    where u.id=v_task.unit_id;
  if v_property is null or v_suppressed then return new; end if;
  v_task_reference:='OPS-' || upper(substr(replace(v_task.id::text,'-',''),1,10));

  if new.action='work_completed' then
    insert into public.notification_outbox(event_key,event_type,recipient_user_id,payload)
    select 'unit-task-event:' || new.id::text || ':' || recipients.user_id::text,
      v_event_type,recipients.user_id,
      jsonb_build_object(
        'bookingReference',v_task_reference,
        'taskReference',v_task_reference,
        'taskType',v_task.task_type
      )
    from (
      select distinct ur.user_id from public.user_roles ur
      where (ur.property_id is null and ur.role in ('owner','admin'))
         or (ur.property_id=v_property and ur.role in ('owner','admin','staff'))
    ) recipients
    on conflict(event_key) do nothing;
  elsif v_task.assigned_user_id is not null then
    insert into public.notification_outbox(event_key,event_type,recipient_user_id,payload)
    values(
      'unit-task-event:' || new.id::text || ':' || v_task.assigned_user_id::text,
      v_event_type,v_task.assigned_user_id,
      jsonb_build_object(
        'bookingReference',v_task_reference,
        'taskReference',v_task_reference,
        'taskType',v_task.task_type
      )
    ) on conflict(event_key) do nothing;
  end if;
  return new;
end $$;

create trigger unit_operational_task_event_email_enqueue
  after insert on public.unit_operational_task_events
  for each row execute function public.enqueue_unit_operation_email();

revoke all on function public.enqueue_housekeeping_task_created_email(),
  public.enqueue_unit_operation_email() from public,anon,authenticated,service_role;

commit;
