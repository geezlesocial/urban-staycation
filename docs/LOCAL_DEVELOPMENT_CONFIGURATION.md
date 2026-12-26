# Local development configuration

`Start-Dev.ps1` reads `.env.local` before validating the Supabase project
binding and starting Vite. The file is ignored by Git and overrides same-named
PowerShell process variables. It never prints environment values.

## One-time setup

1. From `E:\Development\urban-staycation`, copy `.env.local.example` to
   `.env.local`.
2. Add the approved project's publishable key to both
   `SUPABASE_PUBLISHABLE_KEY` and `VITE_SUPABASE_PUBLISHABLE_KEY`. They must
   match. Never put a server-only key in `.env.local`, a `VITE_*` variable,
   source code, browser storage or a message.
3. Keep the project ID and URL pinned to the intended Frankfurt project. Keep
   Stripe sandbox and live processing disabled until a sandbox merchant setup
   is deliberately configured.
4. Start the app with `./Start-Dev.ps1 -Port 8081`.

The launcher checks that server and browser URLs, project IDs and publishable
keys agree. If `URBAN_EXPECTED_DATABASE_HOST` is blank, it derives that host
from the configured expected project ID and still checks the exact URL host.
`-EnvironmentOnly` validates the project binding without starting or stopping a
server. `-CheckConfiguration` also reports the core administrator-policy gate
and separately reports optional service credential readiness; it never prints
credential values or starts/stops a server. It returns a nonzero status while
`STAFF_POLICY_VERIFIED` is not attested.
The launcher remains loopback-only and does not change hosted Supabase
configuration.

Core administrator access is checked with the bound Supabase user session,
confirmed identity, MFA assurance and the existing database role checks. The
server-only service-role key is not an administrator login prerequisite. If it
is missing or invalid, only operations that require a trusted server client
(for example CMS persistence, private media, booking decisions and selected
administrative writes) are unavailable. Their pages remain available and
report the affected operation as unavailable.

In secure staging or production mode, `STAFF_POLICY_VERIFIED=true` is a separate
fail-closed gate. Do not set it until the managed authorization policies have
been independently verified with the approved database security test plan.
The local credential preflight cannot attest hosted RLS, SQL functions or
Realtime policies.

## Optional CMS server credential

The CMS stores content records in `site_settings`. Its managed RLS policy does
not allow anonymous public reads. Do not loosen that policy. Public pages and
the blog report service unavailable until a trusted server runtime can read
approved published content.

Before storing or using a server key, verify that this Supabase project is
exclusively non-production staging. The operator has classified the approved
Frankfurt project as staging; the launcher still requires `URBAN_ENV=staging`
for both credential configuration and use. Keep the key out of `.env.local`.
Reconfirm the target before using any privileged credential if the dashboard's
`PRODUCTION` branch label creates ambiguity. Never use a live production key
for local development.

After staging is confirmed, `.\Start-Dev.ps1 -ConfigureCmsCredential` prompts
with hidden input. It rejects empty, malformed, browser and non-service
credentials before writing. On Windows it stores the encrypted envelope under
`%LOCALAPPDATA%\My Urban Staycation\Credentials`, applies a
current-user/SYSTEM-only ACL, and verifies a DPAPI encrypt/decrypt round trip.
The envelope is bound to the expected project ID and host. A failed replacement
leaves the prior file in place. The old project-local
`.cms-service-key.dpapi` file remains readable as a compatibility fallback; it
is not migrated or deleted automatically.

Configuration validates key format and local DPAPI storage only; it does not
authenticate to Supabase. Ordinary startup deliberately leaves the privileged
key unloaded. This does not block administrator authentication or role checks.
CMS reads/writes, private-media operations and selected trusted administrative
mutations remain disabled until a valid key is explicitly loaded. Start with
the following command to load the approved key into the server process only:

```powershell
.\Start-Dev.ps1 -Port 8081 -UseCmsCredentialForStaging
```

Never use a live production key for local development. If the encrypted
credential cannot be decrypted or fails format/binding validation, configure a
new approved staging credential using the hidden prompt; do not paste it into
chat or a file.

Use `.\Start-Dev.ps1 -RemoveCmsCredential` to remove the LocalAppData
credential file and legacy project-local envelope, then clear privileged key
variables from that launcher process. This removes the encrypted files; it is
not a forensic wipe of storage media. Reconfigure after key rotation. Do not
put credentials in `.env.local`, a `VITE_*` variable, source code, Git, browser
assets or CI artifacts.

Hosted runtimes must store their server key in the hosting provider's secret
manager, never in a deployed bundle or browser environment.

## Payment defaults

When no Stripe switch is configured, the launcher sets
`STRIPE_SANDBOX_ENABLED=false`. With Stripe disabled, it clears Stripe
credentials from the child process environment in memory; it does not alter an
environment file. No live payment path is enabled by this configuration.
