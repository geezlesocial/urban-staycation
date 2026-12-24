-- PROPOSAL ONLY. Do not run until the exact staging project and this checksum
-- have been approved by its owner. Apply after proposals 001 and 002.
-- Privileged operations require the existing verified AAL2 manager contract.
begin;

do $$
begin
  if to_regprocedure('public.access_global_manager()') is null
     or to_regprocedure('public.access_global_desk()') is null
     or to_regprocedure('public.access_thread(uuid)') is null
     or to_regprocedure('public.access_thread_agent(uuid)') is null then
    raise exception 'SUPPORT_ROUTING_PREREQUISITE_MISSING';
  end if;
  if to_regclass('public.conversations') is null
     or to_regclass('public.messages') is null
     or to_regclass('public.user_roles') is null
     or to_regclass('public.profiles') is null
     or to_regclass('auth.users') is null
     or to_regclass('auth.mfa_factors') is null then
    raise exception 'SUPPORT_ROUTING_SCHEMA_MISSING';
  end if;
end $$;

-- Keep staff authorization responsive to current account suspension and MFA
-- state, including already-issued sessions and future Realtime row checks.
create or replace function public.access_verified_staff_identity()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (auth.jwt()->>'aal') = 'aal2'
    and exists (
      select 1 from auth.users u where u.id = auth.uid()
        and u.email_confirmed_at is not null
        and coalesce(u.is_anonymous,false) = false
        and (u.banned_until is null or u.banned_until <= now())
    )
    and exists (
      select 1 from auth.mfa_factors f where f.user_id = auth.uid()
        and f.status = 'verified'
    )
$$;
revoke all on function public.access_verified_staff_identity() from public, anon;
grant execute on function public.access_verified_staff_identity() to authenticated, service_role;

-- Keep the caller's identity and role rows stable through privileged writes.
-- Role revocation locks the same role row before it releases conversations.
create or replace function public.lock_support_routing_actor(p_manager boolean)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
begin
  if auth.uid() is null then return false; end if;
  perform 1 from auth.users u where u.id = auth.uid() for share;
  if not found then return false; end if;
  perform 1 from auth.mfa_factors f
    where f.user_id = auth.uid() and f.status = 'verified'
    limit 1 for share;
  if not found then return false; end if;
  perform 1 from public.user_roles r
    where r.user_id = auth.uid() and r.property_id is null
      and ((p_manager and r.role in ('owner','admin'))
        or (not p_manager and r.role in ('support','staff')))
    limit 1 for share;
  if not found then return false; end if;
  return public.access_verified_staff_identity();
end $$;
revoke all on function public.lock_support_routing_actor(boolean) from public, anon, authenticated;

alter table public.conversations
  add column if not exists priority text not null default 'normal'
    check (priority in ('low','normal','high','urgent')),
  add column if not exists escalated_at timestamptz,
  add column if not exists escalated_by uuid,
  add column if not exists escalation_reason text;

create index if not exists conversations_assigned_status_idx
  on public.conversations (assigned_to, status, last_message_at desc);
create index if not exists conversations_priority_status_idx
  on public.conversations (priority, status, last_message_at desc);
create index if not exists messages_unread_lookup_idx
  on public.messages (conversation_id, sender_role, created_at);

