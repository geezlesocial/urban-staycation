import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const hex = (byte, bytes) => byte.repeat(bytes * 2);

async function exerciseRemoteMediaImportDatabaseCheck(db, { property, unit }) {
  const firstDigest = randomUUID().replaceAll("-", "").repeat(2);
  await db.unsafe(`CREATE TABLE IF NOT EXISTS storage.buckets(
      id text PRIMARY KEY,name text NOT NULL,public boolean NOT NULL DEFAULT false,
      file_size_limit bigint,allowed_mime_types text[]
    );`);
  await db`insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
    ('cms-media','CMS media',false,5242880,array['image/jpeg','image/png','image/webp']),
    ('property-images','Property images',false,26214400,
      array['image/jpeg','image/png','image/webp','video/mp4','video/quicktime','video/webm'])
    on conflict(id) do update set public=excluded.public,file_size_limit=excluded.file_size_limit,
      allowed_mime_types=excluded.allowed_mime_types`;

  const manager = randomUUID();
  const stranger = randomUUID();
  const owner = randomUUID();
  await db`insert into auth.users(id,email,email_confirmed_at,is_anonymous) values
    (${manager},${`${manager}@example.invalid`},clock_timestamp(),false),
    (${stranger},${`${stranger}@example.invalid`},clock_timestamp(),false),
    (${owner},${`${owner}@example.invalid`},clock_timestamp(),false)`;
  await db`insert into auth.mfa_factors(user_id,status,factor_type) values
    (${manager},'verified','totp'),(${stranger},'verified','totp'),(${owner},'verified','totp')`;
  await db`insert into public.user_roles(user_id,role,property_id) values
    (${manager},'staff',${property}),(${owner},'owner',null)`;

  const makeJob = async (
    {
      id = randomUUID(),
      actor = manager,
      targetKind = "property",
      propertyId = property,
      unitId = null,
      cmsKey = null,
      bucket = "property-images",
      idempotencyKey = randomUUID(),
      fingerprint = "a".repeat(64),
      permissionConfirmed = true,
      title = "Synthetic remote media",
    } = {},
    sql = db,
  ) => {
    const rows = await sql`select public.media_remote_import_create(
      ${id}::uuid,${actor}::uuid,${targetKind}::text,${propertyId}::uuid,${unitId}::uuid,
      ${cmsKey}::text,${bucket}::text,'assets.example.test'::text,
      ${hex("a", 48)}::text,${hex("b", 12)}::text,${hex("c", 16)}::text,
      'qa-key'::text,${fingerprint}::text,${idempotencyKey}::uuid,${permissionConfirmed}::boolean,
        ${title}::text,'Synthetic preview'::text,'Disposable fixture'::text,
      'property'::text,array['synthetic']::text[]
    ) as id`;
    return { id: rows[0].id, idempotencyKey, fingerprint };
  };
  const callService = async (query) =>
    db.begin(async (tx) => {
      await tx`set local role service_role`;
      await tx`select set_config('request.jwt.claim.role','service_role',true)`;
      try {
        return await query(tx);
      } finally {
        // SET LOCAL survives a released nested savepoint. Restore the caller's
        // role and claims before the next assertion runs in the outer rollback.
        await tx`reset role`;
        await tx`select set_config('request.jwt.claim.role','',true)`;
      }
    });
  const expectRejected = (operation, expected, message) =>
    assert.rejects(db.savepoint(operation), expected, message);

  const first = await makeJob();
  assert.equal((await makeJob({ idempotencyKey: first.idempotencyKey })).id, first.id);
  await expectRejected(
    (tx) => makeJob({ idempotencyKey: first.idempotencyKey, fingerprint: "b".repeat(64) }, tx),
    /REMOTE_MEDIA_IMPORT_IDEMPOTENCY_CONFLICT/,
  );
  await expectRejected(
    (tx) => makeJob({ idempotencyKey: first.idempotencyKey, title: "Changed title" }, tx),
    /REMOTE_MEDIA_IMPORT_IDEMPOTENCY_CONFLICT/,
    "Reusing an idempotency key with changed metadata must be rejected.",
  );
  await expectRejected(
    (tx) => makeJob({ actor: stranger }, tx),
    /REMOTE_MEDIA_IMPORT_REQUEST_INVALID/,
    "A confirmed ordinary user without an authorized staff membership cannot queue an import.",
  );
  await expectRejected(
    (tx) => makeJob({ actor: manager, permissionConfirmed: false }, tx),
    /REMOTE_MEDIA_IMPORT_REQUEST_INVALID/,
    "The operator permission attestation is required.",
  );
  await expectRejected(
    (tx) => makeJob({ targetKind: "unit", unitId: randomUUID() }, tx),
    /REMOTE_MEDIA_IMPORT_REQUEST_INVALID/,
    "A unit from another property cannot be imported into this scope.",
  );

  const claimed = await callService(
    (tx) => tx`select * from public.media_remote_import_claim('remote-media-qa-0001')`,
  );
  assert.equal(claimed.length, 1);
  assert.equal(claimed[0].job_id, first.id);
  assert.equal(claimed[0].attempt, 1);
  assert.equal(claimed[0].source_host, "assets.example.test");
  assert.equal(claimed[0].source_ciphertext_hex, hex("a", 48));
  assert.equal(
    (await db`select status from public.media_remote_import_jobs where id=${first.id}`)[0].status,
    "downloading",
  );
  const objectPath = `${property}/${first.id}.png`;
  const staged = await callService(
    (tx) =>
      tx`select public.media_remote_import_set_stage(${first.id}::uuid,${claimed[0].lease_token}::uuid,
      'validating'::text,${objectPath}::text) as accepted`,
  );
  assert.equal(staged[0].accepted, true);
  await db`insert into storage.objects(bucket_id,name) values('property-images',${objectPath})`;
  const asset = await callService(
    (tx) =>
      tx`select * from public.media_remote_import_register_asset(
      ${first.id}::uuid,${claimed[0].lease_token}::uuid,${objectPath}::text,'image/png'::text,
      128::bigint,${firstDigest}::text,2::integer,2::integer
    )`,
  );
  assert.equal(asset.length, 1);
  assert.equal(asset[0].status, "ready_for_review");
  assert.equal(asset[0].duplicate, false);
  assert.equal(
    (
      await db`select processing_status,publication_status,visibility,property_id,unit_id
        from public.media_assets where id=${asset[0].asset_id}`
    )[0].processing_status,
    "ready",
  );
  const privacy = (
    await db`select publication_status,visibility,property_id,unit_id
      from public.media_assets where id=${asset[0].asset_id}`
  )[0];
  assert.equal(privacy.publication_status, "draft");
  assert.equal(privacy.visibility, "private");
  assert.equal(privacy.property_id, property);
  assert.equal(privacy.unit_id, null);

  const duplicate = await makeJob({ fingerprint: "e".repeat(64) });
  const duplicateClaim = await callService(
    (tx) => tx`select * from public.media_remote_import_claim('remote-media-qa-0002')`,
  );
  assert.equal(duplicateClaim[0].job_id, duplicate.id);
  const duplicatePath = `${property}/${duplicate.id}.png`;
  await callService(
    (tx) =>
      tx`select public.media_remote_import_set_stage(${duplicate.id}::uuid,${duplicateClaim[0].lease_token}::uuid,
      'validating'::text,${duplicatePath}::text)`,
  );
  await db`insert into storage.objects(bucket_id,name) values('property-images',${duplicatePath})`;
  const duplicateAsset = await callService(
    (tx) =>
      tx`select * from public.media_remote_import_register_asset(
      ${duplicate.id}::uuid,${duplicateClaim[0].lease_token}::uuid,${duplicatePath}::text,'image/png'::text,
      128::bigint,${firstDigest}::text,2::integer,2::integer
    )`,
  );
  assert.equal(duplicateAsset[0].asset_id, asset[0].asset_id);
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_assets where sha256_hex=${firstDigest}`
    )[0].count,
    1,
  );

  const video = await makeJob({ fingerprint: "f".repeat(64) });
  const videoClaim = await callService(
    (tx) => tx`select * from public.media_remote_import_claim('remote-media-qa-0003')`,
  );
  const videoPath = `${property}/${video.id}.mp4`;
  await callService(
    (tx) =>
      tx`select public.media_remote_import_set_stage(${video.id}::uuid,${videoClaim[0].lease_token}::uuid,
      'validating'::text,${videoPath}::text)`,
  );
  await db`insert into storage.objects(bucket_id,name) values('property-images',${videoPath})`;
  const videoAsset = await callService(
    (tx) =>
      tx`select * from public.media_remote_import_register_asset(
      ${video.id}::uuid,${videoClaim[0].lease_token}::uuid,${videoPath}::text,'video/mp4'::text,
      4096::bigint,${"1".repeat(64)}::text,null::integer,null::integer
    )`,
  );
  assert.equal(videoAsset[0].status, "processing");
  assert.equal(
    (
      await db`select status from public.media_processing_jobs
      where asset_id=${videoAsset[0].asset_id} and job_type='inspect'`
    )[0].status,
    "queued",
  );
  await db`update public.media_processing_jobs set status='complete'
    where asset_id=${videoAsset[0].asset_id} and job_type='inspect'`;
  await callService((tx) => tx`select public.media_remote_import_reconcile(10)`);
  assert.equal(
    (await db`select status from public.media_remote_import_jobs where id=${video.id}`)[0].status,
    "ready_for_review",
  );

  const cms = await makeJob({
    actor: owner,
    targetKind: "cms",
    propertyId: null,
    cmsKey: "media-library",
    bucket: "cms-media",
    fingerprint: "9".repeat(64),
  });
  const cmsClaim = await callService(
    (tx) => tx`select * from public.media_remote_import_claim('remote-media-qa-0004')`,
  );
  const cmsPath = `${owner}/${cms.id}.webp`;
  await callService(
    (tx) =>
      tx`select public.media_remote_import_set_stage(${cms.id}::uuid,${cmsClaim[0].lease_token}::uuid,
      'validating'::text,${cmsPath}::text)`,
  );
  await db`insert into storage.objects(bucket_id,name) values('cms-media',${cmsPath})`;
  const cmsAsset = await callService(
    (tx) =>
      tx`select * from public.media_remote_import_register_asset(
      ${cms.id}::uuid,${cmsClaim[0].lease_token}::uuid,${cmsPath}::text,'image/webp'::text,
      256::bigint,${"2".repeat(64)}::text,2::integer,2::integer
    )`,
  );
  assert.equal(cmsAsset[0].status, "ready_for_review");
  assert.equal(
    (await db`select bucket from public.media_assets where id=${cmsAsset[0].asset_id}`)[0].bucket,
    "cms-media",
  );

  const cancelled = await makeJob({ fingerprint: "8".repeat(64) });
  const cancelledStatus =
    await db`select public.media_remote_import_cancel(${cancelled.id}::uuid,${manager}::uuid) as status`;
  assert.equal(cancelledStatus[0].status, "cancelled");
  assert.equal(
    (
      await db`select source_ciphertext from public.media_remote_import_jobs where id=${cancelled.id}`
    )[0].source_ciphertext,
    null,
    "Terminal cancellation clears encrypted source material.",
  );
  await expectRejected(
    (tx) => tx`select public.media_remote_import_cancel(${first.id}::uuid,${stranger}::uuid)`,
    /REMOTE_MEDIA_IMPORT_FORBIDDEN/,
  );

  const retry = await makeJob({ fingerprint: "7".repeat(64) });
  const retryClaim = await callService(
    (tx) => tx`select * from public.media_remote_import_claim('remote-media-qa-0005')`,
  );
  const scheduled = await callService(
    (tx) =>
      tx`select public.media_remote_import_finish(${retry.id}::uuid,${retryClaim[0].lease_token}::uuid,
      'failed'::text,true,'synthetic_network_timeout'::text) as status`,
  );
  assert.equal(scheduled[0].status, "queued");
  assert.notEqual(
    (
      await db`select source_ciphertext from public.media_remote_import_jobs where id=${retry.id}`
    )[0].source_ciphertext,
    null,
    "Retryable failures preserve only the encrypted source for bounded retry.",
  );
  await db`update public.media_remote_import_jobs set available_at=clock_timestamp() where id=${retry.id}`;
  const retryClaim2 = await callService(
    (tx) => tx`select * from public.media_remote_import_claim('remote-media-qa-0006')`,
  );
  assert.equal(retryClaim2[0].job_id, retry.id);
  assert.equal(retryClaim2[0].attempt, 2);
  await assert.rejects(
    callService(
      (
        tx,
      ) => tx`select public.media_remote_import_finish(${retry.id}::uuid,${retryClaim[0].lease_token}::uuid,
      'failed'::text,true,'stale_worker'::text)`,
    ),
    /REMOTE_MEDIA_IMPORT_LEASE_LOST/,
    "A reclaimed job fences the previous worker token.",
  );
  const failed = await callService(
    (tx) =>
      tx`select public.media_remote_import_finish(${retry.id}::uuid,${retryClaim2[0].lease_token}::uuid,
      'failed'::text,false,'synthetic_operator_retry'::text) as status`,
  );
  assert.equal(failed[0].status, "failed");
  const retried = await callService(
    (tx) =>
      tx`select public.media_remote_import_retry(${retry.id}::uuid,${manager}::uuid) as accepted`,
  );
  assert.equal(retried[0].accepted, true);
  const cancelledRetry =
    await db`select public.media_remote_import_cancel(${retry.id}::uuid,${manager}::uuid) as status`;
  assert.equal(cancelledRetry[0].status, "cancelled");

  const orphan = await makeJob({ fingerprint: "c".repeat(64) });
  const orphanClaim = await callService(
    (tx) => tx`select * from public.media_remote_import_claim('remote-media-qa-orphan')`,
  );
  const orphanPath = `${property}/${orphan.id}.png`;
  await callService(
    (tx) => tx`select public.media_remote_import_set_stage(
    ${orphan.id}::uuid,${orphanClaim[0].lease_token}::uuid,'validating'::text,${orphanPath}::text)`,
  );
  await db`insert into storage.objects(bucket_id,name) values('property-images',${orphanPath})`;
  await callService(
    (tx) => tx`select public.media_remote_import_finish(
    ${orphan.id}::uuid,${orphanClaim[0].lease_token}::uuid,'rejected'::text,false,'synthetic_rejection'::text)`,
  );
  const cleanupCandidates = await callService(
    (tx) =>
      tx`select * from public.media_remote_import_cleanup_candidates(10) where job_id=${orphan.id}`,
  );
  assert.deepEqual(
    cleanupCandidates.map(
      ({ job_id, actor_user_id, target_kind, property_id, unit_id, bucket, object_path }) => ({
        job_id,
        actor_user_id,
        target_kind,
        property_id,
        unit_id,
        bucket,
        object_path,
      }),
    ),
    [
      {
        job_id: orphan.id,
        actor_user_id: manager,
        target_kind: "property",
        property_id: property,
        unit_id: null,
        bucket: "property-images",
        object_path: orphanPath,
      },
    ],
  );
  assert.equal(
    (
      await callService(
        (tx) => tx`select public.media_remote_import_clear_staged_object(
      ${orphan.id}::uuid,${orphanPath}::text,null::uuid) as cleared`,
      )
    )[0].cleared,
    true,
  );
  assert.equal(
    (
      await db`select staged_object_path from public.media_remote_import_jobs where id=${orphan.id}`
    )[0].staged_object_path,
    null,
  );

  const exhausted = await makeJob({ fingerprint: "6".repeat(64) });
  const exhaustedClaim = await callService(
    (tx) => tx`select * from public.media_remote_import_claim('remote-media-qa-0007')`,
  );
  await db`update public.media_remote_import_jobs set attempts=5,lease_expires_at=clock_timestamp()-interval '1 second'
    where id=${exhausted.id}`;
  const afterExhaustion = await callService(
    (tx) => tx`select * from public.media_remote_import_claim('remote-media-qa-0008')`,
  );
  assert.equal(afterExhaustion.length, 0);
  assert.equal(
    (await db`select status from public.media_remote_import_jobs where id=${exhausted.id}`)[0]
      .status,
    "failed",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_remote_import_events
      where job_id=${exhausted.id} and event_type='failed' and safe_error_code='lease_expired_max_attempts'`
    )[0].count,
    1,
  );
  assert.equal(
    (
      await db`select public.media_remote_import_retry(${exhausted.id}::uuid,${manager}::uuid) as accepted`
    )[0].accepted,
    false,
    "The fifth attempt is terminal and cannot be manually reset.",
  );
  assert(exhaustedClaim[0].lease_token);

  const concurrencyJobs = await Promise.all([
    makeJob({ fingerprint: "5".repeat(64) }),
    makeJob({ fingerprint: "4".repeat(64) }),
    makeJob({ fingerprint: "3".repeat(64) }),
  ]);
  const admitted = [];
  for (let index = 0; index < 3; index += 1) {
    const claimedRows = await callService(
      (tx) =>
        tx`select * from public.media_remote_import_claim(${`remote-media-qa-${String(index + 9).padStart(4, "0")}`})`,
    );
    if (claimedRows[0]) admitted.push(claimedRows[0]);
  }
  assert.equal(
    admitted.length,
    2,
    "The database admits at most two active import leases across workers.",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_remote_import_jobs
      where status in ('downloading','validating') and lease_expires_at>clock_timestamp()`
    )[0].count,
    2,
  );
  for (const active of admitted) {
    await callService(
      (tx) => tx`select public.media_remote_import_finish(
      ${active.job_id}::uuid,${active.lease_token}::uuid,'rejected'::text,false,'synthetic_finished'::text)`,
    );
  }
  const unclaimedJobId = concurrencyJobs.find(
    (job) => !admitted.some((claim) => claim.job_id === job.id),
  )?.id;
  assert(unclaimedJobId);
  assert.equal(
    (
      await db`select public.media_remote_import_cancel(${unclaimedJobId}::uuid,${manager}::uuid) as status`
    )[0].status,
    "cancelled",
  );
  assert.equal(
    (
      await db`select has_table_privilege('authenticated','public.media_remote_import_jobs','select') as allowed`
    )[0].allowed,
    false,
  );
  const queueAcl = await db`select c.relname,c.relrowsecurity,c.relforcerowsecurity,
      has_table_privilege('anon',c.oid,'select') as anon_select,
      has_table_privilege('authenticated',c.oid,'select') as authenticated_select,
      has_table_privilege('service_role',c.oid,'select') as service_select
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname in ('media_remote_import_jobs','media_remote_import_events')
    order by c.relname`;
  assert.deepEqual(
    [...queueAcl],
    [
      {
        relname: "media_remote_import_events",
        relrowsecurity: true,
        relforcerowsecurity: true,
        anon_select: false,
        authenticated_select: false,
        service_select: true,
      },
      {
        relname: "media_remote_import_jobs",
        relrowsecurity: true,
        relforcerowsecurity: true,
        anon_select: false,
        authenticated_select: false,
        service_select: true,
      },
    ],
  );
  const rpcAcl = await db`select p.proname,
      has_function_privilege('anon',p.oid,'execute') as anon_execute,
      has_function_privilege('authenticated',p.oid,'execute') as authenticated_execute,
      has_function_privilege('service_role',p.oid,'execute') as service_execute
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname=any(array[
      'media_remote_import_create','media_remote_import_claim','media_remote_import_set_stage',
      'media_remote_import_cancel','media_remote_import_retry','media_remote_import_finish',
      'media_remote_import_register_asset','media_remote_import_clear_staged_object',
      'media_remote_import_cleanup_candidates','media_remote_import_reconcile','media_remote_import_list'
    ]) order by p.proname`;
  assert.equal(rpcAcl.length, 11);
  assert(
    rpcAcl.every((row) => !row.anon_execute && !row.authenticated_execute && row.service_execute),
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.media_remote_import_events
      where job_id=${first.id} and event_type in ('queued','claimed','stage_changed','ready_for_review')`
    )[0].count,
    4,
  );
  console.log(
    "PASS remote media import: target isolation, MFA-backed staff membership, idempotency and payload conflicts, permission attestation, service-only queue, lease fencing and expiry, bounded retry, safe private asset registration, content deduplication, durable video inspection handoff, CMS ownership, cancellation, terminal orphan cleanup and audit history",
  );
}

export async function runRemoteMediaImportDatabaseCheck(db, context) {
  const rollbackMarker = Symbol("remote-media-import-fixture-rollback");
  try {
    await db.begin(async (sql) => {
      await exerciseRemoteMediaImportDatabaseCheck(sql, context);
      throw rollbackMarker;
    });
  } catch (error) {
    if (error !== rollbackMarker) throw error;
  }
}
