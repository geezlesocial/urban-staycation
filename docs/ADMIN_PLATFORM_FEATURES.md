# Admin platform feature implementation status

This checkpoint adds an initial working content-management vertical and listing media support. It does not certify the entire requested marketplace or payment administration as complete.

## Implemented in the application

- Global owners and admins receive the new Content section. Staff and support cannot open or mutate it.
- Admins can create, edit, publish, draft, archive, and restore pages, blog posts, and blog categories.
- Gallery editing uses labeled HTTPS URL and alt-text controls with add/remove actions; archival asks for confirmation.
- Featured images now have editable alt text and server-side validation. Older records remain compatible and use the title as the public image's accessible label when they have no saved alt text.
- Pages and posts support scheduled publication. The saved schedule is an ISO timestamp; public routes reveal scheduled content only once the server clock reaches the selected time.
- Content records use version comparisons before updates, retain up to 30 prior snapshots per item, and render plain text rather than trusted HTML.
- Public `/blog`, `/blog/$slug`, and `/pages/$slug` routes show published records only. The nested story route now renders through the blog parent's outlet. Blog search and category filtering run in the public browser.
- Listing galleries accept HTTPS image links, direct MP4/WebM/OGV URLs, and YouTube/Vimeo embeds. Existing private property-photo upload behavior is preserved.
- CMS images and galleries currently use hosted HTTPS URLs. CMS file uploads need a dedicated private bucket and verified policies.

## Storage boundary

The current managed schema has `site_settings(key, value, updated_at)` and grants writes only to `service_role`. CMS items therefore use separate `cms:v1:*` keys and are never written through browser credentials. The key namespace leaves existing settings such as booking hold duration intact. Updates compare timestamps and keep a bounded revision list in the item JSON.

This is an incremental path using an existing table. Before a large content catalogue or multi-instance editing is treated as enterprise-ready, add dedicated CMS page/post/category/media/revision tables, database uniqueness and atomic audit procedures through the managed database owner. The application detects missing server configuration and hides write controls.

## External configuration still required

- This local `.env` has the public Supabase URL and publishable key, but no `SUPABASE_SERVICE_ROLE_KEY`. Add the key only to a trusted server-side environment, never a `VITE_` variable, source file, browser, or chat. Restart the server after secure configuration.
- Verify the independent staging database contains the expected `site_settings` table and the service role is scoped to that staging project.
- Private `property-images`, `chat-attachments`, and future `cms-media` buckets need owner-reviewed access policies before uploads can be enabled.
- Hosted staging acceptance with synthetic owner/admin identities is still required for editor permissions, persistence, cache invalidation, publication, archive and anonymous public reads.

## Affiliate and vendor marketplace

The repository has proposal 008 for rewards/referral ledgers but does not have the persisted affiliate lifecycle. The vendor marketplace is also not implemented. A feature flag alone would be unsafe: property ownership, tenant isolation, vendor role grants, commission snapshots, cancellation reversals, settlements, payout security, audit, and rollback all need a coordinated database contract. See [managed proposal 010](managed-proposals/010_vendor_marketplace_contract.md).

## Payment administration

The existing admin payment view is read-only. It reports sandbox configuration and verified capabilities; it does not save gateway configuration or activate payment methods. Provider credentials must remain in server-side secret management. Keep live processing disabled. Proposal 006 defines the required atomic settlement/refund and provider configuration contract; sandbox merchant methods remain unverified until the provider account confirms them.

## Classification

| Capability                         | Status                 | Evidence and remaining boundary                                                                                   |
| ---------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Page/blog/category application CRUD | COMPLETED AND VERIFIED | Isolated CI verified create, edit, publish, archive, and scheduling with synthetic identities. Owner-hosted acceptance remains pending. |
| Public published-only CMS routes  | COMPLETED AND VERIFIED | Isolated CI verified public page/blog rendering and scheduled visibility on disposable Supabase; owner-hosted acceptance remains pending. |
| Listing hosted image/video gallery | IMPLEMENTED — VERIFICATION PENDING | Browser CI covers gallery rendering; owner-hosted media and upload acceptance remain pending. |
| Private CMS upload and media cleanup | BLOCKED BY EXTERNAL CONFIGURATION | Requires owner-provisioned private storage, reviewed policies, upload validation and cleanup worker. |
| Durable cross-instance CMS audit and dedicated tables | BLOCKED BY MANAGED DATABASE CHANGE | Current CMS uses versioned records in `site_settings`; dedicated managed schema and audit RPC are needed for production scale. |
| Affiliate applications, attribution, commissions and payout | NOT IMPLEMENTED | Referral calculations exist; no persisted affiliate lifecycle, ledger, payout or reconciliation workflow. |
| Seller applications and multi-vendor onboarding/operations | NOT IMPLEMENTED | No application form or review queue exists. Managed proposal 010 now defines submit/withdraw/request-info/review, audited approval, tenant isolation, property grants, commission snapshots, settlement and payout controls. |
| Admin gateway/API configuration and method activation | BLOCKED BY MANAGED DATABASE CHANGE AND PROVIDER CONFIGURATION | Current payment view is read-only; secret storage, audited settings and provider merchant capability verification are absent. |
| Live payment processing | DISABLED | Keep disabled; no live transactions or production activation. |

## Local validation checkpoint

GitHub Actions [run 51554639253](https://github.com/geezlesocial/urban-staycation/actions/runs/51554639253) passed on `c6a36ccf81125a002bc82d512ab5d276c1024058`. It passed secret scanning, dependency checks, TypeScript, ESLint, 173 unit/routing/authorization tests, disposable PostgreSQL, production build, Android/iOS exports and native checks, and isolated browser acceptance. The synthetic browser suite verified category, post and page create/publication, gallery rendering, post edit/archive, scheduled-post hidden-before/due-after visibility, public routes, messaging, role guards, and mobile/desktop behavior. This is disposable CI evidence, not owner-hosted staging acceptance.

- TypeScript: `tsc --noEmit` passed.
- ESLint: passed with exit code 0.
- Unit suite: 26 files, 171 tests passed with one worker. The default two-worker run hit two Windows worker-start timeouts after 24 files and 165 passing tests; the single-worker retry completed cleanly.
- Production build: Vite client, SSR and Nitro output completed successfully.
- Scheduled publication: 11 focused local admin and policy tests passed after the final category guard. Exact-head CI also passed all 173 tests across 27 files and the scheduled visibility browser scenario.
- Local route check: `/blog` returned HTTP 200 with its expected heading and empty state on the existing development server.
- Owner-hosted staging, CMS file upload, payment-provider, affiliate and marketplace acceptance: not performed.
- CI CMS writes use disposable Supabase with a test-only server credential. The owner-controlled staging project still needs its own server-side credential and private storage policies before hosted CMS writes or uploads can be accepted.
