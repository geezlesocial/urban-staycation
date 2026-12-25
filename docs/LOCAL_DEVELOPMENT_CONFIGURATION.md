# Local development configuration

`Start-Dev.ps1` reads a project-local `.env.local` file before validating the
Supabase binding and starting Vite. The file is ignored by Git. It overrides
same-named PowerShell process variables, so one setup applies to later
PowerShell sessions and restarts without printing credential values.

## One-time setup

1. From `E:\Development\urban-staycation`, copy
   `.env.local.example` to `.env.local`.
2. In the new file, add the approved staging project's publishable key to both
   `SUPABASE_PUBLISHABLE_KEY` and `VITE_SUPABASE_PUBLISHABLE_KEY`. The values
   must match. Never put a server-only key in `.env.local`, a `VITE_*` variable,
   source code, or a message.
3. Keep the project ID and URL pinned to the approved Frankfurt staging
   project shown in the example. Keep Stripe sandbox and live processing
   disabled until a sandbox merchant setup is deliberately configured.
4. Start the app with `./Start-Dev.ps1 -Port 8081`.

The older tracked `.env` was configured for a different Supabase project. It is
being removed from version control while the local copy is retained. Do not
copy its project binding into `.env.local`. Vite and the launcher use the
validated `.env.local` values for this workspace.

The launcher checks that server and browser URLs, project IDs, and publishable
keys agree. Errors identify variable names only. `-EnvironmentOnly` validates
the setup without starting or stopping a server. The launcher remains loopback
only and does not change hosted Supabase configuration.

## Optional CMS server credential

The CMS stores content records in `site_settings`. Its existing managed RLS
policy does not allow anonymous public reads, and this repository does not
contain the server-only key needed to publish only approved records. Do not
loosen that policy. Public pages and the blog report service unavailable until
a trusted server runtime has an approved server-only Supabase key.

Only after confirming that the selected Supabase project is a non-production
staging/development project, an operator can enter its server-only secret key
using `.\Start-Dev.ps1 -ConfigureCmsCredential`. PowerShell prompts without
echoing the key and stores it in `.cms-service-key.dpapi`, encrypted with
Windows user-scoped DPAPI. The launcher decrypts it only into its own server
process and checks that it is a server-only Supabase key. It is never passed as
a browser variable, and the encrypted file is ignored by Git. It can only be
opened by the same Windows user on the same machine. Reconfigure it after
rotating the Supabase key. The encrypted envelope is also bound to the
configured expected project ID and host; changing projects causes startup to
fail closed until the operator configures the matching credential.

If the Supabase dashboard marks the selected project's `main` branch as
production, resolve that project classification before storing or using its
server credential. Never use a live production key for local development.
Hosted runtimes must store their server key in the hosting provider's secret
manager, never in a deployed bundle or browser environment.

## Payment defaults

When no Stripe switch is configured, the launcher sets
`STRIPE_SANDBOX_ENABLED=false`. With Stripe disabled, it clears Stripe
credentials from the child process environment in memory; it does not alter any
environment file. No live payment path is enabled by this configuration.
