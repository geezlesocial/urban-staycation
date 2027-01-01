import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

export async function runPrivateAttachmentsDatabaseCheck(db) {
  const proposal = readFileSync(
    new URL("../docs/managed-proposals/044_private_attachment_lifecycle.sql", import.meta.url),
    "utf8",
  );
  await db.unsafe(proposal);

  const [baseline] = await db`
    select
      exists(select 1 from public.private_attachment_schema_versions where version=1) as versioned,
      (select not public from storage.buckets where id='private-attachments') as private_bucket,
      (select enabled=false and scanner_required and cleanup_enabled=false
        from public.private_attachment_settings where singleton) as fail_closed,
      (select count(*)::int from public.private_attachment_policies
        where context_kind<>'conversation' and enabled) as non_conversation_contexts_enabled,
      (select count(*)::int from pg_catalog.pg_policies where schemaname='storage'
        and tablename='objects' and (coalesce(qual,'') ilike '%private-attachments%'
          or coalesce(with_check,'') ilike '%private-attachments%')) as bucket_policies,
      has_table_privilege('anon','public.private_attachments','select') as anon_catalog_read,
      has_table_privilege('authenticated','public.private_attachments','select') as auth_catalog_read,
      has_table_privilege('service_role','public.private_attachments','select') as service_catalog_read,
      has_table_privilege('authenticated','public.private_attachment_upload_cleanup_jobs','select') as auth_cleanup_read,
      has_table_privilege('service_role','public.private_attachment_upload_cleanup_jobs','select') as service_cleanup_read,
      has_function_privilege('authenticated',
        'public.private_attachment_storage_target(uuid)','execute') as auth_storage_target,
      has_function_privilege('service_role',
        'public.private_attachment_storage_target(uuid)','execute') as service_storage_target,
      has_function_privilege('authenticated',
        'public.claim_private_attachment_upload_cleanup(text,uuid,integer)','execute') as auth_cleanup_claim,
      has_function_privilege('service_role',
        'public.claim_private_attachment_upload_cleanup(text,uuid,integer)','execute') as service_cleanup_claim
  `;
  assert.equal(baseline.versioned, true);
  assert.equal(baseline.private_bucket, true);
  assert.equal(baseline.fail_closed, true);
  assert.equal(baseline.non_conversation_contexts_enabled, 0);
  assert.equal(baseline.bucket_policies, 0);
  assert.equal(baseline.anon_catalog_read, false);
  assert.equal(baseline.auth_catalog_read, false);
  assert.equal(baseline.service_catalog_read, false);
  assert.equal(baseline.auth_cleanup_read, false);
  assert.equal(baseline.service_cleanup_read, false);
  assert.equal(baseline.auth_storage_target, false);
  assert.equal(baseline.service_storage_target, true);
  assert.equal(baseline.auth_cleanup_claim, false);
  assert.equal(baseline.service_cleanup_claim, true);

  const guest = randomUUID();
  const outsider = randomUUID();
  const assignedSupport = randomUUID();
  const otherSupport = randomUUID();
  const conversation = randomUUID();
  await db.unsafe(
    `insert into auth.users(id,email,email_confirmed_at,is_anonymous)
     values ($1,'private-attachment-guest@example.invalid',now(),false),
       ($2,'private-attachment-outsider@example.invalid',now(),false),
       ($3,'private-attachment-assigned@example.invalid',now(),false),
       ($4,'private-attachment-other@example.invalid',now(),false)`,
    [guest, outsider, assignedSupport, otherSupport],
  );
  await db.unsafe(
    "insert into auth.mfa_factors(user_id,factor_type,status) values ($1,'totp','verified'),($2,'totp','verified')",
    [assignedSupport, otherSupport],
  );
  await db.unsafe(
    "insert into public.user_roles(user_id,role) values ($1,'support'),($2,'support')",
    [assignedSupport, otherSupport],
  );
  await db`
    insert into public.conversations(id,user_id,subject,assigned_to)
    values(${conversation},${guest},'Synthetic attachment test',${assignedSupport})
  `;

  const asUser = (userId, aal, action) =>
    db.begin(async (tx) => {
      await tx.unsafe("set local role authenticated");
      await tx.unsafe("select set_config('request.jwt.claim.sub',$1,true)", [userId]);
      await tx.unsafe("select set_config('request.jwt.claim.aal',$1,true)", [aal]);
      return action(tx);
    });
  const asService = (action) =>
    db.begin(async (tx) => {
      await tx.unsafe("set local role service_role");
      return action(tx);
    });
  const key = randomUUID();
  const begin = (userId, options = {}) =>
    asUser(
      userId,
      options.aal ?? "aal1",
      (tx) =>
        tx`select * from public.begin_private_attachment_upload(
        'conversation',${conversation},${options.key ?? key},${options.filename ?? "evidence.pdf"},
        ${options.size ?? 128},${options.mime ?? "application/pdf"},
        ${options.hash ?? "a".repeat(64)})`,
    );

  await assert.rejects(
    begin(guest),
    /PRIVATE_ATTACHMENTS_DISABLED/,
    "The database-side default must fail closed before a managed activation.",
  );
  await db`update public.private_attachment_settings set enabled=true where singleton`;
  const [created] = await begin(guest);
  const [replayed] = await begin(guest);
  assert.equal(
    replayed.attachment_id,
    created.attachment_id,
    "same idempotency key must reuse one record",
  );
  await assert.rejects(begin(guest, { filename: "other.pdf" }), /IDEMPOTENCY_KEY_REUSED/);
  await assert.rejects(
    begin(guest, { hash: "b".repeat(64) }),
    /IDEMPOTENCY_KEY_REUSED/,
    "an idempotency key must bind the sanitized byte digest even before Storage accepts bytes",
  );
  await assert.rejects(begin(outsider, { key: randomUUID() }), /PARENT_ACCESS_DENIED/);
  await assert.rejects(
    begin(guest, { key: randomUUID(), filename: "../unsafe.pdf", mime: "application/pdf" }),
    /INVALID_INPUT/,
  );
  await assert.rejects(
    begin(guest, { key: randomUUID(), filename: "unsafe.pdf", mime: "application/x-msdownload" }),
    /POLICY_REJECTED/,
  );
  await assert.rejects(
    begin(guest, { key: randomUUID(), size: 15 * 1024 * 1024 + 1 }),
    /POLICY_REJECTED/,
  );
  await assert.rejects(
    asUser(guest, "aal1", (tx) => tx`select * from public.private_attachments`),
    /permission denied/,
    "Direct PostgREST-style metadata reads must be denied.",
  );
  assert.equal(
    (
      await asUser(
        outsider,
        "aal1",
        (tx) =>
          tx`select public.authorize_private_attachment_download(${created.attachment_id}) as allowed`,
      )
    )[0].allowed,
    false,
    "An unrelated conversation participant must not authorize a download.",
  );

  const syntheticHash = "a".repeat(64);
  await db`
    insert into storage.objects(bucket_id,name) values('private-attachments',${`conversation/${conversation}/${created.attachment_id}`})
  `;
  await asService(
    (tx) =>
      tx`select public.finalize_private_attachment_upload(
      ${created.attachment_id},'application/pdf',128,${syntheticHash})`,
  );
  const quarantined = await asUser(
    guest,
    "aal1",
    (tx) =>
      tx`select * from public.authorize_private_attachment_download(${created.attachment_id}) as allowed`,
  );
  assert.equal(quarantined[0].allowed, false, "uninspected files must never be served");

  const [claim] = await asService(
    (tx) =>
      tx`select * from public.claim_private_attachment_inspection('synthetic-ci-worker',${randomUUID()},120)`,
  );
  assert(claim, "the durable inspection queue should lease a quarantined file");
  const staleFence = randomUUID();
  await assert.rejects(
    asService(
      (tx) =>
        tx`select public.finish_private_attachment_inspection(
        ${claim.job_id},'synthetic-ci-worker',${staleFence},'clean','synthetic-ci','1')`,
    ),
    /FENCE_OR_RESULT_INVALID/,
    "a stale inspection lease must not publish a file",
  );
  const [lease] = await db`
    select lease_token from public.private_attachment_inspection_jobs where id=${claim.job_id}
  `;
  await asService(
    (tx) =>
      tx`select public.finish_private_attachment_inspection(
      ${claim.job_id},'synthetic-ci-worker',${lease.lease_token},'clean','synthetic-ci-fixture','1')`,
  );
  assert.equal(
    (
      await asUser(
        guest,
        "aal1",
        (tx) =>
          tx`select public.authorize_private_attachment_download(${created.attachment_id}) as allowed`,
      )
    )[0].allowed,
    true,
  );
  assert.equal(
    (
      await asUser(
        outsider,
        "aal1",
        (tx) =>
          tx`select public.authorize_private_attachment_download(${created.attachment_id}) as allowed`,
      )
    )[0].allowed,
    false,
  );
  const [listed] = await asUser(
    guest,
    "aal1",
    (tx) => tx`select * from public.list_private_attachments('conversation',${conversation})`,
  );
  assert.equal(listed.id, created.attachment_id);
  assert.equal(listed.lifecycle_state, "available");
  assert.equal("object_key" in listed, false, "safe metadata projection must omit storage paths");

  const staffKey = randomUUID();
  const [staffUpload] = await asUser(
    assignedSupport,
    "aal2",
    (tx) =>
      tx`select * from public.begin_private_attachment_upload(
      'conversation',${conversation},${staffKey},'staff-note.png',128,'image/png',${"b".repeat(64)})`,
  );
  assert(staffUpload, "the freshly authenticated assigned support agent may upload in scope");
  await assert.rejects(
    asUser(
      otherSupport,
      "aal2",
      (tx) =>
        tx`select * from public.begin_private_attachment_upload(
        'conversation',${conversation},${randomUUID()},'other-note.png',128,'image/png',${"b".repeat(64)})`,
    ),
    /PARENT_ACCESS_DENIED/,
    "an unassigned support agent must not attach evidence to another agent's conversation",
  );
  await db`update public.conversations set assigned_to=null where id=${conversation}`;
  assert.equal(
    (
      await asUser(
        assignedSupport,
        "aal2",
        (tx) =>
          tx`select public.authorize_private_attachment_download(${created.attachment_id}) as allowed`,
      )
    )[0].allowed,
    false,
    "conversation reassignment revokes further attachment access",
  );

  const [unitTask] = await db`
    select t.id,u.property_id from public.unit_operational_tasks t
    join public.units u on u.id=t.unit_id limit 1
  `;
  if (unitTask) {
    await assert.rejects(
      asUser(
        guest,
        "aal1",
        (tx) =>
          tx`select * from public.begin_private_attachment_upload(
          'unit_task',${unitTask.id},${randomUUID()},'unsafe.pdf',64,'application/pdf',${"a".repeat(64)})`,
      ),
      /PARENT_ACCESS_DENIED/,
      "ordinary renters cannot attach internal work-order evidence",
    );
  }

  const [auditCount] = await db`
    select count(*)::int as count from public.private_attachment_events
    where attachment_id=${created.attachment_id}
      and event_type in ('upload_authorized','upload_quarantined','inspection_started','inspection_available')
  `;
  assert.equal(auditCount.count, 4);

  const cancelledKey = randomUUID();
  const [cancelled] = await begin(guest, { key: cancelledKey, filename: "cancelled.pdf" });
  const [cancelTarget] = await asService(
    (tx) => tx`select * from public.private_attachment_upload_target(${cancelled.attachment_id})`,
  );
  await db`insert into storage.objects(bucket_id,name)
    values('private-attachments',${cancelTarget.object_key})`;
  await asUser(
    guest,
    "aal1",
    (tx) =>
      tx`select public.cancel_private_attachment_upload(${cancelled.attachment_id},${cancelled.attachment_version})`,
  );
  await db`update public.private_attachment_settings set cleanup_enabled=true where singleton`;
  await db`update public.private_attachment_upload_cleanup_jobs set available_at=now()
    where attachment_id=${cancelled.attachment_id}`;
  const [cleanupClaim] = await asService(
    (tx) =>
      tx`select * from public.claim_private_attachment_upload_cleanup(
      'synthetic-cleanup-worker',${randomUUID()},120)`,
  );
  assert.equal(cleanupClaim.attachment_id, cancelled.attachment_id);
  assert.equal(cleanupClaim.bucket_id, "private-attachments");
  assert.equal(
    cleanupClaim.object_key,
    `conversation/${conversation}/${cancelled.attachment_id}`,
    "cleanup must return the generated parent and attachment path only",
  );
  await assert.rejects(
    asService(
      (tx) =>
        tx`select public.complete_private_attachment_upload_cleanup(
          ${cleanupClaim.job_id},'synthetic-cleanup-worker',${randomUUID()})`,
    ),
    /LEASE_LOST/,
    "stale cleanup worker tokens must not complete a job",
  );
  await assert.rejects(
    asService(
      (tx) =>
        tx`select public.complete_private_attachment_upload_cleanup(
          ${cleanupClaim.job_id},'synthetic-cleanup-worker',${cleanupClaim.lease_token})`,
    ),
    /POSTCONDITION_FAILED/,
    "the database must not complete cleanup while the Storage object remains",
  );
  await asService(
    (tx) =>
      tx`select public.fail_private_attachment_upload_cleanup(
      ${cleanupClaim.job_id},'synthetic-cleanup-worker',${cleanupClaim.lease_token},
      'synthetic_retry',true)`,
  );
  await db`update public.private_attachment_upload_cleanup_jobs set available_at=now()
    where id=${cleanupClaim.job_id}`;
  const [retryClaim] = await asService(
    (tx) =>
      tx`select * from public.claim_private_attachment_upload_cleanup(
      'synthetic-cleanup-worker',${randomUUID()},120)`,
  );
  assert.equal(retryClaim.job_id, cleanupClaim.job_id);
  assert.equal(retryClaim.attempt, 2, "cleanup retry count must be durable and bounded");
  await db`delete from storage.objects where bucket_id='private-attachments'
    and name=${retryClaim.object_key}`;
  await asService(
    (tx) =>
      tx`select public.complete_private_attachment_upload_cleanup(
      ${retryClaim.job_id},${retryClaim.worker_id},${retryClaim.lease_token})`,
  );
  const [cleanupResult] = await db`
    select j.status,a.lifecycle_state,a.safe_error_code,
      exists(select 1 from storage.objects o where o.bucket_id='private-attachments'
        and o.name=a.object_key) as object_remains
    from public.private_attachment_upload_cleanup_jobs j
    join public.private_attachments a on a.id=j.attachment_id where j.id=${retryClaim.job_id}
  `;
  assert.equal(cleanupResult.status, "complete");
  assert.equal(cleanupResult.lifecycle_state, "failed", "cleanup preserves a record tombstone");
  assert.equal(cleanupResult.object_remains, false);

  const [referencedExpired] = await begin(guest, {
    key: randomUUID(),
    filename: "referenced-expired.pdf",
  });
  await db`update public.private_attachments set upload_expires_at=now()-interval '2 hours'
    where id=${referencedExpired.attachment_id}`;
  await asUser(
    guest,
    "aal1",
    (tx) =>
      tx`insert into public.messages(conversation_id,sender_id,sender_role,body,client_id)
      values(${conversation},${guest},'guest',${`attachment:${referencedExpired.attachment_id}`},${randomUUID()})`,
  );
  const [unsafeCleanupClaim] = await asService(
    (tx) =>
      tx`select * from public.claim_private_attachment_upload_cleanup(
      'synthetic-cleanup-worker',${randomUUID()},120)`,
  );
  assert.equal(
    unsafeCleanupClaim,
    undefined,
    "message-referenced objects must never enter cleanup",
  );
  const [stillUploading] = await db`
    select lifecycle_state from public.private_attachments where id=${referencedExpired.attachment_id}
  `;
  assert.equal(stillUploading.lifecycle_state, "uploading");
  console.log(
    "PASS private attachment proposal: disabled-by-default upload/cleanup, parent-scoped RPC access, MIME/size and quota checks, idempotency, no browser table/Storage path access, quarantine, durable fenced inspection, stale-worker denial, safe listing/revocation, bounded retry, post-delete verification, tombstone retention, and reference-safe cleanup",
  );
}
