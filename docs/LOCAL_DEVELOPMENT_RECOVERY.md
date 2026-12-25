# Local development recovery

## Incident

On 2026-12-25, the local development app returned the TanStack Start error page at `/admin/settings`. The captured Vite log reported HTTP 500 while resolving `@tanstack/react-start/ssr-rpc` from `src/lib/messages.functions.ts`. That specifier is emitted by TanStack Start's server-function transform; it is not an application import to replace. The source uses `createServerFn`, so the server-function and authorization design must remain intact.

The workspace dependency tree was incomplete. The lockfile pins Vite 8.1.7 and TanStack React Start 1.168.61, but the local install was missing packages required by Tailwind and TanStack Start, including `@tanstack/start-client-core` and `@tanstack/start-server-core`. The installed package state, rather than a source-level RPC import, caused Vite's SSR transform to fail. The committed package manifests and `bun.lock` are the version baseline.

The same console capture also contains `TypeError: Cannot read properties of undefined (reading 'method')` in TanStack's `handleServerAction`, immediately after an SSR program reload and HMR updates to admin server-function modules. That is a separate symptom. It did not recur during a fresh local server startup, local route request, production build, or the exact-head isolated browser/server-function CI acceptance. Its origin in the earlier HMR session was not reproduced; no server-function or authorization code was changed.

The project is on drive E:, which is FAT32. Bun's default isolated linker attempted to create directory symlinks and returned `EISDIR`. `--backend=copyfile` alone did not change the isolated linker, so it did not resolve that filesystem limitation. A root-only hoisted install with the copyfile backend is used for the web workspace; the Expo workspace remains covered by NTFS/CI installation and export checks.

Port 8080 was already occupied in the supplied log. The launcher leaves the process using that port alone; use 8081 explicitly.

## Recovery procedure

Use Windows PowerShell 5.1 from the project directory:

```powershell
Set-Location "E:\Development\urban-staycation"
.\Start-Dev.ps1 -Install
```

On FAT32, the launcher performs a frozen-lockfile, root-filtered, hoisted copyfile install with its Bun cache and temporary files on E:. It checks the web dependencies after installation. Do not remove `bun.lock`, switch package managers, or manually edit generated RPC imports to address this incident.

Before install or startup, the launcher verifies that `SUPABASE_URL` and `VITE_SUPABASE_URL` match, both project-reference variables match the HTTPS `*.supabase.co` host, and server/browser publishable keys match. It rejects service-role/secret credentials in browser settings without displaying key contents. This is a local environment check; it does not contact Supabase. Missing configuration stops startup with the variable names that need to be set.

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

The initial console evidence identifies the missing dependency tree as the cause of the SSR/RPC failure. The FAT32-compatible frozen root install completed successfully (457 packages); no package manifest or lockfile was changed. Module resolution checks pass for TanStack client/server/SSR RPC exports, the Start core packages, Vite, and Tailwind. Local ESLint, TypeScript, and all 177 unit tests pass. A fresh local production build completed through client, SSR, and Nitro output. The local Vite server reached readiness on port 8081 with loopback-only placeholder Supabase settings; `/admin/settings` returned the application shell with HTTP 200 and no missing-RPC error. An unauthenticated admin session was not fabricated. The first homepage probe overlapped cold startup and timed out; a later placeholder-backed homepage request returned HTTP 500 while the admin route returned 200, so local homepage SSR with intentionally unusable Supabase settings is not a valid hosted integration result and remains unverified here.

The launcher passes Windows PowerShell 5.1 parsing. Its environment-only preflight accepts a matching project reference and matching publishable-key variables, and rejects both a project-reference mismatch and a browser service-role/secret key without printing credential values or contacting a backend. The exact-head GitHub Actions rerun for commit `8a55b75b3dadd58f2b1e99a6ce3f83f7d945d662` passed, including isolated browser acceptance, disposable PostgreSQL integration, production build, mobile exports, TypeScript, lint, unit/routing/authorization tests, dependency audit, and secret scan. The previous browser acceptance attempt failed the messaging reply rendering assertion; its exact-head retry passed without a source change, so record the first result as non-reproduced/flaky rather than as a fixed messaging defect.

No authenticated admin session or independent hosted staging session was available to this process. Admin permissions, MFA, live database access, real-time messaging against the operator's hosted project, and hosted settings behavior are therefore not verified by this local incident report. CI messaging acceptance used independent synthetic identities and an isolated local Supabase stack; it is not hosted staging acceptance. No production or hosted data was changed.

## Rollback

The source remediation is limited to the launcher and this document. If it causes a regression after the changes are committed, revert the remediation commit on the existing feature branch with `git revert <remediation-commit-sha>`, then push the revert normally. Do not force-push or delete the branch. The dependency installation only changes ignored local `node_modules` content and does not change the lockfile; restoring packages can be repeated with the frozen install command above.
