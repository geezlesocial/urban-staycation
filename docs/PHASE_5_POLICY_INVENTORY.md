# Phase 5 live policy and permission inventory

Read-only Lovable-managed metadata captured on 2026-12-22. Expressions are copied from `pg_policies`; this document contains no customer rows. Review the [proposed change](managed-proposals/001_access_contract.sql) against this inventory before the Lovable operator applies any managed migration. PostgreSQL permissive policies combine with OR, so adding a narrow policy without removing a broad one does not close access.

## Public RLS policies

| Table | Policy | Command | Roles | USING | WITH CHECK |
| --- | --- | --- | --- | --- | --- |
| `addons` | Admins delete addons | DELETE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `—` |
| `addons` | Admins insert addons | INSERT | {authenticated} | `—` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `addons` | Admins update addons | UPDATE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `addons` | Public reads addons | SELECT | {anon} | `is_active` | `—` |
| `addons` | Signed-in reads addons | SELECT | {authenticated} | `(is_active OR ( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff))` | `—` |
| `announcements` | Admins delete announcements | DELETE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `—` |
| `announcements` | Admins insert announcements | INSERT | {authenticated} | `—` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `announcements` | Admins update announcements | UPDATE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `announcements` | Public reads active announcements | SELECT | {anon} | `is_active` | `—` |
| `announcements` | Signed-in reads announcements | SELECT | {authenticated} | `(is_active OR ( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff))` | `—` |
| `booking_events` | Read history of own bookings | SELECT | {authenticated} | `(booking_id IN ( SELECT bookings.id FROM bookings))` | `—` |
| `booking_units` | Read units of own bookings | SELECT | {authenticated} | `(booking_id IN ( SELECT bookings.id FROM bookings))` | `—` |
| `bookings` | Guests read own bookings, staff all | SELECT | {authenticated} | `((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff))` | `—` |
| `conversations` | Read own conversations, staff all | SELECT | {authenticated} | `((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff))` | `—` |
| `conversations` | Start own conversation | INSERT | {authenticated} | `—` | `((user_id = ( SELECT auth.uid() AS uid)) AND (assigned_to IS NULL) AND (status = 'open'::text))` |
| `conversations` | Update own conversation, staff all | UPDATE | {authenticated} | `((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff))` | `((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff))` |
| `destinations` | Admins delete destinations | DELETE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `—` |
| `destinations` | Admins insert destinations | INSERT | {authenticated} | `—` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `destinations` | Admins update destinations | UPDATE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `destinations` | Public reads destinations | SELECT | {anon} | `true` | `—` |
| `destinations` | Signed-in reads destinations | SELECT | {authenticated} | `true` | `—` |
| `faqs` | Admins delete faqs | DELETE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `—` |
| `faqs` | Admins insert faqs | INSERT | {authenticated} | `—` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `faqs` | Admins update faqs | UPDATE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `faqs` | Public reads published faqs | SELECT | {anon} | `is_published` | `—` |
| `faqs` | Signed-in reads faqs | SELECT | {authenticated} | `(is_published OR ( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff))` | `—` |
| `messages` | Read messages in own conversations | SELECT | {authenticated} | `(conversation_id IN ( SELECT conversations.id FROM conversations))` | `—` |
| `messages` | Send messages in own conversations | INSERT | {authenticated} | `—` | `((sender_id = ( SELECT auth.uid() AS uid)) AND (((sender_role = 'guest'::text) AND (conversation_id IN ( SELECT conversations.id FROM conversations WHERE (conversations.user_id = ( SELECT auth.uid() AS uid))))) OR ((sender_role = 'staff'::text) AND ( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff))))` |
| `newsletter_subscribers` | Staff read subscribers | SELECT | {authenticated} | `( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff)` | `—` |
| `payment_events` | Staff read payment events | SELECT | {authenticated} | `( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff)` | `—` |
| `payments` | Read payments of own bookings | SELECT | {authenticated} | `(booking_id IN ( SELECT bookings.id FROM bookings))` | `—` |
| `profiles` | Insert own profile | INSERT | {authenticated} | `—` | `(id = ( SELECT auth.uid() AS uid))` |
| `profiles` | Read own profile or staff | SELECT | {authenticated} | `((id = ( SELECT auth.uid() AS uid)) OR ( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff))` | `—` |
| `profiles` | Update own profile | UPDATE | {authenticated} | `(id = ( SELECT auth.uid() AS uid))` | `(id = ( SELECT auth.uid() AS uid))` |
| `promotions` | Admins delete promotions | DELETE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `—` |
| `promotions` | Admins insert promotions | INSERT | {authenticated} | `—` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `promotions` | Admins update promotions | UPDATE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `promotions` | Public reads public promotions | SELECT | {anon} | `(is_public AND is_active)` | `—` |
| `promotions` | Signed-in reads public promotions, staff all | SELECT | {authenticated} | `((is_public AND is_active) OR ( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff))` | `—` |
| `properties` | Admins delete properties | DELETE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `—` |
| `properties` | Admins insert properties | INSERT | {authenticated} | `—` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `properties` | Admins update properties | UPDATE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `properties` | Public reads published properties | SELECT | {anon} | `(status = 'published'::text)` | `—` |
| `properties` | Signed-in reads published, staff all | SELECT | {authenticated} | `((status = 'published'::text) OR ( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff))` | `—` |
| `property_images` | Admins delete property_images | DELETE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `—` |
| `property_images` | Admins insert property_images | INSERT | {authenticated} | `—` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `property_images` | Admins update property_images | UPDATE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `property_images` | Public reads images | SELECT | {anon} | `(property_id IN ( SELECT properties.id FROM properties WHERE (properties.status = 'published'::text)))` | `—` |
| `property_images` | Signed-in reads images | SELECT | {authenticated} | `(property_id IN ( SELECT properties.id FROM properties))` | `—` |
| `rate_rules` | Admins delete rate_rules | DELETE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `—` |
| `rate_rules` | Admins insert rate_rules | INSERT | {authenticated} | `—` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `rate_rules` | Admins update rate_rules | UPDATE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `rate_rules` | Public reads rate rules | SELECT | {anon} | `true` | `—` |
| `rate_rules` | Signed-in reads rate rules | SELECT | {authenticated} | `true` | `—` |
| `reviews` | Public reads published reviews | SELECT | {anon} | `(status = 'published'::text)` | `—` |
| `reviews` | Signed-in reads published, own, staff all | SELECT | {authenticated} | `((status = 'published'::text) OR (user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff))` | `—` |
| `site_settings` | Staff read settings | SELECT | {authenticated} | `( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff)` | `—` |
| `unit_allocations` | Staff read allocations | SELECT | {authenticated} | `( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff)` | `—` |
| `units` | Admins delete units | DELETE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `—` |
| `units` | Admins insert units | INSERT | {authenticated} | `—` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `units` | Admins update units | UPDATE | {authenticated} | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` | `(( SELECT has_role(( SELECT auth.uid() AS uid), 'owner'::app_role) AS has_role) OR ( SELECT has_role(( SELECT auth.uid() AS uid), 'admin'::app_role) AS has_role))` |
| `units` | Public reads units | SELECT | {anon} | `(is_active AND (property_id IN ( SELECT properties.id FROM properties WHERE (properties.status = 'published'::text))))` | `—` |
| `units` | Signed-in reads units | SELECT | {authenticated} | `(property_id IN ( SELECT properties.id FROM properties))` | `—` |
| `user_roles` | Users read own roles, staff read all | SELECT | {authenticated} | `((user_id = ( SELECT auth.uid() AS uid)) OR ( SELECT is_staff(( SELECT auth.uid() AS uid)) AS is_staff))` | `—` |
| `wishlists` | Add to own wishlist | INSERT | {authenticated} | `—` | `(user_id = ( SELECT auth.uid() AS uid))` |
| `wishlists` | Read own wishlist | SELECT | {authenticated} | `(user_id = ( SELECT auth.uid() AS uid))` | `—` |
| `wishlists` | Remove from own wishlist | DELETE | {authenticated} | `(user_id = ( SELECT auth.uid() AS uid))` | `—` |

## Direct table grants

`S` select, `I` insert, `U` update, `D` delete, `T` truncate, `R` references, `G` trigger. A grant does not bypass RLS except for a role configured to do so. Function EXECUTE grants, column grants and storage permissions require a separate operator review.

| Table | anon | authenticated | service_role |
| --- | --- | --- | --- |
| `addons` | DGIRSTU | DGIRSTU | DGIRSTU |
| `announcements` | DGIRSTU | DGIRSTU | DGIRSTU |
| `booking_events` | DGIRSTU | DGIRSTU | DGIRSTU |
| `booking_units` | DGIRSTU | DGIRSTU | DGIRSTU |
| `bookings` | DGIRSTU | DGIRSTU | DGIRSTU |
| `conversations` | DGIRSTU | DGIRSTU | DGIRSTU |
| `destinations` | DGIRSTU | DGIRSTU | DGIRSTU |
| `faqs` | DGIRSTU | DGIRSTU | DGIRSTU |
| `messages` | DGIRSTU | DGIRSTU | DGIRSTU |
| `newsletter_subscribers` | DGIRSTU | DGIRSTU | DGIRSTU |
| `payment_events` | DGIRSTU | DGIRSTU | DGIRSTU |
| `payments` | DGIRSTU | DGIRSTU | DGIRSTU |
| `profiles` | DGIRSTU | DGIRSTU | DGIRSTU |
| `promotions` | DGIRSTU | DGIRSTU | DGIRSTU |
| `properties` | DGIRSTU | DGIRSTU | DGIRSTU |
| `property_images` | DGIRSTU | DGIRSTU | DGIRSTU |
| `rate_rules` | DGIRSTU | DGIRSTU | DGIRSTU |
| `reviews` | DGIRSTU | DGIRSTU | DGIRSTU |
| `site_settings` | DGIRSTU | DGIRSTU | DGIRSTU |
| `unit_allocations` | DGIRSTU | DGIRSTU | DGIRSTU |
| `units` | DGIRSTU | DGIRSTU | DGIRSTU |
| `user_roles` | DGIRSTU | DGIRSTU | DGIRSTU |
| `wishlists` | DGIRSTU | DGIRSTU | DGIRSTU |

## Release-critical interpretation

- `bookings` currently admits every staff role through `is_staff`; dependent booking units, history and payments inherit broad visibility.
- `conversations` currently admits every staff role, so `messages` and membership-dependent reads inherit transcript exposure.
- Direct customer `conversations` updates can change assignment or status because row policies do not limit columns. The proposed contract replaces direct updates with narrow RPCs.
- Hosted denial tests must exercise REST, Realtime and storage after the managed change. The synthetic SQL proposal alone is not a release gate.
