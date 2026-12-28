-- PROPOSAL ONLY. Run after proposal 028 in the approved managed-schema workflow.
-- Postmark does not sign webhooks; the HTTP route uses HTTPS, Basic Auth,
-- strict payload normalization, and stable event-key deduplication.
begin;

do $$
declare v_provider_check text;
begin
  if to_regclass('public.notification_provider_events') is null
     or to_regprocedure('public.record_notification_provider_event(text,text,text,text,timestamp with time zone,text)') is null
     or to_regprocedure('auth.jwt()') is null then
    raise exception 'POSTMARK_WEBHOOK_BASELINE_MISSING';
  end if;
  select pg_catalog.pg_get_constraintdef(c.oid) into v_provider_check
  from pg_catalog.pg_constraint c
  where c.conrelid='public.notification_provider_events'::regclass
    and c.conname='notification_provider_events_provider_check';
  if v_provider_check is null or position('postmark' in v_provider_check)>0 then
    raise exception 'POSTMARK_WEBHOOK_PROVIDER_CHECK_BASELINE_MISMATCH';
  end if;
  if to_regprocedure('public.record_postmark_notification_provider_event(text,text,text,timestamp with time zone,text)') is not null then
    raise exception 'POSTMARK_WEBHOOK_RPC_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;
end $$;

alter table public.notification_provider_events
  drop constraint notification_provider_events_provider_check;
alter table public.notification_provider_events
  add constraint notification_provider_events_provider_check
  check (provider in ('resend','postmark'));

create function public.record_postmark_notification_provider_event(
  p_provider_event_key text,
  p_provider_event_type text,
  p_provider_message_id text,
  p_occurred_at timestamptz,
  p_payload_sha256 text
) returns boolean
language plpgsql security definer set search_path='' as $$
declare
  v_delivery_state text;
  v_inserted bigint;
  v_existing public.notification_provider_events%rowtype;
begin
  if (select auth.jwt())->>'role' is distinct from 'service_role' then
    raise exception 'EMAIL_PROVIDER_EVENT_WORKER_REQUIRED';
  end if;
  if p_provider_event_key is null or length(p_provider_event_key) not between 1 and 200
     or p_provider_message_id is null or length(p_provider_message_id) not between 1 and 200
     or p_occurred_at is null
     or p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'EMAIL_PROVIDER_EVENT_INVALID';
  end if;
  v_delivery_state:=case p_provider_event_type
    when 'email.delivered' then 'delivered'
    when 'email.bounced' then 'bounced'
    when 'email.complained' then 'complained'
    else null
  end;
  if v_delivery_state is null then raise exception 'EMAIL_PROVIDER_EVENT_INVALID'; end if;

  insert into public.notification_provider_events(
    provider,provider_event_key,provider_event_type,provider_message_id,
    delivery_state,occurred_at,payload_sha256
  ) values (
    'postmark',p_provider_event_key,p_provider_event_type,p_provider_message_id,
    v_delivery_state,p_occurred_at,p_payload_sha256
  ) on conflict(provider,provider_event_key) do nothing returning id into v_inserted;
  if v_inserted is not null then return true; end if;

  select e.* into v_existing from public.notification_provider_events e
  where e.provider='postmark' and e.provider_event_key=p_provider_event_key for update;
  if not found
     or v_existing.provider_event_type is distinct from p_provider_event_type
     or v_existing.provider_message_id is distinct from p_provider_message_id
     or v_existing.delivery_state is distinct from v_delivery_state
     or v_existing.occurred_at is distinct from p_occurred_at
     or v_existing.payload_sha256 is distinct from p_payload_sha256 then
    raise exception 'EMAIL_PROVIDER_EVENT_IDEMPOTENCY_CONFLICT';
  end if;
  return false;
end $$;

revoke all on function public.record_postmark_notification_provider_event(text,text,text,timestamptz,text)
  from public,anon,authenticated,service_role;
grant execute on function public.record_postmark_notification_provider_event(text,text,text,timestamptz,text)
  to service_role;

commit;
