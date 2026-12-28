import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const proposal = readFileSync(
  new URL("../docs/managed-proposals/030_refund_reconciliation_foundation.sql", import.meta.url),
  "utf8",
);
const attemptProposal = readFileSync(
  new URL("../docs/managed-proposals/032_refund_attempt_quarantine.sql", import.meta.url),
  "utf8",
);

export async function runRefundReconciliationCheck(db) {
  await db.unsafe(proposal);
  await db.unsafe(attemptProposal);
  // Earlier worker tests deliberately turn the pipeline on in this disposable
  // database; reset both synthetic gates before exercising refund behavior.
  await db.unsafe(`update public.notification_delivery_settings
    set enabled=false,pipeline_accepted=false where singleton`);

  const [manager] = await db`
    select r.user_id from public.user_roles r
    join auth.users u on u.id=r.user_id
    where r.role in ('owner','admin') and r.property_id is null
      and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
      and exists(select 1 from auth.mfa_factors f where f.user_id=u.id and f.status='verified')
    order by r.created_at limit 1`;
  assert(manager, "Refund tests need the existing synthetic global MFA manager fixture.");
  const guest = randomUUID();
  const stranger = randomUUID();
  const bookingId = randomUUID();
  const paymentId = randomUUID();
  await db`insert into auth.users(id,email,email_confirmed_at,is_anonymous) values
    (${guest},'refund-guest@example.test',clock_timestamp(),false),
    (${stranger},'refund-stranger@example.test',clock_timestamp(),false)`;

  const [destination] = await db`
    insert into public.destinations(slug,name,country,timezone)
    values(${`refund-${randomUUID()}`},'Refund test destination','PH','UTC') returning id`;
  const [property] = await db`
    insert into public.properties(slug,name,property_type,destination_id,timezone,currency,
      cancellation_policy,check_in_time,status)
    values(${`refund-${randomUUID()}`},'Synthetic refund stay','apartment',${destination.id},
      'UTC','PHP','moderate','15:00','published') returning id`;
  const [booking] = await db`
    insert into public.bookings(id,reference,property_id,user_id,guest_name,guest_email,
      guest_token_hash,status,arrival,departure,currency,total_minor,deposit_minor,quote)
    values(${bookingId},${`RFD-${randomUUID().slice(0, 8)}`},${property.id},${guest},
      'Synthetic refund guest','refund-guest@example.test','synthetic-token-hash','cancelled',
      current_date+4,current_date+6,'PHP',10000,10000,
      '{"cancellationPolicy":"moderate","quote":{"totalMinor":10000}}'::jsonb)
    returning id,reference`;
  await db`insert into public.booking_events(booking_id,from_status,to_status,actor_id,note)
    values(${booking.id},'confirmed','cancelled',${guest},'Synthetic cancellation timestamp for refund policy test.')`;
  await db`insert into public.payments(id,booking_id,provider,provider_ref,kind,status,
    amount_minor,currency,idempotency_key)
    values(${paymentId},${booking.id},'stripe','pi_synthetic_refund_capture','full','paid',
      8000,'PHP',${`refund-payment-${randomUUID()}`})`;

  const asRole = (role, user, aal, action) =>
    db.begin(async (sql) => {
      await sql`set local role ${sql(role)}`;
      await sql`select set_config('request.jwt.claim.sub',${user},true)`;
      await sql`select set_config('request.jwt.claim.aal',${aal},true)`;
      await sql`select set_config('request.jwt.claim.role',${role},true)`;
      return action(sql);
    });
  const customer = (action) => asRole("authenticated", guest, "aal2", action);
  const other = (action) => asRole("authenticated", stranger, "aal2", action);
  const admin = (action, aal = "aal2") => asRole("authenticated", manager.user_id, aal, action);
  const service = (action) => asRole("service_role", manager.user_id, "aal2", action);
  const requestKey = randomUUID();
  const [request] = await customer(
    (sql) => sql`select public.submit_booking_refund_request(
      ${booking.id},${requestKey},8000,'Guest requested cancellation refund review.') as id`,
  );
  const [replay] = await customer(
    (sql) => sql`select public.submit_booking_refund_request(
      ${booking.id},${requestKey},8000,'Guest requested cancellation refund review.') as id`,
  );
  assert.equal(replay.id, request.id, "Same request key must return the original request.");
  await assert.rejects(
    customer(
      (sql) => sql`select public.submit_booking_refund_request(
      ${booking.id},${requestKey},7000,'Changed request using old key.')`,
    ),
    /REFUND_REQUEST_IDEMPOTENCY_CONFLICT/,
  );
  await assert.rejects(
    other(
      (sql) => sql`select public.submit_booking_refund_request(
      ${booking.id},${randomUUID()},1000,'Cross-account request should be denied.')`,
    ),
    /REFUND_REQUEST_FORBIDDEN/,
  );
  await assert.rejects(
    customer((sql) => sql`select * from public.booking_refunds`),
    /permission denied/,
  );
  await assert.rejects(
    admin(
      (sql) => sql`select public.review_booking_refund_request(
        ${request.id},1,'approve',${paymentId},5000,null)`,
      "aal1",
    ),
    /REFUND_MANAGER_AAL2_REQUIRED/,
  );

  const competingKey = randomUUID();
  const [competingRequest] = await customer(
    (sql) => sql`select public.submit_booking_refund_request(
      ${booking.id},${competingKey},8000,'Competing synthetic refund approval.') as id`,
  );
  const decisions = await Promise.allSettled([
    admin(
      (sql) => sql`select public.review_booking_refund_request(
        ${request.id},1,'approve',${paymentId},5000,null) as id`,
    ),
    admin(
      (sql) => sql`select public.review_booking_refund_request(
        ${competingRequest.id},1,'approve',${paymentId},5000,null) as id`,
    ),
  ]);
  const approved = decisions.filter((decision) => decision.status === "fulfilled");
  const denied = decisions.filter((decision) => decision.status === "rejected");
  assert.equal(approved.length, 1, "Concurrent approvals must reserve the captured amount once.");
  assert.equal(denied.length, 1);
  assert.match(denied[0].reason.message, /REFUND_AMOUNT_EXCEEDS_RECONCILED_ELIGIBILITY/);
  const winningResult = approved[0].value[0];
  const winningRequestId = winningResult.id ? request.id : competingRequest.id;
  const refund = { id: winningResult.id };
  assert(refund.id);
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
      where event_key=${`booking-refund-settled:${refund.id}`}`
    )[0].count,
    0,
    "Approval reserves funds but must not report a provider settlement or queue its notice.",
  );

  const exhaustedKey = randomUUID();
  const [exhaustedRequest] = await customer(
    (sql) => sql`select public.submit_booking_refund_request(
      ${booking.id},${exhaustedKey},3000,'Post-reservation synthetic refund request.') as id`,
  );
  await assert.rejects(
    admin(
      (sql) => sql`select public.review_booking_refund_request(
        ${exhaustedRequest.id},1,'approve',${paymentId},3000,null)`,
    ),
    /REFUND_AMOUNT_EXCEEDS_RECONCILED_ELIGIBILITY/,
  );
  const [withdrawnVersion] = await customer(
    (sql) =>
      sql`select public.withdraw_booking_refund_request(${exhaustedRequest.id},1) as version`,
  );
  assert.equal(withdrawnVersion.version, 2);
  await assert.rejects(
    customer((sql) => sql`select public.withdraw_booking_refund_request(${exhaustedRequest.id},1)`),
    /REFUND_REQUEST_VERSION_CONFLICT/,
  );

  await assert.rejects(
    customer((sql) => sql`select * from public.claim_booking_refund(${refund.id})`),
    /permission denied/,
  );
  const [claim] = await service(
    (sql) => sql`select * from public.claim_booking_refund(${refund.id})`,
  );
  assert.equal(claim.provider, "stripe");
  assert.equal(claim.provider_payment_ref, "pi_synthetic_refund_capture");
  assert.equal(claim.amount_minor, 5000);
  assert.match(claim.idempotency_key, /^refund:/);
  await assert.rejects(
    service((sql) => sql`select * from public.claim_booking_refund(${refund.id})`),
    /REFUND_NOT_CLAIMABLE/,
    "A claimed refund cannot be automatically submitted a second time.",
  );
  await assert.rejects(
    customer(
      (sql) => sql`select public.record_booking_refund_provider_result(
      ${refund.id},'evt-forbidden','re_synthetic',5000,'PHP','completed',${"a".repeat(64)})`,
    ),
    /permission denied/,
  );
  await assert.rejects(
    service(
      (sql) => sql`select public.record_booking_refund_provider_result(
      ${refund.id},'evt-bad-amount','re_synthetic',5001,'PHP','completed',${"b".repeat(64)})`,
    ),
    /REFUND_PROVIDER_AMOUNT_OR_CURRENCY_MISMATCH/,
  );
  const [processing] = await service(
    (sql) => sql`select public.record_booking_refund_provider_result(
      ${refund.id},'evt-refund-processing','re_synthetic',5000,'PHP','processing',${"e".repeat(64)}) as result`,
  );
  assert.equal(processing.result, "processing");
  assert.deepEqual(
    (
      await db`select resolution_state,outcome_code from public.booking_refund_attempts
      where refund_id=${refund.id}`
    )[0],
    { resolution_state: "processing", outcome_code: "provider_response" },
    "A nonterminal provider response updates the attempt even though the refund remains processing.",
  );
  const [settled] = await service(
    (sql) => sql`select public.record_booking_refund_provider_result(
      ${refund.id},'evt-refund-settled','re_synthetic',5000,'PHP','completed',${"c".repeat(64)}) as result`,
  );
  assert.equal(settled.result, "completed");
  assert.deepEqual(
    (
      await db`select resolution_state,outcome_code from public.booking_refund_attempts
      where refund_id=${refund.id}`
    )[0],
    { resolution_state: "completed", outcome_code: "provider_response" },
    "The one-shot attempt records the provider-confirmed terminal result without storing a raw payload.",
  );
  const [duplicate] = await service(
    (sql) => sql`select public.record_booking_refund_provider_result(
      ${refund.id},'evt-refund-settled','re_synthetic',5000,'PHP','completed',${"c".repeat(64)}) as result`,
  );
  assert.equal(duplicate.result, "duplicate");
  await assert.rejects(
    service(
      (sql) => sql`select public.record_booking_refund_provider_result(
      ${refund.id},'evt-refund-settled','re_synthetic',5000,'PHP','completed',${"d".repeat(64)})`,
    ),
    /REFUND_PROVIDER_EVENT_CONFLICT/,
  );
  const [activity] = await customer(
    (sql) => sql`select * from public.read_booking_refund_activity(${booking.id})
      where request_id=${winningRequestId}`,
  );
  assert.equal(activity.request_status, "approved_pending_reconciliation");
  assert.equal(activity.refund_status, "completed");
  assert.equal(activity.approved_amount_minor, 5000);

  const fullBookingId = randomUUID();
  const fullPaymentId = randomUUID();
  const [fullBooking] = await db`
    insert into public.bookings(id,reference,property_id,user_id,guest_name,guest_email,
      guest_token_hash,status,arrival,departure,currency,total_minor,deposit_minor,quote)
    values(${fullBookingId},${`RFD-FULL-${randomUUID().slice(0, 8)}`},${property.id},${guest},
      'Synthetic full refund guest','refund-guest@example.test','synthetic-full-token-hash','confirmed',
      current_date-10,current_date-8,'PHP',10000,10000,
      '{"cancellationPolicy":"flexible","quote":{"totalMinor":10000}}'::jsonb)
    returning id`;
  await db`update public.bookings set status='cancelled' where id=${fullBooking.id}`;
  await db`update public.booking_events set created_at=((current_date-15)::timestamp + time '12:00') at time zone 'UTC'
    where booking_id=${fullBooking.id} and to_status='cancelled'`;
  await db`insert into public.payments(id,booking_id,provider,provider_ref,kind,status,
    amount_minor,currency,idempotency_key)
    values(${fullPaymentId},${fullBooking.id},'stripe','pi_synthetic_full_capture','full','paid',
      10000,'PHP',${`refund-payment-${randomUUID()}`})`;
  const [fullRequest] = await customer(
    (sql) => sql`select public.submit_booking_refund_request(
      ${fullBooking.id},${randomUUID()},10000,'Synthetic full refund eligibility test.') as id`,
  );
  const [fullRefund] = await admin(
    (sql) => sql`select public.review_booking_refund_request(
      ${fullRequest.id},1,'approve',${fullPaymentId},10000,null) as id`,
  );
  assert(
    (
      await db`select id from public.booking_refunds where id=${fullRefund.id}
      and amount_minor=10000 and status='reserved'`
    ).length === 1,
    "The full captured amount may be reserved when the booked policy permits it.",
  );
  const concurrentClaims = await Promise.allSettled([
    service((sql) => sql`select * from public.claim_booking_refund(${fullRefund.id})`),
    service((sql) => sql`select * from public.claim_booking_refund(${fullRefund.id})`),
  ]);
  assert.equal(
    concurrentClaims.filter((result) => result.status === "fulfilled").length,
    1,
    "A concurrent worker race must produce one atomic claim.",
  );
  assert.equal(
    concurrentClaims.filter((result) => result.status === "rejected").length,
    1,
    "The losing worker must stop before provider submission.",
  );
  const [quarantined] = await service(
    (sql) => sql`select public.quarantine_booking_refund_attempt(
      ${fullRefund.id},'provider_outcome_unknown') as status`,
  );
  assert.equal(quarantined.status, "review");
  assert.deepEqual(
    (
      await db`select r.status,r.provider_refund_ref,a.resolution_state,a.outcome_code
      from public.booking_refunds r join public.booking_refund_attempts a on a.refund_id=r.id
      where r.id=${fullRefund.id}`
    )[0],
    {
      status: "review",
      provider_refund_ref: null,
      resolution_state: "review",
      outcome_code: "provider_outcome_unknown",
    },
    "Ambiguous outcomes must be quarantined without fabricating a provider reference.",
  );
  await assert.rejects(
    service((sql) => sql`select * from public.claim_booking_refund(${fullRefund.id})`),
    /REFUND_NOT_CLAIMABLE/,
    "A quarantined outcome must not be automatically retried.",
  );
  const [refundTemplateVersion] = await admin(
    (sql) => sql`select public.save_notification_email_template(
      'booking.refund_settled','Refund confirmed {{bookingReference}}',
      'The provider confirmed {{amount}} for {{bookingReference}}.',1) as version`,
  );
  assert.equal(refundTemplateVersion.version, 2);
  await assert.rejects(
    admin(
      (sql) => sql`select public.save_notification_email_template(
        'booking.refund_settled','Refund {{recipientEmail}}','Refund {{amount}}.',2)`,
    ),
    /EMAIL_NOTIFICATION_TEMPLATE_INVALID/,
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
      where event_key=${`booking-refund-settled:${refund.id}`}
        and event_type='booking.refund_settled'`
    )[0].count,
    1,
    "Only an authenticated provider-completed result queues one refund notice.",
  );
  assert.equal(
    (await db`select status,amount_minor from public.payments where id=${paymentId}`)[0].status,
    "paid",
    "Refund reconciliation must not rewrite the original capture row.",
  );
  assert.deepEqual(
    (
      await db`select
      has_table_privilege('authenticated','public.booking_refunds','select') as user_table_read,
      has_table_privilege('service_role','public.booking_refunds','select') as service_table_read,
      has_table_privilege('authenticated','public.booking_refund_attempts','select') as user_attempt_read,
      has_function_privilege('authenticated','public.claim_booking_refund(uuid)','execute') as user_claim,
      has_function_privilege('service_role','public.claim_booking_refund(uuid)','execute') as service_claim,
      has_function_privilege('authenticated','public.quarantine_booking_refund_attempt(uuid,text)','execute') as user_quarantine,
      has_function_privilege('service_role','public.quarantine_booking_refund_attempt(uuid,text)','execute') as service_quarantine`
    )[0],
    {
      user_table_read: false,
      service_table_read: false,
      user_attempt_read: false,
      user_claim: false,
      service_claim: true,
      user_quarantine: false,
      service_quarantine: true,
    },
  );
  const [emailSettings] = await service(
    (sql) => sql`select public.read_notification_email_worker_config() as config`,
  );
  assert.equal(emailSettings.config.enabled, false);
  assert.equal(emailSettings.config.pipelineAccepted, false);
  console.log(
    "PASS refund reconciliation: idempotent renter requests and withdrawal, AAL2 review, full/partial booked-policy caps, concurrent cumulative reservation and claim, exact provider reconciliation, ambiguous-result quarantine without fabricated references or retry, settlement-only outbox, template validation, least-privilege ACLs and closed delivery gates",
  );
}
