import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function runVideoMediaDatabaseCheck(db, { asUser, destination, property, unit }) {
  const manager = randomUUID();
  const unauthorized = randomUUID();
  const otherProperty = randomUUID();
  const otherUnit = randomUUID();
  await db`insert into auth.users(id,email_confirmed_at) values
    (${manager},now()),(${unauthorized},now())`;
  await db`insert into auth.mfa_factors(user_id,status,factor_type) values(${manager},'verified','totp')`;
  await db`insert into public.user_roles(user_id,role,property_id)
    values(${manager},'staff',${property})`;
  await db`insert into public.properties(id,name,slug,property_type,destination_id,timezone,currency)
    values(${otherProperty},'Video scope fixture',${`video-scope-${otherProperty.slice(0, 8)}`},
      'loft',${destination},'UTC','PHP')`;
  await db`insert into public.units(id,property_id,name,base_price_minor)
    values(${otherUnit},${otherProperty},'Other tenant unit',10000)`;

  const begin = (actor, session, targetProperty, targetUnit, path, mime = "video/webm") =>
    db`select public.property_video_begin_upload(
      ${actor}::uuid,${session}::uuid,${targetProperty}::uuid,${targetUnit}::uuid,
      ${path}::text,${`synthetic.${mime === "video/mp4" ? "mp4" : mime === "video/quicktime" ? "mov" : "webm"}`}::text,
      ${mime}::text,128::bigint,${"a".repeat(64)}::text,
      (clock_timestamp()+interval '10 minutes')::timestamptz)`;
  const finalize = (
    actor,
    session,
    hash = "b".repeat(64),
    size = 128,
    title = "Synthetic silent clip",
  ) =>
    db`select public.property_video_finalize_upload(
      ${actor}::uuid,${session}::uuid,${"a".repeat(64)}::text,${size}::bigint,
      ${hash}::text,${title}::text,'Generated in disposable acceptance'::text) as result`;

  assert.equal(
    (
      await db`select has_function_privilege('authenticated',
      'public.property_video_begin_upload(uuid,uuid,uuid,uuid,text,text,text,bigint,text,timestamptz)',
      'execute') as allowed`
    )[0].allowed,
    false,
    "Authenticated browser roles cannot call the privileged video session RPC.",
  );
  assert.equal(
    (
      await db`select has_table_privilege('authenticated','public.media_processing_jobs','select') as allowed`
    )[0].allowed,
    false,
    "Authenticated browser roles cannot read internal media jobs.",
  );
  await assert.rejects(
    asUser(
      manager,
      (sql) =>
        sql`select public.property_video_begin_upload(
        ${manager}::uuid,${randomUUID()}::uuid,${property}::uuid,null::uuid,
        ${`${property}/${randomUUID()}.webm`}::text,'guest.webm'::text,'video/webm'::text,
        128::bigint,${"a".repeat(64)}::text,(now()+interval '5 minutes')::timestamptz)`,
    ),
    /permission denied/i,
    "Authenticated clients cannot create sessions through the service-only RPC.",
  );

  const propertySession = randomUUID();
  const propertyPath = `${property}/${propertySession}.webm`;
  await begin(manager, propertySession, property, null, propertyPath);
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_assets where object_path=${propertyPath}`
    )[0].count,
    0,
    "An authorized upload session alone does not create an asset or publish media.",
  );
  const [propertyResult] = await finalize(manager, propertySession);
  assert.equal(propertyResult.result.status, "pending");
  const propertyAsset = propertyResult.result.asset_id;
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_assets
      where id=${propertyAsset} and visibility='private' and publication_status='draft'
        and processing_status='pending' and sha256_hex=${"b".repeat(64)}`
    )[0].count,
    1,
    "Finalized video originals remain private and unpublished while pending inspection.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_usage_references
      where asset_id=${propertyAsset} and target_kind='property' and property_id=${property}
        and unit_id is null and slot_key='property-video'`
    )[0].count,
    1,
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_processing_jobs
      where asset_id=${propertyAsset} and job_type='inspect' and status='queued'
        and idempotency_key=${`video-inspect:${propertyAsset}`}`
    )[0].count,
    1,
    "Finalization durably queues one idempotent inspection job.",
  );
  assert.equal((await finalize(manager, propertySession))[0].result.asset_id, propertyAsset);
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_assets where object_path=${propertyPath}`
    )[0].count,
    1,
    "A repeated finalization returns the same canonical asset.",
  );

  const unitSession = randomUUID();
  const unitPath = `${property}/units/${unit}/${unitSession}.mp4`;
  await begin(manager, unitSession, property, unit, unitPath, "video/mp4");
  const [unitResult] = await finalize(
    manager,
    unitSession,
    "c".repeat(64),
    128,
    "Synthetic unit clip",
  );
  const unitAsset = unitResult.result.asset_id;
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_usage_references
      where asset_id=${unitAsset} and target_kind='unit' and property_id=${property}
        and unit_id=${unit} and slot_key='unit-video'`
    )[0].count,
    1,
    "Unit video references remain property and unit scoped.",
  );
  await assert.rejects(
    begin(
      manager,
      randomUUID(),
      property,
      otherUnit,
      `${property}/units/${otherUnit}/${randomUUID()}.webm`,
    ),
    /PROPERTY_VIDEO_UNIT_SCOPE_INVALID/,
    "A unit owned by another property is rejected.",
  );
  await assert.rejects(
    begin(unauthorized, randomUUID(), property, null, `${property}/${randomUUID()}.webm`),
    /PROPERTY_VIDEO_FORBIDDEN/,
    "A non-staff identity cannot create a property video upload session.",
  );
  await assert.rejects(
    begin(manager, randomUUID(), property, null, `${property}/${randomUUID()}.webm`, "video/mp4"),
    /PROPERTY_VIDEO_UPLOAD_REQUEST_INVALID/,
    "A MIME and path extension mismatch is rejected by the database contract.",
  );
  await assert.rejects(
    finalize(manager, randomUUID(), "d".repeat(64), 129),
    /PROPERTY_VIDEO_UPLOAD_SESSION_INVALID/,
    "A caller cannot finalize an unrelated session.",
  );
  const expiredSession = randomUUID();
  const expiredPath = `${property}/${expiredSession}.webm`;
  await begin(manager, expiredSession, property, null, expiredPath);
  await db`update public.media_upload_sessions
    set created_at=clock_timestamp()-interval '3 hours',
        expires_at=clock_timestamp()-interval '2 hours'
    where id=${expiredSession}`;
  assert.equal(
    (
      await db`select count(*)::int as count from public.property_video_expired_uploads(
      ${manager}::uuid,${property}::uuid) where session_id=${expiredSession}`
    )[0].count,
    1,
    "Only expired, unfinalized video sessions are eligible for reference-safe cleanup.",
  );
  assert.equal(
    (
      await db`select public.property_video_complete_expired_upload(
      ${manager}::uuid,${expiredSession}::uuid) as removed`
    )[0].removed,
    true,
  );
  const recentExpiredSession = randomUUID();
  await begin(
    manager,
    recentExpiredSession,
    property,
    null,
    `${property}/${recentExpiredSession}.webm`,
  );
  await db`update public.media_upload_sessions
    set created_at=clock_timestamp()-interval '2 hours',
        expires_at=clock_timestamp()-interval '30 minutes'
    where id=${recentExpiredSession}`;
  assert.equal(
    (
      await db`select count(*)::int as count from public.property_video_expired_uploads(
      ${manager}::uuid,${property}::uuid) where session_id=${recentExpiredSession}`
    )[0].count,
    0,
    "The cleanup contract waits the full post-expiry safety window.",
  );
  assert.equal(
    (
      await db`select public.property_video_complete_expired_upload(
      ${manager}::uuid,${recentExpiredSession}::uuid) as removed`
    )[0].removed,
    false,
  );
  assert.equal(
    (await db`select status from public.media_upload_sessions where id=${expiredSession}`)[0]
      .status,
    "expired",
  );

  assert.equal(
    (
      await db`select count(*)::int as count from public.media_audit_events
      where actor_user_id=${manager} and asset_id in (${propertyAsset},${unitAsset})
        and action='upload_confirmed'`
    )[0].count,
    2,
    "Property and unit video finalization writes audit events transactionally.",
  );
  console.log(
    "PASS private video contract: service-only upload RPCs, property/unit tenant scope, idempotent finalization, queued inspection, draft privacy, and audit records",
  );
}
