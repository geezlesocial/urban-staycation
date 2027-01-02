# Phase 5 data dictionary and policy inventory

Read-only snapshot of the Lovable-managed public schema on 2026-12-22. No customer rows or secret values were queried. This is a planning snapshot, not a hosted export. A `NOT NULL` marker describes the database column. `app_role` is the managed enum (`owner`, `admin`, `staff`, `support`, `housekeeping`).

| Surface | Snapshot |
| --- | --- |
| Public tables | 23; RLS enabled on all 23 |
| Columns | 226 |
| Foreign keys | 22 |
| Public RLS policies | 67 |
| Public triggers | 6 |
| Storage buckets | 0 |

## `addons`

Optional services and prices by property.

Columns: `id` uuid NOT NULL; `property_id` uuid NOT NULL; `name` text NOT NULL; `description` text; `price_minor` int4 NOT NULL; `charge_per` text NOT NULL; `is_active` bool NOT NULL.

Foreign keys: `addons_property_id_fkey` → `properties`.

RLS policies: `Admins delete addons` (DELETE); `Admins insert addons` (INSERT); `Admins update addons` (UPDATE); `Public reads addons` (SELECT); `Signed-in reads addons` (SELECT).

## `announcements`

Published site announcements.

Columns: `id` uuid NOT NULL; `message` text NOT NULL; `link_url` text; `link_label` text; `starts_at` timestamptz NOT NULL; `ends_at` timestamptz; `is_active` bool NOT NULL; `is_demo` bool NOT NULL; `created_at` timestamptz NOT NULL.

Foreign keys: none.

RLS policies: `Admins delete announcements` (DELETE); `Admins insert announcements` (INSERT); `Admins update announcements` (UPDATE); `Public reads active announcements` (SELECT); `Signed-in reads announcements` (SELECT).

## `booking_events`

Reservation status history.

Columns: `id` int8 NOT NULL; `booking_id` uuid NOT NULL; `from_status` text; `to_status` text NOT NULL; `actor_id` uuid; `note` text; `created_at` timestamptz NOT NULL.

Foreign keys: `booking_events_booking_id_fkey` → `bookings`.

RLS policies: `Read history of own bookings` (SELECT).

## `booking_units`

Units attached to each reservation.

Columns: `booking_id` uuid NOT NULL; `unit_id` uuid NOT NULL; `unit_name` text NOT NULL.

Foreign keys: `booking_units_booking_id_fkey` → `bookings`; `booking_units_unit_id_fkey` → `units`.

RLS policies: `Read units of own bookings` (SELECT).

## `bookings`

Reservation identity, dates, quote, guest and lifecycle.

Columns: `id` uuid NOT NULL; `reference` text NOT NULL; `property_id` uuid NOT NULL; `user_id` uuid; `guest_name` text NOT NULL; `guest_email` text NOT NULL; `guest_phone` text; `guest_token_hash` text NOT NULL; `status` text NOT NULL; `arrival` date NOT NULL; `departure` date NOT NULL; `adults` int4 NOT NULL; `children` int4 NOT NULL; `infants` int4 NOT NULL; `currency` text NOT NULL; `total_minor` int4 NOT NULL; `deposit_minor` int4 NOT NULL; `quote` jsonb NOT NULL; `promotion_id` uuid; `special_requests` text; `hold_expires_at` timestamptz; `is_demo` bool NOT NULL; `created_at` timestamptz NOT NULL; `updated_at` timestamptz NOT NULL.

Foreign keys: `bookings_promotion_id_fkey` → `promotions`; `bookings_property_id_fkey` → `properties`.

RLS policies: `Guests read own bookings, staff all` (SELECT).

## `conversations`

Customer or guest support thread and assignment.

Columns: `id` uuid NOT NULL; `user_id` uuid NOT NULL; `subject` text NOT NULL; `booking_id` uuid; `status` text NOT NULL; `assigned_to` uuid; `guest_last_read_at` timestamptz NOT NULL; `staff_last_read_at` timestamptz; `last_message_at` timestamptz NOT NULL; `created_at` timestamptz NOT NULL.