create table if not exists public.conversation_operations_events (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.conversations(id) on delete restrict,
  event_type text not null check (event_type in (
    'assigned','reassigned','unassigned','resolved','reopened','status_changed',
    'priority_changed','escalated','escalation_cleared'
  )),
  actor_id uuid,
  previous_assignee uuid,
  next_assignee uuid,
  previous_status text,
  next_status text,
  previous_priority text,
  next_priority text,
  reason text,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists conversation_operations_history_idx
  on public.conversation_operations_events (conversation_id, created_at desc, id desc);
create index if not exists conversation_operations_agent_idx
  on public.conversation_operations_events (next_assignee, created_at desc)
  where next_assignee is not null;
alter table public.conversation_operations_events enable row level security;
revoke all on public.conversation_operations_events from public, anon, authenticated;
grant select on public.conversation_operations_events to authenticated;
drop policy if exists "Managers inspect support operations" on public.conversation_operations_events;
create policy "Managers inspect support operations"
  on public.conversation_operations_events for select to authenticated
  using ((select public.access_global_manager()));

create table if not exists public.support_assignment_notifications (
  id uuid primary key default gen_random_uuid(),
  event_id bigint not null references public.conversation_operations_events(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  notification_kind text not null check (notification_kind in ('assigned','revoked')),
  created_at timestamptz not null default clock_timestamp(),
  read_at timestamptz,
  unique (event_id,recipient_id,notification_kind)
);
create index if not exists support_assignment_notifications_unread_idx
  on public.support_assignment_notifications (recipient_id, created_at desc)
  where read_at is null;
alter table public.support_assignment_notifications enable row level security;
revoke all on public.support_assignment_notifications from public, anon, authenticated;
grant select on public.support_assignment_notifications to authenticated;
drop policy if exists "Agents read current assignments only" on public.support_assignment_notifications;
create policy "Agents read current assignments only"
  on public.support_assignment_notifications for select to authenticated
  using (
    recipient_id = (select auth.uid())
    and (select public.access_global_desk())
    and (notification_kind = 'revoked' or exists (
      select 1 from public.conversations c
      where c.id = conversation_id and c.assigned_to = (select auth.uid())
    ))
  );

create or replace function public.support_agent_is_eligible(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user is not null
    and exists (
      select 1 from auth.users u
      where u.id = p_user and u.email_confirmed_at is not null
        and coalesce(u.is_anonymous, false) = false
        and (u.banned_until is null or u.banned_until <= now())
    )
    and exists (
      select 1 from auth.mfa_factors f
      where f.user_id = p_user and f.status = 'verified' and f.factor_type = 'totp'
    )
    and exists (
      select 1 from public.user_roles r
      where r.user_id = p_user and r.property_id is null
        and r.role in ('support','staff')
    )
$$;
revoke all on function public.support_agent_is_eligible(uuid) from public, anon, authenticated;

create or replace function public.record_conversation_operation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := nullif(current_setting('urban.support_reason', true), '');
  v_actor uuid := auth.uid();
begin
  if old.assigned_to is distinct from new.assigned_to then
    insert into public.conversation_operations_events (
      conversation_id,event_type,actor_id,previous_assignee,next_assignee,reason
    ) values (
      new.id,
      case when new.assigned_to is null then 'unassigned'
           when old.assigned_to is null then 'assigned' else 'reassigned' end,
      v_actor,old.assigned_to,new.assigned_to,v_reason
    );
  end if;
  if old.status is distinct from new.status then
    insert into public.conversation_operations_events (
      conversation_id,event_type,actor_id,previous_status,next_status,reason
    ) values (
      new.id,
      case when new.status = 'resolved' then 'resolved'
           when new.status = 'open' then 'reopened' else 'status_changed' end,
      v_actor,old.status,new.status,v_reason
    );
  end if;
  if old.priority is distinct from new.priority then
    insert into public.conversation_operations_events (
      conversation_id,event_type,actor_id,previous_priority,next_priority,reason
    ) values (new.id,'priority_changed',v_actor,old.priority,new.priority,v_reason);
  end if;
  if old.escalated_at is distinct from new.escalated_at then
    insert into public.conversation_operations_events (
      conversation_id,event_type,actor_id,reason
    ) values (
      new.id,case when new.escalated_at is null then 'escalation_cleared' else 'escalated' end,
      v_actor,coalesce(nullif(new.escalation_reason,''),v_reason)
    );
  end if;
  return new;
end $$;
revoke all on function public.record_conversation_operation() from public, anon, authenticated;
drop trigger if exists conversation_operations_audit on public.conversations;
create trigger conversation_operations_audit
  after update of assigned_to,status,priority,escalated_at on public.conversations
  for each row execute function public.record_conversation_operation();
create or replace function public.release_revoked_support_assignments()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.property_id is not null or old.role not in ('support','staff') then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  if tg_op = 'UPDATE' and new.user_id = old.user_id and new.property_id is null
      and new.role in ('support','staff') then return new; end if;
  if exists (select 1 from public.user_roles r where r.user_id = old.user_id
      and r.property_id is null and r.role in ('support','staff')) then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;
  perform pg_catalog.set_config('urban.support_reason','Global support role revoked',true);
  update public.conversations set assigned_to = null where assigned_to = old.user_id;
  if tg_op = 'DELETE' then return old; else return new; end if;
end $$;
revoke all on function public.release_revoked_support_assignments() from public, anon, authenticated;
drop trigger if exists release_revoked_support_assignments on public.user_roles;
create trigger release_revoked_support_assignments
  after delete or update on public.user_roles
  for each row execute function public.release_revoked_support_assignments();

create or replace function public.create_support_assignment_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.event_type in ('assigned','reassigned') and new.next_assignee is not null then
    insert into public.support_assignment_notifications (
      event_id,conversation_id,recipient_id,notification_kind
    ) values (new.id,new.conversation_id,new.next_assignee,'assigned');
  end if;
  if new.previous_assignee is not null and new.previous_assignee is distinct from new.next_assignee then
    insert into public.support_assignment_notifications (
      event_id,conversation_id,recipient_id,notification_kind
    ) values (new.id,new.conversation_id,new.previous_assignee,'revoked');
  end if;
  return new;
end $$;
revoke all on function public.create_support_assignment_notification() from public, anon, authenticated;
drop trigger if exists support_assignment_notify on public.conversation_operations_events;
create trigger support_assignment_notify
  after insert on public.conversation_operations_events
  for each row execute function public.create_support_assignment_notification();

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise exception 'SUPABASE_REALTIME_PUBLICATION_MISSING';
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public'
        and tablename = 'conversations') then
    alter publication supabase_realtime add table public.conversations;
  end if;
  if not exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public'
        and tablename = 'support_assignment_notifications') then
    alter publication supabase_realtime add table public.support_assignment_notifications;
  end if;
end $$;

create or replace function public.support_routing_agents()
returns table (
  user_id uuid, display_name text, role text,
  open_conversations bigint, unread_conversations bigint
) language plpgsql security definer set search_path = '' as $$
begin
  if not public.access_global_manager() then raise exception 'FORBIDDEN'; end if;
  return query
    select u.id,
      coalesce(nullif(btrim(p.display_name),''),'Support agent'),
      case when bool_or(r.role = 'support') then 'support' else 'staff' end,
      count(distinct c.id) filter (where c.status <> 'resolved'),
      count(distinct c.id) filter (where exists (
        select 1 from public.messages m
        where m.conversation_id = c.id and m.sender_role = 'guest'
          and (c.staff_last_read_at is null or m.created_at > c.staff_last_read_at)
      ))
    from public.user_roles r
    join auth.users u on u.id = r.user_id
    join public.profiles p on p.id = u.id
    left join public.conversations c on c.assigned_to = u.id
    where r.property_id is null and r.role in ('support','staff')
      and public.support_agent_is_eligible(u.id)
    group by u.id,p.display_name
    order by lower(coalesce(nullif(btrim(p.display_name),''),'Support agent')),u.id
    limit 500;
end $$;
revoke all on function public.support_routing_agents() from public, anon;
grant execute on function public.support_routing_agents() to authenticated;

create or replace function public.support_routing_conversations(
  p_search text default null,
  p_status text default null,
  p_assignment text default 'all',
  p_agent uuid default null,
  p_priority text default null,
  p_sort text default 'recent',
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid, subject text, status text, assigned_to uuid, priority text,
  escalated_at timestamptz, escalation_reason text, last_message_at timestamptz,
  assigned_at timestamptz, assigned_name text, guest_last_read_at timestamptz,
  staff_last_read_at timestamptz, unread bigint, total_count bigint
) language plpgsql security definer set search_path = '' as $$
begin
  if not public.access_global_manager() then raise exception 'FORBIDDEN'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 250
     or p_offset is null or p_offset < 0 or p_offset > 1000000 then
    raise exception 'INVALID_PAGE';
  end if;
  if p_search is not null and length(p_search) > 120 then raise exception 'INVALID_FILTER'; end if;
  if p_assignment is null or p_assignment not in ('all','assigned','unassigned') then
    raise exception 'INVALID_FILTER';
  end if;
  if p_status is not null and p_status not in ('open','resolved') then raise exception 'INVALID_FILTER'; end if;
  if p_priority is not null and p_priority not in ('low','normal','high','urgent') then
    raise exception 'INVALID_FILTER';
  end if;
  if p_sort is null or p_sort not in ('recent','oldest','priority') then
    raise exception 'INVALID_FILTER';
  end if;
  return query
    select c.id,c.subject,c.status,c.assigned_to,c.priority,c.escalated_at,c.escalation_reason,
      c.last_message_at,
      (select max(e.created_at) from public.conversation_operations_events e
       where e.conversation_id = c.id and e.next_assignee = c.assigned_to
         and e.event_type in ('assigned','reassigned')),
      p.display_name,
      c.guest_last_read_at,c.staff_last_read_at,
      (select count(*) from public.messages m where m.conversation_id = c.id
       and m.sender_role = 'guest'
       and (c.staff_last_read_at is null or m.created_at > c.staff_last_read_at)),
      count(*) over ()
    from public.conversations c
    left join public.profiles p on p.id = c.assigned_to
    where (p_search is null or btrim(p_search) = '' or c.subject ilike ('%' || btrim(p_search) || '%'))
      and (p_status is null or c.status = p_status)
      and (p_assignment = 'all' or (p_assignment = 'assigned' and c.assigned_to is not null)
        or (p_assignment = 'unassigned' and c.assigned_to is null))
      and (p_agent is null or c.assigned_to = p_agent)
      and (p_priority is null or c.priority = p_priority)
    order by
      case when p_sort = 'priority' then
        case c.priority when 'urgent' then 0 when 'high' then 1
          when 'normal' then 2 else 3 end
      end,
      case when p_sort = 'oldest' then c.last_message_at end asc nulls last,
      case when p_sort <> 'oldest' then c.last_message_at end desc nulls last,
      c.id
    limit p_limit offset p_offset;
end $$;
revoke all on function public.support_routing_conversations(text,text,text,uuid,text,text,integer,integer)
  from public, anon;
grant execute on function public.support_routing_conversations(text,text,text,uuid,text,text,integer,integer)
  to authenticated;

create or replace function public.support_routing_metrics()
returns table (
  unassigned bigint, assigned bigint, open bigint, resolved bigint,
  unread bigint, escalated bigint, average_first_response_seconds bigint,
  average_resolution_seconds bigint
) language plpgsql security definer set search_path = '' as $$
begin
  if not public.access_global_manager() then raise exception 'FORBIDDEN'; end if;
  return query
    with first_guest as (
      select m.conversation_id,min(m.created_at) as sent_at
      from public.messages m where m.sender_role = 'guest' group by m.conversation_id
    ), first_response as (
      select g.conversation_id,min(m.created_at) as sent_at
      from first_guest g join public.messages m on m.conversation_id = g.conversation_id
        and m.sender_role = 'staff' and m.created_at >= g.sent_at
      group by g.conversation_id
    ), response_times as (
      select extract(epoch from (r.sent_at - g.sent_at))::bigint as seconds
      from first_guest g join first_response r using (conversation_id)
    ), resolutions as (
      select e.conversation_id,min(e.created_at) as resolved_at
      from public.conversation_operations_events e where e.event_type = 'resolved'
      group by e.conversation_id
    )
    select count(*) filter (where c.assigned_to is null),
      count(*) filter (where c.assigned_to is not null),
      count(*) filter (where c.status = 'open'),
      count(*) filter (where c.status = 'resolved'),
      count(*) filter (where exists (
        select 1 from public.messages m where m.conversation_id = c.id
          and m.sender_role = 'guest'
          and (c.staff_last_read_at is null or m.created_at > c.staff_last_read_at)
      )),
      count(*) filter (where c.escalated_at is not null),
      (select avg(t.seconds)::bigint from response_times t),
      (select avg(extract(epoch from (r.resolved_at - c2.created_at)))::bigint
       from resolutions r join public.conversations c2 on c2.id = r.conversation_id)
    from public.conversations c;
end $$;
revoke all on function public.support_routing_metrics() from public, anon;
grant execute on function public.support_routing_metrics() to authenticated;

create or replace function public.support_assignment_history(p_thread uuid)
returns table (
  id bigint,event_type text,actor_id uuid,actor_name text,
  previous_assignee uuid,previous_assignee_name text,next_assignee uuid,next_assignee_name text,
  previous_status text,next_status text,previous_priority text,next_priority text,
  reason text,created_at timestamptz
) language plpgsql security definer set search_path = '' as $$
begin
  if not public.access_global_manager() then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.conversations c where c.id = p_thread) then
    raise exception 'CONVERSATION_NOT_FOUND';
  end if;
  return query
    select e.id,e.event_type,e.actor_id,a.display_name,
      e.previous_assignee,pa.display_name,e.next_assignee,na.display_name,
      e.previous_status,e.next_status,e.previous_priority,e.next_priority,e.reason,e.created_at
    from public.conversation_operations_events e
    left join public.profiles a on a.id = e.actor_id
    left join public.profiles pa on pa.id = e.previous_assignee
    left join public.profiles na on na.id = e.next_assignee
    where e.conversation_id = p_thread order by e.created_at desc,e.id desc limit 100;
