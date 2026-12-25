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
   must match. Do not use a service-role key.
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

## Payment defaults

When no Stripe switch is configured, the launcher sets
`STRIPE_SANDBOX_ENABLED=false`. With Stripe disabled, it clears Stripe
credentials from the child process environment in memory; it does not alter any
environment file. No live payment path is enabled by this configuration.
