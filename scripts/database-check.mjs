import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import postgres from "postgres";

const root = realpathSync(tmpdir());
const work = mkdtempSync(join(root, "urban-isolated-"));
const data = join(work, "data");
const password = randomUUID();
const port = 49152 + Math.floor(Math.random() * 15000);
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
  run("pg_ctl", [
    "-D",
    data,
    "-l",
    join(work, "postgres.log"),
    "-o",
    `-h 127.0.0.1 -p ${port} -c wal_level=logical -c fsync=off -c unix_socket_directories=`,
    "-w",
    "start",
  ]);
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
    create schema auth;create table auth.users(id uuid primary key,raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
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
  const hold = () =>
    db`select * from create_booking_hold(${property},array[${unit}::uuid],'2030-01-02','2030-01-04',${guest},'Guest','guest@example.invalid',null,1,0,0,null,'PHP',20000,10000,'{}',null,'test',15)`;
  const attempts = await Promise.allSettled([hold(), hold()]);
  assert.equal(attempts.filter((item) => item.status === "fulfilled").length, 1);
  assert.match(attempts.find((item) => item.status === "rejected").reason.message, /UNAVAILABLE/);
  const booking = (await db`select id,reference from bookings`)[0];
  await asUser(other, async (sql) => assert.equal((await sql`select id from bookings`).length, 0));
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
} finally {
  if (db) await db.end();
  if (started) run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
  if (
    realpathSync(work) === work &&
    dirname(work) === root &&
    basename(work).startsWith("urban-isolated-")
  )
    rmSync(work, { recursive: true, maxRetries: 5 });
}
