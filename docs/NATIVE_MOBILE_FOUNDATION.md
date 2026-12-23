# Native Android and iOS foundation

Phase 7B.4 adds a managed Expo application at `apps/mobile`. It shares the repository's Bun lockfile and Supabase JavaScript client, while keeping native packages and app routes outside the web app's source tree.

## Implemented

- Expo SDK 58 configuration for Android and iOS, with Expo Router and the `urbanstaycation` URL scheme.
- Branded native home, sign-in and account screens with responsive layouts, keyboard handling and accessible button labels.
- Email/password sign-in, account creation, confirmation and password-reset callback handling, plus Google OAuth browser handoff.
- Persistent Supabase sessions stored with Expo SecureStore. Session values are chunked so a larger serialized session does not depend on one oversized secure-store entry.
- Safe startup when Supabase public client configuration is absent. Auth controls explain the missing setup and remain disabled.
- No service role key, admin feature or payment operation is included in the mobile client.

Booking data, payment screens, messaging and push notifications are not exposed in this foundation. The app does not query business tables, so it does not bypass the existing database authorization boundary.

## Local setup

1. Install dependencies from the repository root with `bun install --frozen-lockfile` after the mobile workspace lock entry has been committed.
2. Copy `apps/mobile/.env.example` to `apps/mobile/.env.local`.
3. Set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to a development or staging project. A publishable/anon client key is public by design; never put a service role key in an `EXPO_PUBLIC_` variable.
4. In Supabase Auth, allow the mobile callback `urbanstaycation://auth/callback`. Keep the web callback settings already in place.
5. To test Google sign-in, configure the Google provider in Supabase Auth and complete its provider-side OAuth client setup. Google credentials belong in the provider configuration, not in this app.
6. Run `bun run --cwd apps/mobile start` and open the app with an Expo development client or a compatible Expo Go build. Email/password and Google sign-in require reachable Supabase Auth and the callback allow-list above.

Do not connect this development app to a production project for account creation tests. Use synthetic identities in an isolated development or staging project.

## Platform identifiers and signing

The checked-in bundle identifiers are `com.example.myurbanstaycation.dev`. They are development placeholders, not approved store identifiers. The business owner must select and control final Android application and iOS bundle identifiers before creating a signed distributable.

Android local builds need an installed Android SDK and an emulator or device. iOS native builds require macOS and Xcode. App Store or Play Store distribution also needs owner-controlled signing and developer accounts. Expo cloud builds require an EAS project and its account/signing setup. None of those external signing or distribution steps is part of the source-only foundation.

## Verification boundaries

`bun run --cwd apps/mobile typecheck` checks application TypeScript. `bun run --cwd apps/mobile test` covers credential validation and secure session chunking. `bun run --cwd apps/mobile export:android` and `export:ios` compile JavaScript bundles for their target platforms. A successful export is not a native compile, emulator/device acceptance, hosted authentication test or store-ready build.

Current release status must distinguish source implementation and local bundle checks from hosted Supabase auth, Android device acceptance, iOS simulator acceptance and signed distribution builds. The latter remain pending until the required project settings, platform tools and owner-controlled accounts are available.
