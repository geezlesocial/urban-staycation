import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";

const repositoryFile = (path) => new URL(`../${path}`, import.meta.url);

const sqlFile = (path) =>
  readFileSync(repositoryFile(path), "utf8")
    .replace(/(^|\n)\s*begin\s*;/i, "$1")
    .replace(/\s*commit\s*;\s*$/i, "");

export async function runHostedAuthorizationBaselineCheck({ port, password }) {
  const admin = postgres({
    host: "127.0.0.1",
    port,
    username: "urban_qa",
    password,
    database: "postgres",
    ssl: false,
    max: 2,
  });
  const databaseName = `auth_upgrade_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  let staging;

  try {
    await admin.unsafe(`create database ${databaseName}`);
    staging = postgres({
      host: "127.0.0.1",
      port,
      username: "urban_qa",
      password,
      database: databaseName,
      ssl: false,
      max: 4,
    });

    await staging.unsafe(`
      create schema auth;
      create table auth.users(
        id uuid primary key,
        email text,
        raw_user_meta_data jsonb not null default '{}'::jsonb,
        email_confirmed_at timestamptz,
        is_anonymous boolean not null default false,
        banned_until timestamptz
      );
      create table auth.identities(
        id uuid primary key,
        user_id uuid not null references auth.users(id) on delete cascade,
        provider_id text not null,
        provider text not null,
        identity_data jsonb not null default '{}'::jsonb,
        unique(provider,provider_id)
      );
      create table auth.mfa_factors(
        user_id uuid references auth.users(id), status text, factor_type text
      );
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      create function auth.jwt() returns jsonb language sql stable as $$
        select jsonb_build_object('aal',current_setting('request.jwt.claim.aal',true))
      $$;
      grant usage on schema auth to authenticated, anon;
      create schema realtime;
      create table realtime.messages(
        extension text not null, topic text not null, payload jsonb not null default '{}'::jsonb
      );
      alter table realtime.messages enable row level security;
      grant usage on schema realtime to authenticated, anon;
      grant select,insert on realtime.messages to authenticated;
      create function realtime.topic() returns text language sql stable as $$
        select current_setting('realtime.topic',true)
      $$;
      create publication supabase_realtime;
    `);
    await staging.unsafe(
      readFileSync(repositoryFile("drizzle/migrations/0000_core_booking_platform.sql"), "utf8"),
    );

    const ids = Object.fromEntries(
      [
        "owner",
        "customerA",
        "customerB",
        "supportA",
        "supportB",
        "propertyStaff",
        "propertyAdmin",
        "roleTarget",
      ].map((name) => [name, randomUUID()]),
    );
    const users = Object.values(ids);
    await staging`
      insert into auth.users(id,email,email_confirmed_at,is_anonymous)
      select id, 'qa-' || id::text || '@example.invalid', now(), false
      from unnest(${users}::uuid[]) as generated(id)
    `;
    await staging`
      insert into auth.mfa_factors(user_id,status,factor_type)
      select id,'verified','totp' from unnest(${[
        ids.owner,
        ids.supportA,
        ids.supportB,
        ids.propertyStaff,
        ids.propertyAdmin,
        ids.roleTarget,
      ]}::uuid[]) as generated(id)
    `;
    await staging`insert into public.user_roles(user_id,role,property_id)
      values(${ids.owner},'owner',null),(${ids.supportA},'support',null),
        (${ids.supportB},'support',null)`;

    const applyFile = (path) => staging.begin((tx) => tx.unsafe(sqlFile(path)));
    const restoreConversationMemberPolicy = () =>
      staging.unsafe(`create policy "Read member conversations" on public.conversations
        for select to authenticated using ((select public.access_thread(id)))`);
    await applyFile("docs/managed-proposals/001_access_contract.sql");

    const [destination] = await staging`
      insert into public.destinations(name,slug,country,timezone)
      values('Authorization QA','authorization-qa','QA','UTC') returning id`;
    const [publicProperty, propertyA, propertyB] = await staging`
      insert into public.properties(name,slug,property_type,destination_id,timezone,currency,status)
      values
        ('Public QA','public-qa','loft',${destination.id},'UTC','PHP','published'),
        ('Draft A QA','draft-a-qa','loft',${destination.id},'UTC','PHP','draft'),
        ('Draft B QA','draft-b-qa','loft',${destination.id},'UTC','PHP','draft')
      returning id,slug`;
    const [publicUnit, propertyAUnit, propertyAInactiveUnit, propertyBUnit] = await staging`
      insert into public.units(property_id,name,base_price_minor,is_active)
      values
        (${publicProperty.id},'Public unit',10000,true),
        (${propertyA.id},'Assigned draft unit',10000,true),
        (${propertyA.id},'Assigned inactive unit',10000,false),
        (${propertyB.id},'Unrelated draft unit',10000,true)
      returning id,name`;
    const [publicImage, propertyAImage, propertyBImage] = await staging`
      insert into public.property_images(property_id,url,alt,sort_order)
      values
        (${publicProperty.id},'https://example.invalid/public.webp','Public image',0),
        (${propertyA.id},'https://example.invalid/draft-a.webp','Assigned draft image',0),
        (${propertyB.id},'https://example.invalid/draft-b.webp','Unrelated draft image',0)
      returning id,property_id`;
    await staging`insert into public.user_roles(user_id,role,property_id)
      values(${ids.propertyStaff},'staff',${propertyA.id}),
        (${ids.propertyAdmin},'admin',${propertyA.id})`;

    const [booking] = await staging`
      insert into public.bookings(
        reference,property_id,user_id,guest_name,guest_email,guest_token_hash,status,
        arrival,departure,currency,total_minor,deposit_minor,quote
      ) values (
        ${`QA-${randomUUID().slice(0, 12)}`},${propertyA.id},${ids.customerA},'QA Guest',
        'qa-guest@example.invalid','qa-token-hash','confirmed','2032-01-10','2032-01-12',
        'PHP',20000,10000,'{}'
      ) returning id`;
    const [payment] = await staging`
      insert into public.payments(
        booking_id,provider,provider_ref,kind,status,amount_minor,currency,idempotency_key
      ) values(${booking.id},'synthetic','baseline','deposit','paid',10000,'PHP',${randomUUID()})
      returning id`;
    await staging`insert into public.payment_events(
        payment_id,provider,event_id,event_type,outcome,payload
      ) values(${payment.id},'synthetic','baseline-event','payment.confirmed','accepted','{}'::jsonb)`;
    const asUser = (user, action, aal = "aal2") =>
      staging.begin(async (tx) => {
        await tx`set local role authenticated`;
        await tx`select set_config('request.jwt.claim.sub',${user},true)`;
        await tx`select set_config('request.jwt.claim.aal',${aal},true)`;
        return action(tx);
      });
    const [bookingThread] =
      await staging`insert into public.conversations(user_id,subject,booking_id)
      values(${ids.customerA},'Assigned booking thread',${booking.id}) returning id`;
    const [openThread] = await staging`insert into public.conversations(user_id,subject)
      values(${ids.customerA},'Unassigned open thread') returning id`;
    const [message] = await asUser(
      ids.customerA,
      (tx) =>
        tx`insert into public.messages(conversation_id,sender_id,sender_role,body,client_id)
        values(${bookingThread.id},${ids.customerA},'guest','Preserved baseline message','qa-original')
        returning id`,
    );

    // Model the operator-described pre-upgrade owner and role-audit contract.
    await staging.unsafe(`
      create table public.role_change_audit(
        id bigint generated by default as identity primary key,
        changed_at timestamptz not null default clock_timestamp(),
        actor_id uuid,
        operator_ref text,
        target_id uuid not null,
        action text not null check(action in ('INSERT','UPDATE','DELETE')),
        old_role public.app_role,
        new_role public.app_role,
        old_property_id uuid,
        new_property_id uuid
      );
      alter table public.role_change_audit enable row level security;
      grant select on public.role_change_audit to authenticated,service_role;
      create policy "Owners inspect role history" on public.role_change_audit
        for select to authenticated using (
          exists(select 1 from public.user_roles r where r.user_id=auth.uid()
            and r.role='owner' and r.property_id is null) and (auth.jwt()->>'aal')='aal2'
        );
      create function public.guard_role_change() returns trigger
        language plpgsql security definer set search_path='' as $$ begin return new; end $$;
      create trigger guard_role_change before insert or update or delete on public.user_roles
        for each row execute function public.guard_role_change();
      create function public.bootstrap_first_owner(p_target uuid,p_reason text)
        returns uuid language sql security definer set search_path='' as $$
          select null::uuid
        $$;
      revoke all on function public.bootstrap_first_owner(uuid,text)
        from public,anon,authenticated;
      grant execute on function public.bootstrap_first_owner(uuid,text) to service_role;
      insert into public.role_change_audit(
        actor_id,operator_ref,target_id,action,old_role,new_role,old_property_id,new_property_id
      ) values(null,'historical-baseline','${ids.owner}','INSERT',null,'owner',null,null);
    `);
    // Restore the two exact reported helper defects after the hardened baseline
    // is prepared; the other pre-existing policies remain the hardened set.
    await staging.unsafe(`
      create or replace function public.access_property_manager(p_property uuid)
      returns boolean language sql stable security definer set search_path='' as $$
        select public.access_verified_staff_identity() and exists(
          select 1 from public.user_roles r where r.user_id=auth.uid()
            and r.property_id=p_property and r.role='admin'
        )
      $$;
      create or replace function public.access_thread(p_thread uuid)
      returns boolean language sql stable security definer set search_path='' as $$
        select exists(select 1 from public.conversations c where c.id=p_thread and (
          c.user_id=auth.uid() or public.access_global_manager()
          or (public.access_global_desk() and
            (c.assigned_to=auth.uid() or c.status='open'))
          or (c.booking_id is not null and exists(
            select 1 from public.bookings b where b.id=c.booking_id
              and public.access_property_manager(b.property_id)
          ))
        ))
      $$;
      drop policy "Assigned property staff read allocations" on public.unit_allocations;
      drop policy "Read published own or managed reviews" on public.reviews;
      drop policy "Managers read subscribers" on public.newsletter_subscribers;
      drop policy "Managers read settings" on public.site_settings;
      create policy "Staff read allocations" on public.unit_allocations
        for select to authenticated using(public.is_staff(auth.uid()));
      create policy "Signed-in reads published, own, staff all" on public.reviews
        for select to authenticated using(status='published' or user_id=auth.uid()
          or public.is_staff(auth.uid()));
      create policy "Staff read subscribers" on public.newsletter_subscribers
        for select to authenticated using(public.is_staff(auth.uid()));
      create policy "Staff read settings" on public.site_settings
        for select to authenticated using(public.is_staff(auth.uid()));
    `);

    const preflight = await staging.unsafe(
      readFileSync(repositoryFile("scripts/hosted-authorization-upgrade-preflight.sql"), "utf8"),
    );
    assert.equal(preflight.length, 1);
    assert.equal(preflight[0].preflight.baseline_matches_reported_staging_state, true);
    assert.equal(preflight[0].preflight.global_owner_count, 1);
    assert.equal(preflight[0].preflight.eligible_global_owner_count, 1);
    assert.equal(preflight[0].preflight.retained_role_audit_rows, 1);

    const [originalOwnerRole] = await staging`
      select id,user_id,role,property_id,created_at from public.user_roles
      where user_id=${ids.owner} and role='owner' and property_id is null`;
    const [originalAudit] = await staging`
      select id,changed_at,actor_id,operator_ref,target_id,action,old_role,new_role,
        old_property_id,new_property_id
      from public.role_change_audit`;
    const [originalBooking] = await staging`select to_jsonb(b) as row from public.bookings b
      where b.id=${booking.id}`;
    const [originalPayment] = await staging`select to_jsonb(p) as row from public.payments p
      where p.id=${payment.id}`;
    const [originalMessage] = await staging`select id,conversation_id,sender_id,sender_role,body,
      client_id,created_at from public.messages where id=${message.id}`;
    const initialPolicies = Array.from(
      await staging`
      select schemaname,tablename,policyname,roles,cmd,qual,with_check
      from pg_policies where schemaname='public'
        and tablename=any(array['user_roles','profiles','properties','property_images','units',
          'destinations','bookings','booking_units','booking_events','payments','payment_events',
          'conversations','messages','wishlists','faqs','announcements','promotions'])
        and policyname not in ('Staff read allocations',
          'Signed-in reads published, own, staff all','Staff read subscribers','Staff read settings')
      order by tablename,policyname`,
    );
    const [initialCounts] = await staging`
      select (select count(*)::int from auth.users) as users,
        (select count(*)::int from public.user_roles) as roles,
        (select count(*)::int from public.properties) as properties,
        (select count(*)::int from public.bookings) as bookings,
        (select count(*)::int from public.payments) as payments,
        (select count(*)::int from public.payment_events) as payment_events,
        (select count(*)::int from public.conversations) as conversations,
        (select count(*)::int from public.messages) as messages`;

    // A definition outside both reviewed shapes must abort the whole helper
    // transaction. The deliberately false helper is restored immediately.
    await staging.unsafe(`create or replace function public.access_property_manager(p_property uuid)
      returns boolean language sql stable security definer set search_path='' as $$ select false $$`);
    const [unexpectedDefinition] = await staging`
      select pg_get_functiondef('public.access_property_manager(uuid)'::regprocedure) as body`;
    await assert.rejects(
      applyFile("docs/managed-proposals/012_hosted_access_helpers.sql"),
      /ACCESS_HELPER_DEFINITION_DRIFT_REVIEW_REQUIRED/,
    );
    assert.equal(
      (
        await staging`select pg_get_functiondef('public.access_property_manager(uuid)'::regprocedure) as body`
      )[0].body,
      unexpectedDefinition.body,
      "Schema drift must abort without changing helper definitions.",
    );
    await staging.unsafe(`create or replace function public.access_property_manager(p_property uuid)
      returns boolean language sql stable security definer set search_path='' as $$
        select public.access_verified_staff_identity() and exists(
          select 1 from public.user_roles r where r.user_id=auth.uid()
            and r.property_id=p_property and r.role='admin'
        )
      $$`);

    await applyFile("docs/managed-proposals/012_hosted_access_helpers.sql");

    // Proposal 016 must reject any unreviewed financial reader without
    // disturbing the existing policy state, then close the known support leak.
    await staging.unsafe(`create policy "Unreviewed payment reader" on public.payments
      for select to authenticated using (true)`);
    await assert.rejects(
      applyFile("docs/managed-proposals/016_financial_access_reconciliation.sql"),
      /FINANCIAL_ACCESS_POLICY_DRIFT/,
      "The financial policy proposal must refuse unknown applicable readers.",
    );
    const [unreviewedPolicy] = await staging`select count(*)::int as n from pg_policies
        where schemaname='public' and tablename='payments'
          and policyname='Unreviewed payment reader'`;
    assert.equal(
      unreviewedPolicy.n,
      1,
      "A rejected financial-policy drift check must not remove the unexpected policy.",
    );
    await staging.unsafe(`drop policy "Unreviewed payment reader" on public.payments`);
    await applyFile("docs/managed-proposals/016_financial_access_reconciliation.sql");
    await applyFile("docs/managed-proposals/016_financial_access_reconciliation.sql");
    const customerPaymentRead = await asUser(
      ids.customerA,
      (tx) => tx`select id from public.payments where id=${payment.id}`,
    );
    const ownerPaymentReads = await asUser(ids.owner, async (tx) => ({
      payments: (await tx`select id from public.payments where id=${payment.id}`).length,
      events: (
        await tx`select id from public.payment_events
          where payment_id=${payment.id} and event_id='baseline-event'`
      ).length,
    }));
    const supportPaymentReads = await asUser(ids.supportA, async (tx) => ({
      payments: (await tx`select id from public.payments where id=${payment.id}`).length,
      events: (
        await tx`select id from public.payment_events
          where payment_id=${payment.id} and event_id='baseline-event'`
      ).length,
    }));
    assert.equal(
      customerPaymentRead.length,
      1,
      "Customers retain access to their own payment rows.",
    );
    assert.deepEqual(ownerPaymentReads, { payments: 1, events: 1 });
    assert.deepEqual(
      supportPaymentReads,
      { payments: 0, events: 0 },
      "Support must not read customer payment data or provider event payloads.",
    );
    await applyFile("docs/managed-proposals/015_profile_provisioning.sql");
    await applyFile("docs/managed-proposals/002_owner_controls.sql");
    await applyFile("docs/managed-proposals/003_support_routing.sql");

    // Recreate the reported legacy conversation reader. Proposal 005 must
    // replace it before proposal 013 is allowed to publish the table.
    await staging.unsafe(`drop policy "Read member conversations" on public.conversations;
      create policy "Read own conversations, staff all" on public.conversations
        for select to authenticated using (
          user_id=(select auth.uid()) or (select public.is_staff((select auth.uid())))
        )`);
    await applyFile("docs/managed-proposals/005_hosted_authorization_reconciliation.sql");

    assert.equal(
      (
        await staging`select count(*)::int as n from pg_policies where schemaname='public'
        and tablename='conversations' and policyname='Read member conversations'
        and cmd='SELECT' and roles=ARRAY['authenticated']::name[]
        and position('access_thread' in lower(coalesce(qual,'')))>0`
      )[0].n,
      1,
      "Proposal 005 installs member-scoped conversation SELECT before publication.",
    );
    assert.equal(
      (
        await staging`select count(*)::int as n from pg_publication_tables
        where pubname='supabase_realtime' and schemaname='public'
          and tablename='conversations'`
      )[0].n,
      0,
      "Proposal 003 must not publish conversations before the member policy exists.",
    );

    await staging.unsafe(`drop policy "Read member conversations" on public.conversations`);
    await assert.rejects(
      applyFile("docs/managed-proposals/013_hosted_realtime_publication.sql"),
      /CONVERSATION_PUBLICATION_WITHOUT_MEMBER_SELECT_POLICY/,
      "Proposal 013 must reject an unpublished conversation table without its membership policy.",
    );
    assert.equal(
      (
        await staging`select count(*)::int as n from pg_publication_tables
        where pubname='supabase_realtime' and schemaname='public'
          and tablename='conversations'`
      )[0].n,
      0,
      "A failed authorization guard must leave the unpublished table out of the publication.",
    );
    await restoreConversationMemberPolicy();
    await applyFile("docs/managed-proposals/013_hosted_realtime_publication.sql");

    const [postflight] = await staging.unsafe(
      readFileSync(repositoryFile("scripts/hosted-authorization-upgrade-postflight.sql"), "utf8"),
    );
    assert.equal(postflight.postflight.database_postflight_pass, true);
    assert.equal(postflight.postflight.global_owner_count, 1);
    assert.equal(postflight.postflight.eligible_global_owner_count, 1);
    assert.equal(postflight.postflight.retained_role_audit_rows, 1);
    assert.equal(postflight.postflight.payments_rls_enabled, true);
    assert.equal(postflight.postflight.payment_events_rls_enabled, true);
    assert.equal(postflight.postflight.payments_policy_ready, true);
    assert.equal(postflight.postflight.payment_events_policy_ready, true);
    assert.equal(postflight.postflight.financial_grants_safe, true);
    const [profilePostflight] = await staging.unsafe(
      readFileSync(repositoryFile("scripts/hosted-profile-provisioning-postflight.sql"), "utf8"),
    );
    assert.equal(
      profilePostflight.profile_provisioning_postflight.profile_provisioning_postflight_pass,
      true,
    );

    // The same guard rejects an already-published table if its membership
    // policy is absent, while the failed transaction preserves publication.
    await staging.unsafe(`drop policy "Read member conversations" on public.conversations`);
    await assert.rejects(
      applyFile("docs/managed-proposals/013_hosted_realtime_publication.sql"),
      /CONVERSATION_PUBLICATION_WITHOUT_MEMBER_SELECT_POLICY/,
      "Proposal 013 must reject an already-published table without its membership policy.",
    );
    assert.equal(
      (
        await staging`select count(*)::int as n from pg_publication_tables
        where pubname='supabase_realtime' and schemaname='public'
          and tablename='conversations'`
      )[0].n,
      1,
      "Guard rejection must preserve the pre-existing publication membership.",
    );
    await restoreConversationMemberPolicy();
    assert.deepEqual(
      (
        await staging`select id,user_id,role,property_id,created_at from public.user_roles
        where user_id=${ids.owner} and role='owner' and property_id is null`
      )[0],
      originalOwnerRole,
      "The pre-existing owner grant must remain byte-for-byte unchanged.",
    );
    assert.deepEqual(
      (
        await staging`select id,changed_at,actor_id,operator_ref,target_id,action,old_role,new_role,
        old_property_id,new_property_id from public.role_change_audit`
      )[0],
      originalAudit,
      "The existing audit event must remain unchanged after the additive schema upgrade.",
    );
    assert.deepEqual(
      (await staging`select to_jsonb(b) as row from public.bookings b where b.id=${booking.id}`)[0]
        .row,
      originalBooking.row,
    );
    assert.deepEqual(
      (await staging`select to_jsonb(p) as row from public.payments p where p.id=${payment.id}`)[0]
        .row,
      originalPayment.row,
    );
    assert.deepEqual(
      (
        await staging`select id,conversation_id,sender_id,sender_role,body,client_id,created_at
        from public.messages where id=${message.id}`
      )[0],
      originalMessage,
    );
    assert.deepEqual(
      (
        await staging`select (select count(*)::int from auth.users) as users,
        (select count(*)::int from public.user_roles) as roles,
        (select count(*)::int from public.properties) as properties,
        (select count(*)::int from public.bookings) as bookings,
        (select count(*)::int from public.payments) as payments,
        (select count(*)::int from public.payment_events) as payment_events,
        (select count(*)::int from public.conversations) as conversations,
        (select count(*)::int from public.messages) as messages`
      )[0],
      initialCounts,
    );

    // Reapply the full ordered package to prove idempotent target-state handling.
    await applyFile("docs/managed-proposals/012_hosted_access_helpers.sql");
    await applyFile("docs/managed-proposals/016_financial_access_reconciliation.sql");
    await applyFile("docs/managed-proposals/015_profile_provisioning.sql");
    await applyFile("docs/managed-proposals/002_owner_controls.sql");
    await applyFile("docs/managed-proposals/003_support_routing.sql");
    await applyFile("docs/managed-proposals/005_hosted_authorization_reconciliation.sql");
    await applyFile("docs/managed-proposals/013_hosted_realtime_publication.sql");
    const [reappliedPostflight] = await staging.unsafe(
      readFileSync(repositoryFile("scripts/hosted-authorization-upgrade-postflight.sql"), "utf8"),
    );
    assert.equal(reappliedPostflight.postflight.database_postflight_pass, true);
    assert.equal(reappliedPostflight.postflight.global_owner_count, 1);
    assert.equal(reappliedPostflight.postflight.payments_policy_ready, true);
    assert.equal(reappliedPostflight.postflight.payment_events_policy_ready, true);
    assert.deepEqual(
      (
        await staging`select id,user_id,role,property_id,created_at from public.user_roles
        where user_id=${ids.owner} and role='owner' and property_id is null`
      )[0],
      originalOwnerRole,
    );
    assert.deepEqual(
      (
        await staging`select id,changed_at,actor_id,operator_ref,target_id,action,old_role,new_role,
        old_property_id,new_property_id from public.role_change_audit`
      )[0],
      originalAudit,
    );
    assert.deepEqual(
      (
        await staging`select (select count(*)::int from auth.users) as users,
        (select count(*)::int from public.user_roles) as roles,
        (select count(*)::int from public.properties) as properties,
        (select count(*)::int from public.bookings) as bookings,
        (select count(*)::int from public.payments) as payments,
        (select count(*)::int from public.payment_events) as payment_events,
        (select count(*)::int from public.conversations) as conversations,
        (select count(*)::int from public.messages) as messages`
      )[0],
      initialCounts,
    );

    const preservedPolicies = Array.from(
      await staging`
      select schemaname,tablename,policyname,roles,cmd,qual,with_check
      from pg_policies where schemaname='public'
        and tablename=any(array['user_roles','profiles','properties','property_images','units',
          'destinations','bookings','booking_units','booking_events','payments','payment_events',
          'conversations','messages','wishlists','faqs','announcements','promotions'])
        and policyname not in ('Staff read allocations',
          'Signed-in reads published, own, staff all','Staff read subscribers','Staff read settings',
          'Assigned property staff read allocations','Read published own or managed reviews',
          'Managers read subscribers','Managers read settings',
          'Authenticated read public or assigned properties',
          'Authenticated read public or assigned property images',
          'Authenticated read public or assigned units')
      order by tablename,policyname`,
    );
    const baselinePreserved = initialPolicies.filter(
      ({ tablename, policyname }) =>
        !(
          (tablename === "properties" && policyname === "Signed-in reads published, staff all") ||
          (tablename === "property_images" && policyname === "Signed-in reads images") ||
          (tablename === "units" && policyname === "Signed-in reads units")
        ),
    );
    assert.deepEqual(preservedPolicies, baselinePreserved);

    await asUser(ids.owner, async (tx) => {
      assert.equal(
        (await tx`select public.owner_bootstrap_status() as status`)[0].status,
        "owner_active",
      );
      assert.equal(
        (
          await tx`select has_function_privilege('authenticated',
          'public.bootstrap_first_owner()','EXECUTE') as allowed`
        )[0].allowed,
        true,
      );
      assert.equal(
        (await tx`select public.access_property_manager(${propertyA.id}) as allowed`)[0].allowed,
        false,
        "A global owner does not acquire property assignment scope through this helper.",
      );
      assert.equal((await tx`select public.access_global_manager() as allowed`)[0].allowed, true);
    });
    assert.equal(
      (
        await staging`select has_function_privilege('service_role',
        'public.bootstrap_first_owner()','EXECUTE') as allowed`
      )[0].allowed,
      false,
      "The caller-bound bootstrap is not a service-role endpoint.",
    );
    assert.equal(
      (
        await staging`select to_regprocedure('public.bootstrap_first_owner(uuid,text)') is null as removed`
      )[0].removed,
      true,
    );
    await assert.rejects(
      asUser(ids.customerA, (tx) => tx`select public.bootstrap_first_owner()`),
      /BOOTSTRAP_NOT_AUTHORIZED/,
    );

    // Public stays on published/active inventory; customers get no draft data;
    // staff and admins see only inventory assigned to their property.
    await asUser(ids.customerA, async (tx) => {
      assert.equal(
        (await tx`select id from public.properties where id=${publicProperty.id}`).length,
        1,
      );
      assert.equal((await tx`select id from public.properties where id=${propertyA.id}`).length, 0);
      assert.equal((await tx`select id from public.units where id=${publicUnit.id}`).length, 1);
      assert.equal((await tx`select id from public.units where id=${propertyAUnit.id}`).length, 0);
      assert.equal(
        (await tx`select id from public.units where id=${propertyAInactiveUnit.id}`).length,
        0,
      );
      assert.equal(
        (await tx`select id from public.property_images where id=${publicImage.id}`).length,
        1,
      );
      assert.equal(
        (await tx`select id from public.property_images where id=${propertyAImage.id}`).length,
        0,
      );
    });
    await staging.begin(async (tx) => {
      await tx`set local role anon`;
      assert.equal(
        (await tx`select id from public.properties where id=${publicProperty.id}`).length,
        1,
      );
      assert.equal((await tx`select id from public.properties where id=${propertyA.id}`).length, 0);
      assert.equal((await tx`select id from public.units where id=${publicUnit.id}`).length, 1);
      assert.equal((await tx`select id from public.units where id=${propertyAUnit.id}`).length, 0);
      assert.equal(
        (await tx`select id from public.property_images where id=${publicImage.id}`).length,
        1,
      );
      assert.equal(
        (await tx`select id from public.property_images where id=${propertyAImage.id}`).length,
        0,
      );
    });
    for (const user of [ids.propertyStaff, ids.propertyAdmin]) {
      await asUser(user, async (tx) => {
        assert.equal(
          (await tx`select public.access_property_manager(${propertyA.id}) as allowed`)[0].allowed,
          true,
        );
        assert.equal(
          (await tx`select public.access_property_manager(${propertyB.id}) as allowed`)[0].allowed,
          false,
        );
        assert.equal(
          (await tx`select id from public.properties where id=${propertyA.id}`).length,
          1,
        );
        assert.equal(
          (await tx`select id from public.properties where id=${propertyB.id}`).length,
          0,
        );
        assert.equal(
          (await tx`select id from public.units where id=${propertyAUnit.id}`).length,
          1,
        );
        assert.equal(
          (await tx`select id from public.units where id=${propertyAInactiveUnit.id}`).length,
          1,
        );
        assert.equal(
          (await tx`select id from public.units where id=${propertyBUnit.id}`).length,
          0,
        );
        assert.equal(
          (await tx`select id from public.property_images where id=${propertyAImage.id}`).length,
          1,
        );
        assert.equal(
          (await tx`select id from public.property_images where id=${propertyBImage.id}`).length,
          0,
        );
      });
    }

    await asUser(ids.supportA, async (tx) => {
      assert.equal(
        (await tx`select public.access_thread(${openThread.id}) as allowed`)[0].allowed,
        false,
      );
      assert.equal(
        (await tx`select public.access_thread(${bookingThread.id}) as allowed`)[0].allowed,
        false,
      );
      assert.equal(
        (await tx`select id from public.conversations where user_id=${ids.customerA}`).length,
        0,
      );
    });
    await asUser(
      ids.customerA,
      (tx) => tx`select public.mark_conversation_read(${bookingThread.id},${message.id})`,
    );
    await assert.rejects(
      asUser(
        ids.customerB,
        (tx) => tx`select public.mark_conversation_read(${bookingThread.id},${message.id})`,
      ),
      /FORBIDDEN/,
    );
    await assert.rejects(
      asUser(
        ids.supportA,
        (tx) =>
          tx`select public.support_route_conversation(${bookingThread.id},null,${ids.supportB},'Not a supervisor')`,
      ),
      /FORBIDDEN/,
    );
    await asUser(
      ids.owner,
      (tx) =>
        tx`select public.support_route_conversation(
        ${bookingThread.id},null,${ids.supportA},'QA named support assignment'
      )`,
    );
    await asUser(ids.supportA, async (tx) => {
      assert.equal(
        (await tx`select public.access_thread(${bookingThread.id}) as allowed`)[0].allowed,
        true,
      );
      assert.equal(
        (await tx`select id from public.messages where conversation_id=${bookingThread.id}`).length,
        1,
      );
      await tx`select public.mark_conversation_read(${bookingThread.id},${message.id})`;
      assert.equal(
        (
          await tx`select id from public.support_assignment_notifications
        where conversation_id=${bookingThread.id} and notification_kind='assigned'`
        ).length,
        1,
      );
    });
    await asUser(
      ids.owner,
      (tx) =>
        tx`select public.support_route_conversation(
        ${bookingThread.id},${ids.supportA},${ids.supportB},'QA supervisor reassignment'
      )`,
    );
    await asUser(ids.supportA, async (tx) => {
      assert.equal(
        (await tx`select public.access_thread(${bookingThread.id}) as allowed`)[0].allowed,
        false,
      );
      assert.equal(
        (await tx`select id from public.messages where conversation_id=${bookingThread.id}`).length,
        0,
      );
      assert.equal(
        (
          await tx`select id from public.support_assignment_notifications
        where conversation_id=${bookingThread.id} and notification_kind='revoked'`
        ).length,
        1,
      );
    });
    await asUser(ids.supportB, async (tx) => {
      assert.equal(
        (await tx`select public.access_thread(${bookingThread.id}) as allowed`)[0].allowed,
        true,
      );
      await tx`select public.mark_conversation_read(${bookingThread.id},${message.id})`;
    });
    await assert.rejects(
      asUser(
        ids.supportA,
        (tx) => tx`select public.mark_conversation_read(${bookingThread.id},${message.id})`,
      ),
      /FORBIDDEN/,
    );

    const asRealtimeUser = (user, topic, action, aal = "aal2") =>
      staging.begin(async (tx) => {
        await tx`set local role authenticated`;
        await tx`select set_config('request.jwt.claim.sub',${user},true)`;
        await tx`select set_config('request.jwt.claim.aal',${aal},true)`;
        await tx`select set_config('realtime.topic',${topic},true)`;
        return action(tx);
      });
    const privateTopic = `typing:${bookingThread.id}`;
    await staging`insert into realtime.messages(extension,topic,payload)
      values('broadcast',${privateTopic},'{}')`;
    assert.equal(
      (
        await asRealtimeUser(
          ids.customerA,
          privateTopic,
          (tx) => tx`select topic from realtime.messages`,
        )
      ).length,
      1,
    );
    assert.equal(
      (
        await asRealtimeUser(
          ids.customerB,
          privateTopic,
          (tx) => tx`select topic from realtime.messages`,
        )
      ).length,
      0,
    );
    await assert.rejects(
      asRealtimeUser(
        ids.customerB,
        privateTopic,
        (tx) => tx`insert into realtime.messages(extension,topic)
        values('broadcast',${privateTopic})`,
      ),
      /row-level security/,
    );
    await asRealtimeUser(
      ids.supportB,
      privateTopic,
      (tx) => tx`select topic from realtime.messages`,
    );
    await staging`update auth.users set banned_until=now()+interval '5 minutes' where id=${ids.supportB}`;
    assert.equal(
      (
        await asUser(
          ids.supportB,
          (tx) => tx`select public.access_thread(${bookingThread.id}) as allowed`,
        )
      )[0].allowed,
      false,
    );
    assert.equal(
      (
        await asRealtimeUser(
          ids.supportB,
          privateTopic,
          (tx) => tx`select topic from realtime.messages`,
        )
      ).length,
      0,
      "A later authorization query fails after staff suspension.",
    );
    await staging`update auth.users set banned_until=null where id=${ids.supportB}`;
    await staging`delete from auth.mfa_factors where user_id=${ids.supportB}`;
    assert.equal(
      (
        await asUser(
          ids.supportB,
          (tx) => tx`select public.access_thread(${bookingThread.id}) as allowed`,
        )
      )[0].allowed,
      false,
    );
    await staging`insert into auth.mfa_factors(user_id,status,factor_type)
      values(${ids.supportB},'verified','totp')`;
    assert.equal(
      (
        await asUser(
          ids.supportB,
          (tx) => tx`select public.access_thread(${bookingThread.id}) as allowed`,
          "aal1",
        )
      )[0].allowed,
      false,
    );
    const publicationMembers = await staging`
      select tablename from pg_publication_tables where pubname='supabase_realtime'
        and schemaname='public' and tablename=any(array[
          'messages','conversations','support_assignment_notifications'
        ]) order by tablename`;
    assert.deepEqual(
      publicationMembers.map((row) => row.tablename),
      ["conversations", "messages", "support_assignment_notifications"],
    );
    await asUser(
      ids.owner,
      (tx) => tx`select public.change_global_role(
      ${ids.supportB},'support','revoke','qa-support-revocation-01','Baseline support revocation check')`,
    );
    assert.equal(
      (await staging`select assigned_to from public.conversations where id=${bookingThread.id}`)[0]
        .assigned_to,
      null,
      "Revoking the support role releases the active assignment.",
    );
    assert.equal(
      (
        await asUser(
          ids.supportB,
          (tx) => tx`select public.access_thread(${bookingThread.id}) as allowed`,
        )
      )[0].allowed,
      false,
    );
    await asUser(
      ids.owner,
      (tx) => tx`select public.change_global_role(
      ${ids.roleTarget},'staff','grant','qa-hosted-baseline-01','Baseline upgrade audit check')`,
    );
    await asUser(
      ids.owner,
      (tx) => tx`select public.change_global_role(
      ${ids.roleTarget},'staff','revoke','qa-hosted-baseline-02','Baseline upgrade audit check')`,
    );
    await assert.rejects(
      asUser(
        ids.customerA,
        (tx) => tx`select public.change_global_role(
        ${ids.customerB},'staff','grant','qa-hosted-baseline-deny','Customer access denial check')`,
      ),
      /OWNER_MFA_REQUIRED/,
    );
    assert.deepEqual(
      (
        await staging`select id,user_id,role,property_id,created_at from public.user_roles
        where user_id=${ids.owner} and role='owner' and property_id is null`
      )[0],
      originalOwnerRole,
      "Owner role lifecycle checks must not alter the pre-existing owner.",
    );

    const report = (
      await staging`select jsonb_build_object(
      'owner_role_preserved', true,
      'historical_audit_preserved', true,
      'existing_application_rows_preserved', true,
      'preserved_policy_count',${baselinePreserved.length}::int,
      'public_and_property_visibility_isolated', true,
      'assigned_support_and_revocation_verified', true,
      'private_typing_membership_and_suspension_verified', true,
      'owner_rpc_and_audit_checks_verified', true
    ) as result`
    )[0].result;
    console.log("PASS hosted reported-baseline upgrade simulation:", JSON.stringify(report));
  } finally {
    if (staging) await staging.end({ timeout: 5 });
    await admin.unsafe(`drop database if exists ${databaseName}`);
    await admin.end({ timeout: 5 });
  }
}
