-- PROPOSAL ONLY. Reconcile against the current Lovable-managed schema and
-- apply only through the authorized managed-database workflow. Never run this
-- file against a hosted or production database from the repository.
-- Requires the existing Phase 5 booking schema and 001_access_contract.sql.
begin;

do $$
begin
  if to_regclass('public.booking_amendments') is not null
    or to_regprocedure('public.amend_confirmed_booking(uuid,uuid,timestamptz,date,date,integer,integer,integer,uuid[],uuid[],uuid,integer,integer,jsonb,jsonb,text)') is not null then
    raise exception 'BOOKING_AMENDMENT_OBJECT_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;
  if to_regclass('public.bookings') is null
    or to_regclass('public.booking_units') is null
    or to_regclass('public.unit_allocations') is null
    or to_regclass('public.payments') is null
    or to_regclass('public.user_roles') is null
    or to_regclass('auth.mfa_factors') is null
    or to_regclass('public.notification_outbox') is null then
    raise exception 'BOOKING_AMENDMENT_BASELINE_CHANGED';
  end if;
end $$;

alter table public.notification_outbox
  drop constraint if exists notification_outbox_event_type_check;
alter table public.notification_outbox
  add constraint notification_outbox_event_type_check
  check (event_type in ('payment.confirmed','payment.manual_review','booking.amended'));

