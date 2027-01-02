-- PROPOSAL ONLY. Do not add this file to supabase/migrations or drizzle.
-- Apply only through the authorized managed-schema workflow after reviewing
-- the exact current catalog. This proposal does not enable delivery.
-- Prerequisites: 001_access_contract.sql, 004_atomic_payment_settlement.sql,
-- and 005_transactional_booking_amendments.sql.
begin;

do $$
begin
  if to_regclass('public.notification_outbox') is null
     or to_regclass('public.bookings') is null
     or to_regprocedure('public.access_global_manager()') is null
     or to_regprocedure('auth.uid()') is null
     or to_regprocedure('auth.jwt()') is null then
    raise exception 'EMAIL_DELIVERY_BASELINE_MISSING';
  end if;
  if to_regclass('public.notification_delivery_settings') is not null
     or to_regclass('public.notification_email_templates') is not null
     or to_regclass('public.notification_delivery_attempts') is not null
     or to_regclass('public.notification_delivery_audit') is not null
     or to_regprocedure('public.claim_notification_email_batch(integer,integer)') is not null
     or to_regprocedure('public.finish_notification_email_delivery(bigint,uuid,text,text,text,boolean)') is not null then
    raise exception 'EMAIL_DELIVERY_OBJECT_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_constraint c
    where c.conrelid='public.notification_outbox'::regclass
      and c.conname='notification_outbox_event_type_check'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%payment.confirmed%'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%booking.amended%'
  ) then
    raise exception 'EMAIL_DELIVERY_OUTBOX_EVENT_CONTRACT_CHANGED';
  end if;
end $$;

create table public.notification_delivery_settings (
  singleton boolean primary key default true check (singleton),
  provider text not null default 'smtp'
    check (provider in ('smtp','resend','postmark')),
  enabled boolean not null default false,
  pipeline_accepted boolean not null default false,
  sender_name text not null default 'My Urban Staycation'
    check (length(btrim(sender_name)) between 1 and 120 and sender_name !~ '[[:cntrl:]]'),
  sender_email text not null default 'no-reply@example.invalid'
    check (length(sender_email)<=254 and sender_email !~ '[[:cntrl:]]'
      and sender_email ~* '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$'),
  reply_to_email text
    check (reply_to_email is null or (length(reply_to_email)<=254
      and reply_to_email !~ '[[:cntrl:]]'
      and reply_to_email ~* '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$')),
  version integer not null default 1 check (version>0),
  updated_by uuid references auth.users(id) on delete restrict,
  updated_at timestamptz not null default clock_timestamp()
);
insert into public.notification_delivery_settings(singleton) values (true);

create table public.notification_email_templates (
  event_type text primary key check (event_type in ('payment.confirmed','booking.amended')),
  subject_template text not null check (length(subject_template) between 1 and 180),
  text_template text not null check (length(text_template) between 1 and 10000),
  version integer not null default 1 check (version>0),
  updated_by uuid references auth.users(id) on delete restrict,
  updated_at timestamptz not null default clock_timestamp()
);
insert into public.notification_email_templates(event_type,subject_template,text_template) values
  ('payment.confirmed','Payment confirmed for {{bookingReference}}',
   'We received your payment of {{amount}} for reservation {{bookingReference}}.'),
  ('booking.amended','Reservation {{bookingReference}} was updated',
   'Your stay now runs from {{arrival}} to {{departure}}. The updated total is {{total}}.');

create table public.notification_delivery_attempts (
  id bigint generated always as identity primary key,
  outbox_id bigint not null references public.notification_outbox(id) on delete restrict,
  attempt_number integer not null check (attempt_number between 1 and 8),
  provider text not null check (provider in ('smtp','resend','postmark')),
  outcome text not null check (outcome in ('sent','retry_scheduled','failed')),
  provider_message_id text check (provider_message_id is null or length(provider_message_id)<=200),
  error_code text check (error_code is null or error_code in
    ('provider_unavailable','provider_rejected','provider_not_configured',
     'invalid_message','template_invalid','recipient_unavailable')),
  created_at timestamptz not null default clock_timestamp(),
  unique(outbox_id,attempt_number),
  check (outcome<>'sent' or error_code is null),
  check (outcome='sent' or error_code is not null)
);
create index notification_delivery_attempts_recent_idx
  on public.notification_delivery_attempts(created_at desc,id desc);

