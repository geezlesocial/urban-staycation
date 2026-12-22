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

const root = realpathSync(tmpdir());
const work = mkdtempSync(join(root, "urban-isolated-"));
const data = join(work, "data");
const password = randomUUID();
// Stay below the Windows dynamic client-port range while keeping each test isolated.
const port = 20000 + Math.floor(Math.random() * 20000);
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
    create schema auth;create table auth.users(id uuid primary key,raw_user_meta_data jsonb,
      email_confirmed_at timestamptz,is_anonymous boolean not null default false);
    create table auth.mfa_factors(user_id uuid references auth.users(id),status text,factor_type text);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('aal',current_setting('request.jwt.claim.aal',true))$$;
    grant usage on schema auth to authenticated,anon;create publication supabase_realtime;`);
  await db.unsafe(
    readFileSync(
      new URL("../drizzle/migrations/0000_core_booking_platform.sql", import.meta.url),
      "utf8",
    ),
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
  const asUser = (user, action) =>
    db.begin(async (sql) => {
      await sql`set local role authenticated`;
      await sql`select set_config('request.jwt.claim.sub',${user},true)`;
      await sql`select set_config('request.jwt.claim.aal','aal2',true)`;
      return action(sql);
    });
  await asUser(owner, async (sql) => {
    await sql`insert into destinations(id,name,slug,country,timezone) values(${destination},'Test','test','Test','UTC')`;
    await sql`insert into properties(id,name,slug,property_type,destination_id,timezone,currency) values(${property},'Test','test','loft',${destination},'UTC','PHP')`;
    await sql`update properties set name='Edited',status='published' where id=${property}`;
    await sql`insert into units(id,property_id,name,base_price_minor) values(${unit},${property},'Test',10000)`;
  });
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
    cleaner = randomUUID(),
    manager = randomUUID();
  await db`insert into auth.users(id) values(${support}),(${cleaner}),(${manager})`;
  await db`insert into properties(id,name,slug,property_type,destination_id,timezone,currency) values(${scope},'Other property','other','loft',${destination},'UTC','PHP')`;
  await db`insert into user_roles(user_id,role,property_id) values(${support},'support',null),(${cleaner},'housekeeping',${property}),(${manager},'admin',${scope})`;
  await db`update auth.users set email_confirmed_at=now() where id in (${owner},${support},${manager})`;
  await db`insert into auth.mfa_factors(user_id,status,factor_type) values(${owner},'verified','totp'),(${support},'verified','totp'),(${manager},'verified','totp')`;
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
      if ((await sql`select id from payments limit 1`).length)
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
  for (const gap of findings) console.warn("::warning::Managed RLS release blocker - " + gap);
  console.log(
    "PASS anonymous and housekeeping restrictions, support write denial and role protection",
  );
  await db.unsafe(
    readFileSync(
      new URL("../docs/managed-proposals/001_access_contract.sql", import.meta.url),
      "utf8",
    ),
  );
  assert.deepEqual(await checkPrivileges(db), []);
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
  await assert.rejects(
    db`insert into user_roles(user_id,role) values(${other},'owner')`,
    /OWNER_IDENTITY_UNVERIFIED/,
  );
  await db`update auth.users set email_confirmed_at=now() where id=${other}`;
  await db`insert into auth.mfa_factors(user_id,status,factor_type) values(${other},'verified','totp')`;
  await db`insert into user_roles(user_id,role) values(${other},'owner')`;
  assert.equal((await db`select count(*) from role_change_audit`)[0].count, "1");
  await assert.rejects(
    db`insert into user_roles(user_id,role) values(${other},'owner')`,
    /duplicate key/,
  );
  await db`delete from user_roles where user_id=${other} and role='owner'`;
  await assert.rejects(
    db`delete from user_roles where user_id=${owner} and role='owner'`,
    /LAST_OWNER/,
  );
  await assert.rejects(
    db`select public.bootstrap_first_owner(${guest},'ticket-12345')`,
    /OWNER_EXISTS/,
  );
  await asUser(guest, async (sql) =>
    assert.equal((await sql`select id from role_change_audit`).length, 0),
  );
  assert.equal((await db`select count(*) from role_change_audit`)[0].count, "2");
  console.log(
    "PASS proposed owner identity guard, duplicate denial, last-owner protection and audit",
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
    max: 1,
  });
  try {
    const first = randomUUID();
    await ownerTest`insert into auth.users(id,email_confirmed_at,is_anonymous) values(${first},now(),false)`;
    await ownerTest`insert into auth.mfa_factors(user_id,status,factor_type) values(${first},'verified','totp')`;
    await ownerTest.begin(async (sql) => {
      await sql`set local role service_role`;
      const [grant] = await sql`select public.bootstrap_first_owner(${first},'ticket-12345') as id`;
      assert(grant.id);
    });
    assert.equal(
      (await ownerTest`select count(*) from user_roles where role='owner'`)[0].count,
      "1",
    );
    assert.equal(
      (await ownerTest`select operator_ref from role_change_audit`)[0].operator_ref,
      "ticket-12345",
    );
    await assert.rejects(
      ownerTest`select public.bootstrap_first_owner(${first},'ticket-12345')`,
      /OWNER_EXISTS/,
    );
    console.log("PASS synthetic first-owner bootstrap and audited service-role grant");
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
    assert((await manifest(restored)) === original, "Restore differs from source manifest");
    assert.deepEqual(await checkPrivileges(restored), []);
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
  } finally {
    await restored.end();
  }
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
