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
  assert.equal(
    (
      await db`select has_function_privilege('authenticated',
      'public.media_claim_video_job(text,integer)','execute') as allowed`
    )[0].allowed,
    false,
    "Browser roles cannot claim internal video jobs.",
  );
  assert.equal(
    (
      await db`select has_function_privilege('service_role',
      'public.media_claim_video_job(text,integer)','execute') as allowed`
    )[0].allowed,
    true,
    "Only the isolated trusted worker role receives the claim contract.",
  );
  assert.equal(
    (
      await db`select has_function_privilege('authenticated',
      'public.media_complete_video_job(uuid,text,uuid,jsonb,jsonb)','execute') as allowed`
    )[0].allowed,
    false,
    "Browser roles cannot mark media processing complete.",
  );
  assert.equal(
    (
      await db`select has_function_privilege('authenticated',
      'public.media_stage_video_derivatives(uuid,text,uuid,jsonb)','execute') as allowed`
    )[0].allowed,
    false,
    "Browser roles cannot stage private derivative identities.",
  );
  assert.equal(
    (
      await db`select has_function_privilege('authenticated',
      'public.media_claim_video_cleanup_job(text,integer)','execute') as allowed`
    )[0].allowed,
    false,
    "Browser roles cannot claim derivative cleanup work.",
  );
  assert.equal(
    (
      await db`select has_table_privilege('authenticated','public.media_video_cleanup_jobs','select') as allowed`
    )[0].allowed,
    false,
    "Browser roles cannot read internal derivative cleanup jobs.",
  );

  const claimed = await Promise.all([
    db`select public.media_claim_video_job('video-worker-a',300) as job`,
    db`select public.media_claim_video_job('video-worker-b',300) as job`,
  ]);
  const claimA = claimed[0][0].job;
  const claimB = claimed[1][0].job;
  assert.ok(claimA && claimB, "Concurrent workers claim both eligible synthetic jobs.");
  assert.notEqual(claimA.job_id, claimB.job_id, "SKIP LOCKED claims never duplicate a job.");
  assert.notEqual(
    claimA.lease_token,
    claimB.lease_token,
    "Each job receives a unique fencing token.",
  );
  assert.equal(claimA.worker_id, "video-worker-a");
  assert.equal(claimB.worker_id, "video-worker-b");
  assert.equal(
    (await db`select processing_status from public.media_assets where id=${claimA.asset_id}`)[0]
      .processing_status,
    "processing",
    "A successful atomic claim moves only the scoped private draft asset to processing.",
  );

  await db`update public.media_processing_jobs set lease_expires_at=clock_timestamp()-interval '1 second'
    where id=${claimA.job_id}`;
  const recovered = (await db`select public.media_claim_video_job('video-worker-c',300) as job`)[0]
    .job;
  assert.equal(recovered.job_id, claimA.job_id, "An expired lease becomes claimable.");
  assert.notEqual(recovered.lease_token, claimA.lease_token, "Recovery fences the stale worker.");
  assert.equal(recovered.attempt, 2);
  await assert.rejects(
    db`select public.media_complete_video_job(
      ${claimA.job_id}::uuid,${claimA.worker_id}::text,${claimA.lease_token}::uuid,
      '{}'::jsonb,'[]'::jsonb)`,
    /MEDIA_VIDEO_JOB_LEASE_LOST/,
    "A stale worker cannot complete an expired or re-claimed job.",
  );

  const recoveredAsset = (
    await db`select property_id,unit_id,sha256_hex from public.media_assets
    where id=${recovered.asset_id}`
  )[0];
  const inspection = {
    container: "webm",
    video_codec: "vp9",
    audio_codec: null,
    has_audio: false,
    width: 320,
    height: 180,
    duration_ms: 2000,
    frame_rate: 15,
    rotation_degrees: 0,
  };
  const derivativeManifest = (assetId, asset, seed) => {
    const prefix = `${asset.property_id}/${asset.unit_id ? `units/${asset.unit_id}/` : ""}video-derivatives/v1/${assetId}/${asset.sha256_hex}/`;
    return [
      {
        variant: "video-stream",
        bucket: "property-images",
        object_path: `${prefix}video.webm`,
        mime_type: "video/webm",
        file_size_bytes: 4096,
        sha256_hex: String(seed).repeat(64).slice(0, 64),
        width: 320,
        height: 180,
        duration_ms: 2000,
      },
      {
        variant: "video-poster",
        bucket: "property-images",
        object_path: `${prefix}poster.jpg`,
        mime_type: "image/jpeg",
        file_size_bytes: 1024,
        sha256_hex: String((seed + 1) % 10).repeat(64),
        width: 320,
        height: 180,
        duration_ms: null,
      },
      {
        variant: "thumbnail",
        bucket: "property-images",
        object_path: `${prefix}thumbnail.jpg`,
        mime_type: "image/jpeg",
        file_size_bytes: 512,
        sha256_hex: String((seed + 2) % 10).repeat(64),
        width: 240,
        height: 135,
        duration_ms: null,
      },
    ];
  };
  const outputManifest = derivativeManifest(recovered.asset_id, recoveredAsset, 1);
  const oversizedDerivativeManifest = outputManifest.map((item, index) =>
    index === 0 ? { ...item, file_size_bytes: 25 * 1024 * 1024 + 1 } : item,
  );
  await assert.rejects(
    db`select public.media_stage_video_derivatives(
      ${recovered.job_id}::uuid,${recovered.worker_id}::text,${recovered.lease_token}::uuid,
      ${db.json(oversizedDerivativeManifest)})`,
    /MEDIA_VIDEO_DERIVATIVE_PATH_OR_DIGEST_INVALID/,
    "The database rejects a derivative larger than the canonical private bucket object limit.",
  );
  const [manifestShape] = await db`select jsonb_typeof(${db.json(outputManifest)}) as kind`;
  assert.equal(
    manifestShape.kind,
    "array",
    "The exact synthetic worker manifest reaches PostgreSQL as a JSON array.",
  );
  assert.equal(
    (
      await db`select public.media_stage_video_derivatives(
      ${recovered.job_id}::uuid,${recovered.worker_id}::text,${recovered.lease_token}::uuid,
      ${db.json(outputManifest)}) as staged`
    )[0].staged,
    true,
    "Expected private derivative identities are staged under the active lease before storage writes.",
  );
  assert.equal(
    (
      await db`select public.media_stage_video_derivatives(
      ${recovered.job_id}::uuid,${recovered.worker_id}::text,${recovered.lease_token}::uuid,
      ${db.json(outputManifest)}) as staged`
    )[0].staged,
    true,
    "Repeating the same stage request is idempotent for an active lease.",
  );
  const conflictingManifest = outputManifest.map((item, index) =>
    index === 0 ? { ...item, sha256_hex: "9".repeat(64) } : item,
  );
  await assert.rejects(
    db`select public.media_stage_video_derivatives(
      ${recovered.job_id}::uuid,${recovered.worker_id}::text,${recovered.lease_token}::uuid,
      ${db.json(conflictingManifest)})`,
    /MEDIA_VIDEO_DERIVATIVE_STAGE_CONFLICT/,
    "A retry cannot overwrite or redefine a previously staged immutable derivative.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_derivatives where asset_id=${recovered.asset_id}`
    )[0].count,
    3,
    "Staged catalog references make every pending output discoverable for crash cleanup.",
  );
  assert.equal(
    (
      await db`select public.media_complete_video_job(
      ${recovered.job_id}::uuid,${recovered.worker_id}::text,${recovered.lease_token}::uuid,
      ${db.json(inspection)},${db.json(outputManifest)}) as complete`
    )[0].complete,
    true,
    "Current fenced worker can atomically register the exact derivative set and mark the draft ready.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_derivatives
      where asset_id=${recovered.asset_id}`
    )[0].count,
    3,
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_assets
      where id=${recovered.asset_id} and processing_status='ready'
        and publication_status='draft' and visibility='private'`
    )[0].count,
    1,
    "Processing readiness does not publish the original or any derivative.",
  );
  await assert.rejects(
    db`select public.media_complete_video_job(
      ${recovered.job_id}::uuid,${recovered.worker_id}::text,${recovered.lease_token}::uuid,
      ${db.json(inspection)},${db.json(outputManifest)})`,
    /MEDIA_VIDEO_JOB_LEASE_LOST/,
    "Completion is not repeatable after its lease has been consumed.",
  );

  const retryAsset = claimB.asset_id;
  const retryAssetDetails = (
    await db`select property_id,unit_id,sha256_hex,object_path from public.media_assets where id=${retryAsset}`
  )[0];
  const retryManifest = derivativeManifest(retryAsset, retryAssetDetails, 4);
  await db`select public.media_stage_video_derivatives(
    ${claimB.job_id}::uuid,${claimB.worker_id}::text,${claimB.lease_token}::uuid,
    ${db.json(retryManifest)})`;
  assert.equal(
    (
      await db`select public.media_fail_video_job(
      ${claimB.job_id}::uuid,${claimB.worker_id}::text,${claimB.lease_token}::uuid,
      'synthetic_transient',true,false) as status`
    )[0].status,
    "queued",
    "Transient failure schedules a bounded automatic retry.",
  );
  await db`update public.media_processing_jobs set available_at=clock_timestamp()-interval '1 second'
    where id=${claimB.job_id}`;
  const retryClaim = (await db`select public.media_claim_video_job('video-worker-d',300) as job`)[0]
    .job;
  assert.equal(retryClaim.job_id, claimB.job_id);
  assert.equal(retryClaim.attempt, 2);
  assert.equal(
    (
      await db`select public.media_fail_video_job(
      ${retryClaim.job_id}::uuid,${retryClaim.worker_id}::text,${retryClaim.lease_token}::uuid,
      'synthetic_terminal',false,false) as status`
    )[0].status,
    "failed",
  );
  const cleanupQueued = (
    await db`select status,attempts from public.media_video_cleanup_jobs where asset_id=${retryAsset}`
  )[0];
  assert.equal(
    cleanupQueued.status,
    "queued",
    "Terminal processing failure durably queues staged-object cleanup.",
  );
  assert.equal(cleanupQueued.attempts, 0);
  const cleanupA = (
    await db`select public.media_claim_video_cleanup_job('cleanup-worker-a',300) as job`
  )[0].job;
  assert.equal(cleanupA.asset_id, retryAsset);
  assert.equal(cleanupA.outputs.length, 3);
  assert.equal(
    cleanupA.outputs.some((output) => output.object_path === retryAssetDetails.object_path),
    false,
    "Cleanup only includes derivative rows and never includes the uploaded original.",
  );
  await db`update public.media_video_cleanup_jobs set lease_expires_at=clock_timestamp()-interval '1 second'
    where id=${cleanupA.cleanup_job_id}`;
  const cleanupB = (
    await db`select public.media_claim_video_cleanup_job('cleanup-worker-b',300) as job`
  )[0].job;
  assert.equal(cleanupB.cleanup_job_id, cleanupA.cleanup_job_id);
  assert.notEqual(
    cleanupB.lease_token,
    cleanupA.lease_token,
    "Cleanup reclaim fences a stale worker.",
  );
  await assert.rejects(
    db`select public.media_complete_video_cleanup_job(
      ${cleanupA.cleanup_job_id}::uuid,${cleanupA.worker_id}::text,${cleanupA.lease_token}::uuid,
      ${db.json(cleanupA.outputs.map((output) => output.object_path))})`,
    /MEDIA_VIDEO_CLEANUP_LEASE_LOST/,
    "A stale cleanup lease cannot remove derivative references.",
  );
  await assert.rejects(
    db`select public.media_complete_video_cleanup_job(
      ${cleanupB.cleanup_job_id}::uuid,${cleanupB.worker_id}::text,${cleanupB.lease_token}::uuid,
      ${db.json([retryAssetDetails.object_path])})`,
    /MEDIA_VIDEO_CLEANUP_MANIFEST_MISMATCH/,
    "Cleanup cannot target the original source object.",
  );
  assert.equal(
    (
      await db`select public.media_complete_video_cleanup_job(
      ${cleanupB.cleanup_job_id}::uuid,${cleanupB.worker_id}::text,${cleanupB.lease_token}::uuid,
      ${db.json(cleanupB.outputs.map((output) => output.object_path))}) as removed`
    )[0].removed,
    true,
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_derivatives where asset_id=${retryAsset}`
    )[0].count,
    0,
    "Accepted cleanup removes only the approved derivative catalog references.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_assets
    where id=${retryAsset} and visibility='private' and publication_status='draft' and processing_status='failed'`
    )[0].count,
    1,
    "Failed source remains private, draft and intact after derivative cleanup.",
  );
  await assert.rejects(
    db`select public.media_retry_video_job(${unauthorized}::uuid,${retryAsset}::uuid)`,
    /MEDIA_VIDEO_RETRY_FORBIDDEN/,
    "An unrelated identity cannot retry another property's failed processing.",
  );
  assert.equal(
    (
      await db`select public.media_retry_video_job(${manager}::uuid,${retryAsset}::uuid) as accepted`
    )[0].accepted,
    true,
    "A property-authorized administrator can request a safe manual retry.",
  );
  assert.equal(
    (await db`select attempts from public.media_processing_jobs where id=${claimB.job_id}`)[0]
      .attempts,
    2,
    "Manual retry preserves the bounded attempt counter.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_audit_events
      where asset_id in (${propertyAsset},${unitAsset})
        and action in ('processing_started','processing_completed','processing_failed','processing_retry_requested')`
    )[0].count >= 5,
    true,
    "Processing and retry decisions are auditable without recording media content.",
  );
  console.log(
    "PASS private video contracts: scoped intake, concurrent SKIP LOCKED claims, fencing and expiry recovery, bounded retry, atomic derivative registration, private draft readiness, and audited authorization",
  );
}
