create extension if not exists btree_gist;

create type public.app_role as enum ('owner','admin','staff','support','housekeeping');

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.app_role not null,
  property_id uuid,
  created_at timestamptz not null default now(),
  unique nulls not distinct (user_id, role, property_id)
);
create index user_roles_user_idx on public.user_roles (user_id);
grant select on public.user_roles to authenticated;
grant all on public.user_roles to service_role;
alter table public.user_roles enable row level security;

create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role)
$$;
create or replace function public.is_staff(_user_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role in ('owner','admin','staff','support'))
$$;
revoke execute on function public.has_role(uuid, public.app_role) from public, anon;
revoke execute on function public.is_staff(uuid) from public, anon;
grant execute on function public.has_role(uuid, public.app_role) to authenticated, service_role;
grant execute on function public.is_staff(uuid) to authenticated, service_role;

create policy "Users read own roles, staff read all" on public.user_roles for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff((select auth.uid()))));

-- profiles
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  phone text,
  marketing_consent boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, insert, update on public.profiles to authenticated;
grant all on public.profiles to service_role;
alter table public.profiles enable row level security;
create policy "Read own profile or staff" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_staff((select auth.uid()))));
create policy "Insert own profile" on public.profiles for insert to authenticated with check (id = (select auth.uid()));
create policy "Update own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- catalogue
create table public.destinations (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  region text,
  country text not null,
  timezone text not null,
  blurb text,
  image_url text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.properties (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  tagline text,
  description text,
  property_type text not null,
  collection text,
  destination_id uuid not null references public.destinations(id),
  host_user_id uuid,
  neighbourhood text,
  lat numeric, lng numeric,
  timezone text not null,
  currency text not null,
  cancellation_policy text not null default 'moderate' check (cancellation_policy in ('flexible','moderate','strict')),
  instant_book boolean not null default false,
  check_in_time text not null default '15:00',
  check_out_time text not null default '11:00',
  min_nights int not null default 1,
  max_nights int not null default 60,
  lead_days int not null default 0,
  base_occupancy int not null default 2,
  extra_guest_fee_minor int not null default 0,
  cleaning_fee_minor int not null default 0,
  service_fee_bps int not null default 0,
  tax_bps int not null default 0,
  deposit_bps int not null default 10000,
  weekend_bps int not null default 0,
  weekly_discount_bps int not null default 0,
  monthly_discount_bps int not null default 0,
  amenities text[] not null default '{}',
  accessibility text[] not null default '{}',
  house_rules text[] not null default '{}',
  cover_image text,
  rating_avg numeric(3,2) not null default 0,
  rating_count int not null default 0,
  status text not null default 'draft' check (status in ('draft','published')),
  is_featured boolean not null default false,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index properties_destination_idx on public.properties (destination_id);
create index properties_status_idx on public.properties (status, is_demo);

create table public.property_images (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  url text not null,
  alt text not null,
  sort_order int not null default 0
);
create index property_images_property_idx on public.property_images (property_id, sort_order);

create table public.units (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  name text not null,
  bedrooms int not null default 1,
  beds int not null default 1,
  bed_summary text,
  bathrooms numeric(3,1) not null default 1,
  max_guests int not null default 2,
  base_price_minor int not null check (base_price_minor >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index units_property_idx on public.units (property_id);

create table public.rate_rules (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  label text not null,
  kind text not null check (kind in ('season','event')),
  starts_on date not null,
  ends_on date not null,
  adjust_bps int not null,
  check (ends_on >= starts_on)
);
create index rate_rules_property_idx on public.rate_rules (property_id);

create table public.addons (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  name text not null,
  description text,
  price_minor int not null check (price_minor >= 0),
  charge_per text not null default 'stay' check (charge_per in ('stay','night','guest')),
  is_active boolean not null default true
);
create index addons_property_idx on public.addons (property_id);

create table public.promotions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code = upper(code)),
  label text not null,
  description text,
  kind text not null check (kind in ('percent','fixed')),
  value int not null check (value > 0),
  min_nights int not null default 1,
  max_redemptions int,
  redeemed_count int not null default 0,
  starts_on date,
  ends_on date,
  property_id uuid references public.properties(id) on delete cascade,
  is_public boolean not null default false,
  is_active boolean not null default true,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);
create index promotions_property_idx on public.promotions (property_id);

grant select on public.destinations, public.properties, public.property_images, public.units, public.rate_rules, public.addons, public.promotions to anon, authenticated;
grant insert, update, delete on public.destinations, public.properties, public.property_images, public.units, public.rate_rules, public.addons, public.promotions to authenticated;
grant all on public.destinations, public.properties, public.property_images, public.units, public.rate_rules, public.addons, public.promotions to service_role;
alter table public.destinations enable row level security;
alter table public.properties enable row level security;
alter table public.property_images enable row level security;
alter table public.units enable row level security;
alter table public.rate_rules enable row level security;
alter table public.addons enable row level security;
alter table public.promotions enable row level security;

create policy "Public reads destinations" on public.destinations for select to anon using (true);
create policy "Signed-in reads destinations" on public.destinations for select to authenticated using (true);
create policy "Public reads published properties" on public.properties for select to anon using (status = 'published');
create policy "Signed-in reads published, staff all" on public.properties for select to authenticated
  using (status = 'published' or (select public.is_staff((select auth.uid()))));
create policy "Public reads images" on public.property_images for select to anon
  using (property_id in (select id from public.properties where status = 'published'));
create policy "Signed-in reads images" on public.property_images for select to authenticated
  using (property_id in (select id from public.properties));
create policy "Public reads units" on public.units for select to anon
  using (is_active and property_id in (select id from public.properties where status = 'published'));
create policy "Signed-in reads units" on public.units for select to authenticated
  using (property_id in (select id from public.properties));
create policy "Public reads rate rules" on public.rate_rules for select to anon using (true);
create policy "Signed-in reads rate rules" on public.rate_rules for select to authenticated using (true);
create policy "Public reads addons" on public.addons for select to anon using (is_active);
create policy "Signed-in reads addons" on public.addons for select to authenticated using (is_active or (select public.is_staff((select auth.uid()))));
create policy "Public reads public promotions" on public.promotions for select to anon using (is_public and is_active);
create policy "Signed-in reads public promotions, staff all" on public.promotions for select to authenticated
  using ((is_public and is_active) or (select public.is_staff((select auth.uid()))));

do $$
declare t text;
begin
  foreach t in array array['destinations','properties','property_images','units','rate_rules','addons','promotions'] loop
    execute format('create policy "Admins insert %1$s" on public.%1$I for insert to authenticated with check ((select public.has_role((select auth.uid()), ''owner'')) or (select public.has_role((select auth.uid()), ''admin'')))', t);
    execute format('create policy "Admins update %1$s" on public.%1$I for update to authenticated using ((select public.has_role((select auth.uid()), ''owner'')) or (select public.has_role((select auth.uid()), ''admin''))) with check ((select public.has_role((select auth.uid()), ''owner'')) or (select public.has_role((select auth.uid()), ''admin'')))', t);
    execute format('create policy "Admins delete %1$s" on public.%1$I for delete to authenticated using ((select public.has_role((select auth.uid()), ''owner'')) or (select public.has_role((select auth.uid()), ''admin'')))', t);
  end loop;
end $$;

-- bookings
create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  property_id uuid not null references public.properties(id),
  user_id uuid,
  guest_name text not null,
  guest_email text not null,
  guest_phone text,
  guest_token_hash text not null,
  status text not null default 'hold' check (status in ('hold','pending_request','awaiting_payment','confirmed','declined','cancelled','expired','completed')),
  arrival date not null,
  departure date not null,
  adults int not null default 1,
  children int not null default 0,
  infants int not null default 0,
  currency text not null,
  total_minor int not null check (total_minor >= 0),
  deposit_minor int not null check (deposit_minor >= 0),
  quote jsonb not null,
  promotion_id uuid references public.promotions(id),
  special_requests text,
  hold_expires_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (departure > arrival)
);
create index bookings_user_idx on public.bookings (user_id, created_at desc);
create index bookings_property_idx on public.bookings (property_id, arrival);
create index bookings_status_idx on public.bookings (status, hold_expires_at);

create table public.booking_units (
  booking_id uuid not null references public.bookings(id) on delete cascade,
  unit_id uuid not null references public.units(id),
  unit_name text not null,
  primary key (booking_id, unit_id)
);
create index booking_units_unit_idx on public.booking_units (unit_id);

create table public.unit_allocations (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units(id) on delete cascade,
  booking_id uuid references public.bookings(id) on delete cascade,
  stay daterange not null,
  kind text not null check (kind in ('hold','booking','block')),
  status text not null default 'active' check (status in ('active','released')),
  expires_at timestamptz,
  note text,
  created_at timestamptz not null default now(),
  constraint unit_allocations_no_overlap exclude using gist (unit_id with =, stay with &&) where (status = 'active')
);
create index unit_allocations_booking_idx on public.unit_allocations (booking_id);

create table public.booking_events (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  from_status text,
  to_status text not null,
  actor_id uuid,
  note text,
  created_at timestamptz not null default now()
);
create index booking_events_booking_idx on public.booking_events (booking_id, created_at);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  provider text not null,
  provider_ref text,
  kind text not null check (kind in ('deposit','balance','full','refund')),
  status text not null default 'pending' check (status in ('pending','paid','failed','refunded','review')),
  amount_minor int not null check (amount_minor > 0),
  currency text not null,
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_ref)
);
create index payments_booking_idx on public.payments (booking_id);

