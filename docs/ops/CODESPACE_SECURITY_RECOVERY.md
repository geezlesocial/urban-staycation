# Codespace credential and recovery acceptance

This record covers only the isolated local preview Codespace. It does not authorize hosted changes or changes to the original preview database.

## Credential containment

- Sanitized `gh auth status` succeeded and reports the Codespaces scope. This verifies the current CLI session only; it does not prove that previously exposed credentials were revoked.
- The operator reports that December 29 Security Log screenshots corroborate `oauth_authorization.destroy` and three recent `personal_access_token.destroy` events, displayed approximately seven hours before the review. Exact timestamps were not visible. This is corroborated evidence of authorization/token deletion, not independent proof that both originally exposed credentials are unusable. Do not share token hashes or credential values. GitHub documents that revoking an app authorization revokes its associated tokens and that expired or revoked tokens cannot authenticate ([token revocation](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/token-expiration-and-revocation), [security log events](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/security-log-events)).
- The isolated Supabase CLI reports version 3.7.0. A sanitized classification of `SERVICE_ROLE_KEY` reports the legacy JWT format. No key value was printed or changed.
- The Codespace startup launcher passes only the local publishable key to Vite; it does not load the service-role key.
- The synthetic owner's password and TOTP factor were rotated in the already-authorized earlier operation. Preserve that rotation. Do not repeat it. Fresh interactive MFA/AAL2 acceptance remains an operator check.

## Privileged API key rotation decision

No supported, non-destructive one-step rotation procedure has been established for this existing Supabase CLI-managed stack. Supabase's current self-hosted key rotation instructions use the self-hosted Compose utilities and recreate that Compose service set. They are not a procedure for this CLI-managed project, so do not run them against the existing stack ([self-hosted key guidance](https://supabase.com/docs/guides/self-hosting/self-hosted-auth-keys)).

The classified credential is a legacy HS256 service-role JWT. Rotating its shared signing secret would require coordinated verifier configuration across Auth, PostgREST, Realtime, Storage and the gateway. A partial change could break sessions and service authorization. Do not edit generated keys, `supabase/config.toml`, container environments, or JWT secrets until a CLI-supported procedure is confirmed and separately approved.

Recommended controlled path:

1. Keep the existing stack and both named volumes unchanged. Keep API access private and the browser bound to the publishable key.
2. The operator reports the independent encrypted copy is complete; its private manifest is on R:. Do not repeat the copy or upload.
3. Review a side-by-side local migration using a new project ID and newly generated credentials. Reuse only already-present image versions; never point the new stack at either original volume.
4. Request separate approval before creating disposable restoration infrastructure. After approval, restore into newly named disposable volumes and verify schema, the two synthetic identities, owner assignment, audit history and MFA record. Test fresh MFA/AAL2 separately.
5. Only after separate approval, switch the local preview binding and test that the old key is rejected at the replacement endpoint. Preserve the original volumes as rollback evidence.

This path is preparation only. No replacement environment or volume was created, no key was rotated, and no credential rejection test can pass until an approved replacement exists.

## Backup and restoration

The logical PostgreSQL dump, both volume archives, and private manifest on R: have recorded size and SHA-256 checks. The operator reports that all four recovery artifacts were copied to encrypted S: and matched, the updated VeraCrypt container was uploaded and downloaded independently, and the container checksum matched. The private evidence record on R: holds the artifact-level details. Do not repeat the copy/upload. These checks prove copy integrity, not successful restoration.

The Codespace has about 8.82 GB free in `/workspaces`. Docker reports eight active Supabase images (5.721 GB), eight containers (about 2.8 MB) and two active volumes (about 80 MB). PostgreSQL data occupied about 77 MB. These readings support a no-image-download disposable rehearsal, but do not authorize creating containers or volumes. A measured additional-storage check must be repeated immediately before that separately approved rehearsal.

The backup has not been restored. A rehearsal must use newly named volumes and preserve the original volumes untouched. Acceptance must compare the schema and data counts, exact Auth identity mappings, MFA record presence, owner-role record, audit history, RLS, grants, Storage metadata and a fresh functional MFA/AAL2 flow. A restored MFA row alone is not proof that its secret is usable.

## Remaining operator acceptance

- Complete fresh owner sign-in and MFA/AAL2, plus ordinary-user denial in the browser, using the operator-assisted sequence one action at a time. Do not provide credentials or tokens in chat.
- A disposable restoration rehearsal needs separate approval before any new containers or volumes are created.
- Run the reusable `Start`, `Status`, and `Stop` lifecycle commands. Do not stop the currently available Codespace just to test graceful shutdown.
- The present local app and Auth endpoints return HTTP 200, and the remote preview health check passes. One current SSH process owns both local forward ports, but Windows does not expose its command line; the revised launcher therefore will not adopt or terminate it without a recorded helper ownership marker or an exact visible command line.

Keep `STAFF_POLICY_VERIFIED` and `MANAGED_VENDOR_APPLICATION_RPC_READY` unset. Keep S3, payments, payouts, refunds and external email delivery disabled.
