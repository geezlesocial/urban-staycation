import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const proposal = readFileSync(
  new URL("../docs/managed-proposals/016_transactional_email_delivery.sql", import.meta.url),
  "utf8",
);
const cancellationProposal = readFileSync(
  new URL("../docs/managed-proposals/017_booking_cancellation_email.sql", import.meta.url),
  "utf8",
);

export async function runEmailDeliveryFoundationCheck(db) {
  await db.unsafe(proposal);
  await db.unsafe(cancellationProposal);

  const [ownerRow] = await db`
    select r.user_id from public.user_roles r
    join auth.users u on u.id=r.user_id
    where r.role='owner' and r.property_id is null
      and u.email_confirmed_at is not null and coalesce(u.is_anonymous,false)=false
      and exists(select 1 from auth.mfa_factors f
        where f.user_id=u.id and f.status='verified' and f.factor_type='totp')
    order by r.created_at limit 1`;
  assert(
    ownerRow,
    "The disposable authorization harness must contain its verified synthetic owner.",
  );
  const owner = ownerRow.user_id;
  const guest = randomUUID();
  await db`insert into auth.users(id,email,email_confirmed_at,is_anonymous)
    values(${guest},'email-guest@example.test',clock_timestamp(),false)`;

  const asRole = (role, user, aal, action) =>
    db.begin(async (sql) => {
      await sql`set local role ${sql(role)}`;
      await sql`select set_config('request.jwt.claim.sub',${user},true)`;
      await sql`select set_config('request.jwt.claim.aal',${aal},true)`;
      return action(sql);
    });
  const ownerCall = (action, aal = "aal2") => asRole("authenticated", owner, aal, action);
  const guestCall = (action) => asRole("authenticated", guest, "aal2", action);
  const serviceCall = (action) => asRole("service_role", owner, "aal2", action);

  const settings = await ownerCall(
    (sql) => sql`select public.read_notification_delivery_settings() as settings`,
  );
  const initial = settings[0].settings;
  assert.equal(initial.enabled, false);
  assert.equal(initial.pipelineAccepted, false);
  assert.equal(initial.senderEmail, "no-reply@example.invalid");
  assert.equal(Object.keys(initial.templates).length, 3);
  await assert.rejects(
    ownerCall((sql) => sql`select public.read_notification_delivery_settings()`, "aal1"),
    /EMAIL_DELIVERY_ADMIN_MFA_REQUIRED/,
  );
  await assert.rejects(
    guestCall((sql) => sql`select public.read_notification_delivery_settings()`),
    /EMAIL_DELIVERY_ADMIN_MFA_REQUIRED/,
  );
  await assert.rejects(
    guestCall((sql) => sql`select public.read_notification_email_worker_config()`),
    /permission denied/,
  );
  const workerConfig = await serviceCall(
    (sql) => sql`select public.read_notification_email_worker_config() as config`,
  );
  assert.equal(workerConfig[0].config.enabled, false);
  assert.equal(workerConfig[0].config.pipelineAccepted, false);
  assert.equal("smtpPassword" in workerConfig[0].config, false);

  const saved = await ownerCall(
    (sql) =>
      sql`select public.save_notification_delivery_settings(
      'resend',false,'Urban Staycation','stay@example.test','help@example.test',1) as version`,
  );
  assert.equal(saved[0].version, 2);
  await assert.rejects(
    ownerCall(
      (sql) =>
        sql`select public.save_notification_delivery_settings(
        'resend',true,'Urban Staycation','stay@example.test',null,2)`,
    ),
    /EMAIL_DELIVERY_PIPELINE_NOT_ACCEPTED/,
  );
  await assert.rejects(
    ownerCall(
      (sql) =>
        sql`select public.save_notification_delivery_settings(
        'resend',false,'Urban Staycation','stay@example.test',null,1)`,
    ),
    /EMAIL_DELIVERY_SETTINGS_VERSION_CONFLICT/,
  );
  await assert.rejects(
    ownerCall(
      (sql) =>
        sql`select public.save_notification_delivery_settings(
        'resend',false,E'bad\\nname','stay@example.test',null,2)`,
    ),
    /EMAIL_DELIVERY_SETTINGS_INVALID/,
  );

  const savedTemplate = await ownerCall(
    (sql) =>
      sql`select public.save_notification_email_template(
      'payment.confirmed','Receipt {{bookingReference}}',
      'Payment received: {{amount}} for {{bookingReference}}.',1) as version`,
  );
  assert.equal(savedTemplate[0].version, 2);
  const savedCancellationTemplate = await ownerCall(
    (sql) =>
      sql`select public.save_notification_email_template(
      'booking.cancelled','Cancellation {{bookingReference}}',
      'Your stay {{arrival}} to {{departure}} was cancelled.',1) as version`,
  );
  assert.equal(savedCancellationTemplate[0].version, 2);
  await assert.rejects(
    ownerCall(
      (sql) =>
        sql`select public.save_notification_email_template(
        'payment.confirmed','Receipt {{email}}','Payment received.',2)`,
    ),
    /EMAIL_NOTIFICATION_TEMPLATE_INVALID/,
  );
  await assert.rejects(
    ownerCall(
      (sql) =>
        sql`select public.save_notification_email_template(
        'booking.cancelled','Cancellation {{bookingReference}}',
        'Amount {{amount}} was refunded.',2)`,
    ),
    /EMAIL_NOTIFICATION_TEMPLATE_INVALID/,
  );
  await assert.rejects(
    ownerCall(
      (sql) =>
        sql`select public.save_notification_email_template(
        'payment.confirmed','Receipt {bookingReference}','Payment received.',2)`,
    ),
    /EMAIL_NOTIFICATION_TEMPLATE_INVALID/,
  );
  await assert.rejects(
    guestCall(
      (sql) =>
        sql`select public.save_notification_email_template(
        'payment.confirmed','Receipt {{bookingReference}}','Payment received.',2)`,
    ),
    /EMAIL_DELIVERY_ADMIN_MFA_REQUIRED/,
  );
  await assert.rejects(
    guestCall((sql) => sql`update public.notification_delivery_settings set enabled=true`),
    /permission denied|row-level security/i,
  );
  await guestCall(async (sql) => {
    assert.equal((await sql`select * from public.notification_delivery_settings`).length, 0);
    assert.equal((await sql`select * from public.notification_email_templates`).length, 0);
    assert.equal((await sql`select * from public.notification_delivery_audit`).length, 0);
  });
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_delivery_audit
        where actor_user_id=${owner}`
    )[0].count,
    3,
  );

  await db.unsafe(`update public.notification_outbox set failed_at=clock_timestamp()
    where event_type in ('payment.confirmed','booking.amended','booking.cancelled')
      and delivered_at is null and failed_at is null`);
  const [booking] = await db`select id from public.bookings order by created_at desc limit 1`;
  assert(booking, "The disposable test database must contain one synthetic booking fixture.");
  await db`update public.bookings set guest_email='email-guest@example.test' where id=${booking.id}`;

  const [bookingProperty] =
    await db`select property_id from public.bookings where id=${booking.id}`;
  const cancellationUnit = randomUUID();
  await db`insert into public.units(id,property_id,name,base_price_minor)
    values(${cancellationUnit},${bookingProperty.property_id},${`Email cancellation ${randomUUID()}`},10000)`;
  const [cancellationHold] = await db`select * from public.create_booking_hold(
    ${bookingProperty.property_id},array[${cancellationUnit}::uuid],current_date+500,current_date+502,
    ${guest},'Email Guest','email-guest@example.test',null,1,0,0,null,
    'PHP',20000,10000,'{}'::jsonb,null,'email-cancellation-test',15)`;
  const [cancellationBooking] = await db`select id,reference,arrival::text,departure::text
    from public.bookings where reference=${cancellationHold.reference}`;
  await db`select public.finalize_booking_hold(${cancellationBooking.reference},'pending_request')`;
  await db`select public.guest_cancel_booking(${cancellationBooking.reference},${guest})`;
  const cancellationNotices =
    await db`select event_key,event_type,payload from public.notification_outbox
    where booking_id=${cancellationBooking.id} and event_type='booking.cancelled'`;
  assert.equal(
    cancellationNotices.length,
    1,
    "Each real cancellation transition emits one outbox event.",
  );
  assert.match(cancellationNotices[0].event_key, /^booking-cancelled:\d+$/);
  assert.equal(cancellationNotices[0].payload.arrival, cancellationBooking.arrival);
  assert.equal(cancellationNotices[0].payload.departure, cancellationBooking.departure);
  await db`update public.notification_outbox set failed_at=clock_timestamp()
    where event_key=${cancellationNotices[0].event_key}`;

  const demoUnit = randomUUID();
  await db`insert into public.units(id,property_id,name,base_price_minor)
    values(${demoUnit},${bookingProperty.property_id},${`Email demo cancellation ${randomUUID()}`},10000)`;
  const [demoHold] = await db`select * from public.create_booking_hold(
    ${bookingProperty.property_id},array[${demoUnit}::uuid],current_date+510,current_date+512,
    ${guest},'Email Demo Guest','email-guest@example.test',null,1,0,0,null,
    'PHP',20000,10000,'{}'::jsonb,null,'email-demo-cancellation-test',15)`;
  const [demoBooking] =
    await db`select id,reference from public.bookings where reference=${demoHold.reference}`;
  await db`update public.bookings set is_demo=true where id=${demoBooking.id}`;
  await db`select public.finalize_booking_hold(${demoBooking.reference},'pending_request')`;
  await db`select public.guest_cancel_booking(${demoBooking.reference},${guest})`;
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
      where booking_id=${demoBooking.id} and event_type='booking.cancelled'`
    )[0].count,
    0,
    "Demo reservations must not enqueue customer email.",
  );

  const insertOutbox = async (key, attempts = 0) => {
    const [row] = await db`insert into public.notification_outbox(
      event_key,event_type,booking_id,payload,attempts,available_at
    ) values(
      ${key},'payment.confirmed',${booking.id},${db.json({ amount_minor: 10000, currency: "PHP" })},
      ${attempts},clock_timestamp()) returning id`;
    return row.id;
  };
  const claim = () =>
    serviceCall((sql) => sql`select * from public.claim_notification_email_batch(1,90)`);
  const finish = (row, errorCode = null, retryable = false) =>
    serviceCall(
      (sql) =>
        sql`select public.finish_notification_email_delivery(
        ${row.id},${row.lease_token},'resend',${errorCode ? null : "synthetic-provider-id"},
        ${errorCode},${retryable}) as accepted`,
    );

  const successKey = `synthetic-email-success:${randomUUID()}`;
  const successId = await insertOutbox(successKey);
  const claims = await Promise.all([claim(), claim()]);
  const claimed = claims.flatMap((rows) => rows);
  assert.equal(claimed.length, 1, "Concurrent workers must claim an outbox row only once.");
  const row = claimed[0];
  assert.equal(row.id, successId);
  assert.equal(row.recipient_email, "email-guest@example.test");
  assert.equal((await finish(row))[0].accepted, true);
  assert.equal((await finish(row))[0].accepted, false, "A stale lease token must be rejected.");
  assert.equal(
    (
      await db`select delivered_at is not null as delivered,lease_token is null as lease_clear
        from public.notification_outbox where id=${successId}`
    )[0].delivered,
    true,
  );

  const retryId = await insertOutbox(`synthetic-email-retry:${randomUUID()}`);
  const retryRow = (await claim())[0];
  assert.equal(retryRow.id, retryId);
  assert.equal((await finish(retryRow, "provider_unavailable", true))[0].accepted, true);
  const retryState = (
    await db`select attempts,available_at>clock_timestamp() as delayed,
      failed_at is null as not_failed,lease_token is null as lease_clear
      from public.notification_outbox where id=${retryId}`
  )[0];
  assert.deepEqual(retryState, { attempts: 1, delayed: true, not_failed: true, lease_clear: true });

  const finalId = await insertOutbox(`synthetic-email-final:${randomUUID()}`, 7);
  const finalRow = (await claim())[0];
  assert.equal(finalRow.id, finalId);
  assert.equal((await finish(finalRow, "provider_unavailable", true))[0].accepted, true);
  assert.equal(
    (
      await db`select failed_at is not null as failed,attempts from public.notification_outbox
        where id=${finalId}`
    )[0].failed,
    true,
    "The eighth attempt must become terminal instead of retrying without bound.",
  );
  const exhaustedId = await insertOutbox(`synthetic-email-exhausted:${randomUUID()}`, 8);
  assert.equal(
    (await claim()).length,
    0,
    "An already exhausted outbox row must not be claimed again.",
  );
  assert.equal(
    (
      await db`select failed_at is not null as failed,last_error from public.notification_outbox
        where id=${exhaustedId}`
    )[0].failed,
    true,
    "An abandoned final attempt must become a visible terminal failure after its lease expires.",
  );

  const history = await ownerCall(
    (sql) => sql`select * from public.read_notification_delivery_history(20)`,
  );
  const deliveredHistory = history.find((entry) => entry.event_key === successKey);
  assert.equal(deliveredHistory?.delivery_status, "sent");
  const cancellationHistory = history.find(
    (entry) => entry.event_key === cancellationNotices[0].event_key,
  );
  assert.equal(cancellationHistory?.event_type, "booking.cancelled");
  assert.equal(cancellationHistory?.delivery_status, "failed");
  assert.equal("recipient_email" in (deliveredHistory ?? {}), false);
  assert(
    (
      await db`select count(*)::int as count from public.notification_delivery_attempts
      where outbox_id in (${successId},${retryId},${finalId})`
    )[0].count === 3,
  );
  const tableRights = await db`
    select has_table_privilege('anon','public.notification_delivery_settings','select') as anon_read,
      has_table_privilege('authenticated','public.notification_delivery_settings','update') as user_update,
      has_table_privilege('authenticated','public.notification_outbox','select') as outbox_read`;
  assert.deepEqual(tableRights[0], { anon_read: false, user_update: false, outbox_read: false });
  console.log(
    "PASS email delivery proposals: AAL2 manager settings, disabled-by-default activation gate, optimistic versions, payment/amendment/cancellation template validation, transactional cancellation outbox, RLS/ACL denial, concurrent outbox claims, stale leases, retries, terminal failure, and redacted delivery history",
  );
}
