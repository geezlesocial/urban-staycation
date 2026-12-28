-- PROPOSAL ONLY. Do not add to Supabase migrations or apply to a hosted
-- project without a separate managed-schema review and exact-hash approval.
-- Requires proposals 016 through 020.
begin;

do $$
begin
  if to_regclass('public.notification_outbox') is null
     or to_regclass('public.notification_delivery_attempts') is null
     or to_regclass('public.notification_delivery_audit') is null
     or to_regclass('public.notification_delivery_settings') is null
     or to_regprocedure('public.claim_notification_email_batch(integer,integer)') is null
     or to_regprocedure('public.read_notification_delivery_history(integer)') is null
     or to_regprocedure('public.access_global_manager()') is null then
    raise exception 'EMAIL_DEAD_LETTER_BASELINE_MISSING';
  end if;
  if exists (select 1 from pg_catalog.pg_attribute
    where attrelid='public.notification_outbox'::regclass
      and attname='manual_retry_count' and not attisdropped) then
    raise exception 'EMAIL_DEAD_LETTER_OBJECT_ALREADY_EXISTS';
  end if;
end $$;

alter table public.notification_outbox
  add column manual_retry_count integer not null default 0
    check (manual_retry_count between 0 and 3);

alter table public.notification_delivery_attempts
  drop constraint notification_delivery_attempts_attempt_number_check;
alter table public.notification_delivery_attempts
  add constraint notification_delivery_attempts_attempt_number_check
    check (attempt_number between 1 and 32);

alter table public.notification_delivery_audit
  drop constraint notification_delivery_audit_action_check;
