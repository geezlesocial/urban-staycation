-- PROPOSAL ONLY. Do not add to Supabase migrations or apply to a hosted
-- project without a separate managed-schema review and exact-hash approval.
-- Requires proposals 003, 014, 016, 017, and 018.
begin;

do $$
begin
  if to_regclass('public.notification_outbox') is null
     or to_regclass('public.notification_email_templates') is null
     or to_regclass('public.notification_delivery_audit') is null
     or to_regclass('public.vendor_applications') is null
     or to_regclass('public.vendor_application_events') is null
     or to_regclass('public.conversations') is null
     or to_regclass('public.messages') is null
     or to_regclass('public.conversation_operations_events') is null
     or to_regprocedure('public.claim_notification_email_batch(integer,integer)') is null then
    raise exception 'NON_BOOKING_NOTIFICATION_BASELINE_MISSING';
  end if;
  if exists (select 1 from pg_catalog.pg_trigger
    where not tgisinternal and tgname in (
      'vendor_application_email_enqueue','support_ticket_email_enqueue','unread_message_email_enqueue'
    )) then
    raise exception 'NON_BOOKING_NOTIFICATION_TRIGGER_ALREADY_EXISTS';
  end if;
  if exists (select 1 from pg_catalog.pg_attribute
    where attrelid='public.notification_outbox'::regclass
      and attname='recipient_user_id' and not attisdropped) then
    raise exception 'NON_BOOKING_NOTIFICATION_RECIPIENT_COLUMN_ALREADY_EXISTS';
  end if;
end $$;

alter table public.notification_outbox
  add column recipient_user_id uuid references auth.users(id) on delete restrict;

alter table public.notification_outbox
  drop constraint notification_outbox_event_type_check;
alter table public.notification_outbox
  add constraint notification_outbox_event_type_check check (event_type in (
    'payment.confirmed','payment.manual_review','booking.amended','booking.cancelled',
    'booking.confirmed','booking.check_in_reminder','booking.checked_in',
    'booking.check_out_reminder','booking.checked_out','review.invitation',
    'vendor.application_submitted','vendor.application_needs_information',
    'vendor.application_approved','vendor.application_rejected',
    'support.ticket_updated','message.unread'
  ));
alter table public.notification_outbox
  add constraint notification_outbox_non_booking_recipient_check check (
    event_type not in (
      'vendor.application_submitted','vendor.application_needs_information',
      'vendor.application_approved','vendor.application_rejected',
      'support.ticket_updated','message.unread'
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
    'vendor.application_rejected','support.ticket_updated','message.unread'
  ));

alter table public.notification_delivery_audit
  drop constraint notification_delivery_audit_target_check;
alter table public.notification_delivery_audit
  add constraint notification_delivery_audit_target_check check (target in (
    'delivery','payment.confirmed','booking.amended','booking.cancelled','booking.confirmed',
    'booking.check_in_reminder','booking.checked_in','booking.check_out_reminder',
    'booking.checked_out','review.invitation','vendor.application_submitted',
    'vendor.application_needs_information','vendor.application_approved',
    'vendor.application_rejected','support.ticket_updated','message.unread'
  ));

insert into public.notification_email_templates(event_type,subject_template,text_template)
values
  ('vendor.application_submitted','Vendor application {{applicationReference}} received',
   'We received your vendor application {{applicationReference}}. We will update you when its status changes.'),
  ('vendor.application_needs_information','More information is needed for {{applicationReference}}',
   'Please sign in to your account to review the information request for application {{applicationReference}}.'),
  ('vendor.application_approved','Vendor application {{applicationReference}} approved',
   'Your vendor application {{applicationReference}} was approved. Sign in to review your account access.'),
  ('vendor.application_rejected','Vendor application {{applicationReference}} updated',
   'A decision was recorded for vendor application {{applicationReference}}. Sign in to review the details.'),
  ('support.ticket_updated','Support request {{supportReference}} updated',
   'The status of your support request {{supportReference}} is now {{status}}. Sign in to view the conversation.'),
  ('message.unread','New message in support request {{supportReference}}',
   'There is a new message in support request {{supportReference}}. Sign in to view it securely.');