create table public.payment_events (
  id bigint generated always as identity primary key,
  payment_id uuid references public.payments(id) on delete cascade,
  provider text not null,
  event_id text not null,
  event_type text not null,
  outcome text,
  payload jsonb,
  received_at timestamptz not null default now(),
  unique (provider, event_id)
);
create index payment_events_payment_idx on public.payment_events (payment_id);

grant select on public.bookings, public.booking_units, public.unit_allocations, public.booking_events, public.payments, public.payment_events to authenticated;
grant all on public.bookings, public.booking_units, public.unit_allocations, public.booking_events, public.payments, public.payment_events to service_role;
alter table public.bookings enable row level security;
alter table public.booking_units enable row level security;
alter table public.unit_allocations enable row level security;
alter table public.booking_events enable row level security;
alter table public.payments enable row level security;
alter table public.payment_events enable row level security;

create policy "Guests read own bookings, staff all" on public.bookings for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff((select auth.uid()))));
create policy "Read units of own bookings" on public.booking_units for select to authenticated
  using (booking_id in (select id from public.bookings));
create policy "Staff read allocations" on public.unit_allocations for select to authenticated
  using ((select public.is_staff((select auth.uid()))));
create policy "Read history of own bookings" on public.booking_events for select to authenticated
  using (booking_id in (select id from public.bookings));