create table public.notification_delivery_audit (
  id bigint generated always as identity primary key,
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  action text not null check (action in ('settings_updated','template_updated')),
  target text not null check (target in ('delivery','payment.confirmed','booking.amended')),
  before_hash text check (before_hash is null or before_hash ~ '^[0-9a-f]{32}$'),
  after_hash text not null check (after_hash ~ '^[0-9a-f]{32}$'),
  created_at timestamptz not null default clock_timestamp()
);
create index notification_delivery_audit_recent_idx
  on public.notification_delivery_audit(created_at desc,id desc);

alter table public.notification_outbox
  add column lease_token uuid,
  add column lease_expires_at timestamptz,
  add column failed_at timestamptz;
create index notification_outbox_email_ready_idx
  on public.notification_outbox(available_at,id)
  where delivered_at is null and failed_at is null
    and event_type in ('payment.confirmed','booking.amended');

create function public.email_notification_template_is_valid(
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

create function public.read_notification_delivery_settings()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_result jsonb;
begin
  if not public.access_global_manager() or auth.jwt()->>'aal' is distinct from 'aal2' then
    raise exception 'EMAIL_DELIVERY_ADMIN_MFA_REQUIRED';
  end if;
  select jsonb_build_object(
    'provider',s.provider,'enabled',s.enabled,'pipelineAccepted',s.pipeline_accepted,
    'senderName',s.sender_name,'senderEmail',s.sender_email,'replyToEmail',s.reply_to_email,
    'version',s.version,'updatedAt',s.updated_at,
    'templates',coalesce((select jsonb_object_agg(t.event_type,jsonb_build_object(
      'eventType',t.event_type,'subject',t.subject_template,'text',t.text_template,
      'version',t.version,'updatedAt',t.updated_at)) from public.notification_email_templates t),'{}'::jsonb)
  ) into v_result from public.notification_delivery_settings s where s.singleton;
  return v_result;
end $$;

create function public.save_notification_delivery_settings(
  p_provider text,p_enabled boolean,p_sender_name text,p_sender_email text,
  p_reply_to_email text,p_expected_version integer
) returns integer language plpgsql security definer set search_path='' as $$
declare v_before jsonb; v_after jsonb; v_version integer;
begin
  if not public.access_global_manager() or auth.jwt()->>'aal' is distinct from 'aal2' then
    raise exception 'EMAIL_DELIVERY_ADMIN_MFA_REQUIRED';
  end if;
  if p_provider is null or p_provider not in ('smtp','resend','postmark')
     or p_enabled is null or p_expected_version is null
     or p_sender_name is null or length(btrim(p_sender_name)) not between 1 and 120
     or p_sender_name ~ '[[:cntrl:]]'
     or p_sender_email is null or length(p_sender_email)>254 or p_sender_email ~ '[[:cntrl:]]'
     or p_sender_email !~* '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$'
     or (p_reply_to_email is not null and (length(p_reply_to_email)>254
       or p_reply_to_email ~ '[[:cntrl:]]'
       or p_reply_to_email !~* '^[^[:space:]<>@]+@[^[:space:]<>@]+\.[^[:space:]<>@]+$')) then
    raise exception 'EMAIL_DELIVERY_SETTINGS_INVALID';
  end if;
  select jsonb_build_object('provider',provider,'enabled',enabled,'pipelineAccepted',pipeline_accepted,
    'senderName',sender_name,'senderEmail',sender_email,'replyToEmail',reply_to_email,'version',version)
    into v_before from public.notification_delivery_settings where singleton for update;
  if not found or (v_before->>'version')::integer<>p_expected_version then
    raise exception 'EMAIL_DELIVERY_SETTINGS_VERSION_CONFLICT';
  end if;
  if p_enabled and not (v_before->>'pipelineAccepted')::boolean then
    raise exception 'EMAIL_DELIVERY_PIPELINE_NOT_ACCEPTED';
  end if;
  update public.notification_delivery_settings set provider=p_provider,enabled=p_enabled,
    sender_name=btrim(p_sender_name),sender_email=lower(btrim(p_sender_email)),
    reply_to_email=case when p_reply_to_email is null or btrim(p_reply_to_email)='' then null
      else lower(btrim(p_reply_to_email)) end,
    version=version+1,updated_by=auth.uid(),updated_at=clock_timestamp()
    where singleton returning version into v_version;
  select jsonb_build_object('provider',provider,'enabled',enabled,'pipelineAccepted',pipeline_accepted,
    'senderName',sender_name,'senderEmail',sender_email,'replyToEmail',reply_to_email,'version',version)
    into v_after from public.notification_delivery_settings where singleton;
  insert into public.notification_delivery_audit(actor_user_id,action,target,before_hash,after_hash)
    values(auth.uid(),'settings_updated','delivery',md5(v_before::text),md5(v_after::text));
  return v_version;
end $$;

create function public.save_notification_email_template(
  p_event_type text,p_subject text,p_body text,p_expected_version integer
) returns integer language plpgsql security definer set search_path='' as $$
declare v_before jsonb; v_after jsonb; v_version integer;
begin
  if not public.access_global_manager() or auth.jwt()->>'aal' is distinct from 'aal2' then
    raise exception 'EMAIL_DELIVERY_ADMIN_MFA_REQUIRED';
  end if;
  if p_expected_version is null or not public.email_notification_template_is_valid(
      p_event_type,p_subject,p_body) then
    raise exception 'EMAIL_NOTIFICATION_TEMPLATE_INVALID';
  end if;
  select jsonb_build_object('eventType',event_type,'subject',subject_template,
    'text',text_template,'version',version) into v_before
    from public.notification_email_templates where event_type=p_event_type for update;
  if not found or (v_before->>'version')::integer<>p_expected_version then
    raise exception 'EMAIL_NOTIFICATION_TEMPLATE_VERSION_CONFLICT';
  end if;
  update public.notification_email_templates set subject_template=p_subject,text_template=p_body,
    version=version+1,updated_by=auth.uid(),updated_at=clock_timestamp()
    where event_type=p_event_type returning version into v_version;
  select jsonb_build_object('eventType',event_type,'subject',subject_template,
    'text',text_template,'version',version) into v_after
    from public.notification_email_templates where event_type=p_event_type;
  insert into public.notification_delivery_audit(actor_user_id,action,target,before_hash,after_hash)
    values(auth.uid(),'template_updated',p_event_type,md5(v_before::text),md5(v_after::text));
  return v_version;
end $$;

create function public.read_notification_delivery_history(p_limit integer default 50)
returns table(event_key text,event_type text,delivery_status text,attempts integer,
  created_at timestamptz,delivered_at timestamptz,failed_at timestamptz,
  provider text,provider_message_id text,error_code text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.access_global_manager() or auth.jwt()->>'aal' is distinct from 'aal2' then
    raise exception 'EMAIL_DELIVERY_ADMIN_MFA_REQUIRED';
  end if;
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'EMAIL_DELIVERY_LIMIT_INVALID'; end if;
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
    where o.event_type in ('payment.confirmed','booking.amended')
    order by o.created_at desc,o.id desc limit p_limit;
end $$;

-- A server worker receives only the non-secret delivery contract. Provider
-- credentials remain in the hosting secret manager and are never returned here.
create function public.read_notification_email_worker_config()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'provider',s.provider,'enabled',s.enabled,'pipelineAccepted',s.pipeline_accepted,
    'senderName',s.sender_name,'senderEmail',s.sender_email,'replyToEmail',s.reply_to_email,
    'templates',coalesce((select jsonb_object_agg(t.event_type,jsonb_build_object(
      'eventType',t.event_type,'subject',t.subject_template,'text',t.text_template,
      'version',t.version)) from public.notification_email_templates t),'{}'::jsonb)
  )
  from public.notification_delivery_settings s where s.singleton
$$;

create function public.claim_notification_email_batch(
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
    where o.event_type in ('payment.confirmed','booking.amended')
      and o.delivered_at is null and o.failed_at is null and o.attempts>=8
      and o.available_at<=clock_timestamp()
      and (o.lease_expires_at is null or o.lease_expires_at<=clock_timestamp());
  return query
    with candidates as (
      select o.id from public.notification_outbox o
      join public.bookings b on b.id=o.booking_id
      where o.event_type in ('payment.confirmed','booking.amended')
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

create function public.finish_notification_email_delivery(
  p_outbox_id bigint,p_lease_token uuid,p_provider text,p_provider_message_id text,
  p_error_code text,p_retryable boolean
) returns boolean language plpgsql security definer set search_path='' as $$
declare v_attempt integer; v_outcome text; v_retry boolean;
begin
  if p_outbox_id is null or p_lease_token is null or p_provider is null
     or p_provider not in ('smtp','resend','postmark')
     or (p_provider_message_id is not null and length(p_provider_message_id)>200)
     or (p_error_code is not null and p_error_code not in
       ('provider_unavailable','provider_rejected','provider_not_configured',
        'invalid_message','template_invalid','recipient_unavailable')) then
    raise exception 'EMAIL_DELIVERY_RESULT_INVALID';
  end if;
  select o.attempts into v_attempt from public.notification_outbox o
    where o.id=p_outbox_id and o.lease_token=p_lease_token for update;
  if not found then return false; end if;
  v_retry:=p_error_code is not null and coalesce(p_retryable,false) and v_attempt<8;
  if p_error_code is null then
    v_outcome:='sent';
    update public.notification_outbox set delivered_at=clock_timestamp(),
      lease_token=null,lease_expires_at=null,last_error=null where id=p_outbox_id;
  elsif v_retry then
    v_outcome:='retry_scheduled';
    update public.notification_outbox set available_at=clock_timestamp()+pg_catalog.make_interval(
      secs=>least(21600::double precision,30*power(2,least(v_attempt-1,9)))),last_error=p_error_code,
      lease_token=null,lease_expires_at=null where id=p_outbox_id;
  else
    v_outcome:='failed';
    update public.notification_outbox set failed_at=clock_timestamp(),last_error=p_error_code,
      lease_token=null,lease_expires_at=null where id=p_outbox_id;
  end if;
  insert into public.notification_delivery_attempts(
    outbox_id,attempt_number,provider,outcome,provider_message_id,error_code
  ) values(p_outbox_id,v_attempt,p_provider,v_outcome,p_provider_message_id,p_error_code);
  return true;
end $$;

alter table public.notification_delivery_settings enable row level security;
alter table public.notification_email_templates enable row level security;
alter table public.notification_delivery_attempts enable row level security;
alter table public.notification_delivery_audit enable row level security;
alter table public.notification_outbox force row level security;

revoke all on public.notification_delivery_settings,public.notification_email_templates,
  public.notification_delivery_attempts,public.notification_delivery_audit from public,anon,authenticated;
grant select on public.notification_delivery_settings,public.notification_email_templates,
  public.notification_delivery_attempts,public.notification_delivery_audit to authenticated;
grant select,update on public.notification_delivery_settings,public.notification_email_templates to service_role;
grant select,insert on public.notification_delivery_attempts,public.notification_delivery_audit to service_role;
grant usage,select on sequence public.notification_delivery_attempts_id_seq,
  public.notification_delivery_audit_id_seq to service_role;
grant select,update on public.notification_outbox to service_role;

create policy notification_delivery_settings_global_manager_read
  on public.notification_delivery_settings for select to authenticated
  using (public.access_global_manager() and auth.jwt()->>'aal'='aal2');
create policy notification_email_templates_global_manager_read
  on public.notification_email_templates for select to authenticated
  using (public.access_global_manager() and auth.jwt()->>'aal'='aal2');
create policy notification_delivery_attempts_global_manager_read
  on public.notification_delivery_attempts for select to authenticated
  using (public.access_global_manager() and auth.jwt()->>'aal'='aal2');
create policy notification_delivery_audit_global_manager_read
  on public.notification_delivery_audit for select to authenticated
  using (public.access_global_manager() and auth.jwt()->>'aal'='aal2');

revoke all on function public.email_notification_template_is_valid(text,text,text) from public,anon,authenticated;
revoke all on function public.read_notification_delivery_settings() from public,anon;
revoke all on function public.save_notification_delivery_settings(text,boolean,text,text,text,integer) from public,anon;
revoke all on function public.save_notification_email_template(text,text,text,integer) from public,anon;
revoke all on function public.read_notification_delivery_history(integer) from public,anon;
revoke all on function public.read_notification_email_worker_config() from public,anon,authenticated;
revoke all on function public.claim_notification_email_batch(integer,integer) from public,anon,authenticated;
revoke all on function public.finish_notification_email_delivery(bigint,uuid,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.email_notification_template_is_valid(text,text,text) to service_role;
grant execute on function public.read_notification_delivery_settings() to authenticated,service_role;
grant execute on function public.save_notification_delivery_settings(text,boolean,text,text,text,integer) to authenticated;
grant execute on function public.save_notification_email_template(text,text,text,integer) to authenticated;
grant execute on function public.read_notification_delivery_history(integer) to authenticated;
grant execute on function public.read_notification_email_worker_config() to service_role;
grant execute on function public.claim_notification_email_batch(integer,integer) to service_role;
grant execute on function public.finish_notification_email_delivery(bigint,uuid,text,text,text,boolean) to service_role;

commit;
