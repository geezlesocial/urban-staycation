# Codespace credential and recovery acceptance

This record covers only the isolated local preview Codespace. It does not authorize hosted changes or changes to the original preview database.

## Credential containment

- Sanitized `gh auth status` succeeded and reports the Codespaces scope. This verifies the current CLI session only; it does not prove that previously exposed credentials were revoked.
- The operator reports that December 29 Security Log screenshots corroborate `oauth_authorization.destroy` and three recent `personal_access_token.destroy` events, displayed approximately seven hours before the review. Exact timestamps were not visible. This is corroborated evidence of authorization/token deletion, not independent proof that both originally exposed credentials are unusable. Do not share token hashes or credential values. GitHub documents that revoking an app authorization revokes its associated tokens and that expired or revoked tokens cannot authenticate ([token revocation](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/token-expiration-and-revocation), [security log events](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/security-log-events)).
- The isolated Supabase CLI reports version 3.7.0. A sanitized classification of `SERVICE_ROLE_KEY` reports the legacy JWT format. No key value was printed or changed.
- The Codespace startup launcher passes only the local publishable key to Vite; it does not load the service-role key.
- Repository inspection found `.env.example` and `.env.local.example`, but no tracked `.env.local`. `Start-Dev.ps1` refuses privileged Supabase keys in `.env.local`; its optional CMS credential path uses hidden input, Windows user-scoped DPAPI, and a current-user/SYSTEM ACL under LOCALAPPDATA. This describes the supported local storage mechanism only. No credential was read, replaced, loaded, or tested for rejection in this reconciliation.
- The synthetic owner's password and TOTP factor were rotated in the already-authorized earlier operation. Preserve that rotation. The operator reports fresh password/TOTP authentication and administrator dashboard access after MFA, including a hard refresh. Do not repeat the rotation. This remains isolated local operator evidence, not hosted-owner acceptance.

## Privileged API key rotation decision