Foreign keys: `conversations_booking_id_fkey` → `bookings`.

RLS policies: `Read own conversations, staff all` (SELECT); `Start own conversation` (INSERT); `Update own conversation, staff all` (UPDATE).

## `destinations`

Destination catalogue.

Columns: `id` uuid NOT NULL; `slug` text NOT NULL; `name` text NOT NULL; `region` text; `country` text NOT NULL; `timezone` text NOT NULL; `blurb` text; `image_url` text; `is_demo` bool NOT NULL; `created_at` timestamptz NOT NULL.

Foreign keys: none.

RLS policies: `Admins delete destinations` (DELETE); `Admins insert destinations` (INSERT); `Admins update destinations` (UPDATE); `Public reads destinations` (SELECT); `Signed-in reads destinations` (SELECT).

## `faqs`

Public help content.

Columns: `id` uuid NOT NULL; `question` text NOT NULL; `answer` text NOT NULL; `category` text NOT NULL; `sort_order` int4 NOT NULL; `is_published` bool NOT NULL; `is_demo` bool NOT NULL.

Foreign keys: none.

RLS policies: `Admins delete faqs` (DELETE); `Admins insert faqs` (INSERT); `Admins update faqs` (UPDATE); `Public reads published faqs` (SELECT); `Signed-in reads faqs` (SELECT).

## `messages`

Thread messages and client idempotency keys.

Columns: `id` uuid NOT NULL; `conversation_id` uuid NOT NULL; `sender_id` uuid NOT NULL; `sender_role` text NOT NULL; `body` text NOT NULL; `client_id` text; `created_at` timestamptz NOT NULL.

Foreign keys: `messages_conversation_id_fkey` → `conversations`.

RLS policies: `Read messages in own conversations` (SELECT); `Send messages in own conversations` (INSERT).

## `newsletter_subscribers`

Marketing contacts and consent.

Columns: `id` uuid NOT NULL; `email` text NOT NULL; `consent_text` text NOT NULL; `consented_at` timestamptz NOT NULL; `source` text.

Foreign keys: none.

RLS policies: `Staff read subscribers` (SELECT).

## `payment_events`

Payment provider event history.

Columns: `id` int8 NOT NULL; `payment_id` uuid; `provider` text NOT NULL; `event_id` text NOT NULL; `event_type` text NOT NULL; `outcome` text; `payload` jsonb; `received_at` timestamptz NOT NULL.

Foreign keys: `payment_events_payment_id_fkey` → `payments`.

RLS policies: `Staff read payment events` (SELECT).

## `payments`

Payment attempts, captures and refunds.

Columns: `id` uuid NOT NULL; `booking_id` uuid NOT NULL; `provider` text NOT NULL; `provider_ref` text; `kind` text NOT NULL; `status` text NOT NULL; `amount_minor` int4 NOT NULL; `currency` text NOT NULL; `idempotency_key` text NOT NULL; `created_at` timestamptz NOT NULL; `updated_at` timestamptz NOT NULL.

Foreign keys: `payments_booking_id_fkey` → `bookings`.

RLS policies: `Read payments of own bookings` (SELECT).

## `profiles`

Auth-linked customer contact and preferences.

Columns: `id` uuid NOT NULL; `display_name` text; `phone` text; `marketing_consent` bool NOT NULL; `created_at` timestamptz NOT NULL; `updated_at` timestamptz NOT NULL.

Foreign keys: `profiles_id_fkey` → `auth.users`.

RLS policies: `Insert own profile` (INSERT); `Read own profile or staff` (SELECT); `Update own profile` (UPDATE).

## `promotions`

Discount codes, limits and active dates.