create policy "Read payments of own bookings" on public.payments for select to authenticated
  using (booking_id in (select id from public.bookings));
create policy "Staff read payment events" on public.payment_events for select to authenticated
  using ((select public.is_staff((select auth.uid()))));

create or replace function public.bookings_status_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status is distinct from old.status then
    if not (
      (old.status = 'hold' and new.status in ('pending_request','awaiting_payment','confirmed','expired','cancelled'))
      or (old.status = 'pending_request' and new.status in ('confirmed','declined','cancelled'))
      or (old.status = 'awaiting_payment' and new.status in ('confirmed','expired','cancelled'))
      or (old.status = 'confirmed' and new.status in ('cancelled','completed'))
    ) then
      raise exception 'INVALID_TRANSITION % -> %', old.status, new.status;
    end if;
  end if;
  new.updated_at = now();
  return new;
end $$;
create trigger bookings_status_guard before update on public.bookings
  for each row execute function public.bookings_status_guard();

create or replace function public.bookings_log_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.booking_events (booking_id, from_status, to_status, actor_id, note)
    values (new.id, null, new.status, nullif(current_setting('app.actor_id', true), '')::uuid, nullif(current_setting('app.note', true), ''));
  elsif new.status is distinct from old.status then
    insert into public.booking_events (booking_id, from_status, to_status, actor_id, note)
    values (new.id, old.status, new.status, nullif(current_setting('app.actor_id', true), '')::uuid, nullif(current_setting('app.note', true), ''));
  end if;
  return new;
end $$;
create trigger bookings_log_event after insert or update on public.bookings
  for each row execute function public.bookings_log_event();

