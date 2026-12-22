# Customer and administrative account access

## Customer registration and sign-in

1. Open /auth?mode=signup to create an account. /auth and /auth?mode=signin open the sign-in form.
2. Submit your name, email, password, and password confirmation.
3. Follow the verification link sent to the email address. If the message does not arrive, use Resend verification email.
4. Return to /auth?mode=signin and sign in. An unverified account cannot sign in when email confirmation is enabled by the configured Supabase project.
5. Use /account/profile to edit profile details, review account security, enroll an authenticator when available, or sign out.

## Administrative routes

- /admin is the administrative entry route. An authenticated, authorized staff member is sent to /admin/dashboard.
- /admin/dashboard requires a verified account with an assigned staff role. Where the STAFF_REQUIRE_MFA setting is true, the staff account must also complete the configured MFA challenge.
- A signed-out visitor who opens an administrative route is redirected to sign-in with a validated return path. A normal customer without an authorized staff assignment is sent to /account/profile.
- /account/profile remains available to authenticated customers and staff. The account route does not confer administrative access.

The browser registration flow never grants a staff role. Create the first business owner only through the reviewed procedure in [OWNER_ONBOARDING.md](OWNER_ONBOARDING.md), after the managed database authorization contract has been applied and verified. Verify the intended identity out of band and use a trusted authorized operator. Do not promote a customer by editing browser metadata, and do not store administrator credentials in the repository.

## Environment-specific requirements

Email confirmation, callback URLs, MFA, and Google sign-in depend on the configured Supabase and OAuth projects. Local disposable acceptance is not evidence that hosted callback URLs or third-party identity providers are configured. See [staging configuration](STAGING_CONFIGURATION.md) and [production blockers](PRODUCTION_BLOCKERS.md) before enabling hosted use.
