-- PROPOSAL ONLY. Apply through the Lovable-managed schema workflow after review.
-- This contract does not bootstrap or alter any hosted account until an operator
-- separately approves an authorization row for the independently verified person.
begin;

do $$
begin
  if not exists (select 1 from information_schema.columns
    where table_schema = 'auth' and table_name = 'users' and column_name = 'email_confirmed_at')
    or not exists (select 1 from information_schema.columns
      where table_schema = 'auth' and table_name = 'users' and column_name = 'is_anonymous')
    or not exists (select 1 from information_schema.columns
      where table_schema = 'auth' and table_name = 'mfa_factors' and column_name = 'status')
    or not exists (select 1 from information_schema.columns
      where table_schema = 'auth' and table_name = 'mfa_factors' and column_name = 'factor_type')
    then raise exception 'AUTH_SCHEMA_CHANGED';
  end if;
end $$;

create table if not exists public.role_change_audit (
  id bigint generated always as identity primary key,
  changed_at timestamptz not null default clock_timestamp(),
  actor_id uuid,
  approved_by text,
  operator_ref text,
  change_reason text,
  target_id uuid not null,
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  old_role public.app_role,
  new_role public.app_role,
  old_property_id uuid,
  new_property_id uuid
);
alter table public.role_change_audit add column if not exists approved_by text;
alter table public.role_change_audit add column if not exists change_reason text;
alter table public.role_change_audit enable row level security;
revoke all on public.role_change_audit from public, anon, authenticated;
grant select on public.role_change_audit to authenticated, service_role;
drop policy if exists "Owners inspect role history" on public.role_change_audit;
create policy "Owners inspect role history" on public.role_change_audit
  for select to authenticated using (
    exists (select 1 from public.user_roles r
      where r.user_id = auth.uid() and r.role = 'owner' and r.property_id is null)
    and public.access_verified_staff_identity()
  );

-- The operator authorization is intentionally separate from public signup and
-- customer metadata. Its rows are written through the managed control plane only.
create table if not exists public.owner_bootstrap_authorizations (
  id uuid primary key default gen_random_uuid(),
  target_user_id uuid not null references auth.users(id) on delete restrict,
  approved_by text not null check (length(trim(approved_by)) between 3 and 120),
  operator_ref text not null check (length(trim(operator_ref)) between 8 and 120),
  authorized_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  consumed_by uuid references auth.users(id) on delete restrict,
  check (expires_at > authorized_at),
  check ((consumed_at is null) = (consumed_by is null))
);
alter table public.owner_bootstrap_authorizations enable row level security;
revoke all on public.owner_bootstrap_authorizations from public, anon, authenticated, service_role;
grant select, insert, update on public.owner_bootstrap_authorizations to service_role;

create or replace function public.guard_role_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_target uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  v_ref text := nullif(current_setting('urban.operator_ref', true), '');
  v_approved_by text := nullif(current_setting('urban.approved_by', true), '');
  v_reason text := nullif(current_setting('urban.change_reason', true), '');
  v_removing_owner boolean := false;
begin
  -- Shared lock serializes the initial bootstrap, owner grants and last-owner checks.
  perform pg_catalog.pg_advisory_xact_lock(408255, 1);
  if tg_op = 'DELETE' then
    v_removing_owner := old.role = 'owner' and old.property_id is null;
  elsif tg_op = 'UPDATE' then
    v_removing_owner := old.role = 'owner' and old.property_id is null
      and (new.role <> 'owner' or new.property_id is not null or new.user_id <> old.user_id);
  end if;
  if v_removing_owner and not exists (
    select 1 from public.user_roles r
    where r.role = 'owner' and r.property_id is null and r.id <> old.id
  ) then
    raise exception 'LAST_OWNER';
  end if;
  if tg_op in ('INSERT','UPDATE') and new.role = 'owner' then
    if new.property_id is not null then raise exception 'OWNER_MUST_BE_GLOBAL'; end if;
    if not exists (select 1 from auth.users u
      where u.id = new.user_id and u.email_confirmed_at is not null
        and coalesce(u.is_anonymous, false) = false
        and (u.banned_until is null or u.banned_until <= statement_timestamp()))
      or not exists (select 1 from auth.mfa_factors f
        where f.user_id = new.user_id and f.status = 'verified'
          and f.factor_type = 'totp') then
      raise exception 'OWNER_IDENTITY_UNVERIFIED';
    end if;
  end if;
  if tg_op = 'UPDATE' and (new.id <> old.id or new.created_at <> old.created_at) then
    raise exception 'ROLE_IDENTITY_IMMUTABLE';
  end if;
  insert into public.role_change_audit(actor_id,approved_by,operator_ref,change_reason,
    target_id,action,old_role,new_role,old_property_id,new_property_id)
  values (auth.uid(),v_approved_by,v_ref,v_reason,v_target,tg_op,
    case when tg_op = 'INSERT' then null else old.role end,
    case when tg_op = 'DELETE' then null else new.role end,
    case when tg_op = 'INSERT' then null else old.property_id end,
    case when tg_op = 'DELETE' then null else new.property_id end);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