create or replace function public.payments_log_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.payment_events (payment_id, provider, event_id, event_type, outcome)
    values (new.id, 'system', gen_random_uuid()::text, 'status', new.status);
  end if;
  new.updated_at = now();
  return new;
end $$;
create trigger payments_touch before update on public.payments
  for each row execute function public.payments_log_event();
create trigger payments_log_insert after insert on public.payments
  for each row execute function public.payments_log_event();

-- reviews, wishlists
create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  booking_id uuid unique references public.bookings(id) on delete set null,
  user_id uuid,
  author_name text not null,
  rating int not null check (rating between 1 and 5),
  title text,
  body text not null,
  stayed_on date,
  status text not null default 'pending' check (status in ('pending','published','rejected')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);
create index reviews_property_idx on public.reviews (property_id, status, created_at desc);
create index reviews_user_idx on public.reviews (user_id);
grant select on public.reviews to anon, authenticated;
grant all on public.reviews to service_role;
alter table public.reviews enable row level security;
create policy "Public reads published reviews" on public.reviews for select to anon using (status = 'published');
create policy "Signed-in reads published, own, staff all" on public.reviews for select to authenticated
  using (status = 'published' or user_id = (select auth.uid()) or (select public.is_staff((select auth.uid()))));

create or replace function public.reviews_refresh_rating() returns trigger
language plpgsql security definer set search_path = public as $$
declare pid uuid := coalesce(new.property_id, old.property_id);
begin
  update public.properties p set
    rating_avg = coalesce((select round(avg(r.rating)::numeric, 2) from public.reviews r where r.property_id = pid and r.status = 'published'), 0),
    rating_count = (select count(*) from public.reviews r where r.property_id = pid and r.status = 'published')
  where p.id = pid;
  return null;
end $$;
create trigger reviews_refresh_rating after insert or update or delete on public.reviews
  for each row execute function public.reviews_refresh_rating();

create table public.wishlists (
  user_id uuid not null,
  property_id uuid not null references public.properties(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, property_id)
);
create index wishlists_property_idx on public.wishlists (property_id);
grant select, insert, delete on public.wishlists to authenticated;
grant all on public.wishlists to service_role;
alter table public.wishlists enable row level security;
create policy "Read own wishlist" on public.wishlists for select to authenticated using (user_id = (select auth.uid()));
create policy "Add to own wishlist" on public.wishlists for insert to authenticated with check (user_id = (select auth.uid()));
create policy "Remove from own wishlist" on public.wishlists for delete to authenticated using (user_id = (select auth.uid()));

-- content
create table public.faqs (
  id uuid primary key default gen_random_uuid(),
  question text not null,
  answer text not null,
  category text not null default 'General',
  sort_order int not null default 0,
  is_published boolean not null default true,
  is_demo boolean not null default false
);
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  message text not null,
  link_url text,
  link_label text,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  is_active boolean not null default true,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);
grant select on public.faqs, public.announcements to anon, authenticated;
grant insert, update, delete on public.faqs, public.announcements to authenticated;
grant all on public.faqs, public.announcements to service_role;
alter table public.faqs enable row level security;
alter table public.announcements enable row level security;
create policy "Public reads published faqs" on public.faqs for select to anon using (is_published);
create policy "Signed-in reads faqs" on public.faqs for select to authenticated using (is_published or (select public.is_staff((select auth.uid()))));
create policy "Public reads active announcements" on public.announcements for select to anon using (is_active);
create policy "Signed-in reads announcements" on public.announcements for select to authenticated using (is_active or (select public.is_staff((select auth.uid()))));
do $$
declare t text;
begin
  foreach t in array array['faqs','announcements'] loop
    execute format('create policy "Admins insert %1$s" on public.%1$I for insert to authenticated with check ((select public.has_role((select auth.uid()), ''owner'')) or (select public.has_role((select auth.uid()), ''admin'')))', t);
    execute format('create policy "Admins update %1$s" on public.%1$I for update to authenticated using ((select public.has_role((select auth.uid()), ''owner'')) or (select public.has_role((select auth.uid()), ''admin''))) with check ((select public.has_role((select auth.uid()), ''owner'')) or (select public.has_role((select auth.uid()), ''admin'')))', t);
    execute format('create policy "Admins delete %1$s" on public.%1$I for delete to authenticated using ((select public.has_role((select auth.uid()), ''owner'')) or (select public.has_role((select auth.uid()), ''admin'')))', t);
  end loop;
