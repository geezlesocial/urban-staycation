# Business owner staging setup

This guide prepares an independently controlled, synthetic staging environment. It does not transfer or alter the existing Lovable project, customer accounts, database, settings, credentials, or records. Do not copy production records into staging.

## Current state

- The application builds as a Nitro Cloudflare Worker. The last local build output identified the `cloudflare-module` preset and `nodejs_compat`; this proves build output generation, not a hosted Worker acceptance.
- No owner-controlled Supabase project, Cloudflare Worker, storage bucket, SMTP provider, or staging identity has been connected or tested.
- `AGENTS.md` reserves managed schema and generated types to Lovable. Proposals in `docs/managed-proposals/` are not applied migrations. The business owner must explicitly choose and authorize a separate schema ownership process before the repository can begin maintaining an independent migration history.
- The staging delivery workflow is manual, requires a protected GitHub `staging` environment and an explicit `yes` dispatch input, and stays disabled until `STAGING_DEPLOYMENT_ENABLED=true` is set in that environment.
- Live payments, fiscal documents, private uploads and privileged account promotion remain disabled.

## Step 1: create the owner-controlled Supabase organization

**Owner action; do this only when ready to create staging.** Use a business-controlled email account, enable MFA on the Supabase account, and add a second trusted business custodian with recovery access. Keep project membership limited to named operators. Do not reuse a personal or production database password.

Create a new project named `urban-staycation-staging` in the business organization. Choose Singapore if it is offered and meets the business's latency and data-residency requirements; otherwise choose the nearest region the business has approved. Generate a unique database password in the business password manager. Do not put it in this repository, GitHub issues, or chat.

Use synthetic data only. Current published plan limits are a dated snapshot; recheck the dashboard before deciding:

| Free-plan area | Published allowance or limit |
| --- | --- |
| Projects | Two active projects per organization; a project with low database activity may pause after seven days. |
| Database | 500 MB per project. |
| Storage | 1 GB; maximum individual upload size is 50 MB. |
| Egress | 5 GB, plus 5 GB cached egress. |
| Authentication | 50,000 monthly active users; basic MFA and social OAuth are listed. Email confirmation and callbacks still need configuration. |
| Realtime | 2 million messages and 200 peak connections. |
| Backups | No automatic downloadable database backups. Schedule encrypted off-site exports and prove restoration. |

Pro currently starts at USD $25/month and lists 8 GB database, 100 GB Storage, 250 GB egress and daily backups retained for seven days; compute and overage usage can add cost. Keep production workloads off the free project and do not upgrade without the owner's cost approval.

## Step 2: configure authentication

In Supabase **Authentication → URL Configuration**:

1. Set Site URL to the exact HTTPS staging origin, without a wildcard.
2. Add only that origin and the actual reset route `https://<staging-host>/reset-password` to redirect URLs. Keep localhost redirects in local development configuration, not the hosted staging allowlist.
3. Enable email confirmation. Configure an approved SMTP sender and verify delivery to synthetic test mailboxes; the default provider limits are not a transactional-email plan.
4. Configure Google OAuth only after confirming whether the existing Lovable brokered OAuth flow supports the independent project. Register only the exact provider callback URLs shown by the relevant dashboard. This compatibility is currently unverified.
5. Enable TOTP MFA and test enrollment, challenge, recovery, and session revocation with synthetic identities before assigning any staff role.

The current app registration uses the browser origin for confirmation and resend links and `/reset-password` for password recovery. Never add broad wildcard callbacks for a production domain.

## Step 3: resolve database ownership before loading application schema

Choose one path in writing:

- **Keep Lovable ownership:** continue schema changes through the existing Lovable managed workflow. No independent project cutover is implied.
- **Authorize independent Supabase ownership:** the owner must approve repository-managed migrations, identify two migration operators and approve a version-control path. Then revise `AGENTS.md` and the migration runbook through a reviewed commit before adding any migration files. Reconcile the current hosted schema and proposals first. Keep Lovable intact as rollback source until a complete isolated rehearsal and owner sign-off.
- **Independent PostgreSQL:** defer this path. It needs replacements for Supabase Auth, PostgREST/RLS, Storage signing and Realtime authorization, plus staffed backups and on-call operations.