-- This is a trigger-only function. Its trusted trigger can execute it without
-- making the function directly callable through PostgREST.
revoke all on function public.guard_role_change() from public, anon, authenticated, service_role;
drop trigger if exists guard_role_change on public.user_roles;
create trigger guard_role_change before insert or update or delete on public.user_roles
  for each row execute function public.guard_role_change();

-- Remove the earlier service-role API that accepted arbitrary caller-supplied targets.
drop function if exists public.bootstrap_first_owner(uuid,text);

create or replace function public.owner_bootstrap_status()
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_confirmed boolean;
  v_anonymous boolean;
begin
  if v_user is null then return 'sign_in_required'; end if;
  if not exists (select 1 from auth.users u where u.id = v_user
      and coalesce(u.is_anonymous,false) = false
      and (u.banned_until is null or u.banned_until <= statement_timestamp())) then
    return 'identity_unavailable';
  end if;
  if not exists (select 1 from auth.users u where u.id = v_user
      and u.email_confirmed_at is not null) then return 'email_unverified'; end if;
  if not exists (select 1 from auth.mfa_factors f where f.user_id = v_user
      and f.factor_type = 'totp' and f.status = 'verified')
      or (auth.jwt()->>'aal') is distinct from 'aal2' then return 'mfa_required'; end if;
  if exists (select 1 from public.user_roles r
    where r.user_id = v_user and r.role = 'owner' and r.property_id is null) then
    return 'owner_active';
  end if;
  if not exists (select 1 from public.owner_bootstrap_authorizations a
    where a.target_user_id = v_user and a.consumed_at is not null and a.consumed_by = v_user)
    and not exists (select 1 from public.owner_bootstrap_authorizations a
      where a.target_user_id = v_user and a.consumed_at is null
        and a.expires_at > statement_timestamp()) then
    return 'not_authorized';
  end if;
  select u.email_confirmed_at is not null, coalesce(u.is_anonymous,false)
    into v_confirmed,v_anonymous from auth.users u where u.id = v_user;
  if not found or v_anonymous then return 'identity_unavailable'; end if;
  if not v_confirmed then return 'email_unverified'; end if;
  if not exists (select 1 from auth.mfa_factors f
    where f.user_id = v_user and f.factor_type = 'totp' and f.status = 'verified')
    or (auth.jwt()->>'aal') is distinct from 'aal2' then return 'mfa_required'; end if;
  if exists (select 1 from public.user_roles r
    where r.role = 'owner' and r.property_id is null) then return 'owner_already_exists'; end if;
  if exists (select 1 from public.owner_bootstrap_authorizations a
    where a.target_user_id = v_user and a.consumed_at is not null and a.consumed_by = v_user)
    then return 'bootstrap_consumed'; end if;
  return 'ready';
end $$;
revoke all on function public.owner_bootstrap_status() from public, anon, service_role;
grant execute on function public.owner_bootstrap_status() to authenticated;

create or replace function public.bootstrap_first_owner()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_authorization public.owner_bootstrap_authorizations%rowtype;
  v_id uuid;