end $$;

create table public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  consent_text text not null,
  consented_at timestamptz not null default now(),
  source text
);
create table public.site_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
grant select on public.newsletter_subscribers, public.site_settings to authenticated;
grant all on public.newsletter_subscribers, public.site_settings to service_role;
alter table public.newsletter_subscribers enable row level security;
alter table public.site_settings enable row level security;
create policy "Staff read subscribers" on public.newsletter_subscribers for select to authenticated using ((select public.is_staff((select auth.uid()))));
create policy "Staff read settings" on public.site_settings for select to authenticated using ((select public.is_staff((select auth.uid()))));
insert into public.site_settings (key, value) values ('hold_minutes', '15'::jsonb);

-- messaging
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  subject text not null,
  booking_id uuid references public.bookings(id) on delete set null,
  status text not null default 'open' check (status in ('open','resolved')),
  assigned_to uuid,
  guest_last_read_at timestamptz not null default now(),
  staff_last_read_at timestamptz,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index conversations_user_idx on public.conversations (user_id, last_message_at desc);
create index conversations_booking_idx on public.conversations (booking_id);
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null,
  sender_role text not null check (sender_role in ('guest','staff')),
  body text not null check (char_length(body) between 1 and 4000),
  client_id text,
  created_at timestamptz not null default now(),
  unique (conversation_id, client_id)
);
create index messages_conversation_idx on public.messages (conversation_id, created_at);
grant select, insert, update on public.conversations to authenticated;
grant select, insert on public.messages to authenticated;
grant all on public.conversations, public.messages to service_role;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
create policy "Read own conversations, staff all" on public.conversations for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff((select auth.uid()))));
create policy "Start own conversation" on public.conversations for insert to authenticated
  with check (user_id = (select auth.uid()) and assigned_to is null and status = 'open');
create policy "Update own conversation, staff all" on public.conversations for update to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff((select auth.uid()))))
  with check (user_id = (select auth.uid()) or (select public.is_staff((select auth.uid()))));
create policy "Read messages in own conversations" on public.messages for select to authenticated
  using (conversation_id in (select id from public.conversations));
create policy "Send messages in own conversations" on public.messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and (
      (sender_role = 'guest' and conversation_id in (select id from public.conversations where user_id = (select auth.uid())))
      or (sender_role = 'staff' and (select public.is_staff((select auth.uid()))))
    )
  );
create or replace function public.messages_touch_conversation() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.conversations set last_message_at = new.created_at,
    status = case when new.sender_role = 'guest' then 'open' else status end
  where id = new.conversation_id;
  return new;
end $$;
create trigger messages_touch_conversation after insert on public.messages
  for each row execute function public.messages_touch_conversation();
alter publication supabase_realtime add table public.messages;

-- availability and search
create or replace function public.available_unit_ids(p_property uuid, p_arrival date, p_departure date)
returns setof uuid language sql stable security definer set search_path = public as $$
  select u.id from public.units u
  join public.properties p on p.id = u.property_id and p.status = 'published'
  where u.property_id = p_property and u.is_active
    and not exists (
      select 1 from public.unit_allocations a
      where a.unit_id = u.id and a.status = 'active'
        and (a.expires_at is null or a.expires_at > now())
        and a.stay && daterange(p_arrival, p_departure, '[)'))
$$;
grant execute on function public.available_unit_ids(uuid, date, date) to anon, authenticated, service_role;

create or replace function public.search_properties(
  p_destination text default null, p_arrival date default null, p_departure date default null,
  p_guests int default 1, p_units int default 1, p_min_price int default null, p_max_price int default null,
  p_bedrooms int default null, p_types text[] default null, p_amenities text[] default null,
  p_accessibility text[] default null, p_cancellation text[] default null, p_instant boolean default null,
  p_min_rating numeric default null, p_discounted boolean default null, p_sort text default 'recommended',
  p_limit int default 12, p_offset int default 0, p_include_demo boolean default false)
