-- PROPOSAL ONLY. Reconcile against the current Lovable-managed schema and
-- apply only through the separately approved managed-schema workflow.
-- This proposal does not call a payment provider or activate live processing.
-- Requires proposals 001, 012, 016-021 and the core booking/payment schema.
begin;

do $$
begin
  if to_regclass('public.bookings') is null
     or to_regclass('public.properties') is null
     or to_regclass('public.payments') is null
     or to_regclass('public.notification_outbox') is null
     or to_regclass('public.notification_email_templates') is null
     or to_regclass('public.notification_delivery_audit') is null
     or to_regclass('public.notification_outbox_email_ready_idx') is null
     or to_regprocedure('public.access_global_manager()') is null
     or to_regprocedure('public.email_notification_template_is_valid(text,text,text)') is null then
    raise exception 'REFUND_RECONCILIATION_PREREQUISITE_MISSING';
  end if;
  if to_regclass('public.booking_refund_requests') is not null
     or to_regclass('public.booking_refunds') is not null
     or to_regclass('public.booking_refund_events') is not null
     or to_regclass('public.booking_refund_provider_events') is not null then
    raise exception 'REFUND_RECONCILIATION_OBJECT_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;
  if exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid='public.notification_outbox'::regclass
      and conname='notification_outbox_event_type_check'
      and position('booking.refund_settled' in pg_catalog.pg_get_constraintdef(oid))>0
  ) then raise exception 'REFUND_EMAIL_EVENT_ALREADY_ALLOWED_REVIEW_SCHEMA'; end if;
  if not exists(select 1 from pg_catalog.pg_constraint where conrelid='public.notification_outbox'::regclass and conname='notification_outbox_event_type_check')
     or not exists(select 1 from pg_catalog.pg_constraint where conrelid='public.notification_email_templates'::regclass and conname='notification_email_templates_event_type_check')
     or not exists(select 1 from pg_catalog.pg_constraint where conrelid='public.notification_delivery_audit'::regclass and conname='notification_delivery_audit_target_check') then
    raise exception 'REFUND_EMAIL_CONSTRAINT_BASELINE_MISSING';
  end if;
  if position('booking.refund_settled' in pg_catalog.pg_get_constraintdef((
       select oid from pg_catalog.pg_constraint where conrelid='public.notification_email_templates'::regclass
         and conname='notification_email_templates_event_type_check'))) > 0
     or position('booking.refund_settled' in pg_catalog.pg_get_constraintdef((
       select oid from pg_catalog.pg_constraint where conrelid='public.notification_delivery_audit'::regclass
         and conname='notification_delivery_audit_target_check'))) > 0 then
    raise exception 'REFUND_EMAIL_EVENT_ALREADY_ALLOWED_REVIEW_SCHEMA';
  end if;
end $$;