end $$;
revoke all on function public.support_assignment_history(uuid) from public, anon;
grant execute on function public.support_assignment_history(uuid) to authenticated;

create or replace function public.support_route_conversation(
  p_thread uuid,p_expected_assignee uuid,p_target uuid,p_reason text
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_thread public.conversations%rowtype;
begin
  if not public.lock_support_routing_actor(true) or not public.access_global_manager() then
    raise exception 'FORBIDDEN';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(p_reason) > 500 then
    raise exception 'INVALID_REASON';
  end if;
  if p_target is not null then
    -- Lock all identity facts before locking the conversation. A concurrent
    -- ban or MFA removal cannot race this check; if it commits afterward, the
    -- current identity helper denies future access. A last-role revocation
    -- after assignment also returns the conversation to the supervisor queue.
    perform 1 from auth.users u where u.id = p_target for share;
    if not found then raise exception 'INELIGIBLE_AGENT'; end if;
    perform 1 from auth.mfa_factors f where f.user_id = p_target
      and f.factor_type = 'totp' and f.status = 'verified'
      limit 1 for share;
    if not found then raise exception 'INELIGIBLE_AGENT'; end if;
    perform 1 from public.user_roles r
      where r.user_id = p_target and r.property_id is null
        and r.role in ('support','staff')
      limit 1 for share;
    if not found or not public.support_agent_is_eligible(p_target) then
      raise exception 'INELIGIBLE_AGENT';
    end if;
  end if;
  select * into v_thread from public.conversations where id = p_thread for update;
  if not found then raise exception 'CONVERSATION_NOT_FOUND'; end if;
  if v_thread.assigned_to is distinct from p_expected_assignee then
    raise exception 'ASSIGNMENT_CONFLICT';
  end if;
  if v_thread.assigned_to is not distinct from p_target then raise exception 'ASSIGNMENT_UNCHANGED'; end if;
  perform pg_catalog.set_config('urban.support_reason',btrim(p_reason),true);
  update public.conversations set assigned_to = p_target where id = p_thread;
end $$;
revoke all on function public.support_route_conversation(uuid,uuid,uuid,text) from public, anon;
grant execute on function public.support_route_conversation(uuid,uuid,uuid,text) to authenticated;

create or replace function public.support_set_conversation_priority(
  p_thread uuid,p_priority text,p_reason text
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_thread public.conversations%rowtype;
begin
  if not public.lock_support_routing_actor(true) or not public.access_global_manager() then
    raise exception 'FORBIDDEN';
  end if;
  if p_priority is null or p_priority not in ('low','normal','high','urgent') then
    raise exception 'INVALID_PRIORITY';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(p_reason) > 500 then
    raise exception 'INVALID_REASON';
  end if;
  select * into v_thread from public.conversations where id = p_thread for update;
  if not found then raise exception 'CONVERSATION_NOT_FOUND'; end if;
  if v_thread.priority = p_priority then raise exception 'PRIORITY_UNCHANGED'; end if;
  perform pg_catalog.set_config('urban.support_reason',btrim(p_reason),true);
  update public.conversations set priority = p_priority where id = p_thread;
end $$;
revoke all on function public.support_set_conversation_priority(uuid,text,text) from public, anon;
grant execute on function public.support_set_conversation_priority(uuid,text,text) to authenticated;

create or replace function public.support_conversation_routing_state(p_thread uuid)
returns table (
  assigned_to uuid,priority text,escalated_at timestamptz,escalation_reason text,assigned_at timestamptz
) language plpgsql security definer set search_path = '' as $$
begin
  if not public.access_global_manager() and not exists (
    select 1 from public.conversations c
    where c.id = p_thread and c.assigned_to = auth.uid()
      and public.access_global_desk() and public.access_thread(p_thread)
  ) then raise exception 'FORBIDDEN'; end if;
  return query
    select c.assigned_to,c.priority,c.escalated_at,c.escalation_reason,
      (select max(e.created_at) from public.conversation_operations_events e
        where e.conversation_id = c.id and e.next_assignee = c.assigned_to
          and e.event_type in ('assigned','reassigned'))
    from public.conversations c where c.id = p_thread;
  if not found then raise exception 'CONVERSATION_NOT_FOUND'; end if;
end $$;
revoke all on function public.support_conversation_routing_state(uuid) from public, anon;
grant execute on function public.support_conversation_routing_state(uuid) to authenticated;

create or replace function public.support_manage_escalation(
  p_thread uuid,p_action text,p_reason text
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_thread public.conversations%rowtype;
  v_manager boolean := false;
begin
  if p_action is null or p_action not in ('request','clear') then raise exception 'INVALID_ACTION'; end if;
  if public.access_global_manager() then
    if not public.lock_support_routing_actor(true) then raise exception 'FORBIDDEN'; end if;
    v_manager := true;
  elsif p_action = 'request' then
    if not public.lock_support_routing_actor(false) or not public.access_global_desk() then
      raise exception 'FORBIDDEN';
    end if;
  else
    raise exception 'FORBIDDEN';
  end if;
  select * into v_thread from public.conversations where id = p_thread for update;
  if not found then raise exception 'CONVERSATION_NOT_FOUND'; end if;
  if p_action = 'clear' then
    if not v_manager then raise exception 'FORBIDDEN'; end if;
    if v_thread.escalated_at is null then raise exception 'ESCALATION_NOT_ACTIVE'; end if;
    if p_reason is null or length(btrim(p_reason)) < 3 or length(p_reason) > 500 then
      raise exception 'INVALID_REASON';
    end if;
    perform pg_catalog.set_config('urban.support_reason',btrim(p_reason),true);
    update public.conversations set escalated_at = null,escalated_by = null,
      escalation_reason = null where id = p_thread;
    return;
  end if;
  if not v_manager and
     not (v_thread.assigned_to = auth.uid() and public.access_thread(p_thread)
       and public.access_global_desk() and public.access_thread_agent(p_thread)) then
    raise exception 'FORBIDDEN';
  end if;
  if v_thread.escalated_at is not null then raise exception 'ESCALATION_ALREADY_ACTIVE'; end if;
  if p_reason is null or length(btrim(p_reason)) < 3 or length(p_reason) > 500 then
    raise exception 'INVALID_REASON';
  end if;
  update public.conversations set escalated_at = clock_timestamp(),
    escalated_by = auth.uid(),escalation_reason = btrim(p_reason) where id = p_thread;
end $$;
revoke all on function public.support_manage_escalation(uuid,text,text) from public, anon;
grant execute on function public.support_manage_escalation(uuid,text,text) to authenticated;

create or replace function public.my_support_assignment_notifications(p_limit integer default 10)
returns table (
  id uuid,conversation_id uuid,subject text,notification_kind text,
  created_at timestamptz,read_at timestamptz
) language plpgsql security definer set search_path = '' as $$
begin
  if not public.access_global_desk() then return; end if;
  if p_limit is null or p_limit < 1 or p_limit > 50 then raise exception 'INVALID_PAGE'; end if;
  return query
    select n.id,n.conversation_id,c.subject,n.notification_kind,n.created_at,n.read_at
    from public.support_assignment_notifications n
    join public.conversations c on c.id = n.conversation_id
    where n.recipient_id = auth.uid()
      and (n.notification_kind = 'revoked' or c.assigned_to = auth.uid())
    order by n.created_at desc,n.id desc limit p_limit;
end $$;
revoke all on function public.my_support_assignment_notifications(integer) from public, anon;
grant execute on function public.my_support_assignment_notifications(integer) to authenticated;

create or replace function public.mark_support_assignment_notification_read(p_notification uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.access_global_desk() then raise exception 'FORBIDDEN'; end if;
  update public.support_assignment_notifications n set read_at = clock_timestamp()
    where n.id = p_notification and n.recipient_id = auth.uid() and n.read_at is null
      and (n.notification_kind = 'revoked' or exists (select 1 from public.conversations c
        where c.id = n.conversation_id and c.assigned_to = auth.uid()));
  if not found then raise exception 'NOTIFICATION_NOT_AVAILABLE'; end if;
end $$;
revoke all on function public.mark_support_assignment_notification_read(uuid) from public, anon;
grant execute on function public.mark_support_assignment_notification_read(uuid) to authenticated;

commit;
