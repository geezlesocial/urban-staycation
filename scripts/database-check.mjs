import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import postgres from "postgres";
import { runHostedAuthorizationBaselineCheck } from "./hosted-authorization-baseline-check.mjs";
import { runVendorApplicationFoundationCheck } from "./vendor-application-foundation-check.mjs";
import { runEmailDeliveryFoundationCheck } from "./email-delivery-foundation-check.mjs";
import { runUnitOperationalFoundationCheck } from "./unit-operational-foundation-check.mjs";
import { runRefundReconciliationCheck } from "./refund-reconciliation-check.mjs";
import { runPropertyGalleryDatabaseCheck } from "./property-gallery-database-check.mjs";
import { runMediaLibraryDatabaseCheck } from "./media-library-database-check.mjs";
import { runUnitMediaDatabaseCheck } from "./unit-media-database-check.mjs";
import { runVideoMediaDatabaseCheck } from "./video-media-database-check.mjs";
import { runVideoPublicationDatabaseCheck } from "./video-publication-database-check.mjs";
import { runRemoteMediaImportDatabaseCheck } from "./remote-media-import-database-check.mjs";
import { runVideoEmbedDatabaseCheck } from "./video-embed-database-check.mjs";
import { runPrivateAttachmentsDatabaseCheck } from "./private-attachments-database-check.mjs";
import { normalizePostgresCheckDefinition } from "./pg-check-constraint-normalization.mjs";

const root = realpathSync(tmpdir());
const work = mkdtempSync(join(root, "urban-isolated-"));
const data = join(work, "data");
const password = randomUUID();
// Stay below the Windows dynamic client-port range while keeping each test isolated.
const port = 20000 + Math.floor(Math.random() * 20000);
const requiredRlsScenarios = [
  "support_finance_and_sensitive_data_denied",
  "cross_property_booking_and_inventory_isolated",
  "non_assignee_transcript_and_mutation_denied",
  "assigned_support_transcript_allowed",
  "conversation_reassignment_revokes_previous_agent",
  "revoked_support_role_loses_access",
  "support_access_revoked_by_ban",
  "support_access_revoked_by_mfa",
  "property_staff_scope_matches_property",
  "global_manager_scope_is_global",
  "message_publication_uses_table_rls",
];
const completedRlsScenarios = new Set();
const run = (name, args) =>
  execFileSync(join(process.env.PG_BIN ?? "", name), args, {
    stdio: ["ignore", "ignore", "inherit"],
    windowsHide: true,
  });