drop index public.notification_outbox_email_ready_idx;
create index notification_outbox_email_ready_idx
  on public.notification_outbox(available_at,id)
  where delivered_at is null and failed_at is null and event_type in (
    'payment.confirmed','booking.amended','booking.cancelled','booking.confirmed',
    'booking.check_in_reminder','booking.checked_in','booking.check_out_reminder',
    'booking.checked_out','review.invitation','vendor.application_submitted',
    'vendor.application_needs_information','vendor.application_approved',
    'vendor.application_rejected','support.ticket_updated','message.unread'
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

create function public.enqueue_vendor_application_email()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_type text;
begin
  v_type:=case new.operation
    when 'application_submitted' then 'vendor.application_submitted'
    when 'information_requested' then 'vendor.application_needs_information'
    when 'application_approved' then 'vendor.application_approved'
    when 'application_rejected' then 'vendor.application_rejected'
    else null
  end;
  if v_type is null then return new; end if;
  insert into public.notification_outbox(event_key,event_type,recipient_user_id,payload)
  select 'vendor-application-notice:' || new.id::text,v_type,a.applicant_user_id,
    jsonb_build_object('applicationReference','APP-' || upper(substr(replace(a.id::text,'-',''),1,10)))
  from public.vendor_applications a
  where a.id=new.application_id
  on conflict(event_key) do nothing;
  return new;
end $$;
create trigger vendor_application_email_enqueue
  after insert on public.vendor_application_events
  for each row execute function public.enqueue_vendor_application_email();

create function public.enqueue_support_ticket_email()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.event_type not in ('status_changed','resolved','reopened') then return new; end if;
  insert into public.notification_outbox(event_key,event_type,recipient_user_id,payload)
  select 'support-ticket-update:' || new.id::text,'support.ticket_updated',c.user_id,
    jsonb_build_object(
      'supportReference','SUP-' || upper(substr(replace(c.id::text,'-',''),1,10)),
      'status',coalesce(new.next_status,c.status)
    )
  from public.conversations c
  where c.id=new.conversation_id
  on conflict(event_key) do nothing;
  return new;
end $$;
create trigger support_ticket_email_enqueue
  after insert on public.conversation_operations_events
  for each row execute function public.enqueue_support_ticket_email();

create function public.enqueue_unread_message_email()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_recipient uuid;
  v_conversation uuid;
begin
  if new.sender_role not in ('guest','staff') then return new; end if;
  select c.id,
    case when new.sender_role='guest' then c.assigned_to else c.user_id end
  into v_conversation,v_recipient
  from public.conversations c
  where c.id=new.conversation_id;
  if v_recipient is null or v_recipient=new.sender_id then return new; end if;
  insert into public.notification_outbox(event_key,event_type,recipient_user_id,payload)
  values(
    'unread-message:' || new.id::text || ':' || v_recipient::text,
    'message.unread',v_recipient,
    jsonb_build_object(
      'messageId',new.id::text,
      'conversationId',v_conversation::text,
      'senderRole',new.sender_role,
      'supportReference','SUP-' || upper(substr(replace(v_conversation::text,'-',''),1,10))
    )
  ) on conflict(event_key) do nothing;
  return new;
end $$;
create trigger unread_message_email_enqueue
  after insert on public.messages
  for each row execute function public.enqueue_unread_message_email();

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
    where exists (select 1 from public.notification_email_templates t where t.event_type=o.event_type)
      and o.delivered_at is null and o.failed_at is null and o.attempts>=8
      and o.available_at<=clock_timestamp()
      and (o.lease_expires_at is null or o.lease_expires_at<=clock_timestamp());
  return query
    with candidates as (
      select o.id from public.notification_outbox o
      left join public.bookings b on b.id=o.booking_id
      left join auth.users u on u.id=o.recipient_user_id
      where exists (select 1 from public.notification_email_templates t where t.event_type=o.event_type)
        and o.delivered_at is null and o.failed_at is null and o.attempts<8
        and o.available_at<=clock_timestamp()
        and (o.lease_expires_at is null or o.lease_expires_at<=clock_timestamp())
        and ((o.booking_id is not null and b.guest_email is not null)
          or (o.recipient_user_id is not null and u.email is not null
            and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
            and (u.banned_until is null or u.banned_until<=clock_timestamp())))
        and (o.event_type<>'message.unread' or exists (
          select 1 from public.messages m
          join public.conversations c on c.id=m.conversation_id
          where m.id::text=o.payload->>'messageId'
            and c.id::text=o.payload->>'conversationId'
            and ((o.recipient_user_id=c.user_id and m.sender_role='staff'
                and (c.guest_last_read_at is null or m.created_at>c.guest_last_read_at))
              or (o.recipient_user_id=c.assigned_to and m.sender_role='guest'
                and (c.staff_last_read_at is null or m.created_at>c.staff_last_read_at)))
        ))
      order by o.available_at,o.id
      for update of o skip locked limit p_limit
    ), claimed as (
      update public.notification_outbox o set lease_token=pg_catalog.gen_random_uuid(),
        lease_expires_at=clock_timestamp()+pg_catalog.make_interval(secs=>p_lease_seconds),
        claimed_at=clock_timestamp(),attempts=o.attempts+1
      from candidates c where o.id=c.id
      returning o.id,o.event_key,o.event_type,o.booking_id,o.recipient_user_id,o.payload,o.attempts,o.lease_token
    )
    select c.id,c.event_key,c.event_type,
      coalesce(b.reference,c.payload->>'bookingReference',
        c.payload->>'applicationReference',c.payload->>'supportReference'),
      case when c.booking_id is not null then b.guest_email else u.email end,
      c.payload,c.attempts,c.lease_token
    from claimed c
    left join public.bookings b on b.id=c.booking_id
    left join auth.users u on u.id=c.recipient_user_id;
end $$;

revoke all on function public.enqueue_vendor_application_email(),
  public.enqueue_support_ticket_email(),public.enqueue_unread_message_email()
  from public,anon,authenticated,service_role;
revoke all on function public.claim_notification_email_batch(integer,integer)
  from public,anon,authenticated;
grant execute on function public.claim_notification_email_batch(integer,integer) to service_role;

commit;
