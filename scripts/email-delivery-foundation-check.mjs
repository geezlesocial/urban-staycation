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
const lifecycleProposal = readFileSync(
  new URL("../docs/managed-proposals/018_booking_lifecycle_notifications.sql", import.meta.url),
  "utf8",
);
const nonBookingProposal = readFileSync(
  new URL(
    "../docs/managed-proposals/019_vendor_support_message_notifications.sql",
    import.meta.url,
  ),
  "utf8",
);
const stayRequestNotificationProposal = readFileSync(
  new URL("../docs/managed-proposals/024_guest_stay_request_notifications.sql", import.meta.url),
  "utf8",
);
const vendorApplicationProposal = readFileSync(
  new URL("../docs/managed-proposals/014_vendor_application_foundation.sql", import.meta.url),
  "utf8",
);
const emailPreferencesProposal = readFileSync(
  new URL("../docs/managed-proposals/020_user_email_notification_preferences.sql", import.meta.url),
  "utf8",
);
const emailDeadLetterProposal = readFileSync(
  new URL("../docs/managed-proposals/021_email_dead_letter_retry.sql", import.meta.url),
  "utf8",
);
const emailProviderWebhookProposal = readFileSync(
  new URL("../docs/managed-proposals/028_email_provider_webhook_ingestion.sql", import.meta.url),
  "utf8",
);
const postmarkWebhookProposal = readFileSync(
  new URL("../docs/managed-proposals/031_postmark_webhook_ingestion.sql", import.meta.url),
  "utf8",
);

function proposalBody(source, label) {
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  const statements = lines
    .map((line, index) => ({ index, statement: line.trim().toLowerCase() }))
    .filter(({ statement }) => statement.length > 0 && !statement.startsWith("--"));
  assert.equal(statements[0]?.statement, "begin;", `${label} must start with BEGIN;`);
  assert.equal(statements.at(-1)?.statement, "commit;", `${label} must end with COMMIT;`);
  return lines
    .filter((_, index) => index !== statements[0].index && index !== statements.at(-1).index)
    .join("\n");
}

