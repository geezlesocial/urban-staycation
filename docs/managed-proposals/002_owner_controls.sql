-- PROPOSAL ONLY. Apply through the Lovable-managed schema workflow after review.
-- Operator must verify the intended account and an aal2 sign-in independently.
begin;

do $$
begin
  if not exists (select 1 from information_schema.columns
    where table_schema = 'auth' and table_name = 'users' and column_name = 'email_confirmed_at')
    or not exists (select 1 from information_schema.columns
      where table_schema = 'auth' and table_name = 'mfa_factors' and column_name = 'status')
    then raise exception 'AUTH_SCHEMA_CHANGED';
  end if;
end $$;

create table public.role_change_audit (
  id bigint generated always as identity primary key,
  changed_at timestamptz not null default clock_timestamp(),
  actor_id uuid,
  operator_ref text,
  target_id uuid not null,
  action text not null check (action in ('INSERT','UPDATE','DELETE')),
  old_role public.app_role,
  new_role public.app_role,
  old_property_id uuid,
  new_property_id uuid
);
alter table public.role_change_audit enable row level security;
revoke all on public.role_change_audit from public, anon, authenticated;
grant select on public.role_change_audit to authenticated, service_role;
create policy "Owners inspect role history" on public.role_change_audit
  for select to authenticated using (public.access_global_manager());

create or replace function public.guard_role_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_target uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  v_ref text := nullif(current_setting('urban.operator_ref', true), '');
  v_removing_owner boolean := false;
begin
  -- Serializes last-owner checks and concurrent owner grants.
  perform pg_catalog.pg_advisory_xact_lock(408255, 1);
  if tg_op = 'DELETE' then
    v_removing_owner := old.role = 'owner' and old.property_id is null;
  elsif tg_op = 'UPDATE' then
    v_removing_owner := old.role = 'owner' and old.property_id is null
      and (new.role <> 'owner' or new.property_id is not null or new.user_id <> old.user_id);
  end if;
  if v_removing_owner then
    if not exists (select 1 from public.user_roles r
      where r.role = 'owner' and r.property_id is null and r.id <> old.id) then
      raise exception 'LAST_OWNER';
    end if;
  end if;
  if tg_op in ('INSERT','UPDATE') then
    if new.role = 'owner' then
    if new.property_id is not null then raise exception 'OWNER_MUST_BE_GLOBAL'; end if;
    if not exists (select 1 from auth.users u
      where u.id = new.user_id and u.email_confirmed_at is not null
        and coalesce(u.is_anonymous, false) = false)
      or not exists (select 1 from auth.mfa_factors f
        where f.user_id = new.user_id and f.status = 'verified'
          and f.factor_type = 'totp') then
      raise exception 'OWNER_IDENTITY_UNVERIFIED';
    end if;
    end if;
  end if;
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.created_at <> old.created_at then
      raise exception 'ROLE_IDENTITY_IMMUTABLE';
    end if;
  end if;
  insert into public.role_change_audit(actor_id,operator_ref,target_id,action,
    old_role,new_role,old_property_id,new_property_id)
  values (auth.uid(),v_ref,v_target,tg_op,
    case when tg_op = 'INSERT' then null else old.role end,
    case when tg_op = 'DELETE' then null else new.role end,
    case when tg_op = 'INSERT' then null else old.property_id end,
    case when tg_op = 'DELETE' then null else new.property_id end);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger guard_role_change before insert or update or delete on public.user_roles
  for each row execute function public.guard_role_change();

create or replace function public.bootstrap_first_owner(p_user uuid, p_operator_ref text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_user is null or length(trim(coalesce(p_operator_ref,''))) < 8 then
    raise exception 'OPERATOR_REFERENCE_REQUIRED';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(408255, 1);
  if exists (select 1 from public.user_roles where role = 'owner' and property_id is null) then
    raise exception 'OWNER_EXISTS';
  end if;
  perform pg_catalog.set_config('urban.operator_ref', p_operator_ref, true);
  insert into public.user_roles(user_id,role,property_id)
    values (p_user,'owner',null) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.bootstrap_first_owner(uuid,text) from public, anon, authenticated;
grant execute on function public.bootstrap_first_owner(uuid,text) to service_role;
commit;