returns table (
  id uuid, slug text, name text, tagline text, property_type text, neighbourhood text,
  destination_name text, destination_slug text, cover_image text, rating_avg numeric, rating_count int,
  instant_book boolean, cancellation_policy text, currency text, from_price_minor int, available_units int,
  max_bedrooms int, max_guests int, weekly_discount_bps int, is_demo boolean, total_count bigint)
language sql stable security definer set search_path = public as $$
  with avail as (
    select u.property_id, count(*)::int as n, min(u.base_price_minor) as from_price,
           max(u.bedrooms) as max_bedrooms, max(u.max_guests) as max_guests, sum(u.max_guests)::int as sum_guests
    from public.units u
    where u.is_active
      and (p_bedrooms is null or u.bedrooms >= p_bedrooms)
      and (p_arrival is null or p_departure is null or not exists (
        select 1 from public.unit_allocations a
        where a.unit_id = u.id and a.status = 'active'
          and (a.expires_at is null or a.expires_at > now())
          and a.stay && daterange(p_arrival, p_departure, '[)')))
    group by u.property_id
  )
  select p.id, p.slug, p.name, p.tagline, p.property_type, p.neighbourhood,
         d.name, d.slug, p.cover_image, p.rating_avg, p.rating_count,
         p.instant_book, p.cancellation_policy, p.currency, av.from_price, av.n,
         av.max_bedrooms, av.max_guests, p.weekly_discount_bps, p.is_demo, count(*) over ()
  from public.properties p
  join public.destinations d on d.id = p.destination_id
  join avail av on av.property_id = p.id
  where p.status = 'published'
    and (p_include_demo or not p.is_demo)
    and (p_destination is null or d.slug = p_destination)
    and av.n >= greatest(p_units, 1)
    and (case when greatest(p_units, 1) = 1 then av.max_guests else av.sum_guests end) >= greatest(p_guests, 1)
    and (p_min_price is null or av.from_price >= p_min_price)
    and (p_max_price is null or av.from_price <= p_max_price)
    and (p_types is null or p.property_type = any(p_types))
    and (p_amenities is null or p.amenities @> p_amenities)
    and (p_accessibility is null or p.accessibility @> p_accessibility)
    and (p_cancellation is null or p.cancellation_policy = any(p_cancellation))
    and (p_instant is null or p.instant_book = p_instant)
    and (p_min_rating is null or p.rating_avg >= p_min_rating)
    and (p_discounted is not true or p.weekly_discount_bps > 0 or p.monthly_discount_bps > 0)
    and (p_arrival is null or p_departure is null or (
      (p_departure - p_arrival) between p.min_nights and p.max_nights
      and p_arrival >= ((now() at time zone p.timezone)::date + p.lead_days)))
  order by
    case when p_sort = 'price_asc' then av.from_price end asc,
    case when p_sort = 'price_desc' then av.from_price end desc,
    case when p_sort = 'rating' then p.rating_avg end desc,
    p.is_featured desc, p.rating_avg * least(p.rating_count, 20) desc, p.name asc, p.id
  limit least(greatest(p_limit, 1), 48) offset greatest(p_offset, 0)
$$;
grant execute on function public.search_properties(text, date, date, int, int, int, int, int, text[], text[], text[], text[], boolean, numeric, boolean, text, int, int, boolean) to anon, authenticated, service_role;

-- booking operations (server only)
create or replace function public.release_expired_holds() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform set_config('app.note', 'Hold expired', true);
  with exp as (
    update public.bookings set status = 'expired'
    where status in ('hold','awaiting_payment') and hold_expires_at < now()
    returning id, promotion_id
  ), rel as (
    update public.unit_allocations a set status = 'released' from exp where a.booking_id = exp.id and a.status = 'active' returning 1
  ), promo as (
    update public.promotions pr set redeemed_count = greatest(pr.redeemed_count - 1, 0) from exp where pr.id = exp.promotion_id returning 1
  )
  select count(*) into n from exp;
  return n;
end $$;

create or replace function public.create_booking_hold(
  p_property uuid, p_unit_ids uuid[], p_arrival date, p_departure date, p_user uuid,
  p_name text, p_email text, p_phone text, p_adults int, p_children int, p_infants int,
  p_requests text, p_currency text, p_total int, p_deposit int, p_quote jsonb,
  p_promo uuid, p_token_hash text, p_hold_minutes int)