let started = false;
let db;
try {
  const passfile = join(work, "init-password");
  writeFileSync(passfile, password, { mode: 0o600 });
  run("initdb", [
    "-D",
    data,
    "-A",
    "scram-sha-256",
    "-U",
    "urban_qa",
    "--pwfile",
    passfile,
    "--locale=C",
    "-E",
    "UTF8",
    "--no-sync",
  ]);
  rmSync(passfile);
  try {
    run("pg_ctl", [
      "-D",
      data,
      "-l",
      join(work, "postgres.log"),
      "-o",
      `-h 127.0.0.1 -p ${port} -c wal_level=logical -c fsync=off -c unix_socket_directories=`,
      "-w",
      "-t",
      "300",
      "start",
    ]);
  } catch (error) {
    const log = existsSync(join(work, "postgres.log"))
      ? readFileSync(join(work, "postgres.log"), "utf8")
      : "";
    console.error(
      log
        .split("\n")
        .filter((line) => /FATAL|could not bind|already in use/i.test(line))
        .slice(-3)
        .join("\n"),
    );
    throw error;
  }
  started = true;
  db = postgres({
    host: "127.0.0.1",
    port,
    username: "urban_qa",
    password,
    database: "postgres",
    ssl: false,
    max: 4,
  });
  assert.equal(realpathSync((await db`show data_directory`)[0].data_directory), realpathSync(data));
  await db.unsafe(`create role anon;create role authenticated;create role service_role bypassrls;
    create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,
      email_confirmed_at timestamptz,is_anonymous boolean not null default false,banned_until timestamptz);
    create table auth.identities(
      id uuid primary key,user_id uuid not null references auth.users(id) on delete cascade,
      provider_id text not null,provider text not null,identity_data jsonb not null default '{}'::jsonb,
      unique(provider,provider_id));
    create table auth.mfa_factors(user_id uuid references auth.users(id),status text,factor_type text);
    create table auth.sessions(
      id uuid primary key,user_id uuid not null references auth.users(id) on delete cascade,
      not_after timestamptz
    );
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('aal',current_setting('request.jwt.claim.aal',true),'role',current_setting('request.jwt.claim.role',true),'session_id',current_setting('request.jwt.claim.session_id',true))$$;
    grant usage on schema auth to authenticated,anon;
    create schema realtime;
    create table realtime.messages(extension text not null,topic text not null,payload jsonb not null default '{}'::jsonb);
    alter table realtime.messages enable row level security;
    grant usage on schema realtime to authenticated,anon;
    grant select,insert on realtime.messages to authenticated;
    create function realtime.topic() returns text language sql stable as
      $$select current_setting('realtime.topic',true)$$;
    create publication supabase_realtime;`);
  await db.unsafe(
    readFileSync(
      new URL("../drizzle/migrations/0000_core_booking_platform.sql", import.meta.url),
      "utf8",
    ),
  );
  // Preserve an existing profile while the managed proposal hardens automatic provisioning.
  const provisionedLegacyUser = randomUUID();
  await db`insert into auth.users(id,raw_user_meta_data)
    values(${provisionedLegacyUser},${JSON.stringify({ display_name: "Existing Profile" })}::jsonb)`;
  const legacyProfileBefore = (
    await db`select id,display_name,phone,marketing_consent,created_at,updated_at
      from profiles where id=${provisionedLegacyUser}`
  )[0];
  assert(
    legacyProfileBefore,
    "The existing profile fixture was not created by the baseline trigger.",
  );
  const profileProvisioningProposal = readFileSync(
    new URL("../docs/managed-proposals/015_profile_provisioning.sql", import.meta.url),
    "utf8",
  );
  await db.unsafe(`create role profile_provisioning_untrusted_test nologin;
    grant create on schema public to profile_provisioning_untrusted_test;
    alter function public.handle_new_user() owner to profile_provisioning_untrusted_test;`);
  const rejectedProfileProposalPath = join(work, "profile-provisioning-untrusted-owner.sql");
  writeFileSync(rejectedProfileProposalPath, profileProvisioningProposal);
  let rejectedProfileProposal;
  try {
    execFileSync(
      join(process.env.PG_BIN ?? "", process.platform === "win32" ? "psql.exe" : "psql"),
      [
        "-X",
        "--set=ON_ERROR_STOP=1",
        "--host=127.0.0.1",
        `--port=${port}`,
        "--username=urban_qa",
        "--dbname=postgres",
        "--file",
        rejectedProfileProposalPath,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PGPASSWORD: password, PGSSLMODE: "disable" },
        windowsHide: true,
      },
    );
  } catch (error) {
    rejectedProfileProposal = error;
  }
  assert.equal(
    rejectedProfileProposal?.status,
    3,
    `An unsafe SECURITY DEFINER owner must abort the proposal: ${rejectedProfileProposal?.stderr ?? "no error"}`,
  );
  assert.match(
    String(rejectedProfileProposal.stderr),
    /PROFILE_PROVISIONING_PREREQUISITE_MISSING: trusted trigger function owner cannot insert/,
  );
  assert.equal(
    (
      await db`select r.rolname from pg_proc p join pg_roles r on r.oid=p.proowner
      where p.oid='public.handle_new_user()'::regprocedure`
    )[0].rolname,
    "profile_provisioning_untrusted_test",
    "The rejected proposal must roll back without altering the existing function owner.",
  );
  await db.unsafe(`alter function public.handle_new_user() owner to urban_qa;
    revoke create on schema public from profile_provisioning_untrusted_test;
    drop role profile_provisioning_untrusted_test;`);
  await db.unsafe(profileProvisioningProposal);
  await db.unsafe(profileProvisioningProposal);
  assert.deepEqual(
    (
      await db`select id,display_name,phone,marketing_consent,created_at,updated_at
        from profiles where id=${provisionedLegacyUser}`
    )[0],
    legacyProfileBefore,
    "Profile provisioning must leave an existing profile unchanged.",
  );
  const profileProvisioningOwner = randomUUID();
  const profileProvisioningGuest = randomUUID();
  const profileProvisioningFallback = randomUUID();
  const ownerMetadata = { display_name: "  Owner display  ", full_name: "Ignored" };
  const guestMetadata = { display_name: "  ", full_name: "Guest full name", name: "Ignored" };
  const fallbackMetadata = { name: "F".repeat(140) };
  await db`insert into auth.users(id,raw_user_meta_data) values
    (${profileProvisioningOwner},${db.json(ownerMetadata)}::jsonb),
    (${profileProvisioningGuest},${db.json(guestMetadata)}::jsonb),
    (${profileProvisioningFallback},${db.json(fallbackMetadata)}::jsonb)`;
  await db`insert into auth.identities(id,user_id,provider_id,provider,identity_data) values
    (${randomUUID()},${profileProvisioningOwner},'owner-email','email','{}'::jsonb),
    (${randomUUID()},${profileProvisioningOwner},'owner-google','google','{}'::jsonb),
    (${randomUUID()},${profileProvisioningGuest},'guest-email','email','{}'::jsonb)`;
  assert.deepEqual(
    Array.from(
      await db`select id,raw_user_meta_data->>'display_name' as display_name,
        raw_user_meta_data->>'full_name' as full_name,raw_user_meta_data->>'name' as name
      from auth.users where id in
      (${profileProvisioningOwner},${profileProvisioningGuest},${profileProvisioningFallback}) order by id`,
    ),
    [
      { id: profileProvisioningOwner, ...ownerMetadata, name: null },
      { id: profileProvisioningGuest, ...guestMetadata },
      {
        id: profileProvisioningFallback,
        display_name: null,
        full_name: null,
        ...fallbackMetadata,
      },
    ].sort((a, b) => a.id.localeCompare(b.id)),
  );
  assert.deepEqual(
    Array.from(
      await db`select id,display_name from profiles where id in
      (${profileProvisioningOwner},${profileProvisioningGuest},${profileProvisioningFallback}) order by id`,
    ),
    [
      { id: profileProvisioningOwner, display_name: "Owner display" },
      { id: profileProvisioningGuest, display_name: "Guest full name" },
      { id: profileProvisioningFallback, display_name: "F".repeat(100) },
    ].sort((a, b) => a.id.localeCompare(b.id)),
  );
  assert.equal(
    (await db`select count(*)::int as count from profiles where id=${profileProvisioningOwner}`)[0]
      .count,
    1,
    "Multiple Auth identities must map to one profile keyed by auth.users.id.",
  );
  await Promise.all([
    db`insert into auth.users(id,raw_user_meta_data)
      values(${profileProvisioningOwner},${db.json(ownerMetadata)}::jsonb) on conflict(id) do nothing`,
    db`insert into auth.users(id,raw_user_meta_data)
      values(${profileProvisioningOwner},${db.json(ownerMetadata)}::jsonb) on conflict(id) do nothing`,
  ]);
  assert.equal(
    (await db`select count(*)::int as count from profiles where id=${profileProvisioningOwner}`)[0]
      .count,
    1,
    "Concurrent duplicate Auth registration retries must not create another profile.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from auth.identities where user_id=${profileProvisioningOwner}`
    )[0].count,
    2,
  );
  await assert.rejects(
    db`insert into auth.identities(id,user_id,provider_id,provider,identity_data)
      values(${randomUUID()},${profileProvisioningOwner},'owner-email','email','{}'::jsonb)`,
    /unique constraint|duplicate key/i,
  );
  await db`insert into profiles(id,display_name) values(${profileProvisioningOwner},'Duplicate')
    on conflict(id) do nothing`;
  assert.equal(
    (await db`select count(*)::int as count from profiles where id=${profileProvisioningOwner}`)[0]
      .count,
    1,
    "Repeated idempotent profile provisioning must not create a duplicate.",
  );
  assert.equal(
    (
      await db`select c.relrowsecurity as enabled from pg_class c
        where c.oid='public.profiles'::regclass`
    )[0].enabled,
    true,
    "Automatic provisioning must retain profile RLS.",
  );
  assert.equal(
    (
      await db`select p.proconfig @> array['search_path=""']::text[] as safe_search_path
        from pg_proc p where p.oid='public.handle_new_user()'::regprocedure`
    )[0].safe_search_path,
    true,
    "The SECURITY DEFINER trigger must pin an empty search_path.",
  );
  const profileFunctionAccess = (
    await db`select has_function_privilege('anon','public.handle_new_user()','EXECUTE') as anon_exec,
        has_function_privilege('authenticated','public.handle_new_user()','EXECUTE') as authenticated_exec,
        (select count(*)::int from pg_proc p cross join lateral aclexplode(
          coalesce(p.proacl,acldefault('f',p.proowner))) a
          where p.oid='public.handle_new_user()'::regprocedure
            and a.grantee not in (0,p.proowner)) as unexpected_direct_grants`
  )[0];
  assert.equal(profileFunctionAccess.anon_exec, false);
  assert.equal(profileFunctionAccess.authenticated_exec, false);
  assert.equal(profileFunctionAccess.unexpected_direct_grants, 0);
  assert.equal(
    (
      await db`select count(*)::int as count from pg_trigger t
        where t.tgrelid='auth.users'::regclass and t.tgname='on_auth_user_created'
          and not t.tgisinternal and t.tgtype=5 and t.tgenabled='O'
          and t.tgfoid='public.handle_new_user()'::regprocedure`
    )[0].count,
    1,
  );
  assert.equal((await db`select count(*) from user_roles`)[0].count, "0");
  console.log(
    "PASS profile provisioning proposal: idempotent, existing profile preserved, Auth UUID and multiple identities mapped, metadata fallback/length enforced, duplicate prevention, RLS retained, and direct trigger-function execution denied",
  );
  const owner = randomUUID(),
    guest = randomUUID(),
    other = randomUUID(),
    destination = randomUUID(),
    property = randomUUID(),
    unit = randomUUID();
  await db`insert into auth.users(id) values(${owner}),(${guest}),(${other})`;
  assert.equal((await db`select count(*) from user_roles`)[0].count, "0");
  await db`insert into user_roles(user_id,role) values(${owner},'owner')`;
  const asUser = (user, action, aal = "aal2") =>
    db.begin(async (sql) => {
      await sql`set local role authenticated`;
      await sql`select set_config('request.jwt.claim.sub',${user},true)`;
      await sql`select set_config('request.jwt.claim.aal',${aal},true)`;
      return action(sql);
    });
  await asUser(profileProvisioningGuest, async (sql) => {
    assert.deepEqual(
      Array.from(
        await sql`select id from profiles where id in (${profileProvisioningGuest},${profileProvisioningOwner}) order by id`,
      ),
      [{ id: profileProvisioningGuest }],
      "A customer may read only their own profile.",
    );
    assert.equal(
      (
        await sql`update profiles set display_name='Cross-user edit' where id=${profileProvisioningOwner} returning id`
      ).length,
      0,
      "RLS must prevent cross-user profile updates.",
    );
  });
  await assert.rejects(
    asUser(
      profileProvisioningGuest,
      (sql) =>
        sql`insert into profiles(id,display_name) values(${profileProvisioningOwner},'Unauthorized')`,
    ),
    /row-level security|permission denied/i,
  );
  const profileProvisioningPostflightSql = readFileSync(
    new URL("./hosted-profile-provisioning-postflight.sql", import.meta.url),
    "utf8",
  );
  const runProfileProvisioningPostflight = () =>
    db.begin(async (sql) => {
      await sql`set transaction read only`;
      return (await sql.unsafe(profileProvisioningPostflightSql))[0]
        .profile_provisioning_postflight;
    });
  const profileProvisioningPostflight = await runProfileProvisioningPostflight();
  assert.equal(
    profileProvisioningPostflight.profile_provisioning_postflight_pass,
    true,
    "The read-only profile provisioning postflight must accept the reviewed synthetic schema.",
  );
  await assert.rejects(
    db.begin(async (sql) => {
      await sql.unsafe("drop trigger on_auth_user_created on auth.users");
      const result = (await sql.unsafe(profileProvisioningPostflightSql))[0]
        .profile_provisioning_postflight;
      assert.equal(result.expected_profile_trigger_count, 0);
      assert.equal(result.profile_provisioning_postflight_pass, false);
      throw new Error("expected profile trigger negative test rollback");
    }),
    /expected profile trigger negative test rollback/,
  );
  assert.equal(
    (await runProfileProvisioningPostflight()).profile_provisioning_postflight_pass,
    true,
    "The deliberately failing profile postflight fixture must be fully rolled back.",
  );
  console.log(
    "PASS read-only profile provisioning postflight: positive schema acceptance, missing-trigger denial, and rollback preservation",
  );
  await asUser(owner, async (sql) => {
    await sql`insert into destinations(id,name,slug,country,timezone) values(${destination},'Test','test','Test','UTC')`;
    await sql`insert into properties(id,name,slug,property_type,destination_id,timezone,currency) values(${property},'Test','test','loft',${destination},'UTC','PHP')`;
    await sql`update properties set name='Edited',status='published' where id=${property}`;
    await sql`insert into units(id,property_id,name,base_price_minor) values(${unit},${property},'Test',10000)`;
  });

  // This proposal is loaded only into this freshly initialized disposable PostgreSQL instance.
  const mediaSchemaProposal = readFileSync(
    new URL("../docs/managed-proposals/011_media_library_schema.sql", import.meta.url),
    "utf8",
  );
  await db.unsafe(mediaSchemaProposal);
  await db.unsafe(mediaSchemaProposal);
  assert.equal(
    (await db`select count(*)::int as count from media_schema_versions where version=1`)[0].count,
    1,
  );
  assert.equal(
    (
      await db`select count(*)::int as count from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname in (
        'media_assets','media_upload_sessions','media_derivatives','media_usage_references',
        'media_collections','media_collection_items','media_processing_jobs','media_audit_events'
      ) and c.relrowsecurity`
    )[0].count,
    8,
  );
  assert.equal(
    (
      await db`select has_table_privilege('authenticated','public.media_assets','select') as allowed`
    )[0].allowed,
    false,
  );
  assert.equal(
    (await db`select has_table_privilege('anon','public.media_assets','select') as allowed`)[0]
      .allowed,
    false,
  );
  const mediaAsset = randomUUID();
  const mediaObjectPath = `${property}/${mediaAsset}.webp`;
  await db`insert into media_assets(
    id,owner_user_id,property_id,bucket,object_path,original_filename,mime_type,file_size_bytes,
    sha256_hex,width,height,alt_text,processing_status
  ) values (
    ${mediaAsset},${owner},${property},'property-images',${mediaObjectPath},'room.webp',
    'image/webp',2048,${"a".repeat(64)},1200,800,'Room photo','ready'
  )`;
  await assert.rejects(
    db`insert into media_assets(owner_user_id,property_id,bucket,object_path,original_filename,mime_type,file_size_bytes)
      values(${owner},${property},'public','invalid/path','bad.exe','application/octet-stream',10)`,
    /check constraint|violates check/i,
  );
  await assert.rejects(
    db`insert into media_assets(owner_user_id,property_id,bucket,object_path,original_filename,mime_type,file_size_bytes)
      values(${owner},${property},'property-images',${mediaObjectPath},'duplicate.webp','image/webp',10)`,
    /duplicate key|unique constraint/i,
  );
  const mediaSessionId = randomUUID();
  const sessionPath = `${property}/${randomUUID()}.webp`;
  await db`insert into media_upload_sessions(
    id,actor_user_id,purpose,property_id,bucket,object_path,original_filename,mime_type,
    expected_size_bytes,token_sha256_hex,expires_at
  ) values (
    ${mediaSessionId},${owner},'property-image',${property},'property-images',${sessionPath},
    'room.webp','image/webp',2048,${"b".repeat(64)},now()+interval '15 minutes'
  )`;
  await db`insert into media_usage_references(
    asset_id,target_kind,property_id,unit_id,slot_key,created_by
  ) values (${mediaAsset},'unit',${property},${unit},'gallery:0',${owner})`;
  const unrelatedProperty = randomUUID();
  await db`insert into properties(id,name,slug,property_type,destination_id,timezone,currency)
    values(${unrelatedProperty},'Scope test','scope-test','loft',${destination},'UTC','PHP')`;
  await assert.rejects(
    db`insert into media_assets(
      owner_user_id,property_id,unit_id,bucket,object_path,original_filename,mime_type,file_size_bytes
    ) values (
      ${owner},${unrelatedProperty},${unit},'property-images',${unrelatedProperty + "/mismatch.webp"},
      'mismatch.webp','image/webp',100
    )`,
    /MEDIA_UNIT_PROPERTY_SCOPE_MISMATCH|check constraint/i,
  );
  await assert.rejects(
    db`delete from media_assets where id=${mediaAsset}`,
    /foreign key|still referenced/i,
  );
  console.log(
    "PASS media proposal: idempotent apply, private role grants, indexed records, unique object paths, unit/property scope, and referenced-asset delete protection",
  );

  await asUser(guest, async (sql) => {
    assert.equal((await sql`update properties set name='Wrong' returning id`).length, 0);
    assert.equal((await sql`select name from properties`)[0].name, "Edited");
  });
  await assert.rejects(
    asUser(guest, (sql) => sql`insert into user_roles(user_id,role) values(${guest},'owner')`),
    /permission denied|row-level security/,
  );
  const hold = (customer = guest, day = 2, promotion = null) =>
    db`select * from create_booking_hold(${property},array[${unit}::uuid],make_date(2030,1,${day}),make_date(2030,1,${day + 2}),${customer},'Guest','guest@example.invalid',null,1,0,0,null,'PHP',20000,10000,'{}',${promotion},'test',15)`;
  const attempts = await Promise.allSettled([hold(), hold(other)]);
  assert.equal(attempts.filter((item) => item.status === "fulfilled").length, 1);
  assert.match(attempts.find((item) => item.status === "rejected").reason.message, /UNAVAILABLE/);
  const booking = (await db`select id,reference,user_id from bookings`)[0];
  await asUser(booking.user_id === guest ? other : guest, async (sql) =>
    assert.equal((await sql`select id from bookings`).length, 0),
  );
  await db`select finalize_booking_hold(${booking.reference},'pending_request')`;
  await assert.rejects(
    asUser(guest, (sql) => sql`select staff_decide_booking(${booking.id},'confirmed',${owner},'')`),
    /permission denied/,
  );
  await db`select staff_decide_booking(${booking.id},'declined',${owner},'Unavailable')`;
  const request = (await hold())[0];
  await db`select finalize_booking_hold(${request.reference},'pending_request')`;
  await db`select staff_decide_booking(id,'confirmed',${owner},'Approved') from bookings where reference=${request.reference}`;
  await assert.rejects(
    db`select guest_cancel_booking(${request.reference},${guest})`,
    /NEEDS_STAFF/,
  );
  await db`select staff_decide_booking(id,'cancelled',${owner},'Cancelled') from bookings where reference=${request.reference}`;
  const cancel = (await hold())[0];
  await db`select guest_cancel_booking(${cancel.reference},${guest})`;
  assert.equal(
    (await db`select count(*) from unit_allocations where status='active'`)[0].count,
    "0",
  );
  const pay = (await hold())[0];
  await db`select finalize_booking_hold(${pay.reference},'awaiting_payment',30)`;
  await db`insert into payments(booking_id,provider,provider_ref,kind,amount_minor,currency,idempotency_key) select id,'test','isolated','deposit',10000,'PHP','unique' from bookings where reference=${pay.reference}`;
  const record = () =>
    db`select record_provider_payment('test','event','paid','isolated',1,'PHP','{}') as result`;
  assert.equal((await record())[0].result, "mismatch_review");
  assert.equal((await record())[0].result, "duplicate");
  assert.equal(
    (await db`select status from bookings where reference=${pay.reference}`)[0].status,
    "awaiting_payment",
  );
  const oneWinner = async (jobs, reason) => {
    const results = await Promise.allSettled(jobs);
    assert.equal(results.filter((item) => item.status === "fulfilled").length, 1);
    assert.match(results.find((item) => item.status === "rejected").reason.message, reason);
  };
  const contested = (await hold(guest, 5))[0];
  await db`select finalize_booking_hold(${contested.reference},'pending_request')`;
  await oneWinner(
    ["confirmed", "declined"].map(
      (status) =>
        db`select staff_decide_booking(id,${status},${owner},'Decision') from bookings where reference=${contested.reference}`,
    ),
    /INVALID_TRANSITION/,
  );
  const decisions =
    await db`select to_status from booking_events join bookings on bookings.id=booking_id where reference=${contested.reference} and to_status in ('confirmed','declined')`;
  assert.equal(decisions.length, 1);
  const promo = randomUUID();
  await db`insert into promotions(id,code,label,kind,value,max_redemptions) values(${promo},'LIMIT','Limited','fixed',10,1)`;
  await oneWinner([hold(guest, 8, promo), hold(other, 10, promo)], /PROMO_EXHAUSTED/);
  assert.equal(
    (await db`select redeemed_count from promotions where id=${promo}`)[0].redeemed_count,
    1,
  );
  const preparePayment = async (day) => {
    const { reference } = (await hold(guest, day))[0];
    await db`select finalize_booking_hold(${reference},'awaiting_payment',30)`;
    await db`insert into payments(booking_id,provider,provider_ref,kind,amount_minor,currency,idempotency_key) select id,'test',reference,'deposit',10000,currency,reference from bookings where reference=${reference}`;
    return reference;
  };
  const settle = (reference) =>
    db`select record_provider_payment('test',${reference},'paid',${reference},10000,'PHP','{}') as result`;
  const expired = await preparePayment(12);
  await db`update bookings set hold_expires_at=now()-interval '1 second' where reference=${expired}`;
  await Promise.all([db`select release_expired_holds()`, db`select release_expired_holds()`]);
  assert.equal((await settle(expired))[0].result, "late_review");
  assert.equal((await settle(expired))[0].result, "duplicate");
  assert.equal(
    (await db`select status from bookings where reference=${expired}`)[0].status,
    "expired",
  );
  const race = await preparePayment(15);
  const [capture, cancellation] = await Promise.allSettled([
    settle(race),
    db`select guest_cancel_booking(${race},${guest})`,
  ]);
  assert.equal(capture.status, "fulfilled");
  const outcome = (
    await db`select bookings.status as booking,payments.status as payment,unit_allocations.status as inventory from bookings join payments on payments.booking_id=bookings.id join unit_allocations on unit_allocations.booking_id=bookings.id where reference=${race}`
  )[0];
  if (cancellation.status === "fulfilled") {
    assert.equal(capture.value[0].result, "late_review");
    assert.deepEqual(outcome, { booking: "cancelled", payment: "review", inventory: "released" });
  } else {
    assert.match(cancellation.reason.message, /NEEDS_STAFF/);
    assert.deepEqual(outcome, { booking: "confirmed", payment: "paid", inventory: "active" });
  }
  const changing = (await hold(guest, 18))[0];
  await oneWinner(
    [
      db`update unit_allocations set stay=daterange('2030-01-18','2030-01-22','[)') where booking_id=(select id from bookings where reference=${changing.reference})`,
      hold(other, 20),
    ],
    /UNAVAILABLE|exclusion constraint/,
  );
  assert.equal(
    (
      await db`select count(*) as count from unit_allocations where status='active' and stay @> date '2030-01-20'`
    )[0].count,
    "1",
  );
  console.log(
    "PASS: competing decisions, capped redemption, expiration cleanup then late payment, cancellation vs payment and inventory exclusion during a simulated extension",
  );
  const thread = randomUUID();
  await asUser(guest, async (sql) => {
    await sql`insert into conversations(id,user_id,subject) values(${thread},${guest},'Private')`;
    await sql`insert into messages(conversation_id,sender_id,sender_role,body,client_id) values(${thread},${guest},'guest','Hello','one')`;
  });
  await asUser(other, async (sql) => assert.equal((await sql`select id from messages`).length, 0));
  await assert.rejects(
    asUser(
      other,
      (sql) =>
        sql`insert into messages(conversation_id,sender_id,sender_role,body) values(${thread},${other},'guest','Not a member')`,
    ),
    /row-level security/,
  );
  await assert.rejects(
    asUser(
      guest,
      (sql) =>
        sql`insert into messages(conversation_id,sender_id,sender_role,body) values(${thread},${guest},'staff','Not staff')`,
    ),
    /row-level security/,
  );
  console.log(
    "PASS isolated PostgreSQL: registration, roles, property CRUD, concurrent holds, decisions, cancellations, payment mismatch/replay, message RLS",
  );
  const scope = randomUUID(),
    support = randomUUID(),
    otherSupport = randomUUID(),
    cleaner = randomUUID(),
    manager = randomUUID(),
    propertyStaff = randomUUID();
  await db`insert into auth.users(id) values
    (${support}),(${otherSupport}),(${cleaner}),(${manager}),(${propertyStaff})`;
  await db`insert into properties(id,name,slug,property_type,destination_id,timezone,currency) values(${scope},'Other property','other','loft',${destination},'UTC','PHP')`;
  await db`insert into user_roles(user_id,role,property_id) values
    (${support},'support',null),(${otherSupport},'support',null),
    (${cleaner},'housekeeping',${property}),(${manager},'admin',${scope}),
    (${propertyStaff},'staff',${property})`;
  await db`update auth.users set email_confirmed_at=now()
    where id in (${owner},${support},${otherSupport},${manager},${propertyStaff})`;
  await db`insert into auth.mfa_factors(user_id,status,factor_type) values
    (${owner},'verified','totp'),(${support},'verified','totp'),
    (${otherSupport},'verified','totp'),(${manager},'verified','totp'),
    (${propertyStaff},'verified','totp')`;
  await db`update conversations set assigned_to=${owner} where id=${thread}`;
  const checkPrivileges = async (client) => {
    const asIdentity = (user, action) =>
      client.begin(async (sql) => {
        await sql`set local role authenticated`;
        await sql`select set_config('request.jwt.claim.sub',${user},true)`;
        await sql`select set_config('request.jwt.claim.aal','aal2',true)`;
        return action(sql);
      });
    await assert.rejects(
      client.begin(async (sql) => {
        await sql`set local role anon`;
        await sql`select * from payments`;
      }),
      /permission denied/,
    );
    for (const user of [cleaner, other]) {
      await asIdentity(user, async (sql) => {
        assert.equal(
          (
            await sql`select id from payments where booking_id in (select id from bookings where user_id=${guest})`
          ).length,
          0,
        );
        assert.equal(
          (await sql`select id from messages where conversation_id=${thread}`).length,
          0,
        );
      });
    }
    await assert.rejects(
      asIdentity(support, (sql) => sql`update payments set amount_minor=1`),
      /permission denied/,
    );
    await assert.rejects(
      asIdentity(
        support,
        (sql) => sql`insert into user_roles(user_id,role) values(${support},'admin')`,
      ),
      /permission denied/,
    );
    const findings = [];
    await asIdentity(support, async (sql) => {
      if (
        (await sql`select id from payments limit 1`).length ||
        (await sql`select id from payment_events limit 1`).length
      )
        findings.push("support finance read");
      if ((await sql`select id from messages where conversation_id=${thread}`).length)
        findings.push("non-assignee transcript read");
    });
    if (
      await asIdentity(
        manager,
        async (sql) =>
          (await sql`select id from bookings where property_id=${property} limit 1`).length,
      )
    )
      findings.push("cross-property booking read");
    return findings;
  };
  const findings = await checkPrivileges(db);
  assert.deepEqual(findings, [
    "support finance read",
    "non-assignee transcript read",
    "cross-property booking read",
  ]);
  for (const gap of findings)
    console.warn(
      "::warning::Expected pre-remediation baseline reproduction in disposable PostgreSQL; a hosted database still at this baseline blocks release - " +
        gap,
    );
  console.log(
    "PASS vulnerable baseline reproduced before applying managed access proposals; hardened-contract checks follow",
  );
  console.log(
    "PASS anonymous and housekeeping restrictions, support write denial and role protection",
  );
  await db.unsafe(
    readFileSync(
      new URL("../docs/managed-proposals/001_access_contract.sql", import.meta.url),
      "utf8",
    ),
  );
  const financialAccessProposal = readFileSync(
    new URL("../docs/managed-proposals/016_financial_access_reconciliation.sql", import.meta.url),
    "utf8",
  );
  await db.unsafe(financialAccessProposal);
  await db.unsafe(financialAccessProposal);
  const supportFinancialReads = await asUser(support, async (sql) => ({
    payments: (await sql`select id from payments limit 1`).length,
    paymentEvents: (await sql`select id from payment_events limit 1`).length,
  }));
  assert.deepEqual(
    supportFinancialReads,
    { payments: 0, paymentEvents: 0 },
    "Support must not read customer payment records or provider-event details.",
  );
  const ownerFinancialReads = await asUser(owner, async (sql) => ({
    payments: (await sql`select id from payments limit 1`).length,
    paymentEvents: (await sql`select id from payment_events limit 1`).length,
  }));
  assert(ownerFinancialReads.payments > 0, "The verified global owner can read payment records.");
  assert(
    ownerFinancialReads.paymentEvents > 0,
    "The verified global owner can read provider-event records.",
  );
  console.log(
    "PASS financial access proposal: idempotent policies, owner/admin access, support denial, anon/PUBLIC grant denial, and no payment mutation",
  );
  await db.unsafe(
    readFileSync(
      new URL("../docs/managed-proposals/003_support_routing.sql", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(await checkPrivileges(db), []);
  console.log(
    "PASS post-proposal disposable RLS check: all three baseline findings are denied after proposals 001 and 003",
  );
  // Model the permissive property_images policy from Proposal 012. Proposal
  // 035 must remove it before installing its single AAL2-aware read policy.
  await db.unsafe(`create policy "Authenticated read public or assigned property images"
    on public.property_images for select to authenticated using (true)`);
  const propertyGalleryProposal = readFileSync(
    new URL("../docs/managed-proposals/035_property_gallery_lifecycle.sql", import.meta.url),
    "utf8",
  );
  const propertyGalleryProposalPath = join(work, "property-gallery-proposal.sql");
  writeFileSync(propertyGalleryProposalPath, propertyGalleryProposal);
  const applyPropertyGalleryProposal = () =>
    execFileSync(
      join(process.env.PG_BIN ?? "", process.platform === "win32" ? "psql.exe" : "psql"),
      [
        "-X",
        "--set=ON_ERROR_STOP=1",
        "--host=127.0.0.1",
        `--port=${port}`,
        "--username=urban_qa",
        "--dbname=postgres",
        "--file",
        propertyGalleryProposalPath,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PGPASSWORD: password, PGSSLMODE: "disable" },
        windowsHide: true,
      },
    );
  applyPropertyGalleryProposal();
  applyPropertyGalleryProposal();
  assert.equal(
    (await db`select count(*)::int as count from media_schema_versions where version=2`)[0].count,
    1,
    "The property gallery proposal must be idempotent.",
  );
  await runPropertyGalleryDatabaseCheck(db, { asUser, guest, destination, property });
  const mediaLibraryProposalPath = join(work, "central-media-library-proposal.sql");
  writeFileSync(
    mediaLibraryProposalPath,
    [
      readFileSync(
        new URL("../docs/managed-proposals/036_central_media_library_bridge.sql", import.meta.url),
        "utf8",
      ),
      readFileSync(
        new URL("../docs/managed-proposals/037_central_cms_media_cleanup.sql", import.meta.url),
        "utf8",
      ),
    ].join("\n"),
  );
  const applyMediaLibraryProposal = () =>
    execFileSync(
      join(process.env.PG_BIN ?? "", process.platform === "win32" ? "psql.exe" : "psql"),
      [
        "-X",
        "--set=ON_ERROR_STOP=1",
        "--host=127.0.0.1",
        `--port=${port}`,
        "--username=urban_qa",
        "--dbname=postgres",
        "--file",
        mediaLibraryProposalPath,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PGPASSWORD: password, PGSSLMODE: "disable" },
        windowsHide: true,
      },
    );
  await runMediaLibraryDatabaseCheck(db, {
    owner,
    destination,
    applyMigration: applyMediaLibraryProposal,
  });
  const unitMediaProposal = readFileSync(
    new URL("../docs/managed-proposals/038_unit_gallery_lifecycle.sql", import.meta.url),
    "utf8",
  );
  const unitMediaProposalPath = join(work, "unit-gallery-proposal.sql");
  writeFileSync(unitMediaProposalPath, unitMediaProposal);
  const applyUnitMediaProposal = () =>
    execFileSync(
      join(process.env.PG_BIN ?? "", process.platform === "win32" ? "psql.exe" : "psql"),
      [
        "-X",
        "--set=ON_ERROR_STOP=1",
        "--host=127.0.0.1",
        `--port=${port}`,
        "--username=urban_qa",
        "--dbname=postgres",
        "--file",
        unitMediaProposalPath,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PGPASSWORD: password, PGSSLMODE: "disable" },
        windowsHide: true,
      },
    );
  applyUnitMediaProposal();
  applyUnitMediaProposal();
  assert.equal(
    (await db`select count(*)::int as count from media_schema_versions where version=4`)[0].count,
    1,
    "The unit media proposal must be idempotent.",
  );
  await runUnitMediaDatabaseCheck(db, { asUser, destination, property, unit });
  const videoMediaProposal = readFileSync(
    new URL("../docs/managed-proposals/039_private_property_video_intake.sql", import.meta.url),
    "utf8",
  );
  const videoMediaProposalPath = join(work, "private-property-video-proposal.sql");
  writeFileSync(videoMediaProposalPath, videoMediaProposal);
  const applyVideoMediaProposal = () =>
    execFileSync(
      join(process.env.PG_BIN ?? "", process.platform === "win32" ? "psql.exe" : "psql"),
      [
        "-X",
        "--set=ON_ERROR_STOP=1",
        "--host=127.0.0.1",
        `--port=${port}`,
        "--username=urban_qa",
        "--dbname=postgres",
        "--file",
        videoMediaProposalPath,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PGPASSWORD: password, PGSSLMODE: "disable" },
        windowsHide: true,
      },
    );
  applyVideoMediaProposal();
  applyVideoMediaProposal();
  assert.equal(
    (await db`select count(*)::int as count from media_schema_versions where version=5`)[0].count,
    1,
    "The private video proposal must apply idempotently.",
  );
  const videoWorkerProposal = readFileSync(
    new URL("../docs/managed-proposals/040_video_processing_worker.sql", import.meta.url),
    "utf8",
  );
  const videoWorkerProposalPath = join(work, "video-processing-worker-proposal.sql");
  writeFileSync(videoWorkerProposalPath, videoWorkerProposal);
  const applyVideoWorkerProposal = () =>
    execFileSync(
      join(process.env.PG_BIN ?? "", process.platform === "win32" ? "psql.exe" : "psql"),
      [
        "-X",
        "--set=ON_ERROR_STOP=1",
        "--host=127.0.0.1",
        `--port=${port}`,
        "--username=urban_qa",
        "--dbname=postgres",
        "--file",
        videoWorkerProposalPath,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PGPASSWORD: password, PGSSLMODE: "disable" },
        windowsHide: true,
      },
    );
  applyVideoWorkerProposal();
  applyVideoWorkerProposal();
  assert.equal(
    (await db`select count(*)::int as count from media_schema_versions where version=6`)[0].count,
    1,
    "The durable video worker proposal must apply idempotently.",
  );
  await runVideoMediaDatabaseCheck(db, { asUser, destination, property, unit });
  const videoPublicationProposal = readFileSync(
    new URL(
      "../docs/managed-proposals/041_video_publication_captions_watermark.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const videoPublicationProposalPath = join(work, "video-publication-proposal.sql");
  writeFileSync(videoPublicationProposalPath, videoPublicationProposal);
  const applyVideoPublicationProposal = () =>
    execFileSync(
      join(process.env.PG_BIN ?? "", process.platform === "win32" ? "psql.exe" : "psql"),
      [
        "-X",
        "--set=ON_ERROR_STOP=1",
        "--host=127.0.0.1",
        `--port=${port}`,
        "--username=urban_qa",
        "--dbname=postgres",
        "--file",
        videoPublicationProposalPath,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PGPASSWORD: password, PGSSLMODE: "disable" },
        windowsHide: true,
      },
    );
  applyVideoPublicationProposal();
  applyVideoPublicationProposal();
  assert.equal(
    (await db`select count(*)::int as count from media_schema_versions where version=7`)[0].count,
    1,
    "The video publication proposal must apply idempotently.",
  );
  await runVideoPublicationDatabaseCheck(db, { asUser, destination, property, unit });
  await db.unsafe(`CREATE TABLE IF NOT EXISTS storage.buckets(
    id text PRIMARY KEY,name text NOT NULL,public boolean NOT NULL DEFAULT false,
    file_size_limit bigint,allowed_mime_types text[]
  );`);
  const remoteImportProposalPath = join(work, "remote-media-import-proposal.sql");
  writeFileSync(
    remoteImportProposalPath,
    readFileSync(
      new URL("../docs/managed-proposals/042_remote_media_import_queue.sql", import.meta.url),
      "utf8",
    ),
  );
  const applyRemoteImportProposal = () =>
    execFileSync(
      join(process.env.PG_BIN ?? "", process.platform === "win32" ? "psql.exe" : "psql"),
      [
        "-X",
        "--set=ON_ERROR_STOP=1",
        "--host=127.0.0.1",
        `--port=${port}`,
        "--username=urban_qa",
        "--dbname=postgres",
        "--file",
        remoteImportProposalPath,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PGPASSWORD: password, PGSSLMODE: "disable" },
        windowsHide: true,
      },
    );
  applyRemoteImportProposal();
  applyRemoteImportProposal();
  assert.equal(
    (await db`select count(*)::int as count from media_schema_versions where version=8`)[0].count,
    1,
    "The remote media import proposal must apply idempotently.",
  );
  await runRemoteMediaImportDatabaseCheck(db, { property, unit });
  const videoEmbedProposalPath = join(work, "video-external-embed-proposal.sql");
  writeFileSync(
    videoEmbedProposalPath,
    readFileSync(
      new URL("../docs/managed-proposals/043_video_external_embedding.sql", import.meta.url),
      "utf8",
    ),
  );
  const applyVideoEmbedProposal = () =>
    execFileSync(
      join(process.env.PG_BIN ?? "", process.platform === "win32" ? "psql.exe" : "psql"),
      [
        "-X",
        "--set=ON_ERROR_STOP=1",
        "--host=127.0.0.1",
        `--port=${port}`,
        "--username=urban_qa",
        "--dbname=postgres",
        "--file",
        videoEmbedProposalPath,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PGPASSWORD: password, PGSSLMODE: "disable" },
        windowsHide: true,
      },
    );
  applyVideoEmbedProposal();
  applyVideoEmbedProposal();
  assert.equal(
    (await db`select count(*)::int as count from media_schema_versions where version=9`)[0].count,
    1,
    "The external video embed proposal must apply idempotently.",
  );
  await runVideoEmbedDatabaseCheck(db, { property, unit });
  const inactiveSupport = randomUUID();
  await db`insert into auth.users(id) values(${inactiveSupport})`;
  await db`insert into user_roles(user_id,role) values(${inactiveSupport},'support')`;
  await db`insert into profiles(id,display_name) values
    (${owner},'Owner QA'),(${support},'Support QA'),(${otherSupport},'Second Support QA')
    on conflict (id) do update set display_name=excluded.display_name`;
  assert.equal(
    (await db`select public.support_agent_is_eligible(${inactiveSupport}) as eligible`)[0].eligible,
    false,
    "Unconfirmed support identities must not be routable.",
  );
  await db`update auth.users set banned_until=now()+interval '5 minutes' where id=${support}`;
  assert.equal(
    (await asUser(support, (sql) => sql`select public.access_global_desk() as allowed`))[0].allowed,
    false,
  );
  assert.equal(
    (await db`select public.support_agent_is_eligible(${support}) as eligible`)[0].eligible,
    false,
  );
  await assert.rejects(
    asUser(
      owner,
      (sql) =>
        sql`select public.support_route_conversation(${thread},${owner},${support},'Banned agent')`,
    ),
    /INELIGIBLE_AGENT/,
  );
  await db`update auth.users set banned_until=null where id=${support}`;
  completedRlsScenarios.add("support_access_revoked_by_ban");
  await db`delete from auth.mfa_factors where user_id=${support}`;
  assert.equal(
    (await asUser(support, (sql) => sql`select public.access_global_desk() as allowed`))[0].allowed,
    false,
  );
  assert.equal(
    (await db`select public.support_agent_is_eligible(${support}) as eligible`)[0].eligible,
    false,
  );
  await assert.rejects(
    asUser(
      owner,
      (sql) =>
        sql`select public.support_route_conversation(${thread},${owner},${support},'MFA missing')`,
    ),
    /INELIGIBLE_AGENT/,
  );
  await db`insert into auth.mfa_factors(user_id,status,factor_type) values(${support},'verified','totp')`;
  completedRlsScenarios.add("support_access_revoked_by_mfa");
  await assert.rejects(
    asUser(
      guest,
      (sql) =>
        sql`select public.support_route_conversation(${thread},${owner},${support},'Unauthorized route')`,
    ),
    /FORBIDDEN/,
  );
  await assert.rejects(
    asUser(
      owner,
      (sql) =>
        sql`select public.support_route_conversation(${thread},${owner},${guest},'Customer target')`,
    ),
    /INELIGIBLE_AGENT/,
  );
  await assert.rejects(
    asUser(
      owner,
      (sql) =>
        sql`select public.support_route_conversation(${thread},${owner},${inactiveSupport},'Unverified agent')`,
    ),
    /INELIGIBLE_AGENT/,
  );
  await asUser(
    owner,
    (sql) =>
      sql`select public.support_route_conversation(${thread},${owner},${support},'Initial supervisor assignment')`,
  );
  const [routed] = await asUser(
    owner,
    (sql) =>
      sql`select id,assigned_to,priority,unread,total_count from public.support_routing_conversations()
        where id=${thread}`,
  );
  assert.equal(routed.assigned_to, support);
  assert.equal(routed.priority, "normal");
  assert.equal(routed.total_count, "1");
  const [firstRoutingPage] = await asUser(
    owner,
    (sql) =>
      sql`select * from public.support_routing_conversations(null,null,'all',null,null,'recent',1,0)`,
  );
  assert.equal(firstRoutingPage.total_count, "1");
  assert.equal(
    (
      await asUser(
        owner,
        (sql) =>
          sql`select * from public.support_routing_conversations(null,null,'all',null,null,'recent',1,1)`,
      )
    ).length,
    0,
  );
  assert.equal(
    (await asUser(owner, (sql) => sql`select * from public.support_routing_agents()`)).length,
    2,
  );
  const [metrics] = await asUser(
    owner,
    (sql) => sql`select * from public.support_routing_metrics()`,
  );
  assert.equal(Number(metrics.assigned) >= 1, true);
  const [notification] = await asUser(
    support,
    (sql) => sql`select * from public.my_support_assignment_notifications()`,
  );
  assert.equal(notification.conversation_id, thread);
  await asUser(
    support,
    (sql) => sql`select public.mark_support_assignment_notification_read(${notification.id})`,
  );
  await assert.rejects(
    asUser(
      support,
      (sql) =>
        sql`select public.support_route_conversation(${thread},${support},${otherSupport},'Agent cannot reassign')`,
    ),
    /FORBIDDEN/,
  );
  await asUser(
    support,
    (sql) =>
      sql`select public.support_manage_escalation(${thread},'request','Needs supervisor review')`,
  );
  await asUser(
    owner,
    (sql) =>
      sql`select public.support_set_conversation_priority(${thread},'urgent','Guest arrival is today')`,
  );
  await assert.rejects(
    asUser(
      support,
      (sql) =>
        sql`select public.support_set_conversation_priority(${thread},'low','Agent cannot set manager priority')`,
    ),
    /FORBIDDEN/,
  );
  await asUser(
    owner,
    (sql) =>
      sql`select public.support_route_conversation(${thread},${support},${otherSupport},'Move to second agent')`,
  );
  await asUser(support, async (sql) => {
    assert.equal((await sql`select id from conversations where id=${thread}`).length, 0);
    assert.equal((await sql`select id from messages where conversation_id=${thread}`).length, 0);
  });
  const concurrentRoutes = await Promise.allSettled([
    asUser(
      owner,
      (sql) =>
        sql`select public.support_route_conversation(${thread},${otherSupport},null,'Concurrent route A')`,
    ),
    asUser(
      owner,
      (sql) =>
        sql`select public.support_route_conversation(${thread},${otherSupport},${support},'Concurrent route B')`,
    ),
  ]);
  assert.equal(concurrentRoutes.filter((item) => item.status === "fulfilled").length, 1);
  for (const result of concurrentRoutes) {
    if (result.status === "rejected") assert.match(result.reason.message, /ASSIGNMENT_CONFLICT/);
  }
  const [state] = await asUser(
    owner,
    (sql) => sql`select * from public.support_conversation_routing_state(${thread})`,
  );
  assert([null, support].includes(state.assigned_to));
  assert(state.escalated_at);
  assert.equal(state.priority, "urgent");
  const operationHistory = await asUser(
    owner,
    (sql) => sql`select * from public.support_assignment_history(${thread})`,
  );
  assert(operationHistory.length >= 4);
  assert(operationHistory.some((event) => event.event_type === "reassigned"));
  assert(operationHistory.some((event) => event.event_type === "priority_changed"));
  assert(operationHistory.some((event) => event.event_type === "escalated"));
  await asUser(otherSupport, async (sql) => {
    assert(
      (
        await sql`select id from public.my_support_assignment_notifications()
        where conversation_id=${thread} and notification_kind='revoked'`
      ).length > 0,
      "A former assignee receives a content-free revocation notification.",
    );
    assert.equal((await sql`select id from conversations where id=${thread}`).length, 0);
    assert.equal((await sql`select id from messages where conversation_id=${thread}`).length, 0);
  });
  await asUser(
    owner,
    (sql) =>
      sql`select public.support_manage_escalation(${thread},'clear','Supervisor reviewed the escalation')`,
  );
  await assert.rejects(
    asUser(
      owner,
      (sql) => sql`insert into conversation_operations_events(conversation_id,event_type)
      values(${thread},'resolved')`,
    ),
    /permission denied/,
  );
  await db`update conversations set assigned_to=${owner},priority='normal',
    escalated_at=null,escalated_by=null,escalation_reason=null,status='open' where id=${thread}`;
  console.log(
    "PASS support routing: manager-only named assignment, eligible identities, workload/unread, notifications, concurrent reassignments, escalation, priority, audit and former-agent RLS revocation",
  );
  // Explicitly verify every release blocker after applying the proposal to this
  // disposable database, including assignment changes and property-scoped roles.
  await db`update conversations set booking_id=${booking.id} where id=${thread}`;
  const payment = (
    await db`insert into payments
    (booking_id,provider,kind,status,amount_minor,currency,idempotency_key)
    values(${booking.id},'synthetic','full','paid',12000,'PHP','qa-rls-payment') returning id`
  )[0];
  await db`insert into payment_events(payment_id,provider,event_id,event_type,outcome,payload)
    values(${payment.id},'synthetic','qa-rls-event','payment.paid','accepted','{"synthetic":true}')`;
  await db`insert into newsletter_subscribers(email,consent_text)
    values('synthetic-support-rls@example.invalid','synthetic consent')`;
  await db`insert into site_settings(key,value) values('synthetic_rls_marker','{"private":true}')`;
  const privateReview = randomUUID();
  await db`insert into reviews(id,property_id,user_id,author_name,rating,body,status,is_demo)
    values(${privateReview},${property},${guest},'Synthetic reviewer',5,'Synthetic private review','pending',false)`;
  assert.equal(
    (
      await db`select count(*) from pg_publication_tables
      where pubname='supabase_realtime' and schemaname='public' and tablename='messages'`
    )[0].count,
    "1",
    "Messages are published only through the existing Postgres Changes publication; row visibility remains governed by RLS.",
  );
  completedRlsScenarios.add("message_publication_uses_table_rls");
  await asUser(support, async (sql) => {
    assert.equal(
      (await sql`select id from payments`).length,
      0,
      "Support cannot read guest payments.",
    );
    assert.equal(
      (await sql`select id from payment_events`).length,
      0,
      "Support cannot read provider event payloads.",
    );
    assert.equal(
      (await sql`select id from unit_allocations`).length,
      0,
      "Support cannot enumerate private inventory allocations.",
    );
    assert.equal(
      (await sql`select email from newsletter_subscribers`).length,
      0,
      "Support cannot enumerate marketing identities.",
    );
    assert.equal(
      (await sql`select key from site_settings`).length,
      0,
      "Support cannot inspect operational settings.",
    );
    assert.equal(
      (await sql`select id from reviews where id=${privateReview}`).length,
      0,
      "Support cannot read unrelated pending reviews.",
    );
    assert.equal(
      (await sql`select id from conversations where id=${thread}`).length,
      0,
      "Unassigned and non-assigned threads stay private.",
    );
    assert.equal((await sql`select id from messages where conversation_id=${thread}`).length, 0);
  });
  completedRlsScenarios.add("support_finance_and_sensitive_data_denied");
  await asUser(manager, async (sql) => {
    assert.equal((await sql`select id from bookings where property_id=${property}`).length, 0);
    assert.equal((await sql`select id from conversations where id=${thread}`).length, 0);
    assert.equal((await sql`select id from payment_events`).length, 0);
    assert.equal((await sql`select email from newsletter_subscribers`).length, 0);
    assert.equal((await sql`select key from site_settings`).length, 0);
  });
  completedRlsScenarios.add("cross_property_booking_and_inventory_isolated");
  await asUser(owner, async (sql) => {
    assert(
      (await sql`select id from payment_events`).length > 0,
      "Global finance manager can inspect provider events.",
    );
    assert.equal((await sql`select email from newsletter_subscribers`).length, 1);
    assert.equal(
      (await sql`select key from site_settings where key='synthetic_rls_marker'`).length,
      1,
    );
    assert.equal((await sql`select id from reviews where id=${privateReview}`).length, 1);
  });
  completedRlsScenarios.add("global_manager_scope_is_global");
  await asUser(propertyStaff, async (sql) => {
    assert((await sql`select id from bookings where property_id=${property}`).length > 0);
    assert.equal((await sql`select id from bookings where property_id=${scope}`).length, 0);
    assert((await sql`select id from unit_allocations`).length > 0);
    assert((await sql`select id from conversations where id=${thread}`).length === 1);
    assert((await sql`select id from messages where conversation_id=${thread}`).length > 0);
  });
  await assert.rejects(
    asUser(
      propertyStaff,
      (sql) =>
        sql`select public.staff_decide_booking(${booking.id},'confirmed',${propertyStaff},'out of scope')`,
    ),
    /permission denied/,
  );
  completedRlsScenarios.add("property_staff_scope_matches_property");
  await asUser(support, async (sql) => {
    assert.equal((await sql`select public.access_thread(${thread}) as allowed`)[0].allowed, false);
  });
  await assert.rejects(
    asUser(support, (sql) => sql`select public.manage_conversation(${thread},'resolve')`),
    /FORBIDDEN/,
  );
  completedRlsScenarios.add("non_assignee_transcript_and_mutation_denied");
  await db`update conversations set assigned_to=${support} where id=${thread}`;
  await asUser(support, async (sql) => {
    assert.equal((await sql`select id from conversations where id=${thread}`).length, 1);
    assert((await sql`select id from messages where conversation_id=${thread}`).length > 0);
  });
  completedRlsScenarios.add("assigned_support_transcript_allowed");
  await asUser(otherSupport, async (sql) => {
    assert.equal((await sql`select id from conversations where id=${thread}`).length, 0);
    assert.equal((await sql`select id from messages where conversation_id=${thread}`).length, 0);
  });
  await assert.rejects(
    asUser(
      otherSupport,
      (sql) => sql`select public.mark_conversation_read(${thread},${randomUUID()})`,
    ),
    /FORBIDDEN/,
  );
  await db`update conversations set assigned_to=${otherSupport} where id=${thread}`;
  await asUser(support, async (sql) => {
    assert.equal((await sql`select id from conversations where id=${thread}`).length, 0);
    assert.equal((await sql`select id from messages where conversation_id=${thread}`).length, 0);
  });
  await asUser(otherSupport, async (sql) => {
    assert.equal((await sql`select id from conversations where id=${thread}`).length, 1);
    assert((await sql`select id from messages where conversation_id=${thread}`).length > 0);
  });
  completedRlsScenarios.add("conversation_reassignment_revokes_previous_agent");
  await db`delete from user_roles where user_id=${otherSupport} and role='support'`;
  await asUser(otherSupport, async (sql) => {
    assert.equal(
      (await sql`select id from conversations where id=${thread}`).length,
      0,
      "Role revocation is checked against current database grants.",
    );
    assert.equal((await sql`select id from messages where conversation_id=${thread}`).length, 0);
  });
  completedRlsScenarios.add("revoked_support_role_loses_access");
  await db`update conversations set assigned_to=${owner} where id=${thread}`;
  assert.deepEqual(
    [...completedRlsScenarios].sort(),
    [...requiredRlsScenarios].sort(),
    "The RLS release suite must execute every required scenario; missing checks fail closed.",
  );
  console.log(
    "PASS proposed RLS release gates: support finance isolation, exact conversation assignment and revocation, property-scoped booking/inventory access, cross-property denial, and realtime table RLS parity",
  );
  await db.begin(async (sql) => {
    await sql`set local role authenticated`;
    await sql`select set_config('request.jwt.claim.sub',${owner},true)`;
    await sql`select set_config('request.jwt.claim.aal','aal1',true)`;
    assert.equal((await sql`select public.is_staff(${owner}) as allowed`)[0].allowed, false);
    assert.equal((await sql`select public.access_global_manager() as allowed`)[0].allowed, false);
    assert.equal((await sql`select id from payments`).length, 0);
  });
  await asUser(guest, async (sql) =>
    assert.equal(
      (await sql`select public.has_role(${owner},'owner') as allowed`)[0].allowed,
      false,
    ),
  );
  const afterMfa = (await hold(guest, 25))[0];
  await db`select finalize_booking_hold(${afterMfa.reference},'pending_request')`;
  await db.begin(async (sql) => {
    await sql`set local role service_role`;
    assert.equal((await sql`select public.is_staff(${owner}) as allowed`)[0].allowed, true);
    await sql`select public.staff_decide_booking(id,'confirmed',${owner},'Authorized')
      from public.bookings where reference=${afterMfa.reference}`;
  });
  assert.equal(
    (await db`select status from bookings where reference=${afterMfa.reference}`)[0].status,
    "confirmed",
  );
  await asUser(manager, async (sql) => {
    assert.equal(
      (await sql`select public.access_property_manager(${scope}) as allowed`)[0].allowed,
      true,
    );
    assert.equal(
      (await sql`select public.access_property_manager(${property}) as allowed`)[0].allowed,
      false,
    );
  });
  await asUser(owner, async (sql) => {
    assert((await sql`select id from payments`).length > 0);
    assert.equal((await sql`select id from messages where conversation_id=${thread}`).length, 1);
  });
  await assert.rejects(
    asUser(guest, (sql) => sql`update conversations set assigned_to=${guest} where id=${thread}`),
    /permission denied/,
  );
  await assert.rejects(
    asUser(other, (sql) => sql`select public.mark_conversation_read(${thread},${randomUUID()})`),
    /FORBIDDEN/,
  );
  await asUser(guest, async (sql) => {
    await sql`insert into messages(conversation_id,sender_id,sender_role,body,client_id,created_at)
      values(${thread},${guest},'staff','Trusted clock','trusted-clock','1999-01-01')`;
    const [created] = await sql`select sender_role,created_at from messages
      where conversation_id=${thread} and client_id='trusted-clock'`;
    assert.equal(created.sender_role, "guest");
    assert(new Date(created.created_at).getFullYear() >= 2026);
    const [message] = await sql`select id from messages where conversation_id=${thread}
      and client_id='trusted-clock'`;
    await sql`select public.mark_conversation_read(${thread},${message.id})`;
  });
  await db`update conversations set assigned_to=${support} where id=${thread}`;
  await asUser(support, async (sql) => {
    assert.equal((await sql`select id from messages where conversation_id=${thread}`).length, 2);
    await sql`select public.manage_conversation(${thread},'resolve')`;
  });
  await assert.rejects(
    asUser(
      support,
      (sql) => sql`insert into messages(conversation_id,sender_id,sender_role,body,client_id)
      values(${thread},${support},'staff','Premature reply','staff-resolved')`,
    ),
    /THREAD_RESOLVED/,
  );
  await asUser(
    guest,
    (sql) => sql`insert into messages(conversation_id,sender_id,sender_role,body,client_id)
    values(${thread},${guest},'guest','Please reopen','guest-reopen')`,
  );
  assert.equal((await db`select status from conversations where id=${thread}`)[0].status, "open");
  await db`update conversations set assigned_to=${owner},status='open' where id=${thread}`;
  console.log(
    "PASS proposed managed access contract on disposable PostgreSQL; hosted policies unchanged",
  );
  await db.unsafe(
    readFileSync(
      new URL("../docs/managed-proposals/002_owner_controls.sql", import.meta.url),
      "utf8",
    ),
  );
  await db`update auth.users set email_confirmed_at=now() where id=${owner}`;
  await db`insert into auth.mfa_factors(user_id,status,factor_type)
    values(${owner},'verified','totp')`;
  await assert.rejects(
    db`insert into user_roles(user_id,role) values(${other},'owner')`,
    /OWNER_IDENTITY_UNVERIFIED/,
  );
  await db`update auth.users set email_confirmed_at=now() where id=${other}`;
  await db`insert into auth.mfa_factors(user_id,status,factor_type) values(${other},'verified','totp')`;
  await asUser(owner, async (sql) => {
    const [grant] = await sql`select public.change_global_role(
      ${other},'owner','grant','qa-owner-grant-001','Synthetic second-owner grant') as id`;
    assert(grant.id);
  });
  assert.equal((await db`select count(*) from role_change_audit`)[0].count, "1");
  await assert.rejects(
    asUser(
      owner,
      (sql) => sql`select public.change_global_role(
      ${other},'owner','grant','qa-owner-grant-002','Duplicate owner grant')`,
    ),
    /ROLE_ALREADY_GRANTED/,
  );
  await asUser(
    owner,
    (sql) => sql`select public.change_global_role(
    ${other},'owner','revoke','qa-owner-revoke-001','Synthetic owner role revocation')`,
  );
  await asUser(other, async (sql) =>
    assert.equal((await sql`select public.is_staff(${other}) as allowed`)[0].allowed, false),
  );
  await assert.rejects(
    asUser(
      other,
      (sql) => sql`select public.change_global_role(
      ${guest},'staff','grant','qa-revoked-owner-attempt','Revoked owner must not grant roles')`,
    ),
    /OWNER_REQUIRED/,
  );
  await assert.rejects(
    asUser(
      owner,
      (sql) => sql`select public.change_global_role(
      ${owner},'owner','revoke','qa-owner-revoke-002','Attempt to remove final owner')`,
    ),
    /LAST_OWNER/,
  );
  await assert.rejects(
    asUser(guest, (sql) => sql`select public.bootstrap_first_owner()`),
    /BOOTSTRAP_NOT_AUTHORIZED/,
  );
  await assert.rejects(
    asUser(
      guest,
      (sql) => sql`select public.change_global_role(
      ${guest},'owner','grant','qa-customer-escalation','Ordinary user escalation attempt')`,
    ),
    /OWNER_MFA_REQUIRED/,
  );
  await asUser(guest, async (sql) =>
    assert.equal((await sql`select id from role_change_audit`).length, 0),
  );
  assert.equal((await db`select count(*) from role_change_audit`)[0].count, "2");
  console.log(
    "PASS proposed owner role lifecycle, audit, MFA, duplicate denial and last-owner protection",
  );
  await db.unsafe(
    readFileSync(
      new URL("../docs/managed-proposals/003_guest_arrival.sql", import.meta.url),
      "utf8",
    ),
  );
  const [{ arrivalDate }] =
    await db`select (clock_timestamp() at time zone 'UTC')::date as "arrivalDate"`;
  const [arrivalUnit] = await db`insert into units(property_id,name,base_price_minor)
    values(${property},'Arrival test',10000) returning id`;
  const [arrivalStay] = await db`insert into bookings(reference,property_id,user_id,
    guest_name,guest_email,guest_token_hash,status,arrival,departure,currency,
    total_minor,deposit_minor,quote)
    values('MUS-ARRIVAL1',${property},${guest},'Test Guest','guest@example.invalid',
      'isolated','confirmed',${arrivalDate},${arrivalDate}::date+2,'PHP',20000,10000,'{}')
    returning id`;
  await db`insert into booking_units(booking_id,unit_id,unit_name)
    values(${arrivalStay.id},${arrivalUnit.id},'Arrival test')`;
  await db`insert into unit_allocations(unit_id,booking_id,stay,kind)
    values(${arrivalUnit.id},${arrivalStay.id},
      daterange(${arrivalDate},${arrivalDate}::date+2,'[)'),'booking')`;
  await assert.rejects(
    asUser(guest, (sql) => sql`select public.request_guest_arrival(${arrivalStay.id})`),
    /FORBIDDEN/,
  );
  await assert.rejects(
    db.begin(async (sql) => {
      await sql`set local role anon`;
      await sql`select public.request_guest_arrival(${arrivalStay.id})`;
    }),
    /permission denied/,
  );
  await db`update auth.users set email_confirmed_at=now() where id=${guest}`;
  await assert.rejects(
    asUser(other, (sql) => sql`select public.request_guest_arrival(${arrivalStay.id})`),
    /FORBIDDEN/,
  );
  const requests = await Promise.all([
    asUser(guest, (sql) => sql`select public.request_guest_arrival(${arrivalStay.id}) as id`),
    asUser(guest, (sql) => sql`select public.request_guest_arrival(${arrivalStay.id}) as id`),
  ]);
  assert.equal(requests[0][0].id, requests[1][0].id);
  assert.equal(
    (
      await db`select count(*) from booking_events
      where booking_id=${arrivalStay.id} and to_status='check_in_requested'`
    )[0].count,
    "1",
  );
  await db`update bookings set arrival=${arrivalDate}::date+5,
    departure=${arrivalDate}::date+7 where id=${arrivalStay.id}`;
  await assert.rejects(
    asUser(guest, (sql) => sql`select public.request_guest_arrival(${arrivalStay.id})`),
    /OUTSIDE_STAY/,
  );
  await db`update bookings set arrival=${arrivalDate},
    departure=${arrivalDate}::date+2 where id=${arrivalStay.id}`;
  await db`update unit_allocations set status='released' where booking_id=${arrivalStay.id}`;
  await assert.rejects(
    asUser(guest, (sql) => sql`select public.request_guest_arrival(${arrivalStay.id})`),
    /NO_ACTIVE_INVENTORY/,
  );
  console.log("PASS proposed guest arrival owner, inventory and concurrent idempotency checks");
  await db.unsafe(
    readFileSync(
      new URL("../docs/managed-proposals/004_atomic_payment_settlement.sql", import.meta.url),
      "utf8",
    ),
  );
  const prepareAtomicPayment = async ({ day = 120, status = "pending" } = {}) => {
    const unitId = randomUUID();
    await db`insert into units(id,property_id,name,base_price_minor)
      values(${unitId},${property},'Atomic payment test',10000)`;
    const [created] = await db`select * from create_booking_hold(
      ${property},array[${unitId}::uuid],current_date+${day}::integer,current_date+${day + 2}::integer,
      ${guest},'Payment Guest','guest@example.invalid',null,1,0,0,null,
      'PHP',20000,10000,'{}',null,'atomic-test',15)`;
    await db`select finalize_booking_hold(${created.reference},'awaiting_payment',30)`;
    const providerRef = `cs_${randomUUID().replaceAll("-", "")}`;
    await db`insert into payments(booking_id,provider,provider_ref,kind,amount_minor,
      currency,idempotency_key)
      select id,'paymongo',${providerRef},'deposit',10000,currency,${providerRef}
      from bookings where reference=${created.reference}`;
    if (status !== "pending")
      await db`update payments set status=${status} where provider_ref=${providerRef}`;
    return { reference: created.reference, providerRef, unitId };
  };
  const settleAtomic = (
    fixture,
    eventId,
    { amount = 10000, currency = "PHP", reference = fixture.reference, verified = true } = {},
  ) => {
    const payload = {
      session: fixture.providerRef,
      payment: `pay_${fixture.providerRef.slice(3)}`,
      reference_number: reference,
      livemode: false,
      signature_verified: true,
      provider_session_verified: verified,
    };
    return db`select public.record_provider_payment(
      'paymongo',${eventId},'checkout_session.payment.paid',${fixture.providerRef},
      ${amount},${currency},${db.json(payload)}) as result`;
  };
  const persistedState = async (reference) =>
    (
      await db`select bookings.status as booking,payments.status as payment,
      count(unit_allocations.id) filter (where unit_allocations.status='active') as active,
      count(unit_allocations.id) filter (where unit_allocations.status='active'
        and unit_allocations.kind='booking' and unit_allocations.expires_at is null) as confirmed
      from bookings join payments on payments.booking_id=bookings.id
      left join unit_allocations on unit_allocations.booking_id=bookings.id
      where bookings.reference=${reference} group by bookings.status,payments.status`
    )[0];

  const validAtomic = await prepareAtomicPayment();
  assert.equal((await settleAtomic(validAtomic, "phase6b-valid"))[0].result, "confirmed");
  assert.deepEqual(await persistedState(validAtomic.reference), {
    booking: "confirmed",
    payment: "paid",
    active: "1",
    confirmed: "1",
  });
  assert.equal(
    (
      await db`select count(*) from notification_outbox
      where event_key='paymongo:phase6b-valid:confirmed'`
    )[0].count,
    "1",
  );
  assert.equal((await settleAtomic(validAtomic, "phase6b-valid"))[0].result, "duplicate");
  assert.equal((await settleAtomic(validAtomic, "phase6b-second-event"))[0].result, "already_paid");
  assert.equal(
    (
      await db`select count(*) from notification_outbox
      where booking_id=(select id from bookings where reference=${validAtomic.reference})
        and event_type='payment.confirmed'`
    )[0].count,
    "1",
  );

  const wrongAmount = await prepareAtomicPayment();
  assert.equal(
    (await settleAtomic(wrongAmount, "phase6b-wrong-amount", { amount: 9999 }))[0].result,
    "mismatch_review",
  );
  assert.deepEqual(await persistedState(wrongAmount.reference), {
    booking: "awaiting_payment",
    payment: "review",
    active: "1",
    confirmed: "0",
  });
  const wrongCurrency = await prepareAtomicPayment();
  assert.equal(
    (await settleAtomic(wrongCurrency, "phase6b-wrong-currency", { currency: "USD" }))[0].result,
    "mismatch_review",
  );
  const wrongReference = await prepareAtomicPayment();
  assert.equal(
    (
      await settleAtomic(wrongReference, "phase6b-wrong-reference", {
        reference: "MUS-XXXXXXXX",
      })
    )[0].result,
    "reference_mismatch_review",
  );
  const unverifiedProvider = await prepareAtomicPayment();
  assert.equal(
    (await settleAtomic(unverifiedProvider, "phase6b-provider-mismatch", { verified: false }))[0]
      .result,
    "provider_mismatch_review",
  );

  const failedThenPaid = await prepareAtomicPayment({ status: "failed" });
  assert.equal(
    (await settleAtomic(failedThenPaid, "phase6b-failed-then-paid"))[0].result,
    "confirmed",
  );
  const refunded = await prepareAtomicPayment();
  await db`update payments set status='refunded' where provider_ref=${refunded.providerRef}`;
  assert.equal(
    (await settleAtomic(refunded, "phase6b-refunded-payment"))[0].result,
    "payment_state_review",
  );
  assert.deepEqual(await persistedState(refunded.reference), {
    booking: "awaiting_payment",
    payment: "refunded",
    active: "1",
    confirmed: "0",
  });

  const expiredAtomic = await prepareAtomicPayment();
  await db`update bookings set hold_expires_at=clock_timestamp()-interval '1 millisecond'
    where reference=${expiredAtomic.reference}`;
  assert.equal((await settleAtomic(expiredAtomic, "phase6b-expired"))[0].result, "late_review");
  assert.deepEqual(await persistedState(expiredAtomic.reference), {
    booking: "expired",
    payment: "review",
    active: "0",
    confirmed: "0",
  });
  assert.equal(
    (
      await db`select count(*) from booking_events
      where booking_id=(select id from bookings where reference=${expiredAtomic.reference})
        and to_status='expired'`
    )[0].count,
    "1",
  );

  const releasedInventory = await prepareAtomicPayment();
  await db`update unit_allocations set status='released'
    where booking_id=(select id from bookings where reference=${releasedInventory.reference})`;
  const [competingHold] = await db`select * from create_booking_hold(
    ${property},array[${releasedInventory.unitId}::uuid],
    (select arrival from bookings where reference=${releasedInventory.reference}),
    (select departure from bookings where reference=${releasedInventory.reference}),
    ${other},'Other Guest','other@example.invalid',null,1,0,0,null,
    'PHP',20000,10000,'{}',null,'competitor',15)`;
  assert.equal(
    (await settleAtomic(releasedInventory, "phase6b-inventory-released"))[0].result,
    "inventory_review",
  );
  assert.equal(
    (await db`select status from bookings where reference=${competingHold.reference}`)[0].status,
    "hold",
  );
  assert.equal(
    (
      await db`select count(*) from unit_allocations
      where booking_id=(select id from bookings where reference=${competingHold.reference})
        and status='active'`
    )[0].count,
    "1",
  );

  const concurrentDuplicate = await prepareAtomicPayment();
  const duplicateResults = await Promise.all([
    settleAtomic(concurrentDuplicate, "phase6b-concurrent-duplicate"),
    settleAtomic(concurrentDuplicate, "phase6b-concurrent-duplicate"),
  ]);
  assert.deepEqual(duplicateResults.map((rows) => rows[0].result).sort(), [
    "confirmed",
    "duplicate",
  ]);
  const concurrentEvents = await prepareAtomicPayment();
  const eventResults = await Promise.all([
    settleAtomic(concurrentEvents, "phase6b-concurrent-event-a"),
    settleAtomic(concurrentEvents, "phase6b-concurrent-event-b"),
  ]);
  assert.deepEqual(eventResults.map((rows) => rows[0].result).sort(), [
    "already_paid",
    "confirmed",
  ]);
  assert.equal(
    (
      await db`select count(*) from notification_outbox
      where booking_id=(select id from bookings where reference=${concurrentEvents.reference})
        and event_type='payment.confirmed'`
    )[0].count,
    "1",
  );

  const holdWait = await prepareAtomicPayment();
  let bookingLockReady;
  const bookingLockAcquired = new Promise((resolve) => {
    bookingLockReady = resolve;
  });
  const lockTransaction = db.begin(async (sql) => {
    await sql`update bookings set hold_expires_at=clock_timestamp()+interval '150 milliseconds'
      where reference=${holdWait.reference}`;
    bookingLockReady();
    await new Promise((resolve) => setTimeout(resolve, 300));
  });
  await bookingLockAcquired;
  const waitingSettlement = settleAtomic(holdWait, "phase6b-expiry-after-lock-wait");
  await lockTransaction;
  assert.equal((await waitingSettlement)[0].result, "late_review");
  assert.deepEqual(await persistedState(holdWait.reference), {
    booking: "expired",
    payment: "review",
    active: "0",
    confirmed: "0",
  });

  const cleanupRace = await prepareAtomicPayment();
  await db`update bookings set hold_expires_at=clock_timestamp()-interval '1 second'
    where reference=${cleanupRace.reference}`;
  await Promise.all([
    settleAtomic(cleanupRace, "phase6b-cleanup-race"),
    db`select public.release_expired_holds()`,
  ]);
  assert.deepEqual(await persistedState(cleanupRace.reference), {
    booking: "expired",
    payment: "review",
    active: "0",
    confirmed: "0",
  });

  const rollback = await prepareAtomicPayment();
  await db.unsafe(`create function public.phase6b_reject_outbox() returns trigger
    language plpgsql as $$begin
      if new.event_key like 'paymongo:phase6b-rollback-%' then
        raise exception 'PHASE6B_TEST_OUTBOX_FAILURE';
      end if;
      return new;
    end$$;
    create trigger phase6b_reject_outbox before insert on public.notification_outbox
      for each row execute function public.phase6b_reject_outbox();`);
  await assert.rejects(
    settleAtomic(rollback, "phase6b-rollback-confirmation"),
    /PHASE6B_TEST_OUTBOX_FAILURE/,
  );
  await db.unsafe(`drop trigger phase6b_reject_outbox on public.notification_outbox;
    drop function public.phase6b_reject_outbox()`);
  assert.deepEqual(await persistedState(rollback.reference), {
    booking: "awaiting_payment",
    payment: "pending",
    active: "1",
    confirmed: "0",
  });
  assert.equal(
    (
      await db`select count(*) from payment_events where provider='paymongo'
      and event_id='phase6b-rollback-confirmation'`
    )[0].count,
    "0",
  );
  assert.equal(
    (
      await db`select count(*) from notification_outbox
      where event_key='paymongo:phase6b-rollback-confirmation:confirmed'`
    )[0].count,
    "0",
  );

  const unknownPayment = randomUUID();
  assert.equal(
    (
      await db`select public.record_provider_payment('paymongo',${"phase6b-unknown-payment"},
        'checkout_session.payment.paid',${unknownPayment},10000,'PHP',
        '{"livemode":false,"signature_verified":true,"provider_session_verified":true}'::jsonb) as result`
    )[0].result,
    "unknown_payment",
  );
  assert.equal(
    (
      await db`select count(*) from notification_outbox
      where event_key='paymongo:phase6b-unknown-payment:manual-review'`
    )[0].count,
    "1",
  );
  console.log(
    "PASS proposed atomic payment settlement: exact amount/currency/reference, failed retry, refunded-state denial, expiry after lock wait, released inventory, concurrent duplicate and distinct events, cleanup race, durable review, and full rollback",
  );
  await db.unsafe(
    readFileSync(
      new URL(
        "../docs/managed-proposals/005_transactional_booking_amendments.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await db.unsafe(
    readFileSync(
      new URL("../docs/managed-proposals/022_guest_stay_change_requests.sql", import.meta.url),
      "utf8",
    ),
  );
  await db`insert into auth.mfa_factors(user_id,status,factor_type)
    values(${owner},'verified','totp')`;
  const stayRequestBooking = (await hold(guest, 22))[0];
  await db`select finalize_booking_hold(${stayRequestBooking.reference},'confirmed')`;
  const stayRequestBookingId = (
    await db`select id from bookings where reference=${stayRequestBooking.reference}`
  )[0].id;
  const requestPaymentCountBefore = (
    await db`select count(*)::int as count from payments where booking_id=${stayRequestBookingId}`
  )[0].count;
  const requestAllocationBefore = await db`select unit_id,stay::text,kind,status,expires_at
    from unit_allocations where booking_id=${stayRequestBookingId} order by unit_id`;
  const stayRequestKey = randomUUID();
  const stayRequestDetails = { requested_time: "12:30", note: "A later departure would help." };
  const submitStayRequest = (user, key, details = stayRequestDetails) =>
    asUser(
      user,
      async (sql) =>
        (
          await sql`select public.submit_guest_stay_request(
        ${stayRequestBookingId},${key}::uuid,'late_check_out',${sql.json(details)}::jsonb
      ) as id`
        )[0].id,
    );
  const stayRequestId = await submitStayRequest(guest, stayRequestKey);
  assert.equal(await submitStayRequest(guest, stayRequestKey), stayRequestId);
  await assert.rejects(
    submitStayRequest(guest, stayRequestKey, { requested_time: "13:45" }),
    /GUEST_STAY_REQUEST_IDEMPOTENCY_CONFLICT/,
  );
  await assert.rejects(submitStayRequest(other, randomUUID()), /GUEST_STAY_REQUEST_FORBIDDEN/);
  await assert.rejects(
    asUser(
      guest,
      (sql) => sql`select public.submit_guest_stay_request(
      ${stayRequestBookingId},${randomUUID()}::uuid,'late_check_out',
      '{"requested_time":"28:90","unexpected":"field"}'::jsonb)`,
    ),
    /GUEST_STAY_REQUEST_INPUT_INVALID/,
  );
  await assert.rejects(
    asUser(
      guest,
      (sql) => sql`select public.submit_guest_stay_request(
      ${stayRequestBookingId},${randomUUID()}::uuid,'unit_change','{"note":"Please move us."}'::jsonb)`,
    ),
    /GUEST_STAY_REQUEST_INPUT_INVALID/,
    "A unit change without unit IDs must fail closed.",
  );
  await assert.rejects(
    asUser(
      guest,
      (sql) => sql`select public.submit_guest_stay_request(
      ${stayRequestBookingId},${randomUUID()}::uuid,'additional_services','{"unexpected":[]}'::jsonb)`,
    ),
    /GUEST_STAY_REQUEST_INPUT_INVALID/,
    "An additional-services request without service IDs must fail closed.",
  );
  assert.equal(
    (
      await asUser(
        guest,
        (sql) => sql`select id from guest_stay_requests where id=${stayRequestId}`,
      )
    ).length,
    1,
    "The requesting guest can read the request.",
  );
  assert.equal(
    (
      await asUser(
        other,
        (sql) => sql`select id from guest_stay_requests where id=${stayRequestId}`,
      )
    ).length,
    0,
    "Another guest cannot read the request.",
  );
  const unrelatedPropertyStaff = randomUUID();
  await db`insert into auth.users(id,email_confirmed_at)
    values(${unrelatedPropertyStaff},clock_timestamp())`;
  await db`insert into auth.mfa_factors(user_id,status,factor_type)
    values(${unrelatedPropertyStaff},'verified','totp')`;
  await db`insert into user_roles(user_id,role,property_id)
    values(${unrelatedPropertyStaff},'staff',${unrelatedProperty})`;
  assert.equal(
    (
      await asUser(
        unrelatedPropertyStaff,
        (sql) => sql`select id from guest_stay_requests where id=${stayRequestId}`,
      )
    ).length,
    0,
    "Staff from another property cannot read the request.",
  );
  await assert.rejects(
    asUser(
      unrelatedPropertyStaff,
      (sql) => sql`select public.review_guest_stay_request(
      ${stayRequestId},1,'decline','Cross-property review must be denied.')`,
    ),
    /GUEST_STAY_REVIEW_FORBIDDEN/,
  );
  await assert.rejects(
    asUser(
      guest,
      (sql) => sql`update guest_stay_requests set status='approved_pending_reconciliation'
      where id=${stayRequestId}`,
    ),
    /permission denied/,
  );
  const requestInformationVersion = await asUser(
    owner,
    async (sql) =>
      (
        await sql`select public.review_guest_stay_request(
      ${stayRequestId},1,'request_information','Please confirm the reason for your requested time.') as version`
      )[0].version,
  );
  assert.equal(requestInformationVersion, 2);
  await assert.rejects(
    asUser(
      owner,
      (sql) => sql`select public.review_guest_stay_request(
      ${stayRequestId},1,'decline','This is a stale decision.')`,
    ),
    /GUEST_STAY_REQUEST_VERSION_CONFLICT/,
  );
  const responseVersion = await asUser(
    guest,
    async (sql) =>
      (
        await sql`select public.respond_guest_stay_request(
      ${stayRequestId},2,'We are coordinating transport and need additional time.') as version`
      )[0].version,
  );
  assert.equal(responseVersion, 3);
  const approvedRequestVersion = await asUser(
    owner,
    async (sql) =>
      (
        await sql`select public.review_guest_stay_request(
      ${stayRequestId},3,'approve_pending_reconciliation',null) as version`
      )[0].version,
  );
  assert.equal(approvedRequestVersion, 4);
  const stayRequestResult = (
    await db`select status,version from guest_stay_requests where id=${stayRequestId}`
  )[0];
  assert.deepEqual(stayRequestResult, { status: "approved_pending_reconciliation", version: 4 });
  assert.equal(
    (await db`select status,arrival,departure from bookings where id=${stayRequestBookingId}`)[0]
      .status,
    "confirmed",
    "Approving a request must not mutate the reservation.",
  );
  assert.deepEqual(
    await db`select unit_id,stay::text,kind,status,expires_at from unit_allocations
      where booking_id=${stayRequestBookingId} order by unit_id`,
    requestAllocationBefore,
    "Approving a request must not mutate inventory.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from payments where booking_id=${stayRequestBookingId}`
    )[0].count,
    requestPaymentCountBefore,
    "Approving a request must not create or change a financial transaction.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from guest_stay_request_events where request_id=${stayRequestId}`
    )[0].count,
    4,
  );
  const withdrawalRequestId = await asUser(
    guest,
    async (sql) =>
      (
        await sql`select public.submit_guest_stay_request(
      ${stayRequestBookingId},${randomUUID()}::uuid,'cancellation_refund',
      '{"reason":"Please review this cancellation request."}'::jsonb) as id`
      )[0].id,
  );
  const withdrawnVersion = await asUser(
    guest,
    async (sql) =>
      (await sql`select public.withdraw_guest_stay_request(${withdrawalRequestId},1) as version`)[0]
        .version,
  );
  assert.equal(withdrawnVersion, 2);
  assert.equal(
    (await db`select status from guest_stay_requests where id=${withdrawalRequestId}`)[0].status,
    "withdrawn",
  );
  const concurrentRequestKey = randomUUID();
  const concurrentSubmissions = await Promise.all([
    asUser(
      guest,
      async (sql) =>
        (
          await sql`select public.submit_guest_stay_request(
        ${stayRequestBookingId},${concurrentRequestKey}::uuid,'guest_count',
        '{"adults":2,"children":1,"infants":0}'::jsonb) as id`
        )[0].id,
    ),
    asUser(
      guest,
      async (sql) =>
        (
          await sql`select public.submit_guest_stay_request(
        ${stayRequestBookingId},${concurrentRequestKey}::uuid,'guest_count',
        '{"adults":2,"children":1,"infants":0}'::jsonb) as id`
        )[0].id,
    ),
  ]);
  assert.equal(concurrentSubmissions[0], concurrentSubmissions[1]);
  assert.equal(
    (
      await db`select count(*)::int as count from guest_stay_requests
        where idempotency_key=${concurrentRequestKey}`
    )[0].count,
    1,
  );
  const raceRequestVersion = 1;
  const reviewRace = await Promise.allSettled([
    asUser(
      owner,
      (sql) => sql`select public.review_guest_stay_request(
      ${concurrentSubmissions[0]},${raceRequestVersion},'approve_pending_reconciliation',null)`,
    ),
    asUser(
      owner,
      (sql) => sql`select public.review_guest_stay_request(
      ${concurrentSubmissions[0]},${raceRequestVersion},'decline','A concurrent decision.')`,
    ),
  ]);
  assert.equal(reviewRace.filter((item) => item.status === "fulfilled").length, 1);
  assert.match(
    reviewRace.find((item) => item.status === "rejected").reason.message,
    /GUEST_STAY_REQUEST_VERSION_CONFLICT/,
  );
  await assert.rejects(
    asUser(
      guest,
      (sql) => sql`select public.review_guest_stay_request(
      ${concurrentSubmissions[0]},2,'decline','Guest cannot review this request.')`,
    ),
    /GUEST_STAY_REVIEW_MFA_REQUIRED/,
  );
  await db.begin(async (sql) => {
    await sql`select set_config('app.actor_id',${owner},true)`;
    await sql`select set_config('app.note','Synthetic checkout closure test',true)`;
    await sql`update bookings set status='completed' where id=${stayRequestBookingId}`;
  });
  await assert.rejects(
    asUser(
      owner,
      (sql) => sql`select public.review_guest_stay_request(
      ${stayRequestId},4,'decline','A closed stay cannot be reviewed.')`,
    ),
    /GUEST_STAY_REQUEST_STAY_NOT_OPEN/,
  );
  console.log(
    "PASS guest stay requests: verified owner, strict payloads, sequential/concurrent idempotency, cross-guest RLS, MFA-protected staff review, information round-trip, optimistic versions, withdrawal, concurrent review conflict, closed-stay review denial, append-only events, and no reservation/inventory/financial mutation on approval",
  );
  await db.unsafe(
    readFileSync(
      new URL(
        "../docs/managed-proposals/023_transactional_staff_stay_operations.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.deepEqual(
    Array.from(
      await db`select
        has_function_privilege('anon','public.perform_staff_booking_operation(uuid,text,uuid,boolean)','EXECUTE') as anon_execute,
        has_function_privilege('authenticated','public.perform_staff_booking_operation(uuid,text,uuid,boolean)','EXECUTE') as authenticated_execute,
        has_function_privilege('service_role','public.perform_staff_booking_operation(uuid,text,uuid,boolean)','EXECUTE') as service_execute`,
    ),
    [{ anon_execute: false, authenticated_execute: true, service_execute: false }],
  );
  const [{ operationsToday }] = await db`select
    (clock_timestamp() at time zone p.timezone)::date as "operationsToday"
    from properties p where p.id=${property}`;
  const operationsUnit = randomUUID();
  const operationsBooking = randomUUID();
  await db`insert into units(id,property_id,name,base_price_minor)
    values(${operationsUnit},${property},'Staff operations test unit',10000)`;
  await db`insert into bookings(id,reference,property_id,user_id,guest_name,guest_email,
    guest_token_hash,status,arrival,departure,adults,currency,total_minor,deposit_minor,quote)
    values(${operationsBooking},'MUS-OPS0001',${property},${guest},'Operations Guest',
    'guest@example.invalid','synthetic-operations','confirmed',${operationsToday}::date,
    ${operationsToday}::date+2,1,'PHP',20000,10000,'{}')`;
  await db`insert into booking_units(booking_id,unit_id,unit_name)
    values(${operationsBooking},${operationsUnit},'Staff operations test unit')`;
  await db`insert into unit_allocations(unit_id,booking_id,stay,kind)
    values(${operationsUnit},${operationsBooking},
      daterange(${operationsToday}::date,${operationsToday}::date+2,'[)'),'booking')`;
  const checkInKey = randomUUID();
  await assert.rejects(
    asUser(
      manager,
      (sql) => sql`select public.perform_staff_booking_operation(
      ${operationsBooking},'check_in',${randomUUID()}::uuid,true)`,
    ),
    /STAFF_STAY_OPERATION_FORBIDDEN/,
  );
  await assert.rejects(
    db.begin(async (sql) => {
      await sql`set local role authenticated`;
      await sql`select set_config('request.jwt.claim.sub',${propertyStaff},true)`;
      await sql`select set_config('request.jwt.claim.aal','aal1',true)`;
      await sql`select public.perform_staff_booking_operation(
        ${operationsBooking},'check_in',${randomUUID()}::uuid,true)`;
    }),
    /STAFF_STAY_OPERATION_MFA_REQUIRED/,
  );
  await assert.rejects(
    asUser(
      propertyStaff,
      (sql) => sql`select public.perform_staff_booking_operation(
      ${operationsBooking},'check_in',${checkInKey}::uuid,false)`,
    ),
    /STAFF_STAY_OPERATION_GUEST_VERIFICATION_REQUIRED/,
  );
  const concurrentCheckIns = await Promise.all([
    asUser(
      propertyStaff,
      async (sql) =>
        (
          await sql`select public.perform_staff_booking_operation(
        ${operationsBooking},'check_in',${checkInKey}::uuid,true) as status`
        )[0].status,
    ),
    asUser(
      propertyStaff,
      async (sql) =>
        (
          await sql`select public.perform_staff_booking_operation(
        ${operationsBooking},'check_in',${checkInKey}::uuid,true) as status`
        )[0].status,
    ),
  ]);
  assert.deepEqual(concurrentCheckIns, ["checked_in", "checked_in"]);
  assert.deepEqual(
    Array.from(
      await db`select status,check_in_guest_verified from bookings where id=${operationsBooking}`,
    ),
    [{ status: "checked_in", check_in_guest_verified: true }],
  );
  assert.equal(
    (
      await db`select count(*)::int as count from booking_events
      where booking_id=${operationsBooking} and operation_key=${checkInKey}::uuid`
    )[0].count,
    1,
  );
  await assert.rejects(
    asUser(
      owner,
      (sql) => sql`select public.perform_staff_booking_operation(
      ${operationsBooking},'check_out',${checkInKey}::uuid,false)`,
    ),
    /STAFF_STAY_OPERATION_IDEMPOTENCY_CONFLICT/,
  );
  const stayOperationRequest = await asUser(
    guest,
    async (sql) =>
      (
        await sql`select public.submit_guest_stay_request(
        ${operationsBooking},${randomUUID()}::uuid,'late_check_out',
        '{"requested_time":"12:30","note":"Please allow a later departure."}'::jsonb) as id`
      )[0].id,
  );
  await db`update bookings set arrival=${operationsToday}::date-1,
    departure=${operationsToday}::date where id=${operationsBooking}`;
  await db`update unit_allocations set stay=daterange(
    ${operationsToday}::date-1,${operationsToday}::date,'[)') where booking_id=${operationsBooking}`;
  await assert.rejects(
    asUser(
      propertyStaff,
      (sql) => sql`select public.perform_staff_booking_operation(
      ${operationsBooking},'check_out',${randomUUID()}::uuid,false)`,
    ),
    /STAFF_STAY_OPERATION_OPEN_GUEST_REQUEST/,
  );
  await asUser(
    guest,
    (sql) => sql`select public.withdraw_guest_stay_request(${stayOperationRequest},1)`,
  );
  const checkOutKey = randomUUID();
  await assert.rejects(
    asUser(
      propertyStaff,
      (sql) => sql`select public.perform_staff_booking_operation(
      ${operationsBooking},'check_out',${checkOutKey}::uuid,false)`,
    ),
    /STAFF_STAY_OPERATION_FINANCIAL_RECONCILIATION_REQUIRED/,
  );
  assert.equal(
    (await db`select status from bookings where id=${operationsBooking}`)[0].status,
    "checked_in",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from booking_events
        where booking_id=${operationsBooking} and operation_key=${checkOutKey}::uuid`
    )[0].count,
    0,
  );
  const paymentRef = `ops-${randomUUID()}`;
  await db`insert into payments(booking_id,provider,provider_ref,kind,status,amount_minor,
    currency,idempotency_key) values(${operationsBooking},'test',${paymentRef},'full','paid',
    20000,'PHP',${paymentRef})`;
  const checkOutResults = await Promise.all([
    asUser(
      propertyStaff,
      async (sql) =>
        (
          await sql`select public.perform_staff_booking_operation(
        ${operationsBooking},'check_out',${checkOutKey}::uuid,false) as status`
        )[0].status,
    ),
    asUser(
      propertyStaff,
      async (sql) =>
        (
          await sql`select public.perform_staff_booking_operation(
        ${operationsBooking},'check_out',${checkOutKey}::uuid,false) as status`
        )[0].status,
    ),
  ]);
  assert.deepEqual(checkOutResults, ["checked_out", "checked_out"]);
  const completeKey = randomUUID();
  await db`update payments set status='review' where provider_ref=${paymentRef}`;
  await assert.rejects(
    asUser(
      propertyStaff,
      (sql) => sql`select public.perform_staff_booking_operation(
      ${operationsBooking},'complete',${completeKey}::uuid,false)`,
    ),
    /STAFF_STAY_OPERATION_LEDGER_AMBIGUOUS/,
  );
  await db`update payments set status='paid' where provider_ref=${paymentRef}`;
  assert.equal(
    (
      await asUser(
        propertyStaff,
        (sql) => sql`select public.perform_staff_booking_operation(
      ${operationsBooking},'complete',${completeKey}::uuid,false) as status`,
      )
    )[0].status,
    "completed",
  );
  assert.equal(
    (await db`select status from bookings where id=${operationsBooking}`)[0].status,
    "completed",
  );
  const noShowUnit = randomUUID();
  const noShowBooking = randomUUID();
  await db`insert into units(id,property_id,name,base_price_minor)
    values(${noShowUnit},${property},'No-show test unit',10000)`;
  await db`insert into bookings(id,reference,property_id,user_id,guest_name,guest_email,
    guest_token_hash,status,arrival,departure,adults,currency,total_minor,deposit_minor,quote)
    values(${noShowBooking},'MUS-OPS0002',${property},${guest},'No-show Guest',
    'guest@example.invalid','synthetic-no-show','confirmed',${operationsToday}::date+1,
    ${operationsToday}::date+3,1,'PHP',0,0,'{}')`;
  await db`insert into booking_units(booking_id,unit_id,unit_name)
    values(${noShowBooking},${noShowUnit},'No-show test unit')`;
  await db`insert into unit_allocations(unit_id,booking_id,stay,kind)
    values(${noShowUnit},${noShowBooking},
      daterange(${operationsToday}::date+1,${operationsToday}::date+3,'[)'),'booking')`;
  await assert.rejects(
    db`update bookings set status='completed' where id=${noShowBooking}`,
    /INVALID_TRANSITION confirmed -> completed/,
  );
  await assert.rejects(
    asUser(
      propertyStaff,
      (sql) => sql`select public.perform_staff_booking_operation(
      ${noShowBooking},'no_show',${randomUUID()}::uuid,false)`,
    ),
    /STAFF_STAY_OPERATION_NO_SHOW_TOO_EARLY/,
  );
  await db`update bookings set arrival=${operationsToday}::date-3,
    departure=${operationsToday}::date-1 where id=${noShowBooking}`;
  await db`update unit_allocations set stay=daterange(
    ${operationsToday}::date-3,${operationsToday}::date-1,'[)') where booking_id=${noShowBooking}`;
  const noShowKeys = [randomUUID(), randomUUID()];
  const noShowRace = await Promise.allSettled(
    noShowKeys.map((key) =>
      asUser(
        propertyStaff,
        (sql) => sql`select public.perform_staff_booking_operation(
          ${noShowBooking},'no_show',${key}::uuid,false) as status`,
      ),
    ),
  );
  assert.equal(noShowRace.filter((result) => result.status === "fulfilled").length, 1);
  assert.match(
    noShowRace.find((result) => result.status === "rejected").reason.message,
    /STAFF_STAY_OPERATION_STATUS_CONFLICT/,
  );
  assert.equal(
    (await db`select status from unit_allocations where booking_id=${noShowBooking}`)[0].status,
    "released",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from booking_events
      where booking_id in (${operationsBooking},${noShowBooking}) and operation_key is not null`
    )[0].count,
    4,
  );
  await assert.rejects(
    asUser(owner, (sql) => sql`update bookings set status='cancelled' where id=${noShowBooking}`),
    /permission denied|row-level security/,
  );
  console.log(
    "PASS transactional staff stay operations: property-scoped AAL2, guest verification, allocated inventory, concurrent idempotency, request and financial reconciliation gates, check-in/out/completion, safe no-show release, append-only operation history and direct-write denial",
  );
  const unverifiedActor = randomUUID();
  await db`insert into auth.users(id) values(${unverifiedActor})`;
  await db`update auth.users set email_confirmed_at=clock_timestamp()
    where id=any(array[${owner}::uuid,${guest}::uuid,${other}::uuid])`;
  const amendmentContext = async (unitId, promotionId = null) => {
    const [row] = await db`select jsonb_build_object(
      'version',1,
      'property',jsonb_build_object(
        'currency',p.currency,'timezone',p.timezone,'baseOccupancy',p.base_occupancy,
        'extraGuestFeeMinor',p.extra_guest_fee_minor,'cleaningFeeMinor',p.cleaning_fee_minor,
        'serviceFeeBps',p.service_fee_bps,'taxBps',p.tax_bps,'depositBps',p.deposit_bps,
        'weekendBps',p.weekend_bps,'weeklyDiscountBps',p.weekly_discount_bps,
        'monthlyDiscountBps',p.monthly_discount_bps,'minNights',p.min_nights,
        'maxNights',p.max_nights,'leadDays',p.lead_days),
      'units',coalesce((select jsonb_agg(jsonb_build_object(
        'id',u.id,'name',u.name,'basePriceMinor',u.base_price_minor,
        'maxGuests',u.max_guests,'isActive',u.is_active) order by u.id)
        from units u where u.id=${unitId}::uuid),'[]'::jsonb),
      'rateRules',coalesce((select jsonb_agg(jsonb_build_object(
        'id',rr.id,'label',rr.label,'kind',rr.kind,'startsOn',rr.starts_on,
        'endsOn',rr.ends_on,'adjustBps',rr.adjust_bps) order by rr.id)
        from rate_rules rr where rr.property_id=p.id),'[]'::jsonb),
      'addons','[]'::jsonb,'promotion',(
        select jsonb_build_object(
          'id',pr.id,'code',pr.code,'label',pr.label,'kind',pr.kind,
          'value',pr.value,'minNights',pr.min_nights,'maxRedemptions',pr.max_redemptions,
          'startsOn',pr.starts_on,'endsOn',pr.ends_on,'propertyId',pr.property_id,
          'isDemo',pr.is_demo,'isActive',pr.is_active)
        from promotions pr where pr.id=${promotionId}::uuid
      )) as context
      from properties p where p.id=${property}`;
    return row.context;
  };
  const amendmentQuote = (context, unitName, nights, guests, total, deposit) => ({
    quote: {
      currency: "PHP",
      totalMinor: total,
      depositMinor: deposit,
      balanceMinor: total - deposit,
      nights,
      guests,
      promoCode: context.promotion?.code ?? null,
      lines: [{ key: "accommodation", label: unitName, amountMinor: total }],
    },
    units: [unitName],
    cancellationPolicy: "moderate",
    checkInTime: "15:00",
    checkOutTime: "11:00",
    instantBook: true,
    pricingContext: context,
  });
  const createConfirmedAmendmentFixture = async (customer, unitId, startDay, nights = 2) => {
    const [created] = await db`select * from create_booking_hold(
      ${property},array[${unitId}::uuid],current_date+${startDay}::integer,
      current_date+${startDay + nights}::integer,${customer},'Amendment Guest',
      'amendment@example.invalid',null,1,0,0,null,'PHP',20000,10000,
      '{}'::jsonb,null,'amendment-test',15)`;
    await db`select finalize_booking_hold(${created.reference},'pending_request')`;
    await db.begin(async (sql) => {
      await sql`set local role service_role`;
      await sql`select staff_decide_booking(id,'confirmed',${owner},'Accepted for amendment testing')
        from bookings where reference=${created.reference}`;
    });
    return (
      await db`select id,reference,user_id,updated_at::text as updated_at,
      arrival::text as arrival,departure::text as departure
      from bookings where reference=${created.reference}`
    )[0];
  };
  const callAmendment = ({
    booking,
    actor = guest,
    arrival,
    departure,
    unitId,
    total = 16000,
    deposit = 8000,
    promotion = null,
    reason = "Synthetic amendment acceptance",
    context,
  }) => {
    const quote = amendmentQuote(
      context,
      context.units[0].name,
      Math.round((Date.parse(departure) - Date.parse(arrival)) / 86_400_000),
      1,
      total,
      deposit,
    );
    return db`select public.amend_confirmed_booking(
      ${booking.id}::uuid,${actor}::uuid,${booking.updated_at}::timestamptz,
      ${arrival}::date,${departure}::date,1,0,0,array[${unitId}::uuid],
      '{}'::uuid[],${promotion}::uuid,${total}::integer,${deposit}::integer,
      ${db.json(quote)}::jsonb,${db.json(context)}::jsonb,${reason}) as result`;
  };
  const amendmentUnits = [randomUUID(), randomUUID(), randomUUID()];
  await db`insert into units(id,property_id,name,base_price_minor,max_guests)
    values(${amendmentUnits[0]},${property},'Amendment original',10000,2),
      (${amendmentUnits[1]},${property},'Amendment replacement',12000,2),
      (${amendmentUnits[2]},${property},'Amendment alternate',13000,2)`;
  const amendmentFixture = await createConfirmedAmendmentFixture(guest, amendmentUnits[0], 220);
  const [amendmentDates] = await db`select (current_date+230)::text as arrival,
    (current_date+233)::text as departure`;
  const replacementContext = await amendmentContext(amendmentUnits[1]);
  const amendmentResult = await callAmendment({
    booking: amendmentFixture,
    arrival: amendmentDates.arrival,
    departure: amendmentDates.departure,
    unitId: amendmentUnits[1],
    total: 36000,
    deposit: 36000,
    context: replacementContext,
  });
  assert.equal(amendmentResult[0].result, "amended");
  const amendedState = (
    await db`select status,arrival::text as arrival,departure::text as departure,total_minor,deposit_minor,
    quote->'quote'->>'totalMinor' as quote_total from bookings where id=${amendmentFixture.id}`
  )[0];
  assert.deepEqual(amendedState, {
    status: "confirmed",
    arrival: amendmentDates.arrival,
    departure: amendmentDates.departure,
    total_minor: 36000,
    deposit_minor: 36000,
    quote_total: "36000",
  });
  const amendmentAllocations =
    await db`select unit_id,status from unit_allocations where booking_id=${amendmentFixture.id}
      order by unit_id`;
  assert.deepEqual(
    Array.from(amendmentAllocations, ({ unit_id, status }) => ({ unit_id, status })),
    [
      { unit_id: amendmentUnits[0], status: "released" },
      { unit_id: amendmentUnits[1], status: "active" },
    ].sort((a, b) => a.unit_id.localeCompare(b.unit_id)),
  );
  const amendmentAudit = (
    await db`select before_state,after_state from booking_amendments
    where booking_id=${amendmentFixture.id}`
  )[0];
  assert.equal(amendmentAudit.before_state.totalMinor, 20000);
  assert.equal(amendmentAudit.after_state.totalMinor, 36000);
  assert.equal(amendmentAudit.before_state.unitIds[0], amendmentUnits[0]);
  assert.equal(amendmentAudit.after_state.unitIds[0], amendmentUnits[1]);
  assert.equal(
    (
      await db`select count(*) from notification_outbox
        where booking_id=${amendmentFixture.id} and event_type='booking.amended'`
    )[0].count,
    "1",
    "A committed amendment must create one durable notification event.",
  );
  assert.equal(
    (
      await db`select count(*) from booking_events where booking_id=${amendmentFixture.id}
        and note like 'Reservation amended:%'`
    )[0].count,
    "1",
    "A committed amendment must append a customer-visible reservation history event.",
  );
  await asUser(other, async (sql) =>
    assert.equal(
      (await sql`select id from booking_amendments where booking_id=${amendmentFixture.id}`).length,
      0,
    ),
  );

  const [amendmentNextDates] = await db`select (current_date+240)::text as arrival,
    (current_date+243)::text as departure`;
  const staleContext = await amendmentContext(amendmentUnits[2]);
  await db`update units set base_price_minor=base_price_minor+100
    where id=${amendmentUnits[2]}`;
  const currentAmendment = (
    await db`select id,updated_at::text as updated_at from bookings
    where id=${amendmentFixture.id}`
  )[0];
  await assert.rejects(
    callAmendment({
      booking: currentAmendment,
      arrival: amendmentNextDates.arrival,
      departure: amendmentNextDates.departure,
      unitId: amendmentUnits[2],
      context: staleContext,
    }),
    /PRICING_CHANGED_REQUOTE_REQUIRED/,
  );
  await db`update units set base_price_minor=13000 where id=${amendmentUnits[2]}`;
  const alternativeContext = await amendmentContext(amendmentUnits[1]);
  const freshContext = await amendmentContext(amendmentUnits[2]);
  await assert.rejects(
    callAmendment({
      booking: currentAmendment,
      actor: other,
      arrival: amendmentNextDates.arrival,
      departure: amendmentNextDates.departure,
      unitId: amendmentUnits[2],
      context: freshContext,
    }),
    /FORBIDDEN/,
  );
  await assert.rejects(
    callAmendment({
      booking: currentAmendment,
      actor: unverifiedActor,
      arrival: amendmentNextDates.arrival,
      departure: amendmentNextDates.departure,
      unitId: amendmentUnits[2],
      context: freshContext,
    }),
    /VERIFIED_IDENTITY_REQUIRED/,
  );
  await assert.rejects(
    callAmendment({
      booking: currentAmendment,
      actor: manager,
      arrival: amendmentNextDates.arrival,
      departure: amendmentNextDates.departure,
      unitId: amendmentUnits[2],
      context: freshContext,
    }),
    /FORBIDDEN/,
  );
  const staffWithoutMfa = randomUUID();
  await db`insert into auth.users(id,email_confirmed_at) values(${staffWithoutMfa},now())`;
  await db`insert into user_roles(user_id,role,property_id)
    values(${staffWithoutMfa},'staff',${property})`;
  await assert.rejects(
    callAmendment({
      booking: currentAmendment,
      actor: staffWithoutMfa,
      arrival: amendmentNextDates.arrival,
      departure: amendmentNextDates.departure,
      unitId: amendmentUnits[2],
      context: freshContext,
    }),
    /STAFF_MFA_REQUIRED/,
  );
  await db`insert into payments(booking_id,provider,kind,status,amount_minor,currency,idempotency_key)
    values(${amendmentFixture.id},'test','full','pending',1,'PHP',
      ${amendmentFixture.id + ":phase6b-amendment-pending"})`;
  await assert.rejects(
    callAmendment({
      booking: currentAmendment,
      arrival: amendmentNextDates.arrival,
      departure: amendmentNextDates.departure,
      unitId: amendmentUnits[2],
      context: freshContext,
    }),
    /PAYMENT_OBLIGATION_REQUIRES_REVIEW/,
  );
  await db`delete from payments where idempotency_key=${amendmentFixture.id + ":phase6b-amendment-pending"}`;
  const simultaneousAmendments = await Promise.allSettled([
    callAmendment({
      booking: currentAmendment,
      arrival: amendmentNextDates.arrival,
      departure: amendmentNextDates.departure,
      unitId: amendmentUnits[1],
      total: 36000,
      deposit: 36000,
      context: alternativeContext,
    }),
    callAmendment({
      booking: currentAmendment,
      arrival: amendmentNextDates.arrival,
      departure: amendmentNextDates.departure,
      unitId: amendmentUnits[2],
      total: 39000,
      deposit: 39000,
      context: freshContext,
    }),
  ]);
  assert.equal(simultaneousAmendments.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(simultaneousAmendments.filter((result) => result.status === "rejected").length, 1);
  assert.match(
    simultaneousAmendments.find((result) => result.status === "rejected").reason.message,
    /BOOKING_CHANGED_RELOAD/,
  );
  await assert.rejects(
    asUser(
      other,
      (sql) =>
        sql`select public.amend_confirmed_booking(
        ${amendmentFixture.id}::uuid,${other}::uuid,${currentAmendment.updated_at}::timestamptz,
        ${amendmentNextDates.arrival}::date,${amendmentNextDates.departure}::date,1,0,0,
        array[${amendmentUnits[2]}::uuid],'{}'::uuid[],null::uuid,16000,8000,'{}'::jsonb,
        '{}'::jsonb,'Unauthorized direct call')`,
    ),
    /permission denied for function amend_confirmed_booking/,
  );

  const rollbackSourceUnit = randomUUID();
  const rollbackTargetUnit = randomUUID();
  await db`insert into units(id,property_id,name,base_price_minor,max_guests)
    values(${rollbackSourceUnit},${property},'Rollback source',8000,2),
      (${rollbackTargetUnit},${property},'Rollback target',8000,2)`;
  const rollbackBooking = await createConfirmedAmendmentFixture(guest, rollbackSourceUnit, 260);
  await db.unsafe(`
    create function public.phase6b_reject_amendment_notice() returns trigger
    language plpgsql as $$begin
      if new.event_type = 'booking.amended' then
        raise exception 'PHASE6B_AMENDMENT_OUTBOX_FAILURE';
      end if;
      return new;
    end$$;
    create trigger phase6b_reject_amendment_notice before insert on public.notification_outbox
      for each row execute function public.phase6b_reject_amendment_notice();`);
  const rollbackDates = (
    await db`select (current_date+270)::text as arrival,(current_date+272)::text as departure`
  )[0];
  await assert.rejects(
    callAmendment({
      booking: rollbackBooking,
      actor: guest,
      arrival: rollbackDates.arrival,
      departure: rollbackDates.departure,
      unitId: rollbackTargetUnit,
      total: 16000,
      deposit: 8000,
      context: await amendmentContext(rollbackTargetUnit),
    }),
    /PHASE6B_AMENDMENT_OUTBOX_FAILURE/,
  );
  await db.unsafe(`drop trigger phase6b_reject_amendment_notice on public.notification_outbox;
    drop function public.phase6b_reject_amendment_notice()`);
  const rolledBackAmendment = (
    await db`select arrival::text as arrival,departure::text as departure,total_minor
      from bookings where id=${rollbackBooking.id}`
  )[0];
  assert.equal(rolledBackAmendment.arrival, rollbackBooking.arrival);
  assert.equal(rolledBackAmendment.departure, rollbackBooking.departure);
  assert.equal(rolledBackAmendment.total_minor, 20000);
  assert.equal(
    (
      await db`select count(*) from unit_allocations where booking_id=${rollbackBooking.id}
        and unit_id=${rollbackSourceUnit} and status='active'`
    )[0].count,
    "1",
  );
  assert.equal(
    (await db`select count(*) from booking_amendments where booking_id=${rollbackBooking.id}`)[0]
      .count,
    "0",
  );
  assert.equal(
    (
      await db`select count(*) from booking_events where booking_id=${rollbackBooking.id}
        and note like 'Reservation amended:%'`
    )[0].count,
    "0",
    "The failed transaction must not leave a visible history event.",
  );

  const sharedUnit = randomUUID();
  const competingUnits = [randomUUID(), randomUUID()];
  const amendmentPromo = randomUUID();
  await db`insert into promotions(id,code,label,kind,value,min_nights,max_redemptions,property_id)
    values(${amendmentPromo},'AMENDMENT','Amendment offer','fixed',100,1,5,${property})`;
  await db`insert into units(id,property_id,name,base_price_minor,max_guests)
    values(${sharedUnit},${property},'Shared amendment target',14000,2),
      (${competingUnits[0]},${property},'Concurrent amendment A',10000,2),
      (${competingUnits[1]},${property},'Concurrent amendment B',10000,2)`;
  const competingBookings = await Promise.all([
    createConfirmedAmendmentFixture(guest, competingUnits[0], 260),
    createConfirmedAmendmentFixture(other, competingUnits[1], 260),
  ]);
  const sharedContext = await amendmentContext(sharedUnit, amendmentPromo);
  const [competingDates] = await db`select (current_date+270)::text as arrival,
    (current_date+272)::text as departure`;
  const competingAmendments = await Promise.allSettled(
    competingBookings.map((booking) =>
      callAmendment({
        booking,
        actor: booking.user_id,
        arrival: competingDates.arrival,
        departure: competingDates.departure,
        unitId: sharedUnit,
        total: 27900,
        deposit: 27900,
        promotion: amendmentPromo,
        context: sharedContext,
      }),
    ),
  );
  assert.equal(competingAmendments.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(competingAmendments.filter((result) => result.status === "rejected").length, 1);
  assert.match(
    competingAmendments.find((result) => result.status === "rejected").reason.message,
    /UNAVAILABLE/,
  );
  assert.equal(
    (
      await db`select count(*) from unit_allocations
        where unit_id=${sharedUnit} and status='active'`
    )[0].count,
    "1",
  );
  assert.equal(
    (await db`select redeemed_count from promotions where id=${amendmentPromo}`)[0].redeemed_count,
    1,
    "The rejected overlapping amendment must roll back its promotion redemption.",
  );
  console.log(
    "PASS proposed transactional booking amendments: verified actor and scope, stale pricing rejection, payment-obligation gate, immutable snapshots, exact inventory replacement, direct-call denial, and concurrent overlap protection",
  );

  // Recreate the four hosted legacy policies reported by the operator, then
  // validate the guarded reconciliation only inside this disposable database.
  await db.unsafe(`
    drop policy "Assigned property staff read allocations" on public.unit_allocations;
    drop policy "Read published own or managed reviews" on public.reviews;
    drop policy "Managers read subscribers" on public.newsletter_subscribers;
    drop policy "Managers read settings" on public.site_settings;
    create policy "Staff read allocations" on public.unit_allocations for select to authenticated
      using ((select public.is_staff((select auth.uid()))));
    create policy "Signed-in reads published, own, staff all" on public.reviews for select to authenticated
      using (status='published' or user_id=(select auth.uid()) or (select public.is_staff((select auth.uid()))));
    create policy "Staff read subscribers" on public.newsletter_subscribers for select to authenticated
      using ((select public.is_staff((select auth.uid()))));
    create policy "Staff read settings" on public.site_settings for select to authenticated
      using ((select public.is_staff((select auth.uid()))));
  `);
  const protectedCounts = () =>
    db`select
      (select count(*)::int from auth.users) as auth_users,
      (select count(*)::int from public.user_roles) as roles,
      (select count(*)::int from public.properties) as properties,
      (select count(*)::int from public.bookings) as bookings,
      (select count(*)::int from public.payments) as payments,
      (select count(*)::int from public.conversations) as conversations,
      (select count(*)::int from public.messages) as messages,
      (select count(*)::int from realtime.messages) as realtime_messages`;
  const countsBeforeReconciliation = await protectedCounts();
  const reconciliationSql = readFileSync(
    new URL(
      "../docs/managed-proposals/005_hosted_authorization_reconciliation.sql",
      import.meta.url,
    ),
    "utf8",
  )
    .replace(/\r?\nBEGIN;\s*/i, "\n")
    .replace(/\r?\nCOMMIT;\s*$/i, "");
  const applyReconciliation = () => db.begin((sql) => sql.unsafe(reconciliationSql));
  await applyReconciliation();
  const reconciledPolicies = await db`
    select tablename,policyname,qual from pg_policies
    where schemaname='public' and tablename in
      ('unit_allocations','reviews','newsletter_subscribers','site_settings')
    order by tablename,policyname`;
  for (const expected of [
    ["unit_allocations", "Assigned property staff read allocations"],
    ["reviews", "Read published own or managed reviews"],
    ["newsletter_subscribers", "Managers read subscribers"],
    ["site_settings", "Managers read settings"],
  ]) {
    assert(
      reconciledPolicies.some(
        (policy) => policy.tablename === expected[0] && policy.policyname === expected[1],
      ),
      `Missing reconciled policy ${expected[1]}`,
    );
  }
  assert(
    !reconciledPolicies.some((policy) => /is_staff|has_role/i.test(policy.qual ?? "")),
    "No broad is_staff/has_role policy may remain on the four reconciled relations.",
  );
  assert(
    reconciledPolicies.some(
      (policy) =>
        policy.tablename === "reviews" && policy.policyname === "Public reads published reviews",
    ),
    "Reconciliation must preserve anonymous access to published reviews.",
  );
  assert.deepEqual(
    await protectedCounts(),
    countsBeforeReconciliation,
    "Authorization reconciliation must not change existing application/auth/message rows.",
  );
  await db`update auth.users set banned_until=now()+interval '5 minutes' where id=${support}`;
  assert.equal(
    (await asUser(support, (sql) => sql`select public.access_global_desk() as allowed`))[0].allowed,
    false,
    "Suspended staff must fail the shared staff identity predicate.",
  );
  await db`update auth.users set banned_until=null where id=${support}`;
  const realtimeTopic = `typing:${thread}`;
  await db`insert into realtime.messages(extension,topic,payload)
    values('broadcast',${realtimeTopic},'{"synthetic":true}')`;
  const asRealtimeIdentity = (user, action) =>
    db.begin(async (sql) => {
      await sql`set local role authenticated`;
      await sql`select set_config('request.jwt.claim.sub',${user},true)`;
      await sql`select set_config('request.jwt.claim.aal','aal2',true)`;
      await sql`select set_config('realtime.topic',${realtimeTopic},true)`;
      return action(sql);
    });
  assert.equal(
    (await asRealtimeIdentity(guest, (sql) => sql`select topic from realtime.messages`)).length,
    1,
    "A conversation member can receive the private typing broadcast.",
  );
  assert.equal(
    (await asRealtimeIdentity(other, (sql) => sql`select topic from realtime.messages`)).length,
    0,
    "A non-member cannot receive another customer's private typing broadcast.",
  );
  await asRealtimeIdentity(
    guest,
    (sql) =>
      sql`insert into realtime.messages(extension,topic,payload)
      values('broadcast',${realtimeTopic},'{"typing":true}')`,
  );
  await assert.rejects(
    asRealtimeIdentity(
      other,
      (sql) =>
        sql`insert into realtime.messages(extension,topic,payload)
        values('broadcast',${realtimeTopic},'{"typing":true}')`,
    ),
    /row-level security/,
  );
  // The second application is a no-op with the exact accepted target policies.
  await applyReconciliation();
  await db.unsafe(`create policy "Unexpected legacy staff policy" on public.site_settings
    for select to authenticated using ((select public.is_staff((select auth.uid()))))`);
  const acceptedPolicyState = await db`
    select tablename,policyname,qual from pg_policies
    where schemaname='public' and tablename in
      ('unit_allocations','reviews','newsletter_subscribers','site_settings')
    order by tablename,policyname`;
  await assert.rejects(applyReconciliation(), /AUTH_UNEXPECTED_BROAD_STAFF_POLICY/);
  assert.deepEqual(
    await db`
      select tablename,policyname,qual from pg_policies
      where schemaname='public' and tablename in
        ('unit_allocations','reviews','newsletter_subscribers','site_settings')
      order by tablename,policyname`,
    acceptedPolicyState,
    "Unexpected policy drift must abort without changing any policy.",
  );
  await db.unsafe('drop policy "Unexpected legacy staff policy" on public.site_settings');
  const inventoryRows = await db.unsafe(
    readFileSync(
      new URL("../scripts/hosted-authorization-supplemental-inventory.sql", import.meta.url),
      "utf8",
    ),
  );
  assert(inventoryRows.some((row) => row.section === "owner_identity_status"));
  assert(
    inventoryRows.some(
      (row) => row.section === "relation" && row.object_name === "realtime.messages",
    ),
  );
  console.log(
    "PASS P0 hosted authorization reconciliation proposal on disposable PostgreSQL: four legacy policies narrowed, suspension enforced, private typing channel membership enforced, idempotent reapply, supplemental inventory returns one result set",
  );
  await runHostedAuthorizationBaselineCheck({ port, password });
  await runVendorApplicationFoundationCheck({ port, password });

  const manifest = async (client) => {
    const tables =
      await client`select schemaname,tablename,rowsecurity from pg_tables where schemaname in ('auth','public') order by 1,2`;
    const content = [];
    for (const table of tables) {
      const [summary] =
        await client`select count(*) as rows,md5(coalesce(string_agg(to_jsonb(entry)::text,',' order by to_jsonb(entry)::text),'')) as digest from ${client(table.schemaname + "." + table.tablename)} entry`;
      content.push({ ...table, ...summary });
    }
    const policies =
      await client`select schemaname,tablename,policyname,roles,cmd,qual,with_check from pg_policies where schemaname='public' order by 1,2,3`;
    const functions =
      await client`select proname, pg_get_function_identity_arguments(oid) as parameters,prosecdef,prosrc,proacl::text as grants from pg_proc where pronamespace='public'::regnamespace and prokind='f' order by 1,2`;
    const grants =
      await client`select grantee,table_name,privilege_type from information_schema.table_privileges where table_schema='public' order by 1,2,3`;
    const constraints =
      await client`select conrelid::regclass::text as relation,conname,pg_get_constraintdef(oid) as definition from pg_constraint where connamespace='public'::regnamespace order by 1,2`;
    const triggers =
      await client`select pg_get_triggerdef(oid) as definition from pg_trigger where not tgisinternal order by 1`;
    const publication =
      await client`select pubname,schemaname,tablename from pg_publication_tables order by 1,2,3`;
    const amounts =
      await client`select kind,status,currency,count(*),sum(amount_minor) from payments group by 1,2,3 order by 1,2,3`;
    return JSON.stringify({
      content,
      policies,
      functions,
      grants,
      constraints,
      triggers,
      publication,
      amounts,
    });
  };
  const original = await manifest(db);
  const archive = join(work, "synthetic.dump");
  const offline = (name, args) =>
    execFileSync(
      join(process.env.PG_BIN ?? "", name),
      ["-h", "127.0.0.1", "-p", String(port), "-U", "urban_qa", "-w", ...args],
      {
        env: {
          ...Object.fromEntries(
            Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("PG")),
          ),
          PGPASSWORD: password,
          PGSSLMODE: "disable",
        },
        stdio: ["ignore", "ignore", "inherit"],
        windowsHide: true,
      },
    );
  offline("pg_dump", ["-Fc", "-f", archive, "postgres"]);
  await db`create database urban_owner_test template template0`;
  offline("pg_restore", [
    "--exit-on-error",
    "--single-transaction",
    "--schema-only",
    "-d",
    "urban_owner_test",
    archive,
  ]);
  const ownerTest = postgres({
    host: "127.0.0.1",
    port,
    username: "urban_qa",
    password,
    database: "urban_owner_test",
    ssl: false,
    max: 4,
  });
  try {
    const first = randomUUID(),
      second = randomUUID(),
      stranger = randomUUID(),
      unverified = randomUUID(),
      noMfa = randomUUID(),
      anonymous = randomUUID(),
      approver = randomUUID();
    await ownerTest`insert into auth.users(id,email_confirmed_at,is_anonymous) values
      (${first},now(),false),(${second},now(),false),(${stranger},now(),false),
      (${unverified},null,false),(${noMfa},now(),false),(${anonymous},now(),true),
      (${approver},now(),false)`;
    await ownerTest`insert into auth.mfa_factors(user_id,status,factor_type) values
      (${first},'verified','totp'),(${second},'verified','totp'),
      (${stranger},'verified','totp'),(${unverified},'verified','totp'),
      (${anonymous},'verified','totp')`;
    const authorizedInsert = (target, ref) => ownerTest`
      insert into public.owner_bootstrap_authorizations
        (target_user_id,approved_by,operator_ref,expires_at)
      values(${target},'synthetic-operator',${ref},statement_timestamp()+interval '1 hour')`;
    await authorizedInsert(first, "qa-bootstrap-first-001");
    await authorizedInsert(second, "qa-bootstrap-second-001");
    await authorizedInsert(unverified, "qa-bootstrap-unverified-001");
    await authorizedInsert(noMfa, "qa-bootstrap-no-mfa-001");
    await authorizedInsert(anonymous, "qa-bootstrap-anonymous-001");
    const asCandidate = (user, aal = "aal2", action = (sql) => sql`select 1`) =>
      ownerTest.begin(async (sql) => {
        await sql`set local role authenticated`;
        await sql`select set_config('request.jwt.claim.sub',${user},true)`;
        await sql`select set_config('request.jwt.claim.aal',${aal},true)`;
        return action(sql);
      });
    assert.equal(
      (
        await asCandidate(
          first,
          "aal2",
          (sql) => sql`select public.owner_bootstrap_status() as status`,
        )
      )[0].status,
      "ready",
    );
    assert.equal(
      (
        await asCandidate(
          stranger,
          "aal2",
          (sql) => sql`select public.owner_bootstrap_status() as status`,
        )
      )[0].status,
      "not_authorized",
    );
    await assert.rejects(
      asCandidate(stranger, "aal2", (sql) => sql`select public.bootstrap_first_owner()`),
      /BOOTSTRAP_NOT_AUTHORIZED/,
    );
    await assert.rejects(
      asCandidate(noMfa, "aal2", (sql) => sql`select public.bootstrap_first_owner()`),
      /MFA_NOT_ENROLLED/,
    );
    await assert.rejects(
      asCandidate(unverified, "aal2", (sql) => sql`select public.bootstrap_first_owner()`),
      /EMAIL_UNVERIFIED/,
    );
    await assert.rejects(
      asCandidate(anonymous, "aal2", (sql) => sql`select public.bootstrap_first_owner()`),
      /IDENTITY_UNAVAILABLE/,
    );
    await assert.rejects(
      asCandidate(first, "aal1", (sql) => sql`select public.bootstrap_first_owner()`),
      /MFA_REQUIRED/,
    );
    await assert.rejects(
      ownerTest.begin(async (sql) => {
        await sql`set local role service_role`;
        return sql`select public.bootstrap_first_owner()`;
      }),
      /permission denied/,
    );
    await assert.rejects(
      ownerTest.begin(async (sql) => {
        await sql`set local role anon`;
        return sql`select public.bootstrap_first_owner()`;
      }),
      /permission denied/,
    );
    const attempts = await Promise.allSettled([
      asCandidate(first, "aal2", (sql) => sql`select public.bootstrap_first_owner() as id`),
      asCandidate(second, "aal2", (sql) => sql`select public.bootstrap_first_owner() as id`),
    ]);
    assert.equal(attempts.filter((item) => item.status === "fulfilled").length, 1);
    assert.match(
      attempts.find((item) => item.status === "rejected").reason.message,
      /OWNER_EXISTS/,
    );
    const winnerIndex = attempts.findIndex((item) => item.status === "fulfilled");
    const winner = winnerIndex === 0 ? first : second;
    const ticket = winnerIndex === 0 ? "qa-bootstrap-first-001" : "qa-bootstrap-second-001";
    assert(attempts[winnerIndex].value[0].id);
    assert.equal(
      (await ownerTest`select count(*) from user_roles where role='owner'`)[0].count,
      "1",
    );
    const [audit] = await ownerTest`select actor_id,approved_by,operator_ref,new_role
      from role_change_audit where target_id=${winner} and new_role='owner'`;
    assert.equal(audit.actor_id, winner);
    assert.equal(audit.approved_by, "synthetic-operator");
    assert.equal(audit.operator_ref, ticket);
    const [consumed] = await ownerTest`select consumed_by from owner_bootstrap_authorizations
      where target_user_id=${winner} and operator_ref=${ticket}`;
    assert.equal(consumed.consumed_by, winner);
    await assert.rejects(
      asCandidate(winner, "aal2", (sql) => sql`select public.bootstrap_first_owner()`),
      /OWNER_BOOTSTRAP_ALREADY_CONSUMED/,
    );
    console.log(
      "PASS caller-bound first-owner bootstrap, MFA, authorization replay and concurrent winner tests",
    );
  } finally {
    await ownerTest.end();
  }
  await db`create database urban_restore template template0`;
  offline("pg_restore", [
    "--exit-on-error",
    "--single-transaction",
    "-d",
    "urban_restore",
    archive,
  ]);
  const restored = postgres({
    host: "127.0.0.1",
    port,
    username: "urban_qa",
    password,
    database: "urban_restore",
    ssl: false,
    max: 1,
  });
  try {
    const sourceManifest = JSON.parse(original);
    const restoredManifest = JSON.parse(await manifest(restored));
    for (const section of Object.keys(sourceManifest)) {
      if (section === "constraints") {
        const signature = (item) =>
          /^CHECK\s*\(/i.test(item.definition)
            ? normalizePostgresCheckDefinition(item.definition)
            : item.definition;
        const sourceConstraints = new Map(
          sourceManifest.constraints.map((item) => [
            `${item.relation}.${item.conname}`,
            { definition: item.definition, signature: signature(item) },
          ]),
        );
        const restoredConstraints = new Map(
          restoredManifest.constraints.map((item) => [
            `${item.relation}.${item.conname}`,
            { definition: item.definition, signature: signature(item) },
          ]),
        );
        const missing = [...sourceConstraints.keys()].filter(
          (name) => !restoredConstraints.has(name),
        );
        const extra = [...restoredConstraints.keys()].filter(
          (name) => !sourceConstraints.has(name),
        );
        const changed = [...sourceConstraints.keys()].filter(
          (name) =>
            restoredConstraints.has(name) &&
            restoredConstraints.get(name).signature !== sourceConstraints.get(name).signature,
        );
        if (missing.length || extra.length || changed.length) {
          const changedDefinitions = changed.map((name) => ({
            name,
            source: sourceConstraints.get(name).definition,
            restored: restoredConstraints.get(name).definition,
          }));
          console.error(
            "Restore constraint differences: " +
              JSON.stringify({ missing, extra, changed: changedDefinitions }),
          );
        }
      }
      if (section === "constraints") {
        const normalizedSource = sourceManifest.constraints.map((item) => [
          item.relation,
          item.conname,
          /^CHECK\s*\(/i.test(item.definition)
            ? normalizePostgresCheckDefinition(item.definition)
            : item.definition,
        ]);
        const normalizedRestored = restoredManifest.constraints.map((item) => [
          item.relation,
          item.conname,
          /^CHECK\s*\(/i.test(item.definition)
            ? normalizePostgresCheckDefinition(item.definition)
            : item.definition,
        ]);
        assert.deepEqual(
          normalizedRestored,
          normalizedSource,
          "Restore differs from source manifest section: constraints",
        );
      } else {
        assert.equal(
          JSON.stringify(restoredManifest[section]),
          JSON.stringify(sourceManifest[section]),
          "Restore differs from source manifest section: " + section,
        );
      }
    }
    assert.deepEqual(await checkPrivileges(restored), []);
    await restored.unsafe(
      readFileSync(new URL("../scripts/hosted-schema-inventory.sql", import.meta.url), "utf8"),
    );
    assert.equal(
      (await restored`select id from auth.users join profiles using (id) where id=${guest}`).length,
      1,
    );
    await restored`update properties set name='Restore-only check' where id=${property}`;
    assert.equal((await db`select name from properties where id=${property}`)[0].name, "Edited");
    assert((await manifest(db)) === original, "Source changed during restore");
    console.log(
      "PASS disposable pg_dump/pg_restore, Auth UUIDs, row fingerprints, ledger, constraints, functions, policies, publications, grants, source rollback",
    );
    console.log(
      "PASS read-only hosted schema inventory query syntax on disposable PostgreSQL only",
    );
  } finally {
    await restored.end();
  }
  await runEmailDeliveryFoundationCheck(db);
  await runUnitOperationalFoundationCheck(db);
  await runPrivateAttachmentsDatabaseCheck(db);
  await runRefundReconciliationCheck(db);
} catch (error) {
  const logPath = join(work, "postgres.log");
  if (existsSync(logPath)) {
    const failures = readFileSync(logPath, "utf8")
      .split("\n")
      .filter((line) => /ERROR|FATAL|PANIC|could not|terminating|shutdown/i.test(line))
      .slice(-20);
    if (failures.length) console.error(failures.join("\n"));
  }
  throw error;
} finally {
  if (db) await db.end();
  if (started) run("pg_ctl", ["-D", data, "-m", "fast", "-w", "-t", "600", "stop"]);
  if (
    realpathSync(work) === work &&
    dirname(work) === root &&
    basename(work).startsWith("urban-isolated-")
  )
    rmSync(work, { recursive: true, maxRetries: 5 });
}
