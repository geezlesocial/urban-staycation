# Isolated Codespace recovery

This procedure operates only on the existing local preview Codespace. It does not create a new Codespace, reset a database, remove a container or volume, pull an image, or connect to hosted Supabase.

## Start and check

### Latest operator-confirmed checkpoint (2026-12-29)

The operator reports that the current Windows Start and read-only Status
commands passed. Both `127.0.0.1:18080` and `127.0.0.1:54321` were owned by the
matching private SSH tunnel; `/`, `/auth`, and the local Auth health endpoint
returned HTTP 200; Vite and all eight original Supabase services were healthy.
The original database and Storage volumes remained present, and aggregate
Auth, identity, MFA, profile, owner-role, audit and Storage counts were
unchanged. The operator later reported a new development customer's screenshot-
supported denial at `/admin/dashboard` and redirection to the profile's
administrator-access explanation. This is a route-only local observation; the
original Synthetic Preview Customer, direct REST/RPC authorization and hosted
access remain unverified. No recovery or database operation was repeated for
this record. It does not independently verify owner AAL2, backup restoration
or hosted authorization.

From the repository root in Windows PowerShell:

```powershell
./scripts/Start-Codespace-Preview.ps1 -Action Start
```

If this repository has more than one Codespace, provide `-Codespace <name>`. The script starts the existing Codespace if it is shut down, waits up to 60 seconds for Docker's daemon, verifies the exact saved image IDs before starting any stopped container, checks the two persistent volumes, and confirms the aggregate Auth/profile/owner/audit/Storage counts in a read-only PostgreSQL transaction. It retries only recognized transient Docker-daemon connection failures during inspection or when starting an existing container. Image mismatches, damaged layers, health failures, and other container errors remain hard stops; no image is pulled and no container or volume is replaced.

The Vite process uses `URBAN_ENV=test` and the local Supabase URL and publishable key. It does not load a service-role key. The SSH forwards are explicitly bound to Windows loopback:

- `127.0.0.1:18080` forwards to Codespace Vite `127.0.0.1:8080`.
- `127.0.0.1:54321` forwards to Codespace API `127.0.0.1:54321`.

The GitHub-side Vite port is private. The script uses one OpenSSH process with `ExitOnForwardFailure=yes` and both explicit loopback forwards. Startup verifies that the same helper-owned SSH process owns listeners on both `127.0.0.1:18080` and `127.0.0.1:54321`, then checks the app homepage, auth route, and local Auth health endpoint. A stale helper tunnel with only one surviving listener is stopped only when its SSH config path, Codespace alias, and expected forwards match either its command line or the launcher's non-secret PID/start-time ownership marker. A Windows TCP-table row reported as blank or `Closed` is only a listener candidate; fresh HTTP 200 checks are still required. Occupied ports and unmarked/unrelated processes are left untouched. The script uses OpenSSH loopback forwarding instead of `gh codespace ports forward`; the installed GitHub CLI is v2.85 and GitHub's advisory says versions before v2.98 bind that command to all local interfaces.

Read-only status:

```powershell
./scripts/Start-Codespace-Preview.ps1 -Action Status
```

Status verifies the helper-owned SSH process, both Windows loopback listeners, and local HTTP 200 responses without starting or stopping processes.

Graceful stop:

```powershell
./scripts/Start-Codespace-Preview.ps1 -Action Stop
```

The Windows workflow runs `scripts/test-codespace-preview.ps1` to check launcher syntax, dual-listener ownership, wildcard/listener conflicts, stale helper-tunnel identification, atomic SSH forwarding options, and bounded Docker retry guards. The Linux workflow syntax-checks the remote Bash helper.

Stop sends a normal termination signal to the script-owned Vite process, closes only the matching SSH tunnel, then stops the existing Codespace. It does not remove containers, images or volumes.

## Failure behavior and backup

If a saved image ID differs, a container is missing, a container fails to start, or a health check fails, the script stops. It never pulls an image, recreates a container, prunes Docker, resets PostgreSQL, or deletes a volume.

Remote exit 32 remains a fail-closed container/image identity or inspection error. Docker daemon readiness has its own bounded wait and exit 30; transient inspect/start errors receive only the bounded retry window. A real image-ID mismatch is never retried or accepted.

On 2026-12-29, a read-only custom-format PostgreSQL dump and cold archives of both original named volumes were captured on the operator-mounted VeraCrypt R: volume. The PostgreSQL archive passed `pg_restore --list`; both volume archives passed `tar -tzf`. The pre/post Auth, profile, owner, audit and Storage aggregate counts matched, and the original containers restarted with their recorded image IDs. Exact sizes, SHA-256 values, timestamps and container/image IDs are in the private recovery manifest on R:, outside this repository. No restore was performed.

The backup directory is restricted to the current Windows user and SYSTEM. Keep R: mounted and preserve its contents. The operator reports that all four verified backup artifacts were copied to the approved encrypted S: destination and matched the R: source file sizes and SHA-256 values. S: was safely dismounted; the updated VeraCrypt container was uploaded privately to Google Drive without replacing the prior container, then downloaded independently with a matching container SHA-256. A private evidence record and its checksum are retained on encrypted R:. This proves the reported independent encrypted-copy integrity only; no disposable restore rehearsal has passed, so database recovery is not accepted. Never write recovery data or credentials to this repository or the Codespace workspace.

The Vite homepage, `/auth`, and local Auth health endpoint returned HTTP 200 during this recovery. Browser sign-in and MFA remain operator-interactive checks after restart. Existing synthetic owner, profile, role, MFA and audit rows were not changed. The exposed local privileged Supabase key remains a separate open security issue and is not used by this launcher.