begin
  if v_user is null then raise exception 'SIGN_IN_REQUIRED'; end if;
  perform pg_catalog.pg_advisory_xact_lock(408255, 1);
  select * into v_authorization from public.owner_bootstrap_authorizations a
    where a.target_user_id = v_user and a.consumed_at is null
      and a.expires_at > statement_timestamp()
    order by a.authorized_at desc limit 1 for update;
  if not found then
    if exists (select 1 from public.owner_bootstrap_authorizations a
      where a.target_user_id = v_user and a.consumed_at is not null and a.consumed_by = v_user)
      then raise exception 'OWNER_BOOTSTRAP_ALREADY_CONSUMED'; end if;
    raise exception 'BOOTSTRAP_NOT_AUTHORIZED';
  end if;
  if not exists (select 1 from auth.users u where u.id = v_user
    and coalesce(u.is_anonymous,false) = false
    and (u.banned_until is null or u.banned_until <= statement_timestamp())) then
    raise exception 'IDENTITY_UNAVAILABLE';
  end if;
  if not exists (select 1 from auth.users u where u.id = v_user
    and u.email_confirmed_at is not null) then
    raise exception 'EMAIL_UNVERIFIED';
  end if;
  if not exists (select 1 from auth.mfa_factors f where f.user_id = v_user
    and f.status = 'verified' and f.factor_type = 'totp') then
    raise exception 'MFA_NOT_ENROLLED';
  end if;
  if (auth.jwt()->>'aal') is distinct from 'aal2' then raise exception 'MFA_REQUIRED'; end if;
  if exists (select 1 from public.user_roles r where r.role = 'owner' and r.property_id is null)
    then raise exception 'OWNER_EXISTS'; end if;
  perform pg_catalog.set_config('urban.operator_ref',v_authorization.operator_ref,true);
  perform pg_catalog.set_config('urban.approved_by',v_authorization.approved_by,true);
  perform pg_catalog.set_config('urban.change_reason','Authorized initial business owner bootstrap',true);
  insert into public.user_roles(user_id,role,property_id)
    values (v_user,'owner',null) returning id into v_id;
  update public.owner_bootstrap_authorizations set consumed_at = clock_timestamp(), consumed_by = v_user
    where id = v_authorization.id;
  return v_id;
end $$;
revoke all on function public.bootstrap_first_owner() from public, anon, service_role;
grant execute on function public.bootstrap_first_owner() to authenticated;

-- Normal global staff lifecycle is available only to an existing, confirmed,
-- TOTP-verified global owner in an AAL2 session. Property scope stays separate.
create or replace function public.change_global_role(
  p_target uuid,
  p_role public.app_role,
  p_action text,
  p_change_ref text,
  p_reason text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_id uuid;
begin
  if v_actor is null or not public.access_verified_staff_identity() then
    raise exception 'OWNER_MFA_REQUIRED';
  end if;
  if not exists (select 1 from public.user_roles r where r.user_id = v_actor
    and r.role = 'owner' and r.property_id is null) then raise exception 'OWNER_REQUIRED'; end if;
  if p_target is null or p_role is null or p_role not in ('owner','admin','staff','support')
    or p_action is null or p_action not in ('grant','revoke') then
    raise exception 'INVALID_ROLE_CHANGE';
  end if;
  if length(trim(coalesce(p_change_ref,''))) not between 8 and 120
    or length(trim(coalesce(p_reason,''))) not between 8 and 500 then
    raise exception 'CHANGE_REFERENCE_AND_REASON_REQUIRED';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(408255, 1);
  -- Recheck after waiting for the shared role lock. A caller may have been
  -- revoked by another owner while this transaction was blocked.
  if not exists (select 1 from auth.users u where u.id = v_actor
      and u.email_confirmed_at is not null and coalesce(u.is_anonymous,false) = false)
    or not exists (select 1 from auth.mfa_factors f where f.user_id = v_actor
      and f.status = 'verified' and f.factor_type = 'totp') then
    raise exception 'OWNER_MFA_REQUIRED';
  end if;
  if not exists (select 1 from public.user_roles r where r.user_id = v_actor
      and r.role = 'owner' and r.property_id is null) then
    raise exception 'OWNER_REQUIRED';
  end if;
  if p_action = 'grant' then
    if not exists (select 1 from auth.users u where u.id = p_target
      and u.email_confirmed_at is not null and coalesce(u.is_anonymous,false) = false)
      or not exists (select 1 from auth.mfa_factors f where f.user_id = p_target
        and f.status = 'verified' and f.factor_type = 'totp') then
      raise exception 'ROLE_TARGET_UNVERIFIED';
    end if;
    perform pg_catalog.set_config('urban.operator_ref',trim(p_change_ref),true);
    perform pg_catalog.set_config('urban.change_reason',trim(p_reason),true);
    insert into public.user_roles(user_id,role,property_id) values(p_target,p_role,null)
      on conflict (user_id,role,property_id) do nothing returning id into v_id;
    if v_id is null then raise exception 'ROLE_ALREADY_GRANTED'; end if;
    return v_id;
  end if;
  perform pg_catalog.set_config('urban.operator_ref',trim(p_change_ref),true);
  perform pg_catalog.set_config('urban.change_reason',trim(p_reason),true);
  delete from public.user_roles where user_id = p_target and role = p_role and property_id is null
    returning id into v_id;
  if v_id is null then raise exception 'ROLE_NOT_FOUND'; end if;
  return v_id;
end $$;
revoke all on function public.change_global_role(uuid,public.app_role,text,text,text)
  from public, anon, service_role;
grant execute on function public.change_global_role(uuid,public.app_role,text,text,text)
  to authenticated;

commit;
