-- PROPOSAL ONLY. This adds a property-scoped, read-only team directory for
-- the administrator assignment form. It does not apply to hosted projects.
-- Requires proposal 025 and the existing Auth/profile/role schema.
begin;

do $$
begin
  if to_regclass('public.unit_operational_tasks') is null
     or to_regclass('public.units') is null
     or to_regclass('public.user_roles') is null
     or to_regclass('public.profiles') is null
     or to_regprocedure('public.list_unit_operation_assignees(uuid)') is not null then
    raise exception 'UNIT_OPERATION_ASSIGNEE_DIRECTORY_BASELINE_CHANGED';
  end if;
end $$;

create function public.list_unit_operation_assignees(p_property uuid)
returns table(property_id uuid,user_id uuid,display_name text,role text)
language plpgsql stable security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid();
begin
  if v_actor is null or p_property is null
     or not exists(select 1 from auth.users u where u.id=v_actor
       and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
       and (u.banned_until is null or u.banned_until<=pg_catalog.statement_timestamp()))
     or (auth.jwt()->>'aal') is distinct from 'aal2'
     or not exists(select 1 from auth.mfa_factors f where f.user_id=v_actor
       and f.factor_type='totp' and f.status='verified') then
    raise exception 'UNIT_OPERATION_ASSIGNEE_DIRECTORY_MFA_ACTIVE_IDENTITY_REQUIRED';
  end if;
  if not exists(select 1 from public.properties p where p.id=p_property)
     or not exists(select 1 from public.user_roles r where r.user_id=v_actor and (
       (r.property_id is null and r.role in ('owner','admin'))
       or (r.property_id=p_property and r.role in ('owner','admin','staff'))
     )) then
    raise exception 'UNIT_OPERATION_ASSIGNEE_DIRECTORY_FORBIDDEN';
  end if;

  return query
    with candidates as (
      select u.id as candidate_id,
        coalesce(nullif(pg_catalog.btrim(p.display_name),''),'Property team member') as candidate_name,
        r.role::text as candidate_role,
        pg_catalog.row_number() over(
          partition by u.id
          order by case
            when r.property_id=p_property and r.role='admin' then 1
            when r.property_id=p_property and r.role='staff' then 2
            when r.property_id=p_property and r.role='housekeeping' then 3
            when r.role='owner' then 4
            else 5
          end,r.role::text
        ) as candidate_rank
      from public.user_roles r
      join auth.users u on u.id=r.user_id
      left join public.profiles p on p.id=u.id
      where ((r.property_id=p_property and r.role in ('admin','staff','housekeeping'))
          or (r.property_id is null and r.role in ('owner','admin')))
        and u.email_confirmed_at is not null
        and not coalesce(u.is_anonymous,false)
        and (u.banned_until is null or u.banned_until<=pg_catalog.statement_timestamp())
    )
    select p_property,c.candidate_id,c.candidate_name,c.candidate_role
    from candidates c where c.candidate_rank=1
    order by c.candidate_name,c.candidate_id;
end $$;

revoke all on function public.list_unit_operation_assignees(uuid)
  from public,anon,service_role;
grant execute on function public.list_unit_operation_assignees(uuid) to authenticated;

commit;
