-- PROPOSAL ONLY. Apply through Lovable after reviewing existing arrival events.
-- Requires 001_access_contract.sql. The application must enable the RPC gate
-- only after the managed transaction and staging denial tests are verified.
begin;

do $$
begin
  if exists (select 1 from public.booking_events where to_status = 'check_in_requested'
    group by booking_id having count(*) > 1) then
    raise exception 'DUPLICATE_EXISTING_ARRIVAL_REQUESTS';
  end if;
end $$;
create unique index booking_events_one_arrival_request
  on public.booking_events(booking_id) where to_status = 'check_in_requested';

create or replace function public.request_guest_arrival(p_booking uuid)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_booking public.bookings%rowtype;
  v_timezone text;
  v_today date;
  v_event bigint;
begin
  if auth.uid() is null or not exists (select 1 from auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null
      and coalesce(u.is_anonymous,false) = false) then
    raise exception 'FORBIDDEN';
  end if;
  select * into v_booking from public.bookings where id = p_booking for update;
  if not found or v_booking.user_id is distinct from auth.uid() then
    raise exception 'FORBIDDEN';
  end if;
  if v_booking.status <> 'confirmed' then raise exception 'INVALID_STATUS'; end if;
  select timezone into v_timezone from public.properties where id = v_booking.property_id;
  v_today := (clock_timestamp() at time zone v_timezone)::date;
  if v_today < v_booking.arrival or v_today >= v_booking.departure then
    raise exception 'OUTSIDE_STAY';
  end if;
  perform 1 from public.unit_allocations a
    join public.booking_units bu on bu.booking_id = a.booking_id and bu.unit_id = a.unit_id
    where a.booking_id = p_booking and a.status = 'active' and a.kind = 'booking'
      and a.stay @> v_today for share of a;
  if not found then
    raise exception 'NO_ACTIVE_INVENTORY';
  end if;
  select id into v_event from public.booking_events
    where booking_id = p_booking and to_status = 'check_in_requested';
  if found then return v_event; end if;
  insert into public.booking_events(booking_id,from_status,to_status,actor_id,note)
    values (p_booking,'confirmed','check_in_requested',auth.uid(),
      'Arrival reported by guest. Awaiting host check-in.')
    returning id into v_event;
  return v_event;
end $$;
revoke all on function public.request_guest_arrival(uuid) from public, anon;
grant execute on function public.request_guest_arrival(uuid) to authenticated;

commit;
