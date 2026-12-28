-- PROPOSAL ONLY. Do not add to Supabase migrations or apply to a hosted
-- project without separate managed-schema review and exact-hash approval.
-- Requires proposal 019_vendor_support_message_notifications.sql.
begin;

do $$
begin
  if to_regclass('public.notification_outbox') is null
     or to_regprocedure('public.claim_notification_email_batch(integer,integer)') is null
     or to_regclass('public.profiles') is null
     or to_regclass('auth.users') is null then
    raise exception 'EMAIL_PREFERENCE_BASELINE_MISSING';
  end if;
  if to_regclass('public.user_email_notification_preferences') is not null
     or to_regprocedure('public.read_my_email_notification_preferences()') is not null
     or to_regprocedure('public.save_my_email_notification_preferences(boolean,boolean,integer)') is not null then
    raise exception 'EMAIL_PREFERENCE_OBJECT_ALREADY_EXISTS';
  end if;
end $$;

create table public.user_email_notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  review_invitation_email boolean not null default true,
  unread_message_email boolean not null default true,
  version integer not null default 1 check (version > 0),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.user_email_notification_preferences enable row level security;
revoke all on public.user_email_notification_preferences from public,anon,authenticated,service_role;
grant all on public.user_email_notification_preferences to service_role;

create function public.read_my_email_notification_preferences()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_user uuid := auth.uid();
  v_result jsonb;
begin
  if v_user is null or not exists (
    select 1 from auth.users u where u.id=v_user and u.email_confirmed_at is not null
      and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until<=statement_timestamp())
  ) then raise exception 'EMAIL_PREFERENCE_CONFIRMED_ACCOUNT_REQUIRED'; end if;
  select jsonb_build_object(
    'reviewInvitationEmail',p.review_invitation_email,
    'unreadMessageEmail',p.unread_message_email,
    'version',p.version
  ) into v_result
  from public.user_email_notification_preferences p where p.user_id=v_user;
  return coalesce(v_result,jsonb_build_object(
    'reviewInvitationEmail',true,'unreadMessageEmail',true,'version',0
  ));
end $$;

create function public.save_my_email_notification_preferences(
  p_review_invitation_email boolean,
  p_unread_message_email boolean,
  p_expected_version integer
) returns integer language plpgsql security definer set search_path='' as $$
declare
  v_user uuid := auth.uid();
  v_version integer;
begin
  if v_user is null or not exists (
    select 1 from auth.users u where u.id=v_user and u.email_confirmed_at is not null
      and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until<=statement_timestamp())
  ) then raise exception 'EMAIL_PREFERENCE_CONFIRMED_ACCOUNT_REQUIRED'; end if;
  if p_review_invitation_email is null or p_unread_message_email is null
     or p_expected_version is null or p_expected_version<0 then
    raise exception 'EMAIL_PREFERENCE_INPUT_INVALID';
  end if;

  if p_expected_version=0 then
    insert into public.user_email_notification_preferences(
      user_id,review_invitation_email,unread_message_email,version
    ) values(v_user,p_review_invitation_email,p_unread_message_email,1)
    on conflict(user_id) do nothing;
    if found then return 1; end if;
  end if;

  select p.version into v_version from public.user_email_notification_preferences p
    where p.user_id=v_user for update;
  if v_version is distinct from p_expected_version then
    raise exception 'EMAIL_PREFERENCE_VERSION_CONFLICT';
  end if;
  update public.user_email_notification_preferences p
  set review_invitation_email=p_review_invitation_email,
      unread_message_email=p_unread_message_email,
      version=p.version+1,updated_at=clock_timestamp()
  where p.user_id=v_user returning p.version into v_version;
  return v_version;
end $$;

create function public.email_notification_preference_enabled(p_user uuid,p_event_type text)
returns boolean language sql stable security definer set search_path='' as $$
  select case p_event_type
    when 'review.invitation' then coalesce((
      select p.review_invitation_email from public.user_email_notification_preferences p
      where p.user_id=p_user
    ),true)
    when 'message.unread' then coalesce((
      select p.unread_message_email from public.user_email_notification_preferences p
      where p.user_id=p_user
    ),true)
    else true
  end
$$;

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

revoke all on function public.read_my_email_notification_preferences(),
  public.save_my_email_notification_preferences(boolean,boolean,integer),
  public.email_notification_preference_enabled(uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.read_my_email_notification_preferences(),
  public.save_my_email_notification_preferences(boolean,boolean,integer) to authenticated;
revoke all on function public.claim_notification_email_batch(integer,integer)
  from public,anon,authenticated;
grant execute on function public.claim_notification_email_batch(integer,integer) to service_role;

commit;