The operator reports that the exposed value was the legacy local `service_role`
JWT. Supabase documents that a local CLI stack mints keys unrelated to hosted
project keys and that `supabase start`/`supabase status` can print local API
keys ([local API key guidance](https://supabase.com/docs/guides/getting-started/api-keys)).
This means the reported local key is not, by itself, a credential for either
hosted project. It still grants elevated access to the local API while that
stack accepts it and is reachable.

The current Supabase API-key documentation distinguishes new publishable/secret
keys from legacy `anon`/`service_role` keys: adding new keys does not itself
disable the legacy keys. The documented Settings → API Keys retirement flow is
for a managed project, while the self-hosted key scripts are for the
self-hosted Compose deployment. We have not found an official, supported
same-instance legacy-key retirement procedure for this existing CLI-managed
stack at CLI 3.7.0. Do not treat generating or using a new local key as proof
that the exposed old key is invalidated. Do not run the Compose procedures,
edit generated key files, change `JWT_SECRET`, or recreate services on the
existing volumes without separately reviewed CLI-specific guidance and
approval ([key migration](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys),
[self-hosted key guidance](https://supabase.com/docs/guides/self-hosting/self-hosted-auth-keys)).

The classified credential is a legacy HS256 service-role JWT. Changing its
shared signing secret would require coordinated verifier configuration across
Auth, PostgREST, Realtime, Storage and the gateway. A partial change could
break sessions and service authorization. The standard self-hosted rotation
instructions do not describe this CLI-managed stack, and no version-matched
procedure has been tested without touching its existing environment.

Any future provider-supported rotation review must enumerate every local
consumer before changing a key: PostgREST, Auth, Realtime, Storage, Kong/API
gateway, edge functions if present, server-only jobs and the Vite/browser
environment (which must never receive the privileged key). Expected impact
includes invalidating previously signed service JWTs and potentially interrupting
local API/auth/storage operations until all components use the same replacement
signing configuration. A safe rollback plan must restore coordinated service
availability using a newly issued secret, never restore the exposed secret as
the steady-state credential. The original database/storage volumes must remain
unchanged. Keep any replacement in Windows user-scoped DPAPI storage only when
the supported flow and project identity are verified; do not put credentials
in `.env.local`, process arguments, logs or the repository. Verification must
use a protected request proving the old credential is rejected by the original
API and a least-privilege request proving the replacement works. No such
version-matched procedure or test is currently accepted.

For GitHub containment, retain only sanitized Security Log event names, UTC
times and application/token category. Do not retain token values, token hashes,
authorization codes, secret-bearing command output or account recovery codes.
The currently authenticated `gh auth status` cannot test deleted credentials;
without safe credential-to-event correlation, the old-token rejection result
remains unverified.

Recommended controlled path:

1. Keep the existing stack and both named volumes unchanged. Keep API access
   private; the Codespace Vite launcher uses only the local publishable key
   and does not load the privileged key. This containment does not prove that
   the old token is rejected by the running local stack.
2. The operator reports the independent encrypted copy is complete; its
   private manifest is on R:. Do not repeat the copy or upload.
3. Before any replacement, compare the source database and Auth/REST versions
   with an isolated target and measure disk headroom. The available Codespace
   images previously recorded in this repository do not exactly match the
   hosted Staging service versions, so do not assume they are compatible or
   pull replacements without approval.
4. Request separate approval before creating a new isolated target. Use new
   project identity, ports, containers, and volumes. Never point it at either
   original volume. A new target's endpoint rejecting the old JWT would prove
   only that it is not valid for that target; it would not prove invalidation
   against the original stack.
5. Preserve the original volumes as evidence. Do not claim full credential
   invalidation until an officially supported retirement mechanism is
   established and the old credential is rejected at its original API, or
   until the old API is safely and permanently decommissioned under a separate
   approved plan. Any decommissioning that risks the original data requires
   another explicit approval.

This path is preparation only. No replacement environment or volume was created, no key was rotated, and no credential rejection test can pass until an approved replacement exists.

## Backup and restoration

The operator reports the Codespace logical PostgreSQL dump, both volume archives, and private manifest on R: have recorded size and SHA-256 checks. The operator also reports all four Codespace backup artifacts were copied to encrypted S: and matched, and the updated VeraCrypt container was uploaded and downloaded independently with SHA-256 `0753C8B6A017D09A3BEAC62BD63A59D2B696985C8CCAAF65F263F42C89FDE05B`. Separately, the canonical Staging archive reported in the P0 checkpoint is `urban-staycation-staging-exit-verified-20261226T131743Z.dump`, SHA-256 `E452D2A46171B883795A707E7E136074E33F2490C6249DD64F1BC2784483916A`. These artifact sets must not be conflated. The private manifest is on R:; do not repeat the copy/upload or inspect encrypted artifacts without separate authorization. Checksums establish reported copy integrity, not successful restoration.

The Codespace has about 8.82 GB free in `/workspaces`. Docker reports eight active Supabase images (5.721 GB), eight containers (about 2.8 MB) and two active volumes (about 80 MB). PostgreSQL data occupied about 77 MB. These readings support a no-image-download disposable rehearsal, but do not authorize creating containers or volumes. A measured additional-storage check must be repeated immediately before that separately approved rehearsal.

The Codespace backup has not been restored. A rehearsal must use newly named
volumes and preserve the original volumes untouched. Its archive set is distinct
from the operator-reported Staging logical database archive; do not infer the
source project from matching aggregate counts. Acceptance must compare schema
and data counts, exact Auth identity mappings, MFA record presence, owner-role
record, audit history, RLS, grants, Storage metadata and a fresh functional
MFA/AAL2 flow. A restored MFA row alone is not proof that its secret is usable.

## Remaining operator acceptance

- The operator reports screenshot-supported denial when a newly registered development customer directly opened `http://127.0.0.1:18080/admin/dashboard`; the app redirected to the profile administrator-access explanation and stated that no global administrator role was assigned. The original Synthetic Preview Customer was not tested. Direct REST/RPC and server-side AAL2 acceptance remain open. Fresh synthetic-owner MFA/dashboard acceptance is already operator-reported and must not be repeated.
- A disposable restoration rehearsal needs separate approval before any new containers or volumes are created.
- Run the reusable `Start`, `Status`, and `Stop` lifecycle commands. Do not stop the currently available Codespace just to test graceful shutdown.
- The present local app and Auth endpoints return HTTP 200, and the remote preview health check passes. One current SSH process owns both local forward ports, but Windows does not expose its command line; the revised launcher therefore will not adopt or terminate it without a recorded helper ownership marker or an exact visible command line.

Keep `STAFF_POLICY_VERIFIED` and `MANAGED_VENDOR_APPLICATION_RPC_READY` unset. Keep S3, payments, payouts, refunds and external email delivery disabled.