create table public.booking_refund_requests (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete restrict,
  property_id uuid not null references public.properties(id) on delete restrict,
  requester_user_id uuid not null references auth.users(id) on delete restrict,
  idempotency_key uuid not null,
  requested_amount_minor integer not null check (requested_amount_minor>0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  reason text not null check (length(btrim(reason)) between 10 and 1000),
  status text not null default 'submitted' check (status in (
    'submitted','approved_pending_reconciliation','declined','withdrawn'
  )),
  review_message text check (review_message is null or length(review_message) between 1 and 1000),
  version integer not null default 1 check (version>0),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique (booking_id,requester_user_id,idempotency_key)
);
create index booking_refund_requests_review_idx
  on public.booking_refund_requests(created_at,id) where status='submitted';

create table public.booking_refunds (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  request_id uuid not null unique references public.booking_refund_requests(id) on delete restrict,
  booking_id uuid not null references public.bookings(id) on delete restrict,
  payment_id uuid not null references public.payments(id) on delete restrict,
  approved_by uuid not null references auth.users(id) on delete restrict,
  provider text not null,
  provider_payment_ref text not null check (length(provider_payment_ref) between 1 and 150),
  provider_refund_ref text check (provider_refund_ref is null or length(provider_refund_ref) between 1 and 150),
  amount_minor integer not null check (amount_minor>0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  idempotency_key text not null unique check (length(idempotency_key) between 12 and 150),
  status text not null default 'reserved' check (status in (
    'reserved','processing','completed','failed','review'
  )),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  completed_at timestamptz,
  check ((status='completed')=(completed_at is not null))
);
create index booking_refunds_booking_idx on public.booking_refunds(booking_id,created_at,id);
create index booking_refunds_payment_idx on public.booking_refunds(payment_id,status);

create table public.booking_refund_events (
  id bigint generated always as identity primary key,
  request_id uuid references public.booking_refund_requests(id) on delete restrict,
  refund_id uuid references public.booking_refunds(id) on delete restrict,
  actor_user_id uuid,
  event_type text not null check (event_type in (
    'request_submitted','request_approved','request_declined','request_withdrawn',
    'refund_reserved','provider_claimed',
    'provider_processing','provider_completed','provider_failed','provider_review'
  )),
  from_state text,
  to_state text not null,
  note text check (note is null or length(note)<=1000),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  check ((request_id is not null)::integer+(refund_id is not null)::integer=1)
);
create index booking_refund_events_request_idx
  on public.booking_refund_events(request_id,created_at,id);

create table public.booking_refund_provider_events (
  id bigint generated always as identity primary key,
  refund_id uuid not null references public.booking_refunds(id) on delete restrict,
  provider text not null,
  provider_event_id text not null check (length(provider_event_id) between 1 and 150),
  provider_status text not null check (provider_status in ('processing','completed','failed','review')),
  payload_sha256 text not null check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  received_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique(provider,provider_event_id)
);

alter table public.booking_refund_requests enable row level security;
alter table public.booking_refunds enable row level security;
alter table public.booking_refund_events enable row level security;
alter table public.booking_refund_provider_events enable row level security;
revoke all on public.booking_refund_requests,public.booking_refunds,
  public.booking_refund_events,public.booking_refund_provider_events
  from public,anon,authenticated,service_role;

-- Keep the existing email pipeline's allowlist intact and add only the
-- provider-confirmed settlement event. It is deduplicated and queued in the
-- same transaction as the verified provider result.
alter table public.notification_outbox
  drop constraint notification_outbox_event_type_check;
alter table public.notification_outbox
  add constraint notification_outbox_event_type_check check (event_type in (
    'payment.confirmed','payment.manual_review','booking.amended','booking.cancelled',
    'booking.confirmed','booking.check_in_reminder','booking.checked_in',
    'booking.check_out_reminder','booking.checked_out','booking.no_show',
    'booking.refund_settled','review.invitation',
    'vendor.application_submitted','vendor.application_needs_information',
    'vendor.application_approved','vendor.application_rejected','support.ticket_updated',
    'message.unread','stay_request.submitted','stay_request.information_requested',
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
    'booking.checked_out','booking.no_show','booking.refund_settled','review.invitation',
    'vendor.application_submitted','vendor.application_needs_information',
    'vendor.application_approved','vendor.application_rejected','support.ticket_updated',
    'message.unread','stay_request.submitted','stay_request.information_requested',
    'stay_request.approved_pending_reconciliation','stay_request.declined',
    'stay_request.withdrawn','operations.task_created','operations.task_assigned',
    'operations.task_ready_for_inspection','operations.task_rework_requested',
    'operations.task_completed'
  );
alter table public.notification_email_templates
  drop constraint notification_email_templates_event_type_check;
alter table public.notification_email_templates
  add constraint notification_email_templates_event_type_check check (event_type in (
    'payment.confirmed','booking.amended','booking.cancelled','booking.confirmed',
    'booking.check_in_reminder','booking.checked_in','booking.check_out_reminder',
    'booking.checked_out','booking.no_show','booking.refund_settled','review.invitation',
    'vendor.application_submitted','vendor.application_needs_information',
    'vendor.application_approved','vendor.application_rejected','support.ticket_updated',
    'message.unread','stay_request.submitted','stay_request.information_requested',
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
    'booking.no_show','booking.refund_settled','review.invitation',
    'vendor.application_submitted','vendor.application_needs_information',
    'vendor.application_approved','vendor.application_rejected','support.ticket_updated',
    'message.unread','stay_request.submitted','stay_request.information_requested',
    'stay_request.approved_pending_reconciliation','stay_request.declined',
    'stay_request.withdrawn','operations.task_created','operations.task_assigned',
    'operations.task_ready_for_inspection','operations.task_rework_requested',
    'operations.task_completed'
  ));

create or replace function public.email_notification_template_is_valid(
  p_event_type text,p_subject text,p_body text
) returns boolean language plpgsql immutable set search_path='' as $$
declare v_allowed text[]; v_all text; v_match text;
begin
  if p_event_type='payment.confirmed' then v_allowed:=array['bookingReference','amount'];
  elsif p_event_type='booking.amended' then v_allowed:=array['bookingReference','arrival','departure','total'];
  elsif p_event_type='booking.cancelled' then v_allowed:=array['bookingReference','arrival','departure'];
  elsif p_event_type in ('booking.checked_out','booking.no_show','review.invitation') then v_allowed:=array['bookingReference','propertyName'];
  elsif p_event_type='booking.refund_settled' then v_allowed:=array['bookingReference','amount'];
  elsif p_event_type='booking.confirmed' then v_allowed:=array['bookingReference','propertyName','arrival','departure','checkInTime','checkOutTime'];
  elsif p_event_type='booking.check_in_reminder' then v_allowed:=array['bookingReference','propertyName','arrival','checkInTime'];
  elsif p_event_type in ('booking.checked_in','booking.check_out_reminder') then v_allowed:=array['bookingReference','propertyName','departure','checkOutTime'];
  elsif p_event_type in ('vendor.application_submitted','vendor.application_needs_information','vendor.application_approved','vendor.application_rejected') then v_allowed:=array['applicationReference'];
  elsif p_event_type='support.ticket_updated' then v_allowed:=array['supportReference','status'];
  elsif p_event_type='message.unread' then v_allowed:=array['supportReference'];
  elsif p_event_type in ('stay_request.submitted','stay_request.information_requested','stay_request.approved_pending_reconciliation','stay_request.declined','stay_request.withdrawn') then v_allowed:=array['bookingReference','propertyName','requestReference','requestType','status','version'];
  elsif p_event_type in ('operations.task_created','operations.task_assigned','operations.task_ready_for_inspection','operations.task_rework_requested','operations.task_completed') then v_allowed:=array['taskReference','taskType'];
  else return false; end if;
  if p_subject is null or p_body is null or length(p_subject) not between 1 and 180
     or length(p_body) not between 1 and 10000 or p_subject ~ '[[:cntrl:]]' then return false; end if;
  v_all:=p_subject || E'\n' || p_body;
  if pg_catalog.regexp_replace(v_all,'\{\{[A-Za-z][A-Za-z0-9]*\}\}','','g') ~ '[{}]' then return false; end if;
  for v_match in select m[1] from pg_catalog.regexp_matches(v_all,'\{\{([A-Za-z][A-Za-z0-9]*)\}\}','g') as m loop
    if not (v_match=any(v_allowed)) then return false; end if;
  end loop;
  return true;
end $$;

insert into public.notification_email_templates(event_type,subject_template,text_template)
values('booking.refund_settled','Refund confirmed for reservation {{bookingReference}}',
  'A refund of {{amount}} for reservation {{bookingReference}} was confirmed by the payment provider. Provider settlement timing may vary.')
on conflict(event_type) do nothing;

create function public.submit_booking_refund_request(
  p_booking uuid,p_idempotency_key uuid,p_requested_amount_minor integer,p_reason text
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_booking public.bookings%rowtype; v_id uuid; v_existing public.booking_refund_requests%rowtype;
begin
  if v_actor is null or p_idempotency_key is null or p_requested_amount_minor is null
     or p_requested_amount_minor<1 or length(btrim(coalesce(p_reason,''))) not between 10 and 1000 then
    raise exception 'REFUND_REQUEST_INPUT_INVALID';
  end if;
  select * into v_booking from public.bookings where id=p_booking for update;
  if not found or v_booking.user_id is distinct from v_actor then raise exception 'REFUND_REQUEST_FORBIDDEN'; end if;
  if v_booking.is_demo or v_booking.status not in ('confirmed','cancelled','completed') then
    raise exception 'REFUND_REQUEST_BOOKING_NOT_ELIGIBLE';
  end if;
  if p_requested_amount_minor>v_booking.total_minor or not exists(
    select 1 from public.payments p where p.booking_id=v_booking.id and p.kind<>'refund'
      and p.status in ('paid','refunded') and p.currency=v_booking.currency
  ) then raise exception 'REFUND_REQUEST_AMOUNT_OR_CAPTURE_INVALID'; end if;
  insert into public.booking_refund_requests(
    booking_id,property_id,requester_user_id,idempotency_key,requested_amount_minor,currency,reason
  ) values(v_booking.id,v_booking.property_id,v_actor,p_idempotency_key,
    p_requested_amount_minor,v_booking.currency,btrim(p_reason))
  on conflict(booking_id,requester_user_id,idempotency_key) do nothing returning id into v_id;
  if v_id is null then
    select * into v_existing from public.booking_refund_requests r
      where r.booking_id=v_booking.id and r.requester_user_id=v_actor and r.idempotency_key=p_idempotency_key;
    if v_existing.requested_amount_minor<>p_requested_amount_minor or v_existing.reason<>btrim(p_reason)
      then raise exception 'REFUND_REQUEST_IDEMPOTENCY_CONFLICT'; end if;
    return v_existing.id;
  end if;
  insert into public.booking_refund_events(request_id,actor_user_id,event_type,to_state)
    values(v_id,v_actor,'request_submitted','submitted');
  return v_id;
end $$;

create function public.review_booking_refund_request(
  p_request uuid,p_expected_version integer,p_decision text,p_payment uuid,
  p_amount_minor integer,p_message text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid(); v_booking_id uuid; v_request public.booking_refund_requests%rowtype;
  v_booking public.bookings%rowtype; v_payment public.payments%rowtype; v_property public.properties%rowtype;
  v_policy text; v_arrival timestamptz; v_policy_event_at timestamptz; v_rate integer; v_cap bigint; v_collected bigint;
  v_completed bigint; v_reserved bigint; v_payment_reserved bigint; v_available bigint; v_refund uuid;
begin
  if v_actor is null or not public.access_global_manager() or (select auth.jwt())->>'aal' is distinct from 'aal2'
    then raise exception 'REFUND_MANAGER_AAL2_REQUIRED'; end if;
  if p_request is null or p_expected_version is null or p_expected_version<1 or p_decision is null
     or p_decision not in ('approve','decline') then raise exception 'REFUND_REVIEW_INPUT_INVALID'; end if;
  select booking_id into v_booking_id from public.booking_refund_requests where id=p_request;
  if not found then raise exception 'REFUND_REQUEST_NOT_FOUND'; end if;
  select * into v_booking from public.bookings where id=v_booking_id for update;
  select * into v_request from public.booking_refund_requests where id=p_request for update;
  if v_request.version<>p_expected_version then raise exception 'REFUND_REQUEST_VERSION_CONFLICT'; end if;
  if v_request.status<>'submitted' then raise exception 'REFUND_REQUEST_NOT_REVIEWABLE'; end if;
  if p_decision='decline' then
    if length(btrim(coalesce(p_message,''))) not between 10 and 1000 then raise exception 'REFUND_REVIEW_MESSAGE_REQUIRED'; end if;
    update public.booking_refund_requests set status='declined',review_message=btrim(p_message),version=version+1,
      updated_at=pg_catalog.clock_timestamp() where id=v_request.id;
    insert into public.booking_refund_events(request_id,actor_user_id,event_type,from_state,to_state,note)
      values(v_request.id,v_actor,'request_declined','submitted','declined',btrim(p_message));
    return null;
  end if;
  if v_booking.status not in ('cancelled','completed') or v_booking.is_demo then
    raise exception 'REFUND_BOOKING_NOT_CANCELLED_OR_COMPLETED';
  end if;
  select e.created_at into v_policy_event_at from public.booking_events e
    where e.booking_id=v_booking.id and e.to_status=v_booking.status
    order by e.created_at desc,e.id desc limit 1;
  if v_policy_event_at is null then raise exception 'REFUND_BOOKING_TERMINAL_EVENT_MISSING'; end if;
  if p_payment is null or p_amount_minor is null or p_amount_minor<1
     or p_amount_minor>v_request.requested_amount_minor then raise exception 'REFUND_APPROVED_AMOUNT_INVALID'; end if;
  select * into v_payment from public.payments where id=p_payment and booking_id=v_booking.id for update;
  if not found or v_payment.kind='refund' or v_payment.status not in ('paid','refunded')
     or v_payment.provider_ref is null or v_payment.currency<>v_booking.currency then
    raise exception 'REFUND_CAPTURE_NOT_RECONCILABLE';
  end if;
  select * into v_property from public.properties where id=v_booking.property_id;
  v_policy:=v_booking.quote->>'cancellationPolicy';
  if v_policy is null or v_policy not in ('flexible','moderate','strict') or v_property.timezone is null
     or v_property.check_in_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'REFUND_BOOKED_POLICY_SNAPSHOT_INVALID';
  end if;
  v_arrival:=((v_booking.arrival::timestamp+v_property.check_in_time::time) at time zone v_property.timezone);
  v_rate:=case
    when v_policy='flexible' and v_policy_event_at<=v_arrival-interval '24 hours' then 10000
    when v_policy='flexible' then 0
    when v_policy='moderate' and v_policy_event_at<=v_arrival-interval '5 days' then 10000
    when v_policy='moderate' then 5000
    when v_policy='strict' and v_policy_event_at<=v_arrival-interval '14 days' then 5000
    else 0 end;
  v_cap:=floor(v_booking.total_minor::numeric*v_rate/10000)::bigint;
  if exists(select 1 from public.payments p where p.booking_id=v_booking.id
      and p.kind<>'refund' and p.status in ('paid','refunded') and p.currency<>v_booking.currency) then
    raise exception 'REFUND_LEDGER_CURRENCY_MISMATCH';
  end if;
  select coalesce(sum(p.amount_minor),0)::bigint into v_collected from public.payments p
    where p.booking_id=v_booking.id and p.kind<>'refund' and p.status in ('paid','refunded');
  select coalesce(sum(r.amount_minor) filter(where r.status='completed'),0)::bigint,
         coalesce(sum(r.amount_minor) filter(where r.status in ('reserved','processing','review')),0)::bigint
    into v_completed,v_reserved from public.booking_refunds r where r.booking_id=v_booking.id;
  select coalesce(sum(r.amount_minor),0)::bigint into v_payment_reserved
    from public.booking_refunds r where r.payment_id=v_payment.id
      and r.status in ('reserved','processing','review','completed');
  v_available:=least(v_cap,v_collected)-v_completed-v_reserved;
  if v_available<0 or p_amount_minor>v_available
     or p_amount_minor>(v_payment.amount_minor-v_payment_reserved) then
    raise exception 'REFUND_AMOUNT_EXCEEDS_RECONCILED_ELIGIBILITY';
  end if;
  insert into public.booking_refunds(request_id,booking_id,payment_id,approved_by,provider,
    provider_payment_ref,amount_minor,currency,idempotency_key)
  values(v_request.id,v_booking.id,v_payment.id,v_actor,v_payment.provider,v_payment.provider_ref,
    p_amount_minor,v_payment.currency,'refund:'||v_request.id::text) returning id into v_refund;
  update public.booking_refund_requests set status='approved_pending_reconciliation',
    review_message=nullif(btrim(coalesce(p_message,'')),''),version=version+1,
    updated_at=pg_catalog.clock_timestamp() where id=v_request.id;
  insert into public.booking_refund_events(request_id,actor_user_id,event_type,from_state,to_state,note)
    values(v_request.id,v_actor,'request_approved','submitted','approved_pending_reconciliation',
      'Provider reconciliation required; no settlement is claimed.');
  insert into public.booking_refund_events(refund_id,actor_user_id,event_type,to_state)
    values(v_refund,v_actor,'refund_reserved','reserved');
  return v_refund;
end $$;

create function public.withdraw_booking_refund_request(p_request uuid,p_expected_version integer)
returns integer language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_request public.booking_refund_requests%rowtype;
begin
  if v_actor is null or p_request is null or p_expected_version is null or p_expected_version<1
    then raise exception 'REFUND_WITHDRAW_INPUT_INVALID'; end if;
  select * into v_request from public.booking_refund_requests where id=p_request for update;
  if not found or v_request.requester_user_id is distinct from v_actor
    then raise exception 'REFUND_WITHDRAW_FORBIDDEN'; end if;
  if v_request.version<>p_expected_version then raise exception 'REFUND_REQUEST_VERSION_CONFLICT'; end if;
  if v_request.status<>'submitted' then raise exception 'REFUND_REQUEST_NOT_WITHDRAWABLE'; end if;
  update public.booking_refund_requests set status='withdrawn',version=version+1,
    updated_at=pg_catalog.clock_timestamp() where id=v_request.id;
  insert into public.booking_refund_events(request_id,actor_user_id,event_type,from_state,to_state)
    values(v_request.id,v_actor,'request_withdrawn','submitted','withdrawn');
  return v_request.version+1;
end $$;

create function public.claim_booking_refund(p_refund uuid)
returns table(refund_id uuid,provider text,provider_payment_ref text,amount_minor integer,
  currency text,idempotency_key text)
language plpgsql security definer set search_path='' as $$
begin
  if p_refund is null then raise exception 'REFUND_CLAIM_INPUT_INVALID'; end if;
  return query update public.booking_refunds r set status='processing',updated_at=pg_catalog.clock_timestamp()
    where r.id=p_refund and r.status='reserved'
    returning r.id,r.provider,r.provider_payment_ref,r.amount_minor,r.currency,r.idempotency_key;
  if not found then raise exception 'REFUND_NOT_CLAIMABLE'; end if;
  insert into public.booking_refund_events(refund_id,event_type,from_state,to_state)
    values(p_refund,'provider_claimed','reserved','processing');
end $$;

create function public.record_booking_refund_provider_result(
  p_refund uuid,p_provider_event_id text,p_provider_refund_ref text,
  p_amount_minor integer,p_currency text,p_status text,p_payload_sha256 text
) returns text language plpgsql security definer set search_path='' as $$
declare v_refund public.booking_refunds%rowtype; v_event_id bigint; v_existing public.booking_refund_provider_events%rowtype;
begin
  if p_refund is null or p_provider_event_id is null or length(p_provider_event_id) not between 1 and 150
     or p_provider_refund_ref is null or length(p_provider_refund_ref) not between 1 and 150
     or p_amount_minor is null or p_amount_minor<1 or p_currency is null or p_currency !~ '^[A-Z]{3}$'
     or p_status is null or p_status not in ('processing','completed','failed','review')
     or p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$' then raise exception 'REFUND_PROVIDER_RESULT_INVALID'; end if;
  select * into v_refund from public.booking_refunds where id=p_refund for update;
  if not found then raise exception 'REFUND_NOT_FOUND'; end if;
  if p_amount_minor<>v_refund.amount_minor or p_currency<>v_refund.currency then
    raise exception 'REFUND_PROVIDER_AMOUNT_OR_CURRENCY_MISMATCH';
  end if;
  if v_refund.provider_refund_ref is not null and v_refund.provider_refund_ref<>p_provider_refund_ref then
    raise exception 'REFUND_PROVIDER_REFERENCE_CONFLICT';
  end if;
  insert into public.booking_refund_provider_events(refund_id,provider,provider_event_id,provider_status,payload_sha256)
    values(v_refund.id,v_refund.provider,p_provider_event_id,p_status,p_payload_sha256)
    on conflict(provider,provider_event_id) do nothing returning id into v_event_id;
  if v_event_id is null then
    select * into v_existing from public.booking_refund_provider_events
      where provider=v_refund.provider and provider_event_id=p_provider_event_id;
    if v_existing.refund_id<>v_refund.id or v_existing.provider_status<>p_status
       or v_existing.payload_sha256<>p_payload_sha256 then raise exception 'REFUND_PROVIDER_EVENT_CONFLICT'; end if;
    return 'duplicate';
  end if;
  if v_refund.status not in ('processing','review') then raise exception 'REFUND_PROVIDER_RESULT_OUT_OF_ORDER'; end if;
  update public.booking_refunds set status=p_status,provider_refund_ref=p_provider_refund_ref,
    completed_at=case when p_status='completed' then pg_catalog.clock_timestamp() else null end,
    updated_at=pg_catalog.clock_timestamp() where id=v_refund.id;
  insert into public.booking_refund_events(refund_id,event_type,from_state,to_state)
    values(v_refund.id,case p_status when 'completed' then 'provider_completed'
      when 'failed' then 'provider_failed' when 'review' then 'provider_review'
      else 'provider_processing' end,v_refund.status,p_status);
  if p_status='completed' then
    insert into public.notification_outbox(event_key,event_type,booking_id,payload)
    select 'booking-refund-settled:'||v_refund.id::text,'booking.refund_settled',b.id,
      pg_catalog.jsonb_build_object('propertyName',p.name,'amountMinor',v_refund.amount_minor,
        'currency',v_refund.currency)
    from public.bookings b join public.properties p on p.id=b.property_id
    where b.id=v_refund.booking_id and not b.is_demo and not p.is_demo
    on conflict(event_key) do nothing;
  end if;
  return p_status;
end $$;

create function public.read_booking_refund_activity(p_booking uuid)
returns table(request_id uuid,refund_id uuid,requested_amount_minor integer,
  approved_amount_minor integer,currency text,request_status text,refund_status text,
  request_version integer,created_at timestamptz,updated_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid:=auth.uid();
begin
  if v_actor is null or not exists(select 1 from public.bookings b where b.id=p_booking and
      (b.user_id=v_actor or public.access_global_manager())) then raise exception 'REFUND_ACTIVITY_FORBIDDEN'; end if;
  if public.access_global_manager() and (select auth.jwt())->>'aal' is distinct from 'aal2'
    then raise exception 'REFUND_MANAGER_AAL2_REQUIRED'; end if;
  return query select q.id,r.id,q.requested_amount_minor,r.amount_minor,q.currency,
    q.status,r.status,q.version,q.created_at,q.updated_at
    from public.booking_refund_requests q left join public.booking_refunds r on r.request_id=q.id
    where q.booking_id=p_booking and (q.requester_user_id=v_actor or public.access_global_manager())
    order by q.created_at,q.id;
end $$;

revoke all on function public.submit_booking_refund_request(uuid,uuid,integer,text),
  public.review_booking_refund_request(uuid,integer,text,uuid,integer,text),
  public.withdraw_booking_refund_request(uuid,integer),
  public.claim_booking_refund(uuid),
  public.record_booking_refund_provider_result(uuid,text,text,integer,text,text,text),
  public.read_booking_refund_activity(uuid) from public,anon;
revoke all on function public.claim_booking_refund(uuid),
  public.record_booking_refund_provider_result(uuid,text,text,integer,text,text,text)
  from authenticated;
grant execute on function public.submit_booking_refund_request(uuid,uuid,integer,text),
  public.review_booking_refund_request(uuid,integer,text,uuid,integer,text),
  public.withdraw_booking_refund_request(uuid,integer),
  public.read_booking_refund_activity(uuid) to authenticated;
grant execute on function public.claim_booking_refund(uuid),
  public.record_booking_refund_provider_result(uuid,text,text,integer,text,text,text) to service_role;

commit;