-- Each accepted amendment preserves both price snapshots and inventory IDs.
-- Rows are append-only through grants and the mutation RPC; they are visible
-- only to the booking customer and appropriately scoped property staff.
create table public.booking_amendments (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.bookings(id) on delete restrict,
  actor_id uuid not null references auth.users(id) on delete restrict,
  reason text not null check (length(reason) between 1 and 500),
  before_state jsonb not null,
  after_state jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
create index booking_amendments_booking_idx
  on public.booking_amendments (booking_id, created_at desc, id desc);
alter table public.booking_amendments enable row level security;
revoke all on public.booking_amendments from public, anon, authenticated, service_role;
grant select on public.booking_amendments to authenticated;
create policy "Customers and scoped staff read booking amendments"
  on public.booking_amendments for select to authenticated
  using (exists (
    select 1 from public.bookings b
    where b.id = booking_amendments.booking_id
      and (
        b.user_id = (select auth.uid())
        or exists (
          select 1 from public.user_roles r
          where r.user_id = (select auth.uid())
            and (
              (r.role in ('owner','admin') and
                (r.property_id is null or r.property_id = b.property_id))
              or (r.role = 'staff' and r.property_id = b.property_id)
            )
        )
      )
  ));

-- `p_quote` and `p_pricing_context` must be produced by the trusted server
-- quote path, never accepted directly from browser input. The exact context
-- contract is documented in docs/PHASE_6B_BOOKING_AMENDMENTS.md. This function
-- compares that context to locked live pricing rows before committing.
-- Lock order is booking -> payments -> allocations -> pricing table locks ->
-- sorted current/target unit rows -> promotion and pricing rows. Acquiring all
-- affected unit rows in one global order serializes cross-booking amendments
-- before the exclusion constraint is reached. Promotions use a stronger table
-- lock below because two compatible SHARE locks followed by concurrent writes
-- would deadlock while both transactions upgrade their table locks.
-- Table locks close the insert/update phantom window for pricing rows.
create function public.amend_confirmed_booking(
  p_booking uuid,
  p_actor uuid,
  p_expected_updated_at timestamptz,
  p_arrival date,
  p_departure date,
  p_adults integer,
  p_children integer,
  p_infants integer,
  p_unit_ids uuid[],
  p_addon_ids uuid[],
  p_promotion uuid,
  p_total_minor integer,
  p_deposit_minor integer,
  p_quote jsonb,
  p_pricing_context jsonb,
  p_reason text
)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_booking public.bookings%rowtype;
  v_property public.properties%rowtype;
  v_promo public.promotions%rowtype;
  v_context jsonb;
  v_unit_names jsonb;
  v_before jsonb;
  v_after jsonb;
  v_after_units jsonb;
  v_guest_count integer;
  v_capacity integer;
  v_nights integer;
  v_active_allocations integer;
  v_booking_units integer;
  v_valid_allocations integer;
  v_today date;
  v_verified boolean;
  v_mfa_ready boolean;
  v_authorized boolean;
  v_amendment_id bigint;
begin
  if p_booking is null or p_actor is null or p_expected_updated_at is null
    or p_arrival is null or p_departure is null
    or p_adults is null or p_children is null or p_infants is null
    or p_unit_ids is null or cardinality(p_unit_ids) < 1
    or p_addon_ids is null
    or p_total_minor is null or p_total_minor < 0
    or p_deposit_minor is null or p_deposit_minor < 0
    or p_deposit_minor > p_total_minor
    or p_quote is null or p_pricing_context is null
    or nullif(btrim(coalesce(p_reason,'')),'') is null
    or length(p_reason) > 500 then
    raise exception 'INVALID_AMENDMENT_INPUT';
  end if;
  if cardinality(p_unit_ids) <> (
      select count(distinct q.unit_id) from unnest(p_unit_ids) as q(unit_id)
    ) or cardinality(p_addon_ids) <> (
      select count(distinct q.addon_id) from unnest(p_addon_ids) as q(addon_id)
    ) then
    raise exception 'DUPLICATE_AMENDMENT_SELECTION';
  end if;

  select * into v_booking from public.bookings where id = p_booking for update;
  if not found then raise exception 'BOOKING_NOT_FOUND'; end if;
  if v_booking.updated_at <> p_expected_updated_at then
    raise exception 'BOOKING_CHANGED_RELOAD';
  end if;
  if v_booking.status <> 'confirmed' then raise exception 'BOOKING_NOT_AMENDABLE'; end if;

  select exists (
    select 1 from auth.users u
    where u.id = p_actor and u.email_confirmed_at is not null
      and not coalesce(u.is_anonymous,false)
  ) into v_verified;
  if not v_verified then raise exception 'VERIFIED_IDENTITY_REQUIRED'; end if;
  if v_booking.user_id = p_actor then
    v_authorized := true;
  else
    select exists (
      select 1 from auth.mfa_factors f
      where f.user_id = p_actor and f.status = 'verified'
    ) into v_mfa_ready;
    if not coalesce(v_mfa_ready,false) then raise exception 'STAFF_MFA_REQUIRED'; end if;
    select exists (
      select 1 from public.user_roles r
      where r.user_id = p_actor
        and (
          (r.role in ('owner','admin') and
            (r.property_id is null or r.property_id = v_booking.property_id))
          or (r.role = 'staff' and r.property_id = v_booking.property_id)
        )
    ) into v_authorized;
  end if;
  if not coalesce(v_authorized,false) then raise exception 'FORBIDDEN'; end if;

  -- A pending or settled payment creates a balance/refund obligation that this
  -- amendment contract does not settle. Failed attempts are non-obligating.
  perform pay.id from public.payments pay
    where pay.booking_id = v_booking.id order by pay.id for update of pay;
  if exists (
    select 1 from public.payments pay
    where pay.booking_id = v_booking.id and pay.status <> 'failed'
  ) then raise exception 'PAYMENT_OBLIGATION_REQUIRES_REVIEW'; end if;

  perform a.id from public.unit_allocations a
    where a.booking_id = v_booking.id and a.status = 'active'
    order by a.unit_id,a.id for update of a;
  select count(*) into v_active_allocations from public.unit_allocations a
    where a.booking_id = v_booking.id and a.status = 'active';
  select count(*) into v_booking_units from public.booking_units bu
    where bu.booking_id = v_booking.id;
  select count(*) into v_valid_allocations
    from public.booking_units bu
    join public.units u on u.id = bu.unit_id and u.property_id = v_booking.property_id
    join public.unit_allocations a on a.booking_id = bu.booking_id
      and a.unit_id = bu.unit_id and a.status = 'active'
      and a.kind = 'booking' and a.expires_at is null
      and a.stay = daterange(v_booking.arrival,v_booking.departure,'[)')
    where bu.booking_id = v_booking.id;
  if v_booking_units < 1 or v_active_allocations <> v_booking_units
    or v_valid_allocations <> v_booking_units then
    raise exception 'CURRENT_INVENTORY_INVALID';
  end if;

  -- Block price-setting writes until the request is committed, including
  -- insertion of a new seasonal rule or addon while the quote is in flight.
  lock table public.properties, public.units, public.rate_rules,
    public.addons in share mode;
  lock table public.promotions in share row exclusive mode;
  perform u.id from public.units u
    where u.id in (
      select bu.unit_id from public.booking_units bu where bu.booking_id = v_booking.id
      union
      select requested.unit_id from unnest(p_unit_ids) as requested(unit_id)
    )
    order by u.id for update of u;
  perform pr.id from public.promotions pr
    where pr.id = any(array_remove(array[v_booking.promotion_id,p_promotion],null))
    order by pr.id for update of pr;
  select * into v_property from public.properties
    where id = v_booking.property_id for share;
  if not found then raise exception 'PROPERTY_NOT_FOUND'; end if;

  v_nights := p_departure - p_arrival;
  v_today := (clock_timestamp() at time zone v_property.timezone)::date;
  if v_nights < v_property.min_nights then raise exception 'MINIMUM_STAY'; end if;
  if v_nights > v_property.max_nights then raise exception 'MAXIMUM_STAY'; end if;
  if p_arrival < v_today + v_property.lead_days then raise exception 'LEAD_TIME'; end if;
  if p_adults < 1 or p_children < 0 or p_infants < 0 then
    raise exception 'INVALID_GUEST_COUNT';
  end if;
  v_guest_count := p_adults + p_children;

  perform u.id from public.units u
    where u.id = any(p_unit_ids) order by u.id for share of u;
  select count(*),coalesce(sum(u.max_guests),0)::integer into v_booking_units,v_capacity
    from public.units u
    where u.id = any(p_unit_ids) and u.property_id = v_booking.property_id and u.is_active;
  if v_booking_units <> cardinality(p_unit_ids) then raise exception 'INVALID_UNITS'; end if;
  if v_guest_count > v_capacity then raise exception 'CAPACITY_EXCEEDED'; end if;
  select coalesce(jsonb_agg(u.name order by u.id),'[]'::jsonb) into v_unit_names
    from public.units u where u.id = any(p_unit_ids);

  perform rr.id from public.rate_rules rr where rr.property_id = v_booking.property_id
    order by rr.id for share of rr;
  perform ad.id from public.addons ad
    where ad.id = any(p_addon_ids) order by ad.id for share of ad;
  if cardinality(p_addon_ids) > 0 and (
    select count(*) from public.addons ad
    where ad.id = any(p_addon_ids) and ad.property_id = v_booking.property_id and ad.is_active
  ) <> cardinality(p_addon_ids) then raise exception 'INVALID_ADDONS'; end if;

  if p_promotion is not null then
    select * into v_promo from public.promotions where id = p_promotion;
    if not found or not v_promo.is_active or v_promo.is_demo <> v_booking.is_demo
      or (v_promo.property_id is not null and v_promo.property_id <> v_booking.property_id)
      or (v_promo.starts_on is not null and v_today < v_promo.starts_on)
      or (v_promo.ends_on is not null and v_today > v_promo.ends_on)
      or v_nights < v_promo.min_nights then raise exception 'PROMOTION_NOT_ELIGIBLE'; end if;
    if p_promotion is distinct from v_booking.promotion_id
      and v_promo.max_redemptions is not null
      and v_promo.redeemed_count >= v_promo.max_redemptions then
      raise exception 'PROMOTION_EXHAUSTED';
    end if;
  end if;

  v_context := jsonb_build_object(
    'version',1,
    'property',jsonb_build_object(
      'currency',v_property.currency,'timezone',v_property.timezone,
      'baseOccupancy',v_property.base_occupancy,
      'extraGuestFeeMinor',v_property.extra_guest_fee_minor,
      'cleaningFeeMinor',v_property.cleaning_fee_minor,
      'serviceFeeBps',v_property.service_fee_bps,'taxBps',v_property.tax_bps,
      'depositBps',v_property.deposit_bps,'weekendBps',v_property.weekend_bps,
      'weeklyDiscountBps',v_property.weekly_discount_bps,
      'monthlyDiscountBps',v_property.monthly_discount_bps,
      'minNights',v_property.min_nights,'maxNights',v_property.max_nights,
      'leadDays',v_property.lead_days
    ),
    'units',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',u.id,'name',u.name,'basePriceMinor',u.base_price_minor,
        'maxGuests',u.max_guests,'isActive',u.is_active) order by u.id)
      from public.units u where u.id = any(p_unit_ids)
    ),'[]'::jsonb),
    'rateRules',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',rr.id,'label',rr.label,'kind',rr.kind,'startsOn',rr.starts_on,
        'endsOn',rr.ends_on,'adjustBps',rr.adjust_bps) order by rr.id)
      from public.rate_rules rr where rr.property_id = v_booking.property_id
    ),'[]'::jsonb),
    'addons',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',ad.id,'name',ad.name,'priceMinor',ad.price_minor,
        'chargePer',ad.charge_per,'isActive',ad.is_active) order by ad.id)
      from public.addons ad where ad.id = any(p_addon_ids)
    ),'[]'::jsonb),
    'promotion',case when p_promotion is null then null else jsonb_build_object(
      'id',v_promo.id,'code',v_promo.code,'label',v_promo.label,
      'kind',v_promo.kind,'value',v_promo.value,'minNights',v_promo.min_nights,
      'maxRedemptions',v_promo.max_redemptions,'startsOn',v_promo.starts_on,
      'endsOn',v_promo.ends_on,'propertyId',v_promo.property_id,
      'isDemo',v_promo.is_demo,'isActive',v_promo.is_active
    ) end
  );
  if p_pricing_context is distinct from v_context
    or p_quote->'pricingContext' is distinct from v_context then
    raise exception 'PRICING_CHANGED_REQUOTE_REQUIRED';
  end if;
  if jsonb_typeof(p_quote->'quote') is distinct from 'object'
    or jsonb_typeof(p_quote->'units') is distinct from 'array'
    or p_quote->'units' is distinct from v_unit_names
    or p_quote->'quote'->>'currency' is distinct from v_property.currency
    or p_quote->'quote'->>'totalMinor' is distinct from p_total_minor::text
    or p_quote->'quote'->>'depositMinor' is distinct from p_deposit_minor::text
    or p_quote->'quote'->>'balanceMinor' is distinct from (p_total_minor-p_deposit_minor)::text
    or p_quote->'quote'->>'nights' is distinct from v_nights::text
    or p_quote->'quote'->>'guests' is distinct from v_guest_count::text then
    raise exception 'QUOTE_SNAPSHOT_MISMATCH';
  end if;
  if p_promotion is null and p_quote->'quote'->>'promoCode' is not null then
    raise exception 'QUOTE_PROMOTION_MISMATCH';
  elsif p_promotion is not null and p_quote->'quote'->>'promoCode' is distinct from v_promo.code then
    raise exception 'QUOTE_PROMOTION_MISMATCH';
  end if;

  select jsonb_build_object(
    'arrival',v_booking.arrival,'departure',v_booking.departure,
    'adults',v_booking.adults,'children',v_booking.children,'infants',v_booking.infants,
    'unitIds',coalesce((select jsonb_agg(bu.unit_id order by bu.unit_id)
      from public.booking_units bu where bu.booking_id = v_booking.id),'[]'::jsonb),
    'promotionId',v_booking.promotion_id,'currency',v_booking.currency,
    'totalMinor',v_booking.total_minor,'depositMinor',v_booking.deposit_minor,
    'quote',v_booking.quote
  ) into v_before;
  if p_promotion is distinct from v_booking.promotion_id then
    if v_booking.promotion_id is not null then
      update public.promotions set redeemed_count = greatest(redeemed_count - 1,0)
        where id = v_booking.promotion_id;
    end if;
    if p_promotion is not null then
      update public.promotions set redeemed_count = redeemed_count + 1
        where id = p_promotion
          and (max_redemptions is null or redeemed_count < max_redemptions);
      if not found then raise exception 'PROMOTION_EXHAUSTED'; end if;
    end if;
  end if;

  begin
    update public.unit_allocations a set status = 'released'
      where a.booking_id = v_booking.id and a.status = 'active'
        and not (a.unit_id = any(p_unit_ids));
    update public.unit_allocations a set
      stay = daterange(p_arrival,p_departure,'[)'),kind = 'booking',expires_at = null
      where a.booking_id = v_booking.id and a.status = 'active'
        and a.unit_id = any(p_unit_ids);
    insert into public.unit_allocations(unit_id,booking_id,stay,kind,status,expires_at)
      select u,v_booking.id,daterange(p_arrival,p_departure,'[)'),'booking','active',null
      from unnest(p_unit_ids) u
      where not exists (
        select 1 from public.unit_allocations a
        where a.booking_id = v_booking.id and a.unit_id = u and a.status = 'active'
      );
  exception when exclusion_violation then
    raise exception 'UNAVAILABLE';
  end;

  delete from public.booking_units bu
    where bu.booking_id = v_booking.id and not (bu.unit_id = any(p_unit_ids));
  insert into public.booking_units(booking_id,unit_id,unit_name)
    select v_booking.id,u.id,u.name from public.units u where u.id = any(p_unit_ids)
    on conflict (booking_id,unit_id) do update set unit_name = excluded.unit_name;
  update public.bookings set
    arrival = p_arrival,departure = p_departure,adults = p_adults,
    children = p_children,infants = p_infants,currency = v_property.currency,
    total_minor = p_total_minor,deposit_minor = p_deposit_minor,
    quote = p_quote,promotion_id = p_promotion,updated_at = clock_timestamp()
    where id = v_booking.id;
  insert into public.booking_events(booking_id,from_status,to_status,actor_id,note)
    values (
      v_booking.id,'confirmed','confirmed',p_actor,
      format('Reservation amended: %s to %s, %s guests, %s %s.',
        p_arrival,p_departure,v_guest_count,v_property.currency,p_total_minor)
    );

  select coalesce(jsonb_agg(bu.unit_id order by bu.unit_id),'[]'::jsonb)
    into v_after_units from public.booking_units bu where bu.booking_id = v_booking.id;
  v_after := jsonb_build_object(
    'arrival',p_arrival,'departure',p_departure,'adults',p_adults,
    'children',p_children,'infants',p_infants,'unitIds',v_after_units,
    'promotionId',p_promotion,'currency',v_property.currency,
    'totalMinor',p_total_minor,'depositMinor',p_deposit_minor,'quote',p_quote
  );
  insert into public.booking_amendments(booking_id,actor_id,reason,before_state,after_state)
    values (v_booking.id,p_actor,btrim(p_reason),v_before,v_after)
    returning id into v_amendment_id;
  insert into public.notification_outbox(event_key,event_type,booking_id,payload)
    values (
      'booking-amended:' || v_booking.id::text || ':' || v_amendment_id::text,
      'booking.amended',
      v_booking.id,
      jsonb_build_object(
        'reference',v_booking.reference,'amendmentId',v_amendment_id,
        'actorId',p_actor,'arrival',p_arrival,'departure',p_departure,
        'totalMinor',p_total_minor,'currency',v_property.currency
      )
    );
  return 'amended';
end $$;

revoke all on function public.amend_confirmed_booking(
  uuid,uuid,timestamptz,date,date,integer,integer,integer,uuid[],uuid[],uuid,integer,integer,jsonb,jsonb,text
) from public,anon,authenticated;
grant execute on function public.amend_confirmed_booking(
  uuid,uuid,timestamptz,date,date,integer,integer,integer,uuid[],uuid[],uuid,integer,integer,jsonb,jsonb,text
) to service_role;

commit;
