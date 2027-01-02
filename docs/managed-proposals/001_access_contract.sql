-- PROPOSAL ONLY. Do not run against the hosted Lovable database from this repository.
-- The Lovable operator must review, adapt, migrate the app's conversation writes
-- to the RPCs below, and apply this through the managed schema workflow.
begin;

-- Fail if the hosted migration has diverged from the inspected baseline.
do $$
begin
  if not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'bookings'
      and policyname = 'Guests read own bookings, staff all'
  ) or not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'conversations'
      and policyname = 'Read own conversations, staff all'
  ) or not exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'payments'
      and policyname = 'Read payments of own bookings'
  ) then
    raise exception 'ACCESS_BASELINE_CHANGED';
  end if;
end $$;

-- Direct PostgREST requests must meet the same identity assurance as the desk.
create or replace function public.access_verified_staff_identity()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (auth.jwt()->>'aal') = 'aal2'
    and exists (select 1 from auth.users u where u.id = auth.uid()
      and u.email_confirmed_at is not null and coalesce(u.is_anonymous,false) = false)
    and exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid()
      and f.status = 'verified')
$$;
revoke all on function public.access_verified_staff_identity() from public, anon;
grant execute on function public.access_verified_staff_identity() to authenticated, service_role;

-- These legacy helpers still appear in other managed policies. Fail closed for
-- scoped grants until each table has its own property-aware contract.
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = '' as $$
  select _user_id = auth.uid() and public.access_verified_staff_identity()
    and exists (select 1 from public.user_roles r where r.user_id = _user_id
      and r.role = _role and r.property_id is null)
