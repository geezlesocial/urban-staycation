-- PROPOSAL ONLY. Reconcile against the current Lovable schema and apply only
-- through the authorized managed-database workflow. Never run on production
-- from this repository. Requires 001_access_contract.sql and the Phase 5 base.
begin;

do $$
begin
  if to_regclass('public.notification_outbox') is not null then
    raise exception 'NOTIFICATION_OUTBOX_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;
  if to_regprocedure('public.record_provider_payment(text,text,text,text,integer,text,jsonb)') is null
    or to_regclass('public.bookings') is null
    or to_regclass('public.booking_units') is null
    or to_regclass('public.unit_allocations') is null
    or to_regclass('public.payment_events') is null then
    raise exception 'PAYMENT_BASELINE_CHANGED';
  end if;
end $$;

create table public.notification_outbox (
  id bigint generated always as identity primary key,
  event_key text not null unique,
  event_type text not null check (event_type in ('payment.confirmed','payment.manual_review')),
  booking_id uuid references public.bookings(id) on delete restrict,
  payment_id uuid references public.payments(id) on delete restrict,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp(),
  available_at timestamptz not null default clock_timestamp(),
  attempts integer not null default 0 check (attempts >= 0),
  claimed_at timestamptz,
  delivered_at timestamptz,
  last_error text check (last_error is null or length(last_error) <= 1000)
);
create index notification_outbox_pending_idx
  on public.notification_outbox (available_at,id) where delivered_at is null;
alter table public.notification_outbox enable row level security;
revoke all on public.notification_outbox from public, anon, authenticated;
grant all on public.notification_outbox to service_role;

-- The function is the only settlement boundary. The webhook verifies PayMongo
-- signature and test-account session evidence before calling it. Event insert,
-- payment/booking/inventory transition, audit rows and outbox record commit or
-- roll back together. Lock order is booking, payment, then allocations.
create or replace function public.record_provider_payment(
  p_provider text,
  p_event_id text,
  p_event_type text,
  p_provider_ref text,
  p_amount integer,
  p_currency text,
  p_payload jsonb
)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_event_id bigint;
  v_booking_id uuid;
  v_pay public.payments%rowtype;
  v_booking public.bookings%rowtype;
  v_now timestamptz;
  v_required integer;
  v_active integer;
  v_valid integer;
  v_conflict boolean;
  v_outcome text;
  v_reason text;
