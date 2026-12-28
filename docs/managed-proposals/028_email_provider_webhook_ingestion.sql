-- PROPOSAL ONLY. Requires proposals 016-021 and the accepted email outbox.
-- Stores only normalized provider delivery facts and a digest of the raw body.
-- Never stores recipient addresses, subjects, arbitrary provider payloads or secrets.
begin;

do $$
begin
  if to_regclass('public.notification_outbox') is null
     or to_regclass('public.notification_delivery_attempts') is null
     or to_regprocedure('public.access_global_manager()') is null
     or to_regprocedure('auth.jwt()') is null then
    raise exception 'EMAIL_PROVIDER_WEBHOOK_BASELINE_MISSING';
  end if;
  if to_regclass('public.notification_provider_events') is not null
     or to_regprocedure('public.record_notification_provider_event(text,text,text,text,timestamp with time zone,text)') is not null
     or to_regprocedure('public.read_notification_provider_events(integer)') is not null then
    raise exception 'EMAIL_PROVIDER_WEBHOOK_OBJECT_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;
end $$;

create table public.notification_provider_events (
  id bigint generated always as identity primary key,
  provider text not null check (provider = 'resend'),
  provider_event_key text not null check (length(provider_event_key) between 1 and 200),
  provider_event_type text not null check (provider_event_type in (
    'email.sent','email.delivered','email.delivery_delayed','email.bounced',
    'email.complained','email.failed','email.suppressed'
  )),
  provider_message_id text not null check (length(provider_message_id) between 1 and 200),
  delivery_state text not null check (delivery_state in (
    'accepted','delivered','delayed','bounced','complained','failed','suppressed'
  )),
  occurred_at timestamptz not null,
  payload_sha256 text not null check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  received_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique(provider, provider_event_key),
  check ((provider_event_type='email.sent' and delivery_state='accepted')
      or (provider_event_type='email.delivered' and delivery_state='delivered')
      or (provider_event_type='email.delivery_delayed' and delivery_state='delayed')
      or (provider_event_type='email.bounced' and delivery_state='bounced')
      or (provider_event_type='email.complained' and delivery_state='complained')
      or (provider_event_type='email.failed' and delivery_state='failed')
      or (provider_event_type='email.suppressed' and delivery_state='suppressed'))
);
create index notification_provider_events_message_idx
  on public.notification_provider_events(provider_message_id, occurred_at desc, id desc);
create index notification_provider_events_recent_idx
  on public.notification_provider_events(occurred_at desc, id desc);

alter table public.notification_provider_events enable row level security;
alter table public.notification_provider_events force row level security;
revoke all on public.notification_provider_events from public, anon, authenticated, service_role;
grant select on public.notification_provider_events to authenticated;
create policy notification_provider_events_global_manager_read
  on public.notification_provider_events for select to authenticated
  using (public.access_global_manager() and (select auth.jwt())->>'aal'='aal2');

create function public.record_notification_provider_event(
  p_provider text,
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
  if p_provider is distinct from 'resend'
     or p_provider_event_key is null or length(p_provider_event_key) not between 1 and 200
     or p_provider_message_id is null or length(p_provider_message_id) not between 1 and 200
     or p_occurred_at is null
     or p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'EMAIL_PROVIDER_EVENT_INVALID';
  end if;
  v_delivery_state:=case p_provider_event_type
    when 'email.sent' then 'accepted'
    when 'email.delivered' then 'delivered'
    when 'email.delivery_delayed' then 'delayed'
    when 'email.bounced' then 'bounced'
    when 'email.complained' then 'complained'
    when 'email.failed' then 'failed'
    when 'email.suppressed' then 'suppressed'
    else null
  end;
  if v_delivery_state is null then raise exception 'EMAIL_PROVIDER_EVENT_INVALID'; end if;

  insert into public.notification_provider_events(
    provider,provider_event_key,provider_event_type,provider_message_id,
    delivery_state,occurred_at,payload_sha256
  ) values (
    p_provider,p_provider_event_key,p_provider_event_type,p_provider_message_id,
    v_delivery_state,p_occurred_at,p_payload_sha256
  ) on conflict(provider,provider_event_key) do nothing returning id into v_inserted;
  if v_inserted is not null then return true; end if;

  select e.* into v_existing from public.notification_provider_events e
  where e.provider=p_provider and e.provider_event_key=p_provider_event_key for update;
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

create function public.read_notification_provider_events(p_limit integer default 50)
returns table(provider_event_key text,provider_event_type text,provider_message_id text,
  delivery_state text,occurred_at timestamptz,received_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.access_global_manager() or (select auth.jwt())->>'aal' is distinct from 'aal2' then
    raise exception 'EMAIL_DELIVERY_ADMIN_MFA_REQUIRED';
  end if;
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'EMAIL_PROVIDER_EVENT_LIMIT_INVALID';
  end if;
  return query select e.provider_event_key,e.provider_event_type,e.provider_message_id,
    e.delivery_state,e.occurred_at,e.received_at
  from public.notification_provider_events e
  order by e.received_at desc,e.id desc limit p_limit;
end $$;

revoke all on function public.record_notification_provider_event(text,text,text,text,timestamptz,text)
  from public,anon,authenticated,service_role;
revoke all on function public.read_notification_provider_events(integer)
  from public,anon,service_role;
grant execute on function public.record_notification_provider_event(text,text,text,text,timestamptz,text)
  to service_role;
grant execute on function public.read_notification_provider_events(integer) to authenticated;

commit;