Columns: `id` uuid NOT NULL; `code` text NOT NULL; `label` text NOT NULL; `description` text; `kind` text NOT NULL; `value` int4 NOT NULL; `min_nights` int4 NOT NULL; `max_redemptions` int4; `redeemed_count` int4 NOT NULL; `starts_on` date; `ends_on` date; `property_id` uuid; `is_public` bool NOT NULL; `is_active` bool NOT NULL; `is_demo` bool NOT NULL; `created_at` timestamptz NOT NULL.

Foreign keys: `promotions_property_id_fkey` → `properties`.

RLS policies: `Admins delete promotions` (DELETE); `Admins insert promotions` (INSERT); `Admins update promotions` (UPDATE); `Public reads public promotions` (SELECT); `Signed-in reads public promotions, staff all` (SELECT).

## `properties`

Property catalogue, commercial terms and publication.

Columns: `id` uuid NOT NULL; `slug` text NOT NULL; `name` text NOT NULL; `tagline` text; `description` text; `property_type` text NOT NULL; `collection` text; `destination_id` uuid NOT NULL; `host_user_id` uuid; `neighbourhood` text; `lat` numeric; `lng` numeric; `timezone` text NOT NULL; `currency` text NOT NULL; `cancellation_policy` text NOT NULL; `instant_book` bool NOT NULL; `check_in_time` text NOT NULL; `check_out_time` text NOT NULL; `min_nights` int4 NOT NULL; `max_nights` int4 NOT NULL; `lead_days` int4 NOT NULL; `base_occupancy` int4 NOT NULL; `extra_guest_fee_minor` int4 NOT NULL; `cleaning_fee_minor` int4 NOT NULL; `service_fee_bps` int4 NOT NULL; `tax_bps` int4 NOT NULL; `deposit_bps` int4 NOT NULL; `weekend_bps` int4 NOT NULL; `weekly_discount_bps` int4 NOT NULL; `monthly_discount_bps` int4 NOT NULL; `amenities` _text NOT NULL; `accessibility` _text NOT NULL; `house_rules` _text NOT NULL; `cover_image` text; `rating_avg` numeric NOT NULL; `rating_count` int4 NOT NULL; `status` text NOT NULL; `is_featured` bool NOT NULL; `is_demo` bool NOT NULL; `created_at` timestamptz NOT NULL; `updated_at` timestamptz NOT NULL.

Foreign keys: `properties_destination_id_fkey` → `destinations`.

RLS policies: `Admins delete properties` (DELETE); `Admins insert properties` (INSERT); `Admins update properties` (UPDATE); `Public reads published properties` (SELECT); `Signed-in reads published, staff all` (SELECT).

## `property_images`

Property photo references.

Columns: `id` uuid NOT NULL; `property_id` uuid NOT NULL; `url` text NOT NULL; `alt` text NOT NULL; `sort_order` int4 NOT NULL.

Foreign keys: `property_images_property_id_fkey` → `properties`.

RLS policies: `Admins delete property_images` (DELETE); `Admins insert property_images` (INSERT); `Admins update property_images` (UPDATE); `Public reads images` (SELECT); `Signed-in reads images` (SELECT).

## `rate_rules`

Seasonal and event price adjustments.

Columns: `id` uuid NOT NULL; `property_id` uuid NOT NULL; `label` text NOT NULL; `kind` text NOT NULL; `starts_on` date NOT NULL; `ends_on` date NOT NULL; `adjust_bps` int4 NOT NULL.

Foreign keys: `rate_rules_property_id_fkey` → `properties`.

RLS policies: `Admins delete rate_rules` (DELETE); `Admins insert rate_rules` (INSERT); `Admins update rate_rules` (UPDATE); `Public reads rate rules` (SELECT); `Signed-in reads rate rules` (SELECT).

## `reviews`

Stay-linked customer feedback and moderation.

Columns: `id` uuid NOT NULL; `property_id` uuid NOT NULL; `booking_id` uuid; `user_id` uuid; `author_name` text NOT NULL; `rating` int4 NOT NULL; `title` text; `body` text NOT NULL; `stayed_on` date; `status` text NOT NULL; `is_demo` bool NOT NULL; `created_at` timestamptz NOT NULL.

