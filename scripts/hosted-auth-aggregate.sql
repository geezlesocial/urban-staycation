-- Read-only, PII-free aggregate inventory for the confirmed staging project.
-- Confirm the Supabase SQL Editor project reference before running.
-- This query returns counts only: never user emails, UUIDs, tokens, or factor secrets.

BEGIN;
SET TRANSACTION READ ONLY;

SELECT count(*) AS auth_user_count,
       count(*) FILTER (WHERE email_confirmed_at IS NOT NULL) AS confirmed_email_count,
       count(*) FILTER (WHERE email_confirmed_at IS NULL) AS unconfirmed_email_count
FROM auth.users;

SELECT coalesce(raw_app_meta_data ->> 'provider', 'unknown') AS provider,
       count(*) AS account_count
FROM auth.users
GROUP BY coalesce(raw_app_meta_data ->> 'provider', 'unknown')
ORDER BY provider;

SELECT coalesce(factor_type, 'unknown') AS factor_type,
       coalesce(status, 'unknown') AS factor_status,
       count(*) AS factor_count
FROM auth.mfa_factors
GROUP BY coalesce(factor_type, 'unknown'), coalesce(status, 'unknown')
ORDER BY factor_type, factor_status;

SELECT count(*) AS profile_count,
       count(*) FILTER (WHERE u.id IS NULL) AS profiles_without_auth_user
FROM public.profiles AS p
LEFT JOIN auth.users AS u ON u.id = p.id;

SELECT role::text AS application_role,
       CASE WHEN property_id IS NULL THEN 'global' ELSE 'property_scoped' END AS scope,
       count(*) AS assignment_count,
       count(*) FILTER (WHERE u.id IS NULL) AS assignments_without_auth_user
FROM public.user_roles AS r
LEFT JOIN auth.users AS u ON u.id = r.user_id
GROUP BY role::text, CASE WHEN property_id IS NULL THEN 'global' ELSE 'property_scoped' END
ORDER BY application_role, scope;

COMMIT;