begin
  if p_provider is distinct from 'paymongo'
    or p_event_type is distinct from 'checkout_session.payment.paid'
    or p_event_id is null or length(p_event_id) not between 1 and 150
    or p_provider_ref is null or length(p_provider_ref) not between 1 and 150
    or p_amount is null or p_amount <= 0
    or p_currency is null or length(p_currency) <> 3
    or p_payload is null
    or p_payload->>'livemode' is distinct from 'false'
    or p_payload->>'signature_verified' is distinct from 'true' then
    raise exception 'INVALID_VERIFIED_PROVIDER_EVENT'
      using detail = jsonb_build_object(
        'provider_invalid',p_provider is distinct from 'paymongo',
        'event_type_invalid',
          p_event_type is distinct from 'checkout_session.payment.paid',
        'event_id_invalid',
          p_event_id is null or length(p_event_id) not between 1 and 150,
        'provider_reference_invalid',
          p_provider_ref is null or length(p_provider_ref) not between 1 and 150,
        'amount_invalid',
          p_amount is null or p_amount <= 0,
        'currency_invalid',
          p_currency is null or length(p_currency) <> 3,
        'payload_missing',p_payload is null,
        'livemode_value',coalesce(p_payload->>'livemode','<missing>'),
        'livemode_type',coalesce(jsonb_typeof(p_payload->'livemode'),'<missing>'),
        'live_mode_invalid',
          p_payload->>'livemode' is distinct from 'false',
        'signature_value',
          coalesce(p_payload->>'signature_verified','<missing>'),
        'signature_type',
          coalesce(jsonb_typeof(p_payload->'signature_verified'),'<missing>'),
        'signature_invalid',
          p_payload->>'signature_verified' is distinct from 'true'
      )::text;
  end if;

  -- Claim event identity first. A conflicting delivery waits for this
  -- transaction and then exits without performing settlement twice.
  insert into public.payment_events(provider,event_id,event_type,payload)
  values (p_provider,p_event_id,p_event_type,p_payload)
  on conflict (provider,event_id) do nothing
  returning id into v_event_id;
  if v_event_id is null then return 'duplicate'; end if;

  -- This first read only discovers the parent lock. Re-read the payment after
  -- taking the booking lock and then its own row lock.
  select booking_id into v_booking_id
    from public.payments
    where provider = p_provider and provider_ref = p_provider_ref;
  if not found then
    update public.payment_events set outcome = 'unknown_payment' where id = v_event_id;
    insert into public.notification_outbox(event_key,event_type,payload)
    values (
      'paymongo:' || p_event_id || ':manual-review',
      'payment.manual_review',
      jsonb_build_object('reason','unknown_payment','provider_reference',p_provider_ref,
        'event_id',p_event_id)
    ) on conflict (event_key) do nothing;
    return 'unknown_payment';
  end if;

  select * into v_booking from public.bookings where id = v_booking_id for update;
  if not found then
    update public.payment_events set outcome = 'unknown_booking' where id = v_event_id;
    insert into public.notification_outbox(event_key,event_type,payment_id,payload)
    values (
      'paymongo:' || p_event_id || ':manual-review',
      'payment.manual_review',
      null,
      jsonb_build_object('reason','unknown_booking','provider_reference',p_provider_ref,
        'booking_id',v_booking_id,'event_id',p_event_id)
    ) on conflict (event_key) do nothing;
    return 'unknown_booking';
  end if;
  select * into v_pay from public.payments
    where provider = p_provider and provider_ref = p_provider_ref for update;
  if not found or v_pay.booking_id is distinct from v_booking_id then
    update public.payment_events set outcome = 'payment_mapping_changed' where id = v_event_id;
    insert into public.notification_outbox(event_key,event_type,payload)
    values (
      'paymongo:' || p_event_id || ':manual-review',
      'payment.manual_review',
      jsonb_build_object('reason','payment_mapping_changed','provider_reference',p_provider_ref,
        'event_id',p_event_id)
    ) on conflict (event_key) do nothing;
    return 'payment_mapping_changed';
  end if;
  update public.payment_events set payment_id = v_pay.id where id = v_event_id;

  if p_payload->>'reference_number' is distinct from v_booking.reference then
    if v_pay.status in ('pending','failed') then
      update public.payments set status = 'review' where id = v_pay.id;
    end if;
    v_outcome := 'reference_mismatch_review';
    v_reason := 'reference_mismatch';
  elsif p_payload->>'provider_session_verified' is distinct from 'true' then
    if v_pay.status in ('pending','failed') then
      update public.payments set status = 'review' where id = v_pay.id;
    end if;
    v_outcome := 'provider_mismatch_review';
    v_reason := 'provider_session_mismatch';
  elsif v_pay.amount_minor <> p_amount or upper(v_pay.currency) <> upper(p_currency) then
    if v_pay.status in ('pending','failed') then
      update public.payments set status = 'review' where id = v_pay.id;
    end if;
    v_outcome := 'mismatch_review';
    v_reason := 'amount_or_currency_mismatch';
  elsif v_pay.status = 'paid' then
    v_outcome := 'already_paid';
  elsif v_pay.status not in ('pending','failed') then
    v_outcome := 'payment_state_review';
    v_reason := 'payment_not_settleable';
  elsif v_booking.status <> 'awaiting_payment' then
    update public.payments set status = 'review' where id = v_pay.id;
    v_outcome := 'late_review';
    v_reason := 'booking_not_payable';
  else
    -- Lock the exact inventory rows before taking the decision timestamp. The
    -- expiry is evaluated after waits on booking/payment/inventory locks.
    perform a.id from public.unit_allocations a
      where a.booking_id = v_booking.id and a.status = 'active'
      order by a.unit_id,a.id for update of a;
    v_now := clock_timestamp();

    select count(*) into v_required
      from public.booking_units bu where bu.booking_id = v_booking.id;
    select count(*) into v_active
      from public.unit_allocations a
      where a.booking_id = v_booking.id and a.status = 'active';
    select count(*) into v_valid
      from public.booking_units bu
      join public.units u on u.id = bu.unit_id
      join public.unit_allocations a
        on a.booking_id = bu.booking_id and a.unit_id = bu.unit_id
      where bu.booking_id = v_booking.id
        and u.property_id = v_booking.property_id
        and u.is_active
        and a.status = 'active'
        and a.kind = 'hold'
        and a.stay = daterange(v_booking.arrival,v_booking.departure,'[)')
        and a.expires_at = v_booking.hold_expires_at
        and a.expires_at > v_now;
    select exists (
      select 1
      from public.unit_allocations own
      join public.unit_allocations other
        on other.unit_id = own.unit_id
        and other.id <> own.id
        and other.status = 'active'
        and other.stay && own.stay
      where own.booking_id = v_booking.id and own.status = 'active'
    ) into v_conflict;

    if v_booking.hold_expires_at is null or v_booking.hold_expires_at <= v_now then
      update public.payments set status = 'review' where id = v_pay.id;
      perform pg_catalog.set_config('app.actor_id','',true);
      perform pg_catalog.set_config('app.note','Payment received after the reservation hold expired; manual review required.',true);
      update public.bookings set status = 'expired',hold_expires_at = null where id = v_booking.id;
      update public.unit_allocations set status = 'released'
        where booking_id = v_booking.id and status = 'active';
      if v_booking.promotion_id is not null then
        update public.promotions set redeemed_count = greatest(redeemed_count - 1,0)
          where id = v_booking.promotion_id;
      end if;
      v_outcome := 'late_review';
      v_reason := 'hold_expired';
    elsif v_required = 0 or v_active <> v_required or v_valid <> v_required or v_conflict then
      update public.payments set status = 'review' where id = v_pay.id;
      perform pg_catalog.set_config('app.actor_id','',true);
      perform pg_catalog.set_config('app.note','Payment received without complete reserved inventory; manual review required.',true);
      update public.bookings set status = 'expired',hold_expires_at = null where id = v_booking.id;
      update public.unit_allocations set status = 'released'
        where booking_id = v_booking.id and status = 'active';
      if v_booking.promotion_id is not null then
        update public.promotions set redeemed_count = greatest(redeemed_count - 1,0)
          where id = v_booking.promotion_id;
      end if;
      v_outcome := 'inventory_review';
      v_reason := 'inventory_invalid';
    else
      update public.payments set status = 'paid' where id = v_pay.id;
      perform pg_catalog.set_config('app.actor_id','',true);
      perform pg_catalog.set_config('app.note','Payment verified and reservation inventory confirmed.',true);
      update public.bookings set status = 'confirmed',hold_expires_at = null where id = v_booking.id;
      update public.unit_allocations set kind = 'booking',expires_at = null
        where booking_id = v_booking.id and status = 'active';
      v_outcome := 'confirmed';
    end if;
  end if;

  update public.payment_events set outcome = v_outcome where id = v_event_id;
  if v_reason is not null then
    insert into public.notification_outbox(event_key,event_type,booking_id,payment_id,payload)
    values (
      'paymongo:' || p_event_id || ':manual-review',
      'payment.manual_review',
      v_booking.id,
      v_pay.id,
      jsonb_build_object('reason',v_reason,'booking_reference',v_booking.reference,
        'provider_reference',p_provider_ref,'event_id',p_event_id)
    ) on conflict (event_key) do nothing;
  elsif v_outcome = 'confirmed' then
    insert into public.notification_outbox(event_key,event_type,booking_id,payment_id,payload)
    values (
      'paymongo:' || p_event_id || ':confirmed',
      'payment.confirmed',
      v_booking.id,
      v_pay.id,
      jsonb_build_object('booking_reference',v_booking.reference,
        'provider_reference',p_provider_ref,'event_id',p_event_id,
        'amount_minor',p_amount,'currency',upper(p_currency))
    ) on conflict (event_key) do nothing;
  end if;
  return v_outcome;
end $$;

revoke all on function public.record_provider_payment(text,text,text,text,integer,text,jsonb)
  from public,anon,authenticated;
grant execute on function public.record_provider_payment(text,text,text,text,integer,text,jsonb)
  to service_role;

commit;