alter table public.notification_delivery_audit
  add constraint notification_delivery_audit_action_check
    check (action in ('settings_updated','template_updated','manual_retry_requested'));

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
      and o.delivered_at is null and o.failed_at is null
      and o.attempts >= (o.manual_retry_count + 1) * 8
      and o.available_at<=clock_timestamp()
      and (o.lease_expires_at is null or o.lease_expires_at<=clock_timestamp());
  return query
    with candidates as (
      select o.id from public.notification_outbox o
      left join public.bookings b on b.id=o.booking_id
      left join auth.users u on u.id=o.recipient_user_id
      where exists (select 1 from public.notification_email_templates t where t.event_type=o.event_type)
        and o.delivered_at is null and o.failed_at is null
        and o.attempts < (o.manual_retry_count + 1) * 8
        and o.available_at<=clock_timestamp()
        and (o.lease_expires_at is null or o.lease_expires_at<=clock_timestamp())
        and ((o.booking_id is not null and b.guest_email is not null)
          or (o.recipient_user_id is not null and u.email is not null
            and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
            and (u.banned_until is null or u.banned_until<=clock_timestamp())))
        and public.email_notification_preference_enabled(
          coalesce(o.recipient_user_id,b.user_id),o.event_type
        )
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
      returning o.id,o.event_key,o.event_type,o.booking_id,o.recipient_user_id,o.payload,
        o.attempts,o.lease_token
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

drop function public.read_notification_delivery_history(integer);
create function public.read_notification_delivery_history(p_limit integer default 50)
returns table(event_key text,event_type text,delivery_status text,attempts integer,
  created_at timestamptz,delivered_at timestamptz,failed_at timestamptz,
  provider text,provider_message_id text,error_code text,
  manual_retry_count integer,can_manual_retry boolean)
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
      coalesce(a.error_code,o.last_error),o.manual_retry_count,
      (o.failed_at is not null and o.delivered_at is null and o.lease_token is null
        and o.manual_retry_count<3 and a.outcome='failed'
        and a.error_code='provider_rejected' and a.provider_message_id is null
        and exists (select 1 from public.notification_delivery_settings s
          where s.singleton and s.enabled and s.pipeline_accepted))
    from public.notification_outbox o
    join public.notification_email_templates t on t.event_type=o.event_type
    left join lateral (select x.provider,x.provider_message_id,x.error_code,x.outcome
      from public.notification_delivery_attempts x where x.outbox_id=o.id
      order by x.attempt_number desc limit 1) a on true
    order by o.created_at desc,o.id desc limit p_limit;
end $$;

create function public.request_notification_email_manual_retry(
  p_event_key text,p_expected_attempts integer,p_expected_manual_retry_count integer
) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  v_id bigint;
  v_attempts integer;
  v_retry_count integer;
  v_failed_at timestamptz;
  v_delivered_at timestamptz;
  v_lease_token uuid;
  v_last_error text;
  v_outcome text;
  v_error_code text;
  v_message_id text;
  v_before jsonb;
  v_after jsonb;
begin
  if not public.access_global_manager() or auth.jwt()->>'aal' is distinct from 'aal2' then
    raise exception 'EMAIL_DELIVERY_ADMIN_MFA_REQUIRED';
  end if;
  if p_event_key is null or length(p_event_key) not between 1 and 240
     or p_expected_attempts is null or p_expected_attempts<1
     or p_expected_manual_retry_count is null or p_expected_manual_retry_count not between 0 and 2 then
    raise exception 'EMAIL_MANUAL_RETRY_INPUT_INVALID';
  end if;
  if not exists (select 1 from public.notification_delivery_settings s
    where s.singleton and s.enabled and s.pipeline_accepted) then
    raise exception 'EMAIL_MANUAL_RETRY_DELIVERY_GATE_CLOSED';
  end if;

  select o.id,o.attempts,o.manual_retry_count,o.failed_at,o.delivered_at,o.lease_token,o.last_error
  into v_id,v_attempts,v_retry_count,v_failed_at,v_delivered_at,v_lease_token,v_last_error
  from public.notification_outbox o where o.event_key=p_event_key for update;
  if not found or v_attempts<>p_expected_attempts
     or v_retry_count<>p_expected_manual_retry_count
     or v_failed_at is null or v_delivered_at is not null or v_lease_token is not null
     or v_retry_count>=3 then
    return false;
  end if;
  select a.outcome,a.error_code,a.provider_message_id
    into v_outcome,v_error_code,v_message_id
    from public.notification_delivery_attempts a where a.outbox_id=v_id
    order by a.attempt_number desc limit 1;
  -- Only an explicit provider rejection with no message id is eligible. A timeout or
  -- transport failure may have delivered the message and is deliberately non-replayable.
  if v_outcome is distinct from 'failed' or v_error_code is distinct from 'provider_rejected'
     or v_message_id is not null then
    return false;
  end if;

  v_before:=jsonb_build_object('attempts',v_attempts,'manualRetryCount',v_retry_count,
    'failedAt',v_failed_at,'lastError',v_last_error);
  update public.notification_outbox o
  set failed_at=null,available_at=clock_timestamp(),manual_retry_count=o.manual_retry_count+1
  where o.id=v_id and o.attempts=p_expected_attempts
    and o.manual_retry_count=p_expected_manual_retry_count
    and o.failed_at is not null and o.delivered_at is null and o.lease_token is null;
  if not found then return false; end if;
  v_after:=jsonb_build_object('attempts',v_attempts,'manualRetryCount',v_retry_count+1,
    'failedAt',null,'lastError',v_last_error);
  insert into public.notification_delivery_audit(actor_user_id,action,target,before_hash,after_hash)
  values(auth.uid(),'manual_retry_requested','delivery',md5(v_before::text),md5(v_after::text));
  return true;
end $$;

revoke all on function public.request_notification_email_manual_retry(text,integer,integer)
  from public,anon,service_role;
grant execute on function public.request_notification_email_manual_retry(text,integer,integer)
  to authenticated;
revoke all on function public.read_notification_delivery_history(integer) from public,anon;
grant execute on function public.read_notification_delivery_history(integer) to authenticated;

commit;