export async function runEmailDeliveryFoundationCheck(db) {
  await db.unsafe(`
    create schema if not exists storage;
    create table if not exists storage.buckets(
      id text primary key,name text not null,public boolean not null default false,
      file_size_limit bigint,allowed_mime_types text[]
    );
    create table if not exists storage.objects(
      id uuid primary key default gen_random_uuid(),bucket_id text not null references storage.buckets(id),
      name text not null,unique(bucket_id,name)
    );
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated,anon;
    grant select,insert,delete on storage.objects to authenticated;
    grant all on storage.buckets,storage.objects to service_role;
  `);
  await db.begin((sql) =>
    sql.unsafe(proposalBody(vendorApplicationProposal, "Vendor application proposal")),
  );
  await db.unsafe(proposal);
  await db.unsafe(cancellationProposal);
  await db.unsafe(lifecycleProposal);
  await db.begin((sql) =>
    sql.unsafe(proposalBody(nonBookingProposal, "Non-booking notification proposal")),
  );
  await db.begin((sql) =>
    sql.unsafe(
      proposalBody(stayRequestNotificationProposal, "Guest stay request notification proposal"),
    ),
  );
  await db.begin((sql) =>
    sql.unsafe(proposalBody(emailPreferencesProposal, "Email notification preferences proposal")),
  );
  await db.begin((sql) =>
    sql.unsafe(proposalBody(emailDeadLetterProposal, "Email dead-letter retry proposal")),
  );
  await db.unsafe(emailProviderWebhookProposal);
  await db.unsafe(postmarkWebhookProposal);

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
      await sql`select set_config('request.jwt.claim.role',${role},true)`;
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
  assert.equal(Object.keys(initial.templates).length, 20);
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
  const savedReminderTemplate = await ownerCall(
    (sql) =>
      sql`select public.save_notification_email_template(
      'booking.check_in_reminder','Arrival {{arrival}} at {{propertyName}}',
      'Please arrive at {{checkInTime}}.',1) as version`,
  );
  assert.equal(savedReminderTemplate[0].version, 2);
  for (const eventType of [
    "stay_request.submitted",
    "stay_request.information_requested",
    "stay_request.approved_pending_reconciliation",
    "stay_request.declined",
    "stay_request.withdrawn",
  ]) {
    const savedStayRequestTemplate = await ownerCall(
      (sql) =>
        sql`select public.save_notification_email_template(
        ${eventType},'Request {{requestReference}} received',
        'Your {{requestType}} for {{bookingReference}} at {{propertyName}} is {{status}} (version {{version}}).',1) as version`,
    );
    assert.equal(savedStayRequestTemplate[0].version, 2);
  }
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
        'booking.check_out_reminder','Refund {{amount}}','Check-out {{checkOutTime}}.',1)`,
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
        'stay_request.submitted','Request {{requestReference}}','Use {{recipientEmail}}.',1)`,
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
    9,
  );

  await db.unsafe(`update public.notification_outbox set failed_at=clock_timestamp()
    where event_type in ('payment.confirmed','booking.amended','booking.cancelled',
      'booking.confirmed','booking.check_in_reminder','booking.checked_in',
      'booking.check_out_reminder','booking.checked_out','review.invitation',
      'stay_request.submitted','stay_request.information_requested',
      'stay_request.approved_pending_reconciliation','stay_request.declined',
      'stay_request.withdrawn')
      and delivered_at is null and failed_at is null`);
  const [booking] = await db`select id from public.bookings order by created_at desc limit 1`;
  assert(booking, "The disposable test database must contain one synthetic booking fixture.");
  await db`update public.bookings set guest_email='email-guest@example.test' where id=${booking.id}`;

  const [bookingProperty] = await db`select b.property_id from public.bookings b
    join public.properties p on p.id=b.property_id
    where not b.is_demo and not p.is_demo order by b.created_at desc limit 1`;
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

  const propertyDemoUnit = randomUUID();
  await db`insert into public.units(id,property_id,name,base_price_minor)
    values(${propertyDemoUnit},${bookingProperty.property_id},${`Email property-demo cancellation ${randomUUID()}`},10000)`;
  const [propertyDemoHold] = await db`select * from public.create_booking_hold(
    ${bookingProperty.property_id},array[${propertyDemoUnit}::uuid],current_date+520,current_date+522,
    ${guest},'Email Guest','email-guest@example.test',null,1,0,0,null,
    'PHP',20000,10000,'{}'::jsonb,null,'email-property-demo-cancellation-test',15)`;
  const [propertyDemoBooking] = await db`select id,reference from public.bookings
    where reference=${propertyDemoHold.reference}`;
  await db`select public.finalize_booking_hold(${propertyDemoBooking.reference},'pending_request')`;
  await db`update public.properties set is_demo=true where id=${bookingProperty.property_id}`;
  try {
    await db`select public.guest_cancel_booking(${propertyDemoBooking.reference},${guest})`;
  } finally {
    await db`update public.properties set is_demo=false where id=${bookingProperty.property_id}`;
  }
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
        where booking_id=${propertyDemoBooking.id} and event_type='booking.cancelled'`
    )[0].count,
    0,
    "A non-demo booking on a demo property must not enqueue customer email.",
  );

  const makeConfirmedBooking = async (label, arrivalOffset, isDemo = false) => {
    const unitId = randomUUID();
    await db`insert into public.units(id,property_id,name,base_price_minor)
      values(${unitId},${bookingProperty.property_id},${`${label} ${randomUUID()}`},10000)`;
    const [hold] = await db`select * from public.create_booking_hold(
      ${bookingProperty.property_id},array[${unitId}::uuid],current_date+${arrivalOffset}::int,
      current_date+${arrivalOffset + 2}::int,${guest},'Email Guest','email-guest@example.test',
      null,1,0,0,null,'PHP',20000,10000,'{}'::jsonb,null,${label},15)`;
    const [created] = await db`select b.id,b.reference,b.arrival::text,b.departure::text,
      b.total_minor,b.currency,p.name as property_name,p.timezone,p.check_in_time,p.check_out_time
      from public.bookings b join public.properties p on p.id=b.property_id
      where b.reference=${hold.reference}`;
    await db`select public.finalize_booking_hold(${created.reference},'pending_request')`;
    if (isDemo) await db`update public.bookings set is_demo=true where id=${created.id}`;
    await db`update public.bookings set status='confirmed' where id=${created.id}`;
    return created;
  };

  const requestNoticeBooking = await makeConfirmedBooking("email-stay-request", 690);
  const stayRequestKey = randomUUID();
  const [stayRequestResult] = await guestCall(
    (sql) =>
      sql`select public.submit_guest_stay_request(
        ${requestNoticeBooking.id},${stayRequestKey}::uuid,'early_check_in',
        '{"requested_time":"13:00"}'::jsonb) as id`,
  );
  const stayRequestId = stayRequestResult.id;
  const requestReference = `REQ-${stayRequestId.replaceAll("-", "").slice(0, 10).toUpperCase()}`;
  const submittedStayNotice = await db`
    select event_key,event_type,booking_id,recipient_user_id,payload
    from public.notification_outbox
    where event_type='stay_request.submitted' and recipient_user_id=${guest}
      and payload->>'requestReference'=${requestReference}`;
  assert.equal(submittedStayNotice.length, 1);
  assert.equal(submittedStayNotice[0].booking_id, null);
  assert.equal(submittedStayNotice[0].payload.bookingReference, requestNoticeBooking.reference);
  assert.equal(submittedStayNotice[0].payload.requestType, "early_check_in");
  assert.equal(submittedStayNotice[0].payload.status, "submitted");
  assert.equal("message" in submittedStayNotice[0].payload, false);
  assert.equal(
    (
      await guestCall(
        (sql) =>
          sql`select public.submit_guest_stay_request(
            ${requestNoticeBooking.id},${stayRequestKey}::uuid,'early_check_in',
            '{"requested_time":"13:00"}'::jsonb) as id`,
      )
    )[0].id,
    stayRequestId,
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
        where event_key=${submittedStayNotice[0].event_key}`
    )[0].count,
    1,
    "An idempotent request submission does not enqueue a second email.",
  );
  await ownerCall(
    (sql) =>
      sql`select public.review_guest_stay_request(
        ${stayRequestId},1,'request_information','Please explain the requested arrival time.')`,
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
        where event_type='stay_request.information_requested'
          and recipient_user_id=${guest} and payload->>'status'='information_requested'`
    )[0].count,
    1,
  );
  await guestCall(
    (sql) =>
      sql`select public.respond_guest_stay_request(
        ${stayRequestId},2,'We need the earlier time for our travel connection.')`,
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
        where payload->>'requestReference'=${requestReference}`
    )[0].count,
    2,
    "An applicant response remains available in the request history and does not send a duplicate submission email.",
  );
  await ownerCall(
    (sql) =>
      sql`select public.review_guest_stay_request(
        ${stayRequestId},3,'approve_pending_reconciliation',null)`,
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
        where recipient_user_id=${guest} and payload->>'requestReference'=${requestReference}`
    )[0].count,
    3,
    "Initial submission, information request, and staff decision each enqueue once.",
  );

  const [declinedRequestResult] = await guestCall(
    (sql) =>
      sql`select public.submit_guest_stay_request(
        ${requestNoticeBooking.id},${randomUUID()}::uuid,'late_check_out',
        '{"requested_time":"12:00"}'::jsonb) as id`,
  );
  const declinedRequestReference = `REQ-${declinedRequestResult.id.replaceAll("-", "").slice(0, 10).toUpperCase()}`;
  await ownerCall(
    (sql) =>
      sql`select public.review_guest_stay_request(
        ${declinedRequestResult.id},1,'decline','The unit has a confirmed same-day arrival.')`,
  );
  assert.deepEqual(
    Array.from(
      await db`select event_type from public.notification_outbox
        where payload->>'requestReference'=${declinedRequestReference}
        order by event_type`,
    ).map((row) => row.event_type),
    ["stay_request.declined", "stay_request.submitted"],
  );

  const [withdrawnRequestResult] = await guestCall(
    (sql) =>
      sql`select public.submit_guest_stay_request(
        ${requestNoticeBooking.id},${randomUUID()}::uuid,'guest_count',
        '{"adults":2,"children":0,"infants":0}'::jsonb) as id`,
  );
  const withdrawnRequestReference = `REQ-${withdrawnRequestResult.id.replaceAll("-", "").slice(0, 10).toUpperCase()}`;
  await guestCall(
    (sql) => sql`select public.withdraw_guest_stay_request(${withdrawnRequestResult.id},1)`,
  );
  assert.deepEqual(
    Array.from(
      await db`select event_type from public.notification_outbox
        where payload->>'requestReference'=${withdrawnRequestReference}
        order by event_type`,
    ).map((row) => row.event_type),
    ["stay_request.submitted", "stay_request.withdrawn"],
  );

  const demoStayRequestBooking = await makeConfirmedBooking("email-demo-stay-request", 695, true);
  const [demoStayRequestResult] = await guestCall(
    (sql) =>
      sql`select public.submit_guest_stay_request(
        ${demoStayRequestBooking.id},${randomUUID()}::uuid,'late_check_out',
        '{"requested_time":"12:00"}'::jsonb) as id`,
  );
  const demoStayRequestReference = `REQ-${demoStayRequestResult.id.replaceAll("-", "").slice(0, 10).toUpperCase()}`;
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
        where payload->>'requestReference'=${demoStayRequestReference}`
    )[0].count,
    0,
    "Demo bookings do not enqueue guest stay request email.",
  );

  const lifecycleBooking = await makeConfirmedBooking("email-lifecycle", 700);
  const confirmedNotice = await db`select event_key,payload from public.notification_outbox
    where booking_id=${lifecycleBooking.id} and event_type='booking.confirmed'`;
  assert.equal(confirmedNotice.length, 1, "A confirmed reservation queues one confirmation.");
  assert.equal(confirmedNotice[0].payload.propertyName, lifecycleBooking.property_name);
  assert.equal(confirmedNotice[0].payload.arrival, lifecycleBooking.arrival);
  await db`insert into public.booking_events(booking_id,actor_id,from_status,to_status,note)
    values(${lifecycleBooking.id},${owner},'confirmed','confirmed',
      'Reservation amended: dates and total updated in synthetic acceptance')`;
  const amendedNotice = await db`select event_key,event_type,payload from public.notification_outbox
    where booking_id=${lifecycleBooking.id} and event_type='booking.amended'`;
  assert.equal(amendedNotice.length, 1, "An accepted reservation amendment queues one update.");
  assert.match(amendedNotice[0].event_key, /^booking-amended:\d+$/);
  assert.equal(amendedNotice[0].payload.currency, lifecycleBooking.currency);
  assert.equal(Number(amendedNotice[0].payload.totalMinor), Number(lifecycleBooking.total_minor));
  await db`update public.bookings set status='checked_in' where id=${lifecycleBooking.id}`;
  const checkinNotice = await db`select event_key from public.notification_outbox
    where booking_id=${lifecycleBooking.id} and event_type='booking.checked_in'`;
  assert.equal(checkinNotice.length, 1, "A completed check-in queues one guest notice.");
  await db`update public.bookings set status='checked_out' where id=${lifecycleBooking.id}`;
  await db`update public.bookings set status='completed' where id=${lifecycleBooking.id}`;
  const completedNotices = await db`select event_type,event_key from public.notification_outbox
    where booking_id=${lifecycleBooking.id}
      and event_type in ('booking.checked_out','review.invitation') order by event_type`;
  assert.deepEqual(
    completedNotices.map((notice) => notice.event_type),
    ["booking.checked_out", "review.invitation"],
    "Check-out is queued on the checked_out event and the review invitation follows completion.",
  );

  const reviewedBooking = await makeConfirmedBooking("email-reviewed-stay", 710);
  await db`insert into public.reviews(
    property_id,booking_id,user_id,author_name,rating,body,status,is_demo
  ) values(
    ${bookingProperty.property_id},${reviewedBooking.id},${guest},'Email Guest',5,
    'Synthetic review already submitted','pending',false)`;
  await db`update public.bookings set status='checked_in' where id=${reviewedBooking.id}`;
  await db`update public.bookings set status='checked_out' where id=${reviewedBooking.id}`;
  await db`update public.bookings set status='completed' where id=${reviewedBooking.id}`;
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
      where booking_id=${reviewedBooking.id} and event_type='review.invitation'`
    )[0].count,
    0,
    "A guest who already submitted a review is not invited again.",
  );

  const reminderBooking = await makeConfirmedBooking("email-reminders", 720);
  const [reminderTimes] = await db`select
    (((b.arrival::timestamp+p.check_in_time::time) at time zone p.timezone)-interval '12 hours') as check_in_at,
    (((b.departure::timestamp+p.check_out_time::time) at time zone p.timezone)-interval '1 hour') as check_out_at
    from public.bookings b join public.properties p on p.id=b.property_id where b.id=${reminderBooking.id}`;
  const [checkinQueue] =
    await db`select public.queue_due_booking_email_reminders(${reminderTimes.check_in_at}) as inserted`;
  assert.equal(checkinQueue.inserted, 1, "The due check-in reminder is queued once.");
  const [checkinQueueRepeat] =
    await db`select public.queue_due_booking_email_reminders(${reminderTimes.check_in_at}) as inserted`;
  assert.equal(
    checkinQueueRepeat.inserted,
    0,
    "Repeated scheduler calls do not duplicate a reminder.",
  );
  const [checkoutQueue] =
    await db`select public.queue_due_booking_email_reminders(${reminderTimes.check_out_at}) as inserted`;
  assert.equal(checkoutQueue.inserted, 1, "The due check-out reminder is queued once.");
  const reminderEvents = await db`select event_type from public.notification_outbox
    where booking_id=${reminderBooking.id}
      and event_type in ('booking.check_in_reminder','booking.check_out_reminder')
    order by event_type`;
  assert.deepEqual(
    reminderEvents.map((notice) => notice.event_type),
    ["booking.check_in_reminder", "booking.check_out_reminder"],
  );

  const demoLifecycle = await makeConfirmedBooking("email-demo-lifecycle", 730, true);
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
      where booking_id=${demoLifecycle.id} and event_type='booking.confirmed'`
    )[0].count,
    0,
    "Demo bookings do not enqueue a reservation confirmation.",
  );
  await db`update public.notification_outbox set failed_at=clock_timestamp()
    where booking_id in (${lifecycleBooking.id},${reviewedBooking.id},${reminderBooking.id})
      and delivered_at is null and failed_at is null`;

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

  const claimedStayRequestNotices = await serviceCall(
    (sql) => sql`select * from public.claim_notification_email_batch(25,90)`,
  );
  const stayRequestClaims = claimedStayRequestNotices.filter((row) =>
    row.event_type.startsWith("stay_request."),
  );
  assert.equal(stayRequestClaims.length, 7);
  for (const row of stayRequestClaims) {
    assert.equal(row.recipient_email, "email-guest@example.test");
    assert.equal(row.booking_reference, row.payload.bookingReference);
    assert.equal("message" in row.payload, false);
  }
  for (const row of claimedStayRequestNotices) {
    assert.equal((await finish(row))[0].accepted, true);
  }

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

  const finalKey = `synthetic-email-final:${randomUUID()}`;
  const finalId = await insertOutbox(finalKey, 7);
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
    (sql) => sql`select * from public.read_notification_delivery_history(100)`,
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
      has_table_privilege('authenticated','public.notification_outbox','select') as outbox_read,
      has_function_privilege('authenticated',
        'public.queue_due_booking_email_reminders(timestamp with time zone)','execute') as user_can_schedule,
      has_function_privilege('service_role',
        'public.queue_due_booking_email_reminders(timestamp with time zone)','execute') as worker_can_schedule`;
  assert.deepEqual(tableRights[0], {
    anon_read: false,
    user_update: false,
    outbox_read: false,
    user_can_schedule: false,
    worker_can_schedule: true,
  });
  console.log(
    "PASS email delivery proposals: AAL2 manager settings, disabled-by-default activation gate, optimistic versions, booking/vendor/support/message lifecycle templates, transactional event queueing, recipient isolation, demo suppression, current-assignment and unread checks, duplicate suppression, RLS/ACL denial, concurrent claims, retries, terminal failure, and redacted history",
  );

  const submittedApp = (
    await guestCall(
      (sql) =>
        sql`select public.submit_vendor_application(
        ${randomUUID()},'Synthetic Lodge Ltd','Synthetic Lodge','PH',
        'Synthetic local test application with enough descriptive text.') as id`,
    )
  )[0].id;
  const requestedVersion = await ownerCall(
    (sql) =>
      sql`select public.request_vendor_application_information(
      ${submittedApp},1,'Please add a synthetic supporting document summary.') as version`,
  );
  assert.equal(requestedVersion[0].version, 2);
  await guestCall(
    (sql) =>
      sql`select public.respond_vendor_application(
      ${submittedApp},2,'Synthetic response describing the requested document.')`,
  );
  await ownerCall(
    (sql) =>
      sql`select public.review_vendor_application(
      ${submittedApp},3,'approved','Synthetic approval for local notification testing.')`,
  );
  const rejectedApp = (
    await guestCall(
      (sql) =>
        sql`select public.submit_vendor_application(
        ${randomUUID()},'Synthetic Annex Ltd','Synthetic Annex','PH',
        'Second synthetic local application used to test rejection notices.') as id`,
    )
  )[0].id;
  await ownerCall(
    (sql) =>
      sql`select public.review_vendor_application(
      ${rejectedApp},1,'rejected','Synthetic rejection for local notification testing.')`,
  );
  const vendorNotices = await db`
    select o.event_type,o.recipient_user_id,o.booking_id,o.payload
    from public.notification_outbox o
    where o.event_key in (
      select 'vendor-application-notice:' || e.id::text
      from public.vendor_application_events e
      where e.application_id in (${submittedApp},${rejectedApp})
    )
    order by o.event_key`;
  assert.deepEqual(
    vendorNotices.map((row) => row.event_type).sort(),
    [
      "vendor.application_approved",
      "vendor.application_needs_information",
      "vendor.application_rejected",
      "vendor.application_submitted",
      "vendor.application_submitted",
    ].sort(),
  );
  assert(vendorNotices.every((row) => row.recipient_user_id === guest && row.booking_id === null));
  assert(vendorNotices.every((row) => Object.keys(row.payload).length === 1));

  const ticketId = randomUUID();
  await db`insert into public.conversations(id,user_id,subject,status)
    values(${ticketId},${guest},'Synthetic support request','open')`;
  await db`update public.conversations set assigned_to=${owner} where id=${ticketId}`;
  await db`update public.conversations set status='resolved' where id=${ticketId}`;
  const ticketNotice = await db`
    select event_type,recipient_user_id,payload from public.notification_outbox
    where event_key=(select 'support-ticket-update:' || e.id::text
      from public.conversation_operations_events e
      where e.conversation_id=${ticketId} and e.event_type='resolved')`;
  assert.equal(ticketNotice.length, 1);
  assert.equal(ticketNotice[0].event_type, "support.ticket_updated");
  assert.equal(ticketNotice[0].recipient_user_id, guest);
  assert.deepEqual(ticketNotice[0].payload, {
    supportReference: `SUP-${ticketId.replaceAll("-", "").slice(0, 10).toUpperCase()}`,
    status: "resolved",
  });

  const unreadThreadId = randomUUID();
  const guestMessageId = randomUUID();
  const staffMessageId = randomUUID();
  await db`insert into public.conversations(id,user_id,subject,status,assigned_to)
    values(${unreadThreadId},${guest},'Synthetic unread-message test','open',${owner})`;
  await guestCall(
    (sql) =>
      sql`insert into public.messages(id,conversation_id,sender_id,sender_role,body)
      values(${guestMessageId},${unreadThreadId},${guest},'guest','Synthetic unread message')`,
  );
  await ownerCall(
    (sql) =>
      sql`insert into public.messages(id,conversation_id,sender_id,sender_role,body)
      values(${staffMessageId},${unreadThreadId},${owner},'staff','Synthetic staff response')`,
  );
  const messageNotices = await db`
    select event_key,recipient_user_id,payload from public.notification_outbox
    where event_type='message.unread' and event_key in (
      ${`unread-message:${guestMessageId}:${owner}`},${`unread-message:${staffMessageId}:${guest}`}
    ) order by event_key`;
  assert.equal(messageNotices.length, 2);
  assert(messageNotices.some((row) => row.recipient_user_id === owner));
  assert(messageNotices.some((row) => row.recipient_user_id === guest));
  assert(messageNotices.every((row) => !("body" in row.payload)));
  await db`update public.conversations set staff_last_read_at=clock_timestamp()+interval '1 second'
    where id=${unreadThreadId}`;
  const messageClaims = await serviceCall(
    (sql) => sql`select * from public.claim_notification_email_batch(25,90)`,
  );
  assert(
    !messageClaims.some((row) => row.event_key === `unread-message:${guestMessageId}:${owner}`),
    "A message read before claim must not emit an unread email.",
  );
  const guestMessageClaim = messageClaims.find(
    (row) => row.event_key === `unread-message:${staffMessageId}:${guest}`,
  );
  assert.equal(guestMessageClaim?.recipient_email, "email-guest@example.test");

  const defaultPreferences = await guestCall(
    (sql) => sql`select public.read_my_email_notification_preferences() as preferences`,
  );
  assert.deepEqual(defaultPreferences[0].preferences, {
    reviewInvitationEmail: true,
    unreadMessageEmail: true,
    version: 0,
  });
  const otherPreferenceUser = randomUUID();
  const unconfirmedPreferenceUser = randomUUID();
  await db`insert into auth.users(id,email,email_confirmed_at,is_anonymous) values
    (${otherPreferenceUser},'email-preferences-other@example.test',clock_timestamp(),false),
    (${unconfirmedPreferenceUser},'email-preferences-unconfirmed@example.test',null,false)`;
  const otherPreferences = await asRole(
    "authenticated",
    otherPreferenceUser,
    "aal1",
    (sql) => sql`select public.read_my_email_notification_preferences() as preferences`,
  );
  assert.deepEqual(otherPreferences[0].preferences, {
    reviewInvitationEmail: true,
    unreadMessageEmail: true,
    version: 0,
  });
  await assert.rejects(
    asRole(
      "authenticated",
      unconfirmedPreferenceUser,
      "aal1",
      (sql) => sql`select public.read_my_email_notification_preferences()`,
    ),
    /EMAIL_PREFERENCE_CONFIRMED_ACCOUNT_REQUIRED/,
  );
  await assert.rejects(
    guestCall((sql) => sql`select user_id from public.user_email_notification_preferences`),
    /permission denied/,
  );
  const [savedPreferences] = await guestCall(
    (sql) => sql`select public.save_my_email_notification_preferences(false,false,0) as version`,
  );
  assert.equal(savedPreferences.version, 1);
  await assert.rejects(
    guestCall((sql) => sql`select public.save_my_email_notification_preferences(true,true,0)`),
    /EMAIL_PREFERENCE_VERSION_CONFLICT/,
  );

  const preferenceReviewBooking = await makeConfirmedBooking("email-preference-review", 740);
  await db`update public.bookings set status='checked_in' where id=${preferenceReviewBooking.id}`;
  await db`update public.bookings set status='checked_out' where id=${preferenceReviewBooking.id}`;
  await db`update public.bookings set status='completed' where id=${preferenceReviewBooking.id}`;
  const [preferenceReviewNotice] = await db`
    select event_key from public.notification_outbox
    where booking_id=${preferenceReviewBooking.id} and event_type='review.invitation'`;
  assert(preferenceReviewNotice, "An eligible completed stay must enqueue a review invitation.");

  const readSuppressedMessageId = randomUUID();
  await ownerCall(
    (sql) =>
      sql`insert into public.messages(id,conversation_id,sender_id,sender_role,body)
      values(${readSuppressedMessageId},${unreadThreadId},${owner},'staff','Preference opt-out test')`,
  );
  const suppressedKey = `unread-message:${readSuppressedMessageId}:${guest}`;
  const optOutClaims = await serviceCall(
    (sql) => sql`select * from public.claim_notification_email_batch(25,90)`,
  );
  assert(!optOutClaims.some((row) => row.event_key === preferenceReviewNotice.event_key));
  assert(!optOutClaims.some((row) => row.event_key === suppressedKey));
  const [suppressedMessageState] = await db`
    select attempts,lease_token,delivered_at,failed_at from public.notification_outbox
    where event_key=${suppressedKey}`;
  assert.deepEqual(suppressedMessageState, {
    attempts: 0,
    lease_token: null,
    delivered_at: null,
    failed_at: null,
  });

  const [restoredPreferences] = await guestCall(
    (sql) => sql`select public.save_my_email_notification_preferences(true,true,1) as version`,
  );
  assert.equal(restoredPreferences.version, 2);
  const optInClaims = await serviceCall(
    (sql) => sql`select * from public.claim_notification_email_batch(25,90)`,
  );
  assert(optInClaims.some((row) => row.event_key === preferenceReviewNotice.event_key));
  assert(optInClaims.some((row) => row.event_key === suppressedKey));

  await db`update public.notification_outbox set failed_at=clock_timestamp()
    where delivered_at is null and failed_at is null and lease_token is null`;
  await db`update public.notification_delivery_settings
    set enabled=true,pipeline_accepted=true where singleton`;
  const manualRetryKey = `synthetic-email-manual-retry:${randomUUID()}`;
  const manualRetryId = await insertOutbox(manualRetryKey);
  const manualRetryFirstAttempt = (await claim())[0];
  assert.equal(manualRetryFirstAttempt.id, manualRetryId);
  assert.equal(
    (await finish(manualRetryFirstAttempt, "provider_rejected", false))[0].accepted,
    true,
  );
  await assert.rejects(
    ownerCall(
      (sql) =>
        sql`select public.request_notification_email_manual_retry(
          ${manualRetryKey},1,0)`,
      "aal1",
    ),
    /EMAIL_DELIVERY_ADMIN_MFA_REQUIRED/,
  );
  await assert.rejects(
    guestCall(
      (sql) =>
        sql`select public.request_notification_email_manual_retry(
          ${manualRetryKey},1,0)`,
    ),
    /EMAIL_DELIVERY_ADMIN_MFA_REQUIRED/,
  );
  const [manualRetryAccepted] = await ownerCall(
    (sql) =>
      sql`select public.request_notification_email_manual_retry(
        ${manualRetryKey},1,0) as accepted`,
  );
  assert.equal(manualRetryAccepted.accepted, true);
  const [manualRetryState] = await db`
    select attempts,manual_retry_count,failed_at,available_at<=clock_timestamp() as ready
    from public.notification_outbox where id=${manualRetryId}`;
  assert.deepEqual(manualRetryState, {
    attempts: 1,
    manual_retry_count: 1,
    failed_at: null,
    ready: true,
  });
  const [staleManualRetry] = await ownerCall(
    (sql) =>
      sql`select public.request_notification_email_manual_retry(
        ${manualRetryKey},1,0) as accepted`,
  );
  assert.equal(staleManualRetry.accepted, false);
  const [ambiguousRetry] = await ownerCall(
    (sql) =>
      sql`select public.request_notification_email_manual_retry(
        ${finalKey},8,0) as accepted`,
  );
  assert.equal(ambiguousRetry.accepted, false, "Ambiguous provider timeouts must not be replayed.");
  const manualRetryHistory = await ownerCall(
    (sql) => sql`select * from public.read_notification_delivery_history(100)`,
  );
  const manualRetryEntry = manualRetryHistory.find((entry) => entry.event_key === manualRetryKey);
  assert.equal(manualRetryEntry?.manual_retry_count, 1);
  assert.equal(manualRetryEntry?.can_manual_retry, false);
  const manualRetrySecondAttempt = (await claim())[0];
  assert.equal(manualRetrySecondAttempt.id, manualRetryId);
  assert.equal(manualRetrySecondAttempt.attempt_number, 2);
  assert.equal((await finish(manualRetrySecondAttempt))[0].accepted, true);
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_delivery_audit
        where action='manual_retry_requested' and target='delivery'`
    )[0].count,
    1,
  );
  console.log(
    "PASS recipient-controlled optional email preferences and AAL2 dead-letter handling: default-on, own-account RPC access, optimistic version conflicts, no direct table access, delivery suppression/re-enable, audited explicit-rejection retry, and ambiguous-timeout replay denied",
  );

  const providerEventKey = `synthetic-resend-event:${randomUUID()}`;
  const providerEventId = `synthetic-email:${randomUUID()}`;
  const occurredAt = new Date().toISOString();
  const payloadHash = "a".repeat(64);
  const recordProviderEvent = (key, type, messageId, eventAt, digest) =>
    serviceCall(
      (sql) =>
        sql`select public.record_notification_provider_event(
          'resend',${key},${type},${messageId},${eventAt},${digest}) as inserted`,
    );
  const [providerEventInserted] = await recordProviderEvent(
    providerEventKey,
    "email.delivered",
    providerEventId,
    occurredAt,
    payloadHash,
  );
  assert.equal(providerEventInserted.inserted, true);
  const [providerEventDuplicate] = await recordProviderEvent(
    providerEventKey,
    "email.delivered",
    providerEventId,
    occurredAt,
    payloadHash,
  );
  assert.equal(providerEventDuplicate.inserted, false);
  await assert.rejects(
    recordProviderEvent(
      providerEventKey,
      "email.bounced",
      providerEventId,
      occurredAt,
      payloadHash,
    ),
    /EMAIL_PROVIDER_EVENT_IDEMPOTENCY_CONFLICT/,
  );
  await assert.rejects(
    recordProviderEvent(
      `bad:${randomUUID()}`,
      "email.received",
      providerEventId,
      occurredAt,
      payloadHash,
    ),
    /EMAIL_PROVIDER_EVENT_INVALID/,
  );
  await assert.rejects(
    ownerCall(
      (sql) =>
        sql`select public.record_notification_provider_event(
          'resend',${`unauthorized:${randomUUID()}`},'email.delivered',
          ${providerEventId},${occurredAt},${payloadHash})`,
    ),
    /permission denied/,
  );
  await assert.rejects(
    guestCall((sql) => sql`select * from public.read_notification_provider_events(50)`),
    /EMAIL_DELIVERY_ADMIN_MFA_REQUIRED/,
  );
  const providerEvents = await ownerCall(
    (sql) => sql`select * from public.read_notification_provider_events(50)`,
  );
  const acceptedProviderEvent = providerEvents.find(
    (event) => event.provider_event_key === providerEventKey,
  );
  assert.equal(acceptedProviderEvent?.delivery_state, "delivered");
  assert.equal(acceptedProviderEvent?.provider_message_id, providerEventId);
  assert.equal("payload_sha256" in (acceptedProviderEvent ?? {}), false);
  assert.equal("recipient_email" in (acceptedProviderEvent ?? {}), false);
  const providerWebhookRights = await db`
    select has_table_privilege('service_role',
        'public.notification_provider_events','select') as worker_table_read,
      has_table_privilege('service_role',
        'public.notification_provider_events','insert') as worker_table_insert,
      has_function_privilege('service_role',
        'public.record_notification_provider_event(text,text,text,text,timestamp with time zone,text)',
        'execute') as worker_rpc_execute,
      has_function_privilege('service_role',
        'public.read_notification_provider_events(integer)',
        'execute') as worker_read_rpc_execute,
      has_function_privilege('authenticated',
        'public.record_notification_provider_event(text,text,text,text,timestamp with time zone,text)',
        'execute') as user_rpc_execute,
      has_function_privilege('service_role',
        'public.record_postmark_notification_provider_event(text,text,text,timestamp with time zone,text)',
        'execute') as postmark_worker_rpc_execute,
      has_function_privilege('authenticated',
        'public.record_postmark_notification_provider_event(text,text,text,timestamp with time zone,text)',
        'execute') as postmark_user_rpc_execute`;
  assert.deepEqual(providerWebhookRights[0], {
    worker_table_read: false,
    worker_table_insert: false,
    worker_rpc_execute: true,
    worker_read_rpc_execute: false,
    user_rpc_execute: false,
    postmark_worker_rpc_execute: true,
    postmark_user_rpc_execute: false,
  });
  const postmarkKey = `postmark:${randomUUID()}`;
  const postmarkEvent = (type, digest = payloadHash) =>
    serviceCall(
      (sql) =>
        sql`select public.record_postmark_notification_provider_event(
          ${postmarkKey},${type},'postmark-synthetic-message',${occurredAt},${digest}) as inserted`,
    );
  const [postmarkInserted] = await postmarkEvent("email.delivered");
  assert.equal(postmarkInserted.inserted, true);
  const [postmarkDuplicate] = await postmarkEvent("email.delivered");
  assert.equal(postmarkDuplicate.inserted, false);
  await assert.rejects(postmarkEvent("email.bounced"), /EMAIL_PROVIDER_EVENT_IDEMPOTENCY_CONFLICT/);
  await assert.rejects(
    ownerCall(
      (sql) =>
        sql`select public.record_postmark_notification_provider_event(
          ${`unauthorized:${randomUUID()}`},'email.delivered','postmark-synthetic-message',
          ${occurredAt},${payloadHash})`,
    ),
    /permission denied/,
  );
  const [postmarkStored] = await db`
    select provider,provider_event_type,delivery_state
    from public.notification_provider_events where provider_event_key=${postmarkKey}`;
  assert.deepEqual(postmarkStored, {
    provider: "postmark",
    provider_event_type: "email.delivered",
    delivery_state: "delivered",
  });
  console.log(
    "PASS email provider webhook storage: Resend and Postmark synthetic event persistence, exact duplicate suppression, changed-content conflict, unsupported-event rejection, AAL2 diagnostics and no direct service-role table access",
  );
}