Foreign keys: `reviews_booking_id_fkey` → `bookings`; `reviews_property_id_fkey` → `properties`.

RLS policies: `Public reads published reviews` (SELECT); `Signed-in reads published, own, staff all` (SELECT).

## `site_settings`

Operational settings.

Columns: `key` text NOT NULL; `value` jsonb NOT NULL; `updated_at` timestamptz NOT NULL.

Foreign keys: none.

RLS policies: `Staff read settings` (SELECT).

## `unit_allocations`

Reserved, held or blocked inventory date ranges.

Columns: `id` uuid NOT NULL; `unit_id` uuid NOT NULL; `booking_id` uuid; `stay` daterange NOT NULL; `kind` text NOT NULL; `status` text NOT NULL; `expires_at` timestamptz; `note` text; `created_at` timestamptz NOT NULL.

Foreign keys: `unit_allocations_booking_id_fkey` → `bookings`; `unit_allocations_unit_id_fkey` → `units`.

RLS policies: `Staff read allocations` (SELECT).

## `units`

Accommodation inventory and capacity.

Columns: `id` uuid NOT NULL; `property_id` uuid NOT NULL; `name` text NOT NULL; `bedrooms` int4 NOT NULL; `beds` int4 NOT NULL; `bed_summary` text; `bathrooms` numeric NOT NULL; `max_guests` int4 NOT NULL; `base_price_minor` int4 NOT NULL; `is_active` bool NOT NULL; `created_at` timestamptz NOT NULL.

Foreign keys: `units_property_id_fkey` → `properties`.

RLS policies: `Admins delete units` (DELETE); `Admins insert units` (INSERT); `Admins update units` (UPDATE); `Public reads units` (SELECT); `Signed-in reads units` (SELECT).

## `user_roles`

Global and property-scoped role grants.

Columns: `id` uuid NOT NULL; `user_id` uuid NOT NULL; `role` app_role NOT NULL; `property_id` uuid; `created_at` timestamptz NOT NULL.

Foreign keys: `user_roles_user_id_fkey` → `auth.users`.

RLS policies: `Users read own roles, staff read all` (SELECT).

## `wishlists`

Saved properties by customer.

Columns: `user_id` uuid NOT NULL; `property_id` uuid NOT NULL; `created_at` timestamptz NOT NULL.

Foreign keys: `wishlists_property_id_fkey` → `properties`.

RLS policies: `Add to own wishlist` (INSERT); `Read own wishlist` (SELECT); `Remove from own wishlist` (DELETE).

## Database functions, triggers and publication

The checked-in managed baseline defines `has_role`, `is_staff`, availability/search, hold creation and expiry, booking decisions and cancellation, payment reconciliation, review rating, and conversation update functions. The six public triggers observed live cover booking status and event history, payment event history, message thread activity, and review ratings. `messages` is in the Realtime publication. Privileged function ownership, execution grants and exact definitions must be compared during the managed review and again after any change.

## Sensitive relationships

- `profiles.id` references `auth.users.id`; `user_roles.user_id` references Auth, but property scope needs a foreign key and lifecycle checks.
- `booking_units`, `booking_events`, `payments`, `unit_allocations` and conversations depend on bookings; payment events depend on payments.
- Customer and guest identity, reservation quote snapshots, provider references, conversations and messages require independent row-level and projection controls. The current broad policies are analyzed in [SECURITY_REVIEW.md](SECURITY_REVIEW.md).

## Export and restore boundary

The synthetic `scripts/database-check.mjs` rehearsal fingerprints all Auth and public rows, constraints, grants, functions, policies, triggers, publications and currency ledger groups before and after `pg_dump`/`pg_restore`. A hosted run requires sanctioned project ownership, an operator export path, separate storage-object export, Auth identity transfer support, a write freeze and reconciliation. See [DATABASE_MIGRATION_PLAN.md](DATABASE_MIGRATION_PLAN.md).