Do not run `docs/managed-proposals/*.sql` against the new or existing project as a shortcut. They refer to a managed baseline that has not been confirmed on an independent project. First obtain an authorized schema export, reconcile dependencies, make a disposable synthetic database initialize from empty, and run denial, concurrency, rollback, backup and restore checks. Do not import real users or bookings during the rehearsal.

## Step 4: configure the protected GitHub staging environment

In the repository's **Settings → Environments**, create `staging` before enabling delivery. Restrict allowed deployment branches to `feature/platform-foundation-admin` during this phase and require a named owner/reviewer approval. Do not place any production secret in this environment.

Add these **environment variables**:

| Variable | Value |
| --- | --- |
| `STAGING_DEPLOYMENT_ENABLED` | `false` until project, security acceptance, reviewer protection and rollback owner are verified; then `true` only after explicit owner authorization |
| `STAGING_PUBLIC_ORIGIN` | Exact HTTPS `workers.dev` or approved staging custom-domain origin |
| `STAGING_SUPABASE_URL` | New staging project's `https://<project-ref>.supabase.co` URL |
| `STAGING_SUPABASE_PUBLISHABLE_KEY` | The staging publishable key; this is public client configuration |
| `STAGING_SUPABASE_PROJECT_ID` | The exact project ref from the staging URL |
| `STAGING_STAFF_POLICY_VERIFIED` | `false` until the managed or owner-approved independent authorization contract passes staging denial tests; set `true` only after evidence is recorded |
| `STAGING_CURRENCY_CONVERSION_ENABLED` | `false` until synthetic display-rate fallback and currency isolation checks pass; then `true` to show non-binding reference estimates |

Add these **staging environment secrets**:

| Secret | Scope |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | A token limited to Edit Cloudflare Workers on the one staging account |
| `CLOUDFLARE_ACCOUNT_ID` | The staging Cloudflare account ID |
| `STAGING_SUPABASE_SERVICE_ROLE_KEY` | Staging project only; the workflow installs it as a Worker secret |

Use the GitHub UI or an approved secret manager to enter values. Never print or paste secret values. The workflow performs a synthetic-database validation job first, builds with the staging public endpoint, verifies a SHA-256 deployment archive, deploys only the Worker named `urban-staycation-staging`, then checks the staging home page. It does not deploy on push, pull request, or to production. The deployment smoke test is not database, auth, storage, payment, or business acceptance.

To deploy later, open **Actions → Controlled staging delivery → Run workflow**, select the feature branch, and choose `yes` only after the gates above are met. The default is `no`. Cloudflare keeps previous Worker versions; rollback is an operator action from **Workers & Pages → Worker → Deployments**. Record the previous version, rollback decision, database write state, and smoke-test result before changing traffic back.

## Step 5: runtime and feature settings

