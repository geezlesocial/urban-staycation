# Phase 8A.6 secure owner activation

**Decision: owner activation NOT RUN; no owner privilege was granted.** The local web application points to a Lovable Cloud proxy, not the now operator-confirmed Frankfurt project. The Frankfurt Auth inventory is unavailable and dashboard/SQL screenshots have conflicting user counts. The intended account cannot be tied to a verified environment or Auth UUID from this workspace.

## Current evidence

| Requirement | Result |
| --- | --- |
| Public signup does not grant privileged roles | **PASS** in application design and disposable tests; signups create customers |
| Owner bootstrap architecture | **PASS** in exact-head disposable CI: caller-bound authorization, email/MFA/AAL2 checks, replay prevention, audit, concurrency and last-owner checks |
| Proposal 002 checksum | **Verified in repository:** `5420df1eb83fc7d3b17325f174c6798d5a7a93664ff955d809d7f5737d17b030` |
| Proposal 002 present in Frankfurt | **NOT VERIFIED**; the dashboard-reported `role_change_audit` table alone does not prove the proposal is fully applied |
| Intended email's verified Auth identity and exact UUID | **NOT VERIFIED** |
| Verified TOTP factor and fresh AAL2 for intended owner | **NOT VERIFIED** |
| Environment-specific operator authorization | **NOT CREATED** |
| Real owner grant or role audit | **NOT RUN** |
| Session revocation in hosted Auth/Realtime | **NOT RUN** |

The dashboard screenshot showing TOTP authentication enabled establishes a project-level factor setting only; it does not prove the intended account enrolled or completed a fresh AAL2 sign-in. The earlier password shared in chat must be rotated before any privileged use. No password or MFA value is reproduced here.

## Required activation path

After the project and managed schema are verified, use the documented [first-owner onboarding procedure](OWNER_ONBOARDING.md): confirm the business identity through a separate trusted channel, locate the exact active non-anonymous Auth UUID in the approved project, verify confirmed email and TOTP, require fresh AAL2, and create a short-lived caller-bound authorization through the trusted operator path. The database must atomically grant the role, consume authorization and record the audit event. Then verify the new owner using a fresh MFA sign-in and confirm a separate ordinary customer still has no admin access.

Do not insert directly into `user_roles`, grant by email, use customer-controlled metadata, or promote the first registered customer. Keep actual owner activation blocked until the intended staging project, proposal 002 state and exact identity are confirmed and the operator explicitly authorizes that environment-specific bootstrap.