$$;
create or replace function public.is_staff(_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (current_setting('role', true) = 'service_role'
      or (_user_id = auth.uid() and public.access_verified_staff_identity()))
    and exists (select 1 from public.user_roles r where r.user_id = _user_id
      and r.property_id is null and r.role in ('owner','admin','staff','support'))
$$;

create or replace function public.access_global_manager()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.access_verified_staff_identity() and exists (
    select 1 from public.user_roles r
    where r.user_id = auth.uid() and r.property_id is null
      and r.role in ('owner', 'admin')
  )
$$;
create or replace function public.access_global_desk()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.access_verified_staff_identity() and exists (
    select 1 from public.user_roles r
    where r.user_id = auth.uid() and r.property_id is null
      and r.role in ('owner', 'admin', 'staff', 'support')
  )
$$;
create or replace function public.access_property_manager(p_property uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.access_verified_staff_identity() and exists (
    select 1 from public.user_roles r
    where r.user_id = auth.uid() and r.property_id = p_property
      and r.role in ('admin','staff')
  )
$$;
create or replace function public.access_booking(p_booking uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.bookings b where b.id = p_booking
      and (
        b.user_id = auth.uid()
        or public.access_global_manager()
        or public.access_property_manager(b.property_id)
      )
  )
$$;
create or replace function public.access_thread(p_thread uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.conversations c where c.id = p_thread and (
      c.user_id = auth.uid()
      or public.access_global_manager()
      or (
        public.access_global_desk() and (
          c.assigned_to = auth.uid()
        )
      )
      or (
        c.booking_id is not null
        and exists (
          select 1 from public.bookings b
          where b.id = c.booking_id and public.access_property_manager(b.property_id)
        )
      )
    )
  )
$$;
create or replace function public.access_thread_agent(p_thread uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.access_global_desk() or exists (
    select 1 from public.conversations c join public.bookings b on b.id = c.booking_id
    where c.id = p_thread and public.access_property_manager(b.property_id)
  )
$$;
revoke all on function public.access_global_manager() from public, anon;
revoke all on function public.access_global_desk() from public, anon;
revoke all on function public.access_property_manager(uuid) from public, anon;
revoke all on function public.access_booking(uuid) from public, anon;
revoke all on function public.access_thread(uuid) from public, anon;
revoke all on function public.access_thread_agent(uuid) from public, anon;
grant execute on function public.access_global_manager(), public.access_global_desk(),
  public.access_property_manager(uuid), public.access_booking(uuid),
  public.access_thread(uuid), public.access_thread_agent(uuid) to authenticated, service_role;

drop policy "Users read own roles, staff read all" on public.user_roles;
create policy "Read own roles or manager" on public.user_roles for select to authenticated
  using (user_id = (select auth.uid()) or (select public.access_global_manager()));
drop policy "Read own profile or staff" on public.profiles;
create policy "Read own profile or manager" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.access_global_manager()));
drop policy "Staff read subscribers" on public.newsletter_subscribers;
create policy "Managers read subscribers" on public.newsletter_subscribers for select to authenticated
  using ((select public.access_global_manager()));
drop policy "Staff read settings" on public.site_settings;
create policy "Managers read settings" on public.site_settings for select to authenticated
  using ((select public.access_global_manager()));
drop policy "Signed-in reads published, own, staff all" on public.reviews;
create policy "Read published own or managed reviews" on public.reviews for select to authenticated
  using (
    status = 'published' or user_id = (select auth.uid())
    or (select public.access_global_manager())
  );

drop policy "Guests read own bookings, staff all" on public.bookings;
create policy "Read own or managed bookings" on public.bookings for select to authenticated
  using ((select public.access_booking(id)));
drop policy "Read units of own bookings" on public.booking_units;
create policy "Read authorized booking units" on public.booking_units for select to authenticated
  using ((select public.access_booking(booking_id)));
drop policy "Read history of own bookings" on public.booking_events;
create policy "Read authorized booking history" on public.booking_events for select to authenticated
  using ((select public.access_booking(booking_id)));

drop policy "Read payments of own bookings" on public.payments;
create policy "Read own or managerial payments" on public.payments for select to authenticated
  using (
    (select public.access_global_manager())
    or exists (
      select 1 from public.bookings b
      where b.id = booking_id and b.user_id = (select auth.uid())
    )
  );
drop policy "Staff read payment events" on public.payment_events;
create policy "Managers read payment events" on public.payment_events for select to authenticated
  using ((select public.access_global_manager()));

-- Inventory operations are property-scoped. Support has no direct allocation
-- access because notes and booking linkage can reveal private stay information.
drop policy "Staff read allocations" on public.unit_allocations;
create policy "Assigned property staff read allocations" on public.unit_allocations
  for select to authenticated using (
    (select public.access_global_manager())
    or exists (
      select 1 from public.units u
      where u.id = unit_id and public.access_property_manager(u.property_id)
    )
  );

drop policy "Read own conversations, staff all" on public.conversations;
create policy "Read member conversations" on public.conversations for select to authenticated
  using ((select public.access_thread(id)));
drop policy "Update own conversation, staff all" on public.conversations;
revoke update on public.conversations from authenticated;
drop policy "Start own conversation" on public.conversations;
create policy "Start own authorized conversation" on public.conversations for insert to authenticated
  with check (
    user_id = (select auth.uid()) and assigned_to is null and status = 'open'
    and (booking_id is null or exists (
      select 1 from public.bookings b
      where b.id = booking_id and b.user_id = (select auth.uid())
    ))
  );
drop policy "Read messages in own conversations" on public.messages;
create policy "Read member messages" on public.messages for select to authenticated
  using ((select public.access_thread(conversation_id)));
drop policy "Send messages in own conversations" on public.messages;
create policy "Send member messages" on public.messages for insert to authenticated
  with check (
    sender_id = (select auth.uid()) and (
      (sender_role = 'guest' and exists (
        select 1 from public.conversations c
        where c.id = conversation_id and c.user_id = (select auth.uid())
      ))
      or (sender_role = 'staff' and (select public.access_thread(conversation_id))
          and (select public.access_thread_agent(conversation_id)))
    )
  );

-- The client must supply a real message id; it cannot select its own clock.
create or replace function public.mark_conversation_read(p_thread uuid, p_message uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_thread public.conversations%rowtype;
  v_time timestamptz;
begin
  select * into v_thread from public.conversations where id = p_thread for update;
  if not found or not public.access_thread(p_thread) then raise exception 'FORBIDDEN'; end if;
  select created_at into v_time from public.messages
    where id = p_message and conversation_id = p_thread;
  if not found then raise exception 'MESSAGE_NOT_FOUND'; end if;
  if v_thread.user_id = auth.uid() then
    update public.conversations set guest_last_read_at = greatest(guest_last_read_at, v_time)
      where id = p_thread;
  elsif public.access_thread_agent(p_thread) then
    update public.conversations
      set staff_last_read_at = greatest(coalesce(staff_last_read_at, '-infinity'::timestamptz), v_time)
      where id = p_thread;
  else
    raise exception 'FORBIDDEN';
  end if;
end $$;
revoke all on function public.mark_conversation_read(uuid, uuid) from public, anon;
grant execute on function public.mark_conversation_read(uuid, uuid) to authenticated;

create or replace function public.manage_conversation(p_thread uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_thread public.conversations%rowtype;
begin
  if p_action not in ('assign', 'release', 'resolve', 'reopen') then
    raise exception 'INVALID_ACTION';
  end if;
  select * into v_thread from public.conversations where id = p_thread for update;
  if not found or not public.access_thread(p_thread) or not public.access_thread_agent(p_thread) then
    raise exception 'FORBIDDEN';
  end if;
  if v_thread.assigned_to is not null and v_thread.assigned_to <> auth.uid()
     and not public.access_global_manager() then raise exception 'FORBIDDEN'; end if;
  update public.conversations
    set assigned_to = case p_action when 'assign' then auth.uid()
      when 'release' then null else assigned_to end,
      status = case p_action when 'resolve' then 'resolved'
        when 'reopen' then 'open' else status end
    where id = p_thread;
end $$;
revoke all on function public.manage_conversation(uuid, text) from public, anon;
grant execute on function public.manage_conversation(uuid, text) to authenticated;

-- Timestamps and authorship come from the trusted request identity.
create or replace function public.conversation_insert_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.created_at := clock_timestamp();
  new.last_message_at := new.created_at;
  new.guest_last_read_at := new.created_at;
  new.staff_last_read_at := null;
  return new;
end $$;
create trigger conversation_insert_guard before insert on public.conversations
  for each row execute function public.conversation_insert_guard();
create or replace function public.message_insert_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_status text;
begin
  select user_id,status into v_owner,v_status from public.conversations
    where id = new.conversation_id for update;
  if not found or new.sender_id is distinct from auth.uid() then raise exception 'FORBIDDEN'; end if;
  new.sender_role := case when v_owner = auth.uid() then 'guest' else 'staff' end;
  if new.sender_role = 'staff' and
     (not public.access_thread(new.conversation_id)
       or not public.access_thread_agent(new.conversation_id)) then
    raise exception 'FORBIDDEN';
  end if;
  if v_status = 'resolved' then
    if new.sender_role = 'staff' then raise exception 'THREAD_RESOLVED'; end if;
    update public.conversations set status = 'open' where id = new.conversation_id;
  end if;
  new.created_at := clock_timestamp();
  return new;
end $$;
create trigger message_insert_guard before insert on public.messages
  for each row execute function public.message_insert_guard();

commit;
