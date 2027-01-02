-- PROPOSAL ONLY. Reconcile against the current managed schema and apply only
-- through the separately approved managed-schema workflow.
-- Adds one-shot worker claims and an explicit no-retry quarantine path.
-- This proposal never calls a payment provider and never enables delivery.
begin;

do $$
begin
  if to_regclass('public.booking_refunds') is null
     or to_regclass('public.booking_refund_events') is null
     or to_regprocedure('public.claim_booking_refund(uuid)') is null
     or to_regprocedure('public.record_booking_refund_provider_result(uuid,text,text,integer,text,text,text)') is null then
    raise exception 'REFUND_ATTEMPT_PREREQUISITE_MISSING';
  end if;
  if to_regclass('public.booking_refund_attempts') is not null then
    raise exception 'REFUND_ATTEMPT_OBJECT_ALREADY_EXISTS_REVIEW_SCHEMA';
  end if;
end $$;

create table public.booking_refund_attempts (
  id bigint generated always as identity primary key,
  refund_id uuid not null unique references public.booking_refunds(id) on delete restrict,
  idempotency_key text not null unique check (length(idempotency_key) between 12 and 150),
  resolution_state text not null check (resolution_state in (
    'claimed','processing','completed','failed','review'
  )),
  outcome_code text check (outcome_code is null or outcome_code in (
    'provider_response','provider_outcome_unknown','worker_interrupted',
    'invalid_provider_response','amount_or_currency_mismatch','manual_reconciliation'
  )),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  resolved_at timestamptz
);
alter table public.booking_refund_attempts enable row level security;
revoke all on public.booking_refund_attempts from public,anon,authenticated,service_role;

create function public.sync_booking_refund_attempt_state()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.booking_refund_attempts a set
    resolution_state=case new.status
      when 'processing' then 'processing'
      when 'completed' then 'completed'
      when 'failed' then 'failed'
      when 'review' then 'review'
      else a.resolution_state end,
    outcome_code=case when new.status in ('processing','completed','failed','review')
      then coalesce(a.outcome_code,'provider_response') else a.outcome_code end,
    updated_at=pg_catalog.clock_timestamp(),
    resolved_at=case when new.status in ('completed','failed','review')
      then coalesce(a.resolved_at,pg_catalog.clock_timestamp()) else null end
  where a.refund_id=new.id;
  return new;
end $$;
create trigger booking_refund_attempt_state_sync
  after update of status on public.booking_refunds
  for each row execute function public.sync_booking_refund_attempt_state();

create or replace function public.claim_booking_refund(p_refund uuid)
returns table(refund_id uuid,provider text,provider_payment_ref text,amount_minor integer,
  currency text,idempotency_key text)
language plpgsql security definer set search_path='' as $$
declare v_refund public.booking_refunds%rowtype;
begin
  if p_refund is null then raise exception 'REFUND_CLAIM_INPUT_INVALID'; end if;
  update public.booking_refunds r set status='processing',updated_at=pg_catalog.clock_timestamp()
    where r.id=p_refund and r.status='reserved' returning r.* into v_refund;
  if not found then raise exception 'REFUND_NOT_CLAIMABLE'; end if;
  insert into public.booking_refund_attempts(refund_id,idempotency_key,resolution_state)
    values(v_refund.id,v_refund.idempotency_key,'claimed');
  insert into public.booking_refund_events(refund_id,event_type,from_state,to_state)
    values(v_refund.id,'provider_claimed','reserved','processing');
  return query select v_refund.id,v_refund.provider,v_refund.provider_payment_ref,
    v_refund.amount_minor,v_refund.currency,v_refund.idempotency_key;
end $$;

-- A worker must quarantine a possibly submitted request instead of retrying it.
-- Stale processing claims stay non-claimable; only a service caller may record
-- a sanitized incident code after an independent provider lookup/manual review.
create function public.quarantine_booking_refund_attempt(p_refund uuid,p_outcome_code text)
returns text language plpgsql security definer set search_path='' as $$
declare v_refund public.booking_refunds%rowtype;
begin
  if p_refund is null or p_outcome_code is null or p_outcome_code not in (
    'provider_outcome_unknown','worker_interrupted','invalid_provider_response',
    'amount_or_currency_mismatch','manual_reconciliation'
  ) then raise exception 'REFUND_QUARANTINE_INPUT_INVALID'; end if;
  select * into v_refund from public.booking_refunds where id=p_refund for update;
  if not found then raise exception 'REFUND_NOT_FOUND'; end if;
  if v_refund.status<>'processing' or not exists (
    select 1 from public.booking_refund_attempts a where a.refund_id=v_refund.id
      and a.resolution_state in ('claimed','processing')
  ) then raise exception 'REFUND_ATTEMPT_NOT_QUARANTINABLE'; end if;
  update public.booking_refund_attempts set resolution_state='review',outcome_code=p_outcome_code,
    updated_at=pg_catalog.clock_timestamp(),resolved_at=pg_catalog.clock_timestamp()
    where refund_id=v_refund.id;
  update public.booking_refunds set status='review',updated_at=pg_catalog.clock_timestamp()
    where id=v_refund.id;
  insert into public.booking_refund_events(refund_id,event_type,from_state,to_state,note)
    values(v_refund.id,'provider_review','processing','review',p_outcome_code);
  return 'review';
end $$;

revoke all on function public.claim_booking_refund(uuid),
  public.quarantine_booking_refund_attempt(uuid,text),
  public.sync_booking_refund_attempt_state() from public,anon,authenticated;
grant execute on function public.claim_booking_refund(uuid),
  public.quarantine_booking_refund_attempt(uuid,text) to service_role;

commit;
