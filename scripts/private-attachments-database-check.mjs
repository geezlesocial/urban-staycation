import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

export async function runPrivateAttachmentsDatabaseCheck(db) {
  const proposal = readFileSync(
    new URL("../docs/managed-proposals/044_private_attachment_lifecycle.sql", import.meta.url),
    "utf8",
  );
  const inspectionProposal = readFileSync(
    new URL(
      "../docs/managed-proposals/045_clamav_inspection_and_operational_attachments.sql",
      import.meta.url,
    ),
    "utf8",
  );
  await db.unsafe(proposal);
  await db.unsafe(inspectionProposal);

  const [baseline] = await db`
    select
      exists(select 1 from public.private_attachment_schema_versions where version=2
        and contract='045_clamav_inspection_operational_attachments') as versioned,
      (select not public from storage.buckets where id='private-attachments') as private_bucket,
      (select enabled=false and scanner_required and cleanup_enabled=false
        and operational_contexts_enabled=false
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
        'public.claim_private_attachment_upload_cleanup(text,uuid,integer)','execute') as service_cleanup_claim,
      has_function_privilege('service_role',
        'public.finish_private_attachment_inspection(uuid,text,uuid,text,text,text)','execute') as legacy_finish_execute,
      has_function_privilege('service_role',
        'public.finish_private_attachment_inspection(uuid,text,uuid,text,text,text,text,text,timestamp with time zone)','execute') as bound_finish_execute,
      has_function_privilege('service_role',
        'public.private_attachment_actor_allowed(text,uuid,uuid,boolean)','execute') as service_actor_helper_execute,
      has_function_privilege('authenticated',
        'public.private_attachment_actor_allowed(text,uuid,uuid,boolean)','execute') as auth_actor_helper_execute,
      has_function_privilege('anon',
        'public.private_attachment_actor_allowed(text,uuid,uuid,boolean)','execute') as anon_actor_helper_execute,
      has_function_privilege('service_role',
        'public.private_attachment_record_allowed(uuid,uuid,boolean)','execute') as service_record_helper_execute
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
  assert.equal(baseline.legacy_finish_execute, false);
  assert.equal(baseline.bound_finish_execute, true);
  assert.equal(baseline.service_actor_helper_execute, false);
  assert.equal(baseline.auth_actor_helper_execute, false);
  assert.equal(baseline.anon_actor_helper_execute, false);
  assert.equal(baseline.service_record_helper_execute, false);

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
        ${claim.job_id},'synthetic-ci-worker',${staleFence},'clean','clamav','1.5.5',
        ${syntheticHash},'main-1.daily-1.bytecode-1',now())`,
    ),
    /INSPECTION_EVIDENCE_INVALID/,
    "a stale inspection lease must not publish a file",
  );
  const [lease] = await db`
    select lease_token from public.private_attachment_inspection_jobs where id=${claim.job_id}
  `;
  await assert.rejects(
    asService(
      (tx) =>
        tx`select public.finish_private_attachment_inspection(
        ${claim.job_id},'synthetic-ci-worker',${lease.lease_token},'clean','clamav','1.5.5',
        ${"b".repeat(64)},'main-1.daily-1.bytecode-1',now())`,
    ),
    /INSPECTED_IDENTITY_MISMATCH/,
    "a digest that differs from the quarantined Storage identity must not be released",
  );
  await assert.rejects(
    asService(
      (tx) =>
        tx`select public.finish_private_attachment_inspection(
        ${claim.job_id},'synthetic-ci-worker',${lease.lease_token},'clean','clamav','1.5.4',
        ${syntheticHash},'main-1.daily-1.bytecode-1',now())`,
    ),
    /INSPECTION_EVIDENCE_INVALID/,
    "an unapproved scanner version must not release an attachment",
  );
  await asService(
    (tx) =>
      tx`select public.finish_private_attachment_inspection(
      ${claim.job_id},'synthetic-ci-worker',${lease.lease_token},'clean','clamav','1.5.5',
      ${syntheticHash},'main-1.daily-1.bytecode-1',now())`,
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

  await db`update public.private_attachment_settings set operational_contexts_enabled=true where singleton`;
  await db`update public.private_attachment_policies set enabled=true
    where context_kind in ('unit_task','guest_service_request')`;
  const [unitTask] = await db`
    select t.id,t.status,t.assigned_user_id,u.property_id
    from public.unit_operational_tasks t join public.units u on u.id=t.unit_id
    where t.status not in ('completed','cancelled') order by t.created_at desc limit 1
  `;
  const [serviceRequest] = await db`
    select q.id,q.requester_id,q.booking_id,q.unit_id,q.status,u.property_id
    from public.unit_service_requests q join public.units u on u.id=q.unit_id
    order by q.created_at desc limit 1
  `;
  assert(unitTask, "operational foundation must provide a nonterminal synthetic unit task");
  assert(serviceRequest, "operational foundation must provide a synthetic guest request");
  const [unitManager] = await db`
    select r.user_id from public.user_roles r
    join auth.mfa_factors f on f.user_id=r.user_id and f.factor_type='totp' and f.status='verified'
    where r.role='admin' and r.property_id=${unitTask.property_id} limit 1
  `;
  const [otherPropertyManager] = await db`
    select r.user_id from public.user_roles r
    join auth.mfa_factors f on f.user_id=r.user_id and f.factor_type='totp' and f.status='verified'
    where r.role='admin' and r.property_id is not null and r.property_id<>${serviceRequest.property_id} limit 1
  `;
  const [otherTaskManager] = await db`
    select r.user_id from public.user_roles r
    join auth.mfa_factors f on f.user_id=r.user_id and f.factor_type='totp' and f.status='verified'
    where r.role='admin' and r.property_id is not null and r.property_id<>${unitTask.property_id} limit 1
  `;
  const [unassignedPropertyStaff] = await db`
    select r.user_id from public.user_roles r
    join auth.mfa_factors f on f.user_id=r.user_id and f.factor_type='totp' and f.status='verified'
    where r.property_id=${unitTask.property_id} and r.role in ('staff','housekeeping')
      and r.user_id is distinct from ${unitTask.assigned_user_id} limit 1
  `;
  assert(unitManager, "a property-scoped MFA administrator fixture is required");
  assert(otherPropertyManager, "a different-property administrator fixture is required");
  assert(otherTaskManager, "a different-property task administrator fixture is required");
  const permittedTaskActor = unitTask.assigned_user_id ?? unitManager.user_id;
  const taskAttachmentKey = randomUUID();
  const [taskUpload] = await asUser(
    permittedTaskActor,
    "aal2",
    (tx) =>
      tx`select * from public.begin_private_attachment_upload(
      'unit_task',${unitTask.id},${taskAttachmentKey},'inspection.png',128,'image/png',${"c".repeat(64)})`,
  );
  assert(taskUpload, "assigned AAL2 staff or a scoped AAL2 administrator can attach unit evidence");
  await assert.rejects(
    asUser(
      permittedTaskActor,
      "aal1",
      (tx) =>
        tx`select * from public.begin_private_attachment_upload(
        'unit_task',${unitTask.id},${randomUUID()},'inspection.png',128,'image/png',${"d".repeat(64)})`,
    ),
    /PARENT_ACCESS_DENIED/,
    "unit work-order evidence requires fresh AAL2",
  );
  if (unassignedPropertyStaff) {
    await assert.rejects(
      asUser(
        unassignedPropertyStaff.user_id,
        "aal2",
        (tx) =>
          tx`select * from public.begin_private_attachment_upload(
          'unit_task',${unitTask.id},${randomUUID()},'inspection.png',128,'image/png',${"e".repeat(64)})`,
      ),
      /PARENT_ACCESS_DENIED/,
      "unassigned property staff cannot access task evidence",
    );
  }
  await assert.rejects(
    asUser(
      otherTaskManager.user_id,
      "aal2",
      (tx) =>
        tx`select * from public.begin_private_attachment_upload(
        'unit_task',${unitTask.id},${randomUUID()},'inspection.png',128,'image/png',${"f".repeat(64)})`,
    ),
    /PARENT_ACCESS_DENIED/,
    "another property's administrator cannot access unit evidence",
  );
  await assert.rejects(
    asUser(
      guest,
      "aal1",
      (tx) =>
        tx`select * from public.begin_private_attachment_upload(
        'unit_task',${unitTask.id},${randomUUID()},'inspection.png',128,'image/png',${"1".repeat(64)})`,
    ),
    /PARENT_ACCESS_DENIED/,
    "renters cannot attach internal work-order evidence",
  );

  const [openRequest] = await asUser(
    serviceRequest.requester_id,
    "aal1",
    (tx) =>
      tx`select public.submit_my_unit_service_request(
      ${serviceRequest.booking_id},${serviceRequest.unit_id},'other','Synthetic attachment evidence request.',
      ${randomUUID()}) as id`,
  );
  const [requestManager] = await db`
    select r.user_id from public.user_roles r
    join auth.mfa_factors f on f.user_id=r.user_id and f.factor_type='totp' and f.status='verified'
    where r.role='admin' and r.property_id=${serviceRequest.property_id} limit 1
  `;
  assert(requestManager, "guest request property requires an MFA administrator fixture");
  const requestUploadKey = randomUUID();
  const [requestUpload] = await asUser(
    serviceRequest.requester_id,
    "aal1",
    (tx) =>
      tx`select * from public.begin_private_attachment_upload(
      'guest_service_request',${openRequest.id},${requestUploadKey},'guest-evidence.png',128,
      'image/png',${"2".repeat(64)})`,
  );
  assert(requestUpload, "the guest can attach evidence to their own open service request");
  assert.equal(
    (
      await asUser(
        serviceRequest.requester_id,
        "aal1",
        (tx) =>
          tx`select count(*)::int as count from public.list_private_attachments(
          'guest_service_request',${openRequest.id})`,
      )
    )[0].count,
    1,
  );
  await assert.rejects(
    asUser(
      outsider,
      "aal1",
      (tx) =>
        tx`select * from public.begin_private_attachment_upload(
        'guest_service_request',${openRequest.id},${randomUUID()},'guest-evidence.png',128,
        'image/png',${"3".repeat(64)})`,
    ),
    /PARENT_ACCESS_DENIED/,
    "another renter cannot attach to a guest request",
  );
  await assert.rejects(
    asUser(
      requestManager.user_id,
      "aal1",
      (tx) =>
        tx`select * from public.begin_private_attachment_upload(
        'guest_service_request',${openRequest.id},${randomUUID()},'staff-evidence.png',128,
        'image/png',${"4".repeat(64)})`,
    ),
    /PARENT_ACCESS_DENIED/,
    "a staff identity without fresh AAL2 cannot access guest-request evidence",
  );
  await assert.rejects(
    asUser(
      otherPropertyManager.user_id,
      "aal2",
      (tx) =>
        tx`select * from public.begin_private_attachment_upload(
        'guest_service_request',${openRequest.id},${randomUUID()},'staff-evidence.png',128,
        'image/png',${"5".repeat(64)})`,
    ),
    /PARENT_ACCESS_DENIED/,
    "another property's administrator cannot access guest-request evidence",
  );
  const [adminRequestEvidence] = await asUser(
    requestManager.user_id,
    "aal2",
    (tx) =>
      tx`select * from public.begin_private_attachment_upload(
      'guest_service_request',${openRequest.id},${randomUUID()},'staff-evidence.png',128,
      'image/png',${"6".repeat(64)})`,
  );
  assert(
    adminRequestEvidence,
    "an in-scope AAL2 property administrator can attach request evidence",
  );
  assert.equal(
    (
      await asUser(
        serviceRequest.requester_id,
        "aal1",
        (tx) =>
          tx`select count(*)::int as count from public.list_private_attachments(
          'guest_service_request',${openRequest.id})`,
      )
    )[0].count,
    1,
    "requesters must not see staff-uploaded operational evidence by default",
  );
  assert.equal(
    (
      await asUser(
        requestManager.user_id,
        "aal2",
        (tx) =>
          tx`select count(*)::int as count from public.list_private_attachments(
          'guest_service_request',${openRequest.id})`,
      )
    )[0].count,
    2,
    "an in-scope AAL2 administrator can review renter and staff evidence",
  );
  const [renterCannotReadStaffEvidence] = await asUser(
    serviceRequest.requester_id,
    "aal1",
    (tx) =>
      tx`select public.authorize_private_attachment_download(${adminRequestEvidence.attachment_id}) as allowed`,
  );
  assert.equal(
    renterCannotReadStaffEvidence.allowed,
    false,
    "requesters cannot download evidence uploaded by staff",
  );
  const [managerCanReadStaffEvidence] = await asUser(
    requestManager.user_id,
    "aal2",
    (tx) =>
      tx`select public.authorize_private_attachment_download(${adminRequestEvidence.attachment_id}) as allowed`,
  );
  assert.equal(
    managerCanReadStaffEvidence.allowed,
    false,
    "quarantined staff evidence remains inaccessible even to an authorized reviewer",
  );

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
    "PASS Proposals 044/045 disposable contract: fail-closed scanner and operational contexts, real Supabase-worker acceptance is exercised separately, digest-bound ClamAV release evidence, stale-fence/digest/version denials, parent-scoped guest/task permissions, AAL2 and property isolation, renter-only visibility of renter-uploaded evidence, quarantined download denial, no browser table/Storage paths, bounded retry, verified cleanup, and tombstone retention",
  );
}
