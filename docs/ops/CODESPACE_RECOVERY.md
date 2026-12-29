# Isolated Codespace recovery

This procedure operates only on the existing local preview Codespace. It does not create a new Codespace, reset a database, remove a container or volume, pull an image, or connect to hosted Supabase.

## Start and check

From the repository root in Windows PowerShell:

```powershell
./scripts/Start-Codespace-Preview.ps1 -Action Start
```

If this repository has more than one Codespace, provide `-Codespace <name>`. The script starts the existing Codespace if it is shut down, verifies the exact saved image IDs before starting any stopped container, checks the two persistent volumes, and confirms the aggregate Auth/profile/owner/audit/Storage counts in a read-only PostgreSQL transaction.

The Vite process uses `URBAN_ENV=test` and the local Supabase URL and publishable key. It does not load a service-role key. The SSH forwards are explicitly bound to Windows loopback:

- `127.0.0.1:18080` �w^~)�v Codespace Vite `127.0.0.1:8080`
- `127.0.0.1:54321` �w^~)�v Codespace API `127.0.0.1:54321`

The GitHub-side Vite port is private. The script uses OpenSSH loopback forwarding instead of `gh codespace ports forward`; the installed GitHub CLI is v2.85 and GitHub's advisory says versions before v2.98 bind that command to all local interfaces.

Read-only status:

```powershell
./scripts/Start-Codespace-Preview.ps1 -Action Status
```

Graceful stop:

```powershell
./scripts/Start-Codespace-Preview.ps1 -Action Stop
```

Stop sends a normal termination signal to the script-owned Vite process, closes only the matching SSH tunnel, then stops the existing Codespace. It does not remove containers, images or volumes.

## Failure behavior and backup

If a saved image ID differs, a container is missing, a container fails to start, or a health check fails, the script stops. It never pulls an image, recreates a container, prunes Docker, resets PostgreSQL, or deletes a volume.

On 2026-12-29, a read-only custom-format PostgreSQL dump and cold archives of both original named volumes were captured on the operator-mounted VeraCrypt R: volume. The PostgreSQL archive passed `pg_restore --list`; both volume archives passed `tar -tzf`. The pre/post Auth, profile, owner, audit and Storage aggregate counts matched, and the original containers restarted with their recorded image IDs. Exact sizes, SHA-256 values, timestamps and container/image IDs are in the private recovery manifest on R:, outside this repository. No restore was performed.

The backup directory is restricted to the current Windows user and SYSTEM. Keep R: mounted and preserve its contents. The backup has not been independently copied as part of this Codespace recovery. Before any future container replacement, verify the private manifest and make a second encrypted copy using an approved destination. Never write recovery data or credentials to this repository or the Codespace workspace.

The Vite homepage, `/auth`, and local Auth health endpoint returned HTTP 200 during this recovery. Browser sign-in and MFA remain operator-interactive checks after restart. Existing synthetic owner, profile, role, MFA and audit rows were not changed. The exposed local privileged Supabase key remains a separate open security issue and is not used by this launcher.