The workflow installs these server values as Worker secrets: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PROJECT_ID`, `URBAN_ENV=staging`, `URBAN_EXPECTED_DATABASE_HOST`, `URBAN_EXPECTED_DATABASE_PROJECT_ID`, `STAFF_POLICY_VERIFIED`, `PAYMENT_LIVE_PROCESSING_ENABLED=false`, `CURRENCY_CONVERSION_ENABLED`, and `SUPABASE_SERVICE_ROLE_KEY`. The service-role key must be from the staging project only. Currency estimates use the free Frankfurter v2 public API without an API key and must remain visibly non-binding.

Keep these disabled until their storage/RLS or provider acceptance is complete:

- `PROPERTY_UPLOADS_ENABLED`
- `VITE_CHAT_ATTACHMENTS`
- `VITE_PRIVATE_TYPING`
- all `*_SANDBOX_ENABLED` switches, until that exact merchant sandbox and return/webhook configuration are verified
- `PAYMENT_REFUNDS_SANDBOX_ENABLED` and `PAYMENT_REFUND_MANAGED_WORKFLOW_READY`
- `PAYMENT_LIVE_PROCESSING_ENABLED` (must remain `false`)

The two existing storage bucket names are `property-images` and `chat-attachments`. Create neither until bucket ownership, allowed MIME types and size, private/public intent, RLS on `storage.objects`, server-side file validation, signed URL expiry, deletion, and cross-user denial tests are agreed. A public bucket bypasses download policies; only approved public property photographs belong in a public bucket. Private documents need short-lived signed links. Realtime private broadcast/presence needs topic authorization separate from table RLS.

## Step 6: provider credentials, taxes, and business data

- **Payments:** obtain test-only merchant credentials directly from each provider and put them in an approved secret manager. Do not use live keys. Current gateway adapters are not connected to customer routing or a multi-provider atomic settlement workflow. Do not treat a successful provider checkout as a booking payment.
- **Tax:** have the business accountant confirm entity, jurisdiction, registration/category, inclusive versus exclusive price treatment, exemptions, document requirements and retention. Do not activate a real rule or issue a fiscal invoice, receipt or credit note from the current quote tax snapshot.
- **Email, SMS, WhatsApp, push:** configure a business-owned verified sender and synthetic recipients only after consent, templates, retry/outbox storage and delivery evidence exist. No provider is currently accepted for production delivery.
- **Properties:** use synthetic properties and photographs in staging. Do not import customer profiles or bookings before the owner approves the data-transfer plan and the recovery rehearsal.
- **Domain:** use the generated staging origin initially. Adding a custom domain requires DNS control and may have domain or provider costs. Keep production DNS unchanged.

## Step 7: backup, restore, monitoring, and acceptance

For a Free staging project, schedule encrypted off-site `supabase db dump` exports and test restore into a separate disposable project; database exports do not include Storage object bytes. Inventory and hash objects separately. For paid automatic backups, the currently listed Pro retention is seven days; perform an actual restore to a separate project before depending on it. Never test restore against the source project.

Enable Cloudflare Workers logs/observability within the chosen plan limits, alert on failed deployments and request errors, and avoid logging credentials, tokens, email bodies, payment instruments, or full customer records. Record the owner of alerts and incidents.

Complete the checklist in `docs/STAGING_ACCEPTANCE.md` with evidence labeled by environment. Hosted staging is accepted only after synthetic customer, staff, storage, messaging, payment sandbox, financial, booking race, backup/restore, and rollback checks pass against the owner-controlled project. A local or CI Supabase instance does not prove hosted acceptance.

## Roles and decisions

| Work | Who must act |
| --- | --- |
| Application policy, tests, build and workflow code | Engineering can complete independently |
| Create Supabase/Cloudflare accounts, choose region, set billing and grant named access | Business owner |
| Choose schema owner and authorize independent migration history | Business owner, then repository governance update |
| Reconcile managed policies, approve first owner, verify administrative MFA and revocation | Authorized database operator and business owner |
| Configure SMTP/OAuth and merchant accounts | Business owner/provider administrators |
| Approve tax classification, invoice content/numbering and fiscal obligations | Accountant and business owner |
| Buy a plan, custom domain, backup add-on or paid provider capability | Business owner; may incur recurring or usage-based costs |
| Deploy a staging Worker | Owner-authorized GitHub environment reviewer after setup; never automatic |

## Current reference limits

Provider terms and quotas can change. Checked 2026-12-23: Supabase Free is $0 with the limits stated above and may pause after a week of low activity; Pro currently starts at $25/month with daily seven-day backups and usage billing beyond quota. Cloudflare Workers Free currently allows 100,000 requests/day and 10 ms CPU per invocation; paid Workers starts at $5/month with additional metered use. The 10 ms free CPU budget may be too low for some dynamic SSR requests and must be measured. Netlify currently supports TanStack Start and its Free tier has 300 monthly credits with a hard limit; Netlify states the Free plan permits commercial projects. Vercel supports TanStack Start through Nitro, but Hobby is restricted to personal, non-commercial use; Pro is currently listed at $25/month outside the temporary first-month promotion, plus usage. Verify account-specific prices and terms before spending.

Official references: [Supabase pricing](https://supabase.com/pricing), [Supabase project pausing](https://supabase.com/docs/guides/platform/free-project-pausing), [Supabase backups](https://supabase.com/docs/guides/platform/backups), [Auth redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls), [Storage access policies](https://supabase.com/docs/guides/storage/security/access-control), [TanStack Start hosting](https://tanstack.com/start/latest/docs/framework/react/guide/hosting), [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/), [Cloudflare GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/), [Netlify TanStack Start](https://docs.netlify.com/build/frameworks/framework-setup-guides/tanstack-start/), [Netlify pricing](https://www.netlify.com/pricing/), and [Vercel terms](https://vercel.com/legal/terms).
