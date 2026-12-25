# Local development recovery

## Incident

On 2026-12-25, the local development app returned the TanStack Start error page at `/admin/settings`. The captured Vite log reported HTTP 500 while resolving `@tanstack/react-start/ssr-rpc` from `src/lib/messages.functions.ts`. That specifier is emitted by TanStack Start's server-function transform; it is not an application import to replace. The source uses `createServerFn`, so the server-function and authorization design must remain intact.

The workspace dependency tree was incomplete. The lockfile pins Vite 8.1.7 and TanStack React Start 1.168.61, but the local install was missing packages required by Tailwind and TanStack Start, including `@tanstack/start-client-core` and `@tanstack/start-server-core`. The installed package state, rather than a source-level RPC import, caused Vite's SSR transform to fail. The committed package manifests and `bun.lock` are the version baseline.

The same console capture also contains `TypeError: Cannot read properties of undefined (reading 'method')` in TanStack's `handleServerAction`, immediately after an SSR program reload and HMR updates to admin server-function modules. That is a separate symptom. It cannot yet be attributed to application code or a stale HMR request; a clean restart and route/server-function smoke test after dependency restoration are required before changing any server-function code.

The project is on drive E:, which is FAT32. Bun's default isolated linker attempted to create directory symlinks and returned `EISDIR`. `--backend=copyfile` alone did not change the isolated linker, so it did not resolve that filesystem limitation. A root-only hoisted install with the copyfile backend is being used for the web workspace; the Expo workspace remains covered by NTFS/CI installation and export checks.

Port 8080 was already occupied in the supplied log. The launcher leaves the process using that port alone; use 8081 explicitly.

## Recovery procedure

Use Windows PowerShell 5.1 from the project directory:

```powershell
Set-Location "E:\Development\urban-staycation"
.\Start-Dev.ps1 -Install
```

On FAT32, the launcher performs a frozen-lockfile, root-filtered, hoisted copyfile install with its Bun cache and temporary files on E:. It checks the web dependencies after installation. Do not remove `bun.lock`, switch package managers, or manually edit generated RPC imports to address this incident.

If the install completes, start the app on the free loopback port:

```powershell
.\Start-Dev.ps1 -Port 8081
```

The launcher binds to `127.0.0.1`, uses strict port handling, checks the rendered homepage before announcing readiness, and does not terminate an unrelated process. If it reports an occupied port, inspect the owning process and choose another port rather than killing it blindly.

For an environment-only preflight that does not start or stop a server:

```powershell
.\Start-Dev.ps1 -EnvironmentOnly
```

## Supabase environment handling

The supplied PowerShell log shows that the interactive shell assigned the intended independent staging URL to `VITE_SUPABASE_URL` and `SUPABASE_URL`, and assigned the publishable key to `VITE_SUPABASE_PUBLISHABLE_KEY`. Key material is intentionally not recorded here. Vite gives process environment variables precedence over `.env` files.

The local `.env` file still contains a Lovable-managed host. The interactive shell used for the captured server run had staging overrides, but this engineering process cannot inherit that shell's environment. Do not assume the independent project is active in a new terminal based on the old server log. Before a new run, verify that `SUPABASE_URL` and `VITE_SUPABASE_URL` both identify the intended independent project, that the project ID and expected project ID agree, and that server and browser publishable-key settings match. Keep service-role keys server-only. Do not paste keys into source files, issue reports, or terminal output.

To recreate the public staging binding in a new PowerShell window without echoing the publishable key, use:

```powershell
$projectRef = 'rxxghbklppwbvnirzfzr'
$projectUrl = "https://$projectRef.supabase.co"
$env:SUPABASE_PROJECT_ID = $projectRef
$env:URBAN_EXPECTED_DATABASE_PROJECT_ID = $projectRef
$env:SUPABASE_URL = $projectUrl
$env:VITE_SUPABASE_URL = $projectUrl
$secureKey = Read-Host 'Paste the staging publishable key' -AsSecureString
$keyPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
try {
    $publicKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($keyPointer)
    $env:SUPABASE_PUBLISHABLE_KEY = $publicKey
    $env:VITE_SUPABASE_PUBLISHABLE_KEY = $publicKey
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($keyPointer)
    $secureKey.Dispose()
    $publicKey = $null
}
.\Start-Dev.ps1 -Port 8081
```

This sets only the publishable key. Do not set a service-role key in a `VITE_` variable. Admin server operations that require a service-role credential need the correct staging-only server secret provisioned separately; until then those operations remain unverified and may be unavailable.

No `.env` file, Supabase credential, hosted database setting, schema, role, or record was changed during this recovery. The supplied console transcript records the `VITE_SUPABASE_PUBLISHABLE_KEY` override but does not establish that `SUPABASE_PUBLISHABLE_KEY` was also overridden to the same project key. Verify both in the active shell before relying on server-side staging calls.

## Verification status

The initial console evidence identifies the missing dependency tree as the cause of the SSR/RPC failure. The FAT32-compatible frozen install and updated launcher preflight are in progress. Local lint, TypeScript, unit, build, browser, startup/shutdown, and hot-reload checks must be recorded after that install finishes. CI evidence from the prior baseline commit does not validate this remediation commit.

No authenticated admin session or independent hosted staging session was available to this process. Admin permissions, MFA, live database access, real-time messaging, and hosted settings behavior are therefore not verified by this local incident report. No production or hosted data was changed.

## Rollback

The source remediation is limited to the launcher and this document. If it causes a regression after the changes are committed, revert the remediation commit on the existing feature branch with `git revert <remediation-commit-sha>`, then push the revert normally. Do not force-push or delete the branch. The dependency installation only changes ignored local `node_modules` content and does not change the lockfile; restoring packages can be repeated with the frozen install command above.