returns table (reference text, hold_expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_ref text; v_exp timestamptz := now() + make_interval(mins => greatest(p_hold_minutes, 1));
  v_count int;
begin
  perform public.release_expired_holds();
  select count(*) into v_count from public.units u where u.id = any(p_unit_ids) and u.property_id = p_property and u.is_active;
  if v_count <> coalesce(array_length(p_unit_ids, 1), 0) or v_count = 0 then
    raise exception 'INVALID_UNITS';
  end if;
  if p_promo is not null then
    update public.promotions set redeemed_count = redeemed_count + 1
    where id = p_promo and is_active and (max_redemptions is null or redeemed_count < max_redemptions);
    if not found then raise exception 'PROMO_EXHAUSTED'; end if;
  end if;
  v_ref := 'MUS-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  perform set_config('app.actor_id', coalesce(p_user::text, ''), true);
  perform set_config('app.note', 'Dates held', true);
  insert into public.bookings (reference, property_id, user_id, guest_name, guest_email, guest_phone, guest_token_hash,
    status, arrival, departure, adults, children, infants, currency, total_minor, deposit_minor, quote, promotion_id,
    special_requests, hold_expires_at)
  values (v_ref, p_property, p_user, p_name, lower(p_email), p_phone, p_token_hash, 'hold', p_arrival, p_departure,
    p_adults, p_children, p_infants, p_currency, p_total, p_deposit, p_quote, p_promo, p_requests, v_exp)
  returning id into v_id;
  insert into public.booking_units (booking_id, unit_id, unit_name)
  select v_id, u.id, u.name from public.units u where u.id = any(p_unit_ids);
  begin
    insert into public.unit_allocations (unit_id, booking_id, stay, kind, expires_at)
    select u, v_id, daterange(p_arrival, p_departure, '[)'), 'hold', v_exp from unnest(p_unit_ids) u;
  exception when exclusion_violation then
    raise exception 'UNAVAILABLE';
  end;
  return query select v_ref, v_exp;
end $$;

create or replace function public.finalize_booking_hold(p_reference text, p_next text, p_extend_minutes int default 0)
returns text language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  select * into b from public.bookings where reference = p_reference for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if b.status <> 'hold' then return b.status; end if;
  if b.hold_expires_at < now() then
    perform public.release_expired_holds();
    raise exception 'HOLD_EXPIRED';
  end if;
  if p_next not in ('pending_request','awaiting_payment','confirmed') then raise exception 'INVALID_NEXT'; end if;
  perform set_config('app.actor_id', coalesce(b.user_id::text, ''), true);
  perform set_config('app.note', case p_next when 'pending_request' then 'Request sent to host' when 'awaiting_payment' then 'Payment started' else 'Confirmed' end, true);
  if p_next = 'awaiting_payment' then
    update public.bookings set status = p_next, hold_expires_at = now() + make_interval(mins => greatest(p_extend_minutes, 15)) where id = b.id;
    update public.unit_allocations set expires_at = now() + make_interval(mins => greatest(p_extend_minutes, 15)) where booking_id = b.id and status = 'active';
  else
    update public.bookings set status = p_next, hold_expires_at = null where id = b.id;
    update public.unit_allocations set kind = 'booking', expires_at = null where booking_id = b.id and status = 'active';
  end if;
  return p_next;
end $$;

create or replace function public.staff_decide_booking(p_booking uuid, p_next text, p_actor uuid, p_note text)
returns text language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  if not public.is_staff(p_actor) then raise exception 'FORBIDDEN'; end if;
  select * into b from public.bookings where id = p_booking for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_next not in ('confirmed','declined','cancelled','completed') then raise exception 'INVALID_NEXT'; end if;
  perform set_config('app.actor_id', p_actor::text, true);
  perform set_config('app.note', coalesce(p_note, ''), true);
  update public.bookings set status = p_next, hold_expires_at = null where id = b.id;
  if p_next in ('declined','cancelled') then
    update public.unit_allocations set status = 'released' where booking_id = b.id and status = 'active';
    if b.promotion_id is not null then
      update public.promotions set redeemed_count = greatest(redeemed_count - 1, 0) where id = b.promotion_id;
    end if;
  else
    update public.unit_allocations set kind = 'booking', expires_at = null where booking_id = b.id and status = 'active';
  end if;
  return p_next;
end $$;

create or replace function public.guest_cancel_booking(p_reference text, p_actor uuid)
returns text language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  select * into b from public.bookings where reference = p_reference for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if b.status not in ('hold','pending_request','awaiting_payment') then raise exception 'NEEDS_STAFF'; end if;
  perform set_config('app.actor_id', coalesce(p_actor::text, ''), true);
  perform set_config('app.note', 'Cancelled by guest', true);
  update public.bookings set status = 'cancelled', hold_expires_at = null where id = b.id;
  update public.unit_allocations set status = 'released' where booking_id = b.id and status = 'active';
  if b.promotion_id is not null then
    update public.promotions set redeemed_count = greatest(redeemed_count - 1, 0) where id = b.promotion_id;
  end if;
  return 'cancelled';
end $$;

create or replace function public.record_provider_payment(
  p_provider text, p_event_id text, p_event_type text, p_provider_ref text, p_amount int, p_currency text, p_payload jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare pay public.payments; b public.bookings; v_outcome text; v_event bigint;
begin
  insert into public.payment_events (provider, event_id, event_type, payload)
  values (p_provider, p_event_id, p_event_type, p_payload)
  on conflict (provider, event_id) do nothing returning id into v_event;
  if v_event is null then return 'duplicate'; end if;
  select * into pay from public.payments where provider = p_provider and provider_ref = p_provider_ref for update;
  if not found then
    v_outcome := 'unknown_payment';
  elsif pay.status = 'paid' then
    v_outcome := 'already_paid';
  elsif pay.amount_minor <> p_amount or upper(pay.currency) <> upper(p_currency) then
    update public.payments set status = 'review' where id = pay.id;
    v_outcome := 'mismatch_review';
  else
    select * into b from public.bookings where id = pay.booking_id for update;
    if b.status = 'awaiting_payment' then
      update public.payments set status = 'paid' where id = pay.id;
      perform set_config('app.actor_id', '', true);
      perform set_config('app.note', 'Payment verified', true);
      update public.bookings set status = 'confirmed', hold_expires_at = null where id = b.id;
      update public.unit_allocations set kind = 'booking', expires_at = null where booking_id = b.id and status = 'active';
      v_outcome := 'confirmed';
    else
      update public.payments set status = 'review' where id = pay.id;
      v_outcome := 'late_review';
    end if;
  end if;
  update public.payment_events set outcome = v_outcome, payment_id = pay.id where id = v_event;
  return v_outcome;
end $$;

create or replace function public.purge_demo_data() returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.bookings where is_demo or property_id in (select id from public.properties where is_demo);
  delete from public.reviews where is_demo;
  delete from public.promotions where is_demo;
  delete from public.properties where is_demo;
  delete from public.destinations where is_demo;
  delete from public.faqs where is_demo;
  delete from public.announcements where is_demo;
end $$;

revoke execute on function public.release_expired_holds() from public, anon, authenticated;
revoke execute on function public.create_booking_hold(uuid, uuid[], date, date, uuid, text, text, text, int, int, int, text, text, int, int, jsonb, uuid, text, int) from public, anon, authenticated;
revoke execute on function public.finalize_booking_hold(text, text, int) from public, anon, authenticated;
revoke execute on function public.staff_decide_booking(uuid, text, uuid, text) from public, anon, authenticated;
revoke execute on function public.guest_cancel_booking(text, uuid) from public, anon, authenticated;
revoke execute on function public.record_provider_payment(text, text, text, text, int, text, jsonb) from public, anon, authenticated;
revoke execute on function public.purge_demo_data() from public, anon, authenticated;
grant execute on function public.release_expired_holds() to service_role;
grant execute on function public.create_booking_hold(uuid, uuid[], date, date, uuid, text, text, text, int, int, int, text, text, int, int, jsonb, uuid, text, int) to service_role;
grant execute on function public.finalize_booking_hold(text, text, int) to service_role;
grant execute on function public.staff_decide_booking(uuid, text, uuid, text) to service_role;
grant execute on function public.guest_cancel_booking(text, uuid) to service_role;
grant execute on function public.record_provider_payment(text, text, text, text, int, text, jsonb) to service_role;
grant execute on function public.purge_demo_data() to service_role;