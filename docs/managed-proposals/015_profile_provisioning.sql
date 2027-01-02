-- Review proposal for Lovable-managed schema workflow.
-- Not a migration and not approved for hosted execution.
-- Provision exactly one minimal public profile for each newly inserted Auth user.
-- Existing profile rows, identities, role assignments, and customer records are untouched.
begin;

do $preflight$
declare
  v_profile_id smallint;
  v_auth_id smallint;
  v_profile_owner oid;
  v_function_owner oid;
  v_profile_force_rls boolean;
  v_function_owner_is_privileged boolean;
  v_function_owner_can_insert boolean;
  v_bad_trigger_count integer;
begin
  if to_regclass('auth.users') is null or to_regclass('public.profiles') is null then
    raise exception 'PROFILE_PROVISIONING_PREREQUISITE_MISSING: auth.users or public.profiles';
  end if;

  select a.attnum
  into v_profile_id
  from pg_catalog.pg_attribute a
  where a.attrelid = 'public.profiles'::regclass
    and a.attname = 'id'
    and a.atttypid = 'pg_catalog.uuid'::regtype
    and a.attnotnull
    and not a.attisdropped;

  select a.attnum
  into v_auth_id
  from pg_catalog.pg_attribute a
  where a.attrelid = 'auth.users'::regclass
    and a.attname = 'id'
    and a.atttypid = 'pg_catalog.uuid'::regtype
    and a.attnotnull
    and not a.attisdropped;

  if v_profile_id is null or v_auth_id is null then
    raise exception 'PROFILE_PROVISIONING_PREREQUISITE_MISSING: UUID identity columns';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_constraint c
    where c.conrelid = 'public.profiles'::regclass
      and c.contype = 'p'
      and c.conkey = array[v_profile_id]::smallint[]
  ) then
    raise exception 'PROFILE_PROVISIONING_PREREQUISITE_MISSING: profiles.id primary key';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_constraint c
    where c.conrelid = 'public.profiles'::regclass
      and c.confrelid = 'auth.users'::regclass
      and c.contype = 'f'
      and c.conkey = array[v_profile_id]::smallint[]
      and c.confkey = array[v_auth_id]::smallint[]
  ) then
    raise exception 'PROFILE_PROVISIONING_PREREQUISITE_MISSING: profiles.id Auth foreign key';
  end if;

  select c.relowner, c.relforcerowsecurity
  into v_profile_owner, v_profile_force_rls
  from pg_catalog.pg_class c
  where c.oid = 'public.profiles'::regclass
    and c.relkind in ('r', 'p')
    and c.relrowsecurity;

  if v_profile_owner is null then
    raise exception 'PROFILE_PROVISIONING_PREREQUISITE_MISSING: profiles RLS must remain enabled';
  end if;

  -- CREATE OR REPLACE preserves an existing function's owner. Check the role
  -- that will execute this SECURITY DEFINER body, not just the migration
  -- session, which may be a superuser replacing a less-privileged function.
  select p.proowner
  into v_function_owner
  from pg_catalog.pg_proc p
  where p.oid = to_regprocedure('public.handle_new_user()');

  if v_function_owner is null then
    select r.oid
    into v_function_owner
    from pg_catalog.pg_roles r
    where r.rolname = current_user;
  end if;

  select
    r.rolsuper or r.rolbypassrls or (r.oid = v_profile_owner and not v_profile_force_rls),
    has_table_privilege(r.oid, 'public.profiles', 'INSERT')
  into v_function_owner_is_privileged, v_function_owner_can_insert
  from pg_catalog.pg_roles r
  where r.oid = v_function_owner;

  if not coalesce(v_function_owner_is_privileged, false)
     or not coalesce(v_function_owner_can_insert, false) then
    raise exception 'PROFILE_PROVISIONING_PREREQUISITE_MISSING: trusted trigger function owner cannot insert';
  end if;

  -- Permit only the reviewed legacy mapping, or no custom Auth trigger.
  -- Provider-internal triggers are excluded. Any other custom Auth trigger or
  -- reuse of the legacy trigger function on another relation requires review.
  select count(*)
  into v_bad_trigger_count
  from pg_catalog.pg_trigger t
  where not t.tgisinternal
    and (
      (
        t.tgrelid = 'auth.users'::regclass
        and not (
          t.tgname = 'on_auth_user_created'
          and t.tgfoid = to_regprocedure('public.handle_new_user()')
          and t.tgtype = 5
          and t.tgenabled in ('O', 'A')
        )
      )
      or (
        t.tgfoid = to_regprocedure('public.handle_new_user()')
        and not (t.tgrelid = 'auth.users'::regclass and t.tgname = 'on_auth_user_created')
      )
    );

  if v_bad_trigger_count <> 0 then
    raise exception 'PROFILE_PROVISIONING_DRIFT: unexpected custom Auth trigger mapping count=%',
      v_bad_trigger_count;
  end if;

  -- CREATE OR REPLACE preserves an existing function ACL. Refuse unexpected
  -- direct role grants instead of silently leaving application execution open.
  if to_regprocedure('public.handle_new_user()') is not null and exists (
    select 1
    from pg_catalog.pg_proc p
    cross join lateral pg_catalog.aclexplode(
      coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))
    ) a
    where p.oid = to_regprocedure('public.handle_new_user()')
      and a.grantee not in (0, p.proowner)
      and a.grantee not in (
        select r.oid from pg_catalog.pg_roles r
        where r.rolname in ('anon', 'authenticated')
      )
  ) then
    raise exception 'PROFILE_PROVISIONING_DRIFT: unexpected direct function ACL; review before replacement';
  end if;
end
$preflight$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $profile_provision$
declare
  v_display_name text;
begin
  v_display_name := coalesce(
    nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'name'), '')
  );

  if v_display_name is not null then
    v_display_name := pg_catalog.left(v_display_name, 100);
  end if;

  -- Auth UUID is the stable identity key. No role, phone, consent, email,
  -- provider secret, or user-supplied authorization data is copied.
  insert into public.profiles (id, display_name)
  values (new.id, v_display_name)
  on conflict (id) do nothing;

  return new;
end
$profile_provision$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

do $acl_check$
begin
  if exists (
    select 1
    from pg_catalog.pg_proc p
    cross join lateral pg_catalog.aclexplode(
      coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))
    ) a
    where p.oid = 'public.handle_new_user()'::regprocedure
      and a.grantee not in (0, p.proowner)
  ) then
    raise exception 'PROFILE_PROVISIONING_ACL_REJECTED: unexpected direct grantee remains';
  end if;

  if has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.handle_new_user()', 'EXECUTE') then
    raise exception 'PROFILE_PROVISIONING_ACL_REJECTED: application role can execute trigger function';
  end if;
end
$acl_check$;

do $install_trigger$
begin
  if not exists (
    select 1
    from pg_catalog.pg_trigger t
    where t.tgrelid = 'auth.users'::regclass
      and t.tgname = 'on_auth_user_created'
      and not t.tgisinternal
      and t.tgfoid = 'public.handle_new_user()'::regprocedure
      and t.tgtype = 5
      and t.tgenabled in ('O', 'A')
  ) then
    execute 'create trigger on_auth_user_created after insert on auth.users '
      'for each row execute function public.handle_new_user()';
  end if;
end
$install_trigger$;

commit;
