# First business owner onboarding

## Phase 8A.6 activation checkpoint (2026-12-25)

No owner activation was performed. The local application binding points at a Lovable Cloud proxy, while the exact independent Frankfurt project and actual Auth identity remain unverified. The operator-reported regular customer account has not been tied to a project reference or UUID. Proposal 002's repository SHA-256 is `5420df1eb83fc7d3b17325f174c6798d5a7a93664ff955d809d7f5737d17b030`; whether that exact proposal is deployed to the intended project is **NOT VERIFIED**. Exact-head CI [run 51669469853](https://github.com/geezlesocial/urban-staycation/actions/runs/51669469853) passed the synthetic caller-bound bootstrap, MFA/AAL2, replay, concurrency, audit and last-owner checks; this is not an actual account check. The account password previously shared in chat must be changed before privileged use. Follow [Phase 8A.6 owner activation](PHASE_8A_6_OWNER_ACTIVATION.md); never grant by email or directly insert a role.

**Status: application path implemented; hosted activation blocked on managed schema approval and independent identity verification.** Public signup always creates a customer. There is no email-based, metadata-based or first-user promotion.

## What the approved flow does

An operator first creates a short-lived authorization row for one verified Auth UUID in the managed control plane. The signed-in candidate then checks their own status and completes the bootstrap from Account → Profile. The database binds the grant to `auth.uid()`, a confirmed non-anonymous identity, verified TOTP and an `aal2` session. A transaction lock prevents two first-owner grants from winning. The role insert, authorization consumption and audit event commit together. The browser signs out all sessions after success; the owner must sign in again with MFA.

## Beginner steps for the intended owner

1. Create a normal account with an email address controlled by the business. Do not use a shared password or ask an operator to receive it.
2. Open the verification email and confirm the address. Sign in again.
3. Go to **Account → Profile → Sign-in security**. Select **Set up authenticator**, scan the QR code privately in an authenticator app, enter the current six-digit code and confirm that the page says MFA is active. Never send the QR code, code, recovery token or sign-in link to anyone.
4. Sign out and sign back in. Complete the authenticator challenge so the session has AAL2. Verify that the signed-in email and business identity are the ones agreed with the operator.
5. Ask the separately verified business operator to approve this exact account. Share the Auth user UUID and an internal change ticket through the operator’s approved secure channel. Do not send a password or MFA code.
6. Once the operator confirms the authorization was recorded, open **Account → Profile** and refresh **Business owner onboarding**. If it says the identity needs MFA, repeat step 4. If no onboarding panel appears, the managed proposal is not active for this project or this identity has not been approved.
7. Select **Complete owner onboarding** only after checking that this is the intended business owner account. The database will recheck identity and authorization. On success, the application ends all sessions and returns to sign-in.
8. Sign in again with MFA. Open `/admin/security` and `/admin/staff`. Verify owner role, one global owner grant, the role audit event and access to expected administration. Test a separate ordinary customer and verify that account has no admin access.
9. Add a second, independently verified owner through the audited **Global role controls** flow as a recovery owner. Verify MFA on that account first. Never remove, suspend or delete the last usable owner.

## Operator steps after separately verifying identity

1. Confirm the business owner identity through a trusted channel separate from the web account. Check the recovery contact and approval ticket. Do not rely on display name, email domain, user metadata or a customer request alone.
2. In the intended Supabase Auth project, locate one active, non-anonymous user. Verify the exact email, `email_confirmed_at`, Auth UUID, identity/provider information and verified TOTP factor. Confirm the owner completed a recent AAL2 sign-in. Do not ask for credentials or an authenticator code.
3. Verify the managed schema contract is installed and independently tested. Query the global owner count. If any owner exists, stop; use that owner’s MFA-protected role controls. Do not use first-owner bootstrap as a replacement procedure.
4. In the approved managed database control plane, insert a single authorization row into `public.owner_bootstrap_authorizations` with the exact verified `target_user_id`, a non-secret internal `approved_by` reference, an 8–120 character change ticket in `operator_ref`, and a short expiry (recommended: 24 hours). The table is writable only by the trusted operator path/service role. Do not include an email, password, MFA code or access token in the ticket or SQL history.
5. Have the candidate run the in-app bootstrap. Do not insert into `public.user_roles` manually. The application RPC accepts no user ID, role, ticket or operator identity from the browser.
6. Verify one global owner row, one matching `role_change_audit` row with actor, approver reference and ticket, and a consumed authorization. Confirm the candidate was globally signed out, then verify a fresh AAL2 sign-in and access to the staff desk.
7. Close or expire any unused authorization. Keep the ticket and audit reference without copying personal information into logs.

## Managed authorization record shape

The following is a review aid for the trusted operator only. It is **not** a client request and must not be run against a production or unrelated project. Apply the schema through the Lovable-managed database workflow and use its approved operator control plane for the record. Replace all placeholders with operator-verified values; do not paste secrets into this file or source control.

```sql
insert into public.owner_bootstrap_authorizations
  (target_user_id, approved_by, operator_ref, expires_at)
values
  ('<verified-auth-user-uuid>', '<non-secret-operator-reference>', '<change-ticket>',
   statement_timestamp() + interval '24 hours');
```

The operator must confirm the intended project identity before authorizing this row. The `approved_by` value identifies the trusted approver in the operator’s own records; it is not an Auth credential. The table grants no access to the target until that same identity makes an authenticated AAL2 RPC call.

## Account recovery and last-owner safety

If the owner loses MFA, verify identity and recovery authority outside the application. Do not promote a replacement through signup or edit `user_roles` directly. Use the approved managed recovery procedure, preserve at least one independently verified global owner, record a ticket, and verify the old session and Realtime authorization are denied after role changes. The database trigger serializes owner grants/removals and rejects removal of the last global owner. Global role changes require AAL2 and are append-only audited.

## Current limitations

- Exact-head CI run [51574792977](https://github.com/geezlesocial/urban-staycation/actions/runs/51574792977) passed on commit `b8d0bae4a1c7aaf9c73cb70bb3668804a4a2c6b0`. It covered the disposable PostgreSQL owner authorization, replay, concurrency and audit checks, plus synthetic browser bootstrap, session sign-out and fresh MFA sign-in. TypeScript, ESLint, all 173 unit tests, production build and native checks also passed. This is isolated CI evidence only.
- `docs/managed-proposals/002_owner_controls.sql` is still a proposal. It has not been applied to the hosted Lovable database or the user’s independent staging project by this implementation.
- Hosted acceptance is pending: managed schema review, regenerated Supabase types, operator authorization, RLS/RPC denial checks and an independently verified synthetic staging identity.
- Role membership changes are checked against current database role rows on privileged calls. The bootstrap success path globally signs out the candidate. Immediate revocation of already-issued access JWTs for another user must be verified against the managed Auth project’s revocation behavior before relying on it as an immediate session kill switch.
- This flow does not configure email delivery, recovery factors or MFA policy in Supabase. Those settings must be reviewed in the intended project.
