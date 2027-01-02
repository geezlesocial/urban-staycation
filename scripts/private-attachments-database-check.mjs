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
  const restrictedEvidenceProposal = readFileSync(
    new URL(
      "../docs/managed-proposals/046_vendor_application_private_documents.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const reviewModerationProposal = readFileSync(
    new URL("../docs/managed-proposals/047_review_evidence_moderation.sql", import.meta.url),
    "utf8",
  );
  const proposalBody = (source) => {
    const lines = source.replace(/^\uFEFF/u, "").split(/\r?\n/u);
    const statements = lines
      .map((line, index) => ({ index, statement: line.trim().toLowerCase() }))
      .filter(({ statement }) => statement.length > 0 && !statement.startsWith("--"));
    assert.equal(statements[0]?.statement, "begin;", "managed proposal must start with BEGIN;");
    assert.equal(statements.at(-1)?.statement, "commit;", "managed proposal must end with COMMIT;");
    return lines
      .filter((_, index) => index !== statements[0].index && index !== statements.at(-1).index)
      .join("\n");
  };
  for (const source of [
    proposal,
    inspectionProposal,
    restrictedEvidenceProposal,
    reviewModerationProposal,
  ]) {
    await db.begin((transaction) => transaction.unsafe(proposalBody(source)));
  }

  const [baseline] = await db`
    select
      exists(select 1 from public.private_attachment_schema_versions where version=4
        and contract='047_property_scoped_review_moderation') as versioned,
      (select not public from storage.buckets where id='private-attachments') as private_bucket,
      (select enabled=false and scanner_required and cleanup_enabled=false
        and operational_contexts_enabled=false and vendor_documents_enabled=false
        and review_evidence_enabled=false
        from public.private_attachment_settings where singleton) as fail_closed,
      (select count(*)::int from public.private_attachment_policies
        where context_kind<>'conversation' and enabled) as non_conversation_contexts_enabled,
      (select count(*)::int from pg_catalog.pg_policies where schemaname='storage'
        and tablename='objects' and (coalesce(qual,'') ilike '%private-attachments%'
          or coalesce(with_check,'') ilike '%private-attachments%')) as bucket_policies,
      (select count(*)::int from pg_catalog.pg_policies where schemaname='storage'
        and tablename='objects' and policyname in ('vendor_application_documents_select',
          'vendor_application_documents_insert','vendor_application_documents_delete_unregistered')) as legacy_storage_policies,
      has_table_privilege('authenticated','public.vendor_applications','select') as auth_vendor_parent_read,
      has_function_privilege('authenticated','public.list_my_vendor_applications()','execute') as auth_vendor_self_rpc,
      has_function_privilege('anon','public.list_my_vendor_applications()','execute') as anon_vendor_self_rpc,
      has_function_privilege('authenticated','public.list_vendor_application_review_queue()','execute') as auth_vendor_queue_rpc,
      has_function_privilege('anon','public.list_vendor_application_review_queue()','execute') as anon_vendor_queue_rpc,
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
        'public.private_attachment_record_allowed(uuid,uuid,boolean)','execute') as service_record_helper_execute,
      has_function_privilege('authenticated',
        'public.access_review_session_current()','execute') as review_session_helper_execute
  `;
  assert.equal(baseline.versioned, true);
  assert.equal(baseline.private_bucket, true);
  assert.equal(baseline.fail_closed, true);
  assert.equal(baseline.non_conversation_contexts_enabled, 0);
  assert.equal(baseline.bucket_policies, 0);
  assert.equal(
    baseline.legacy_storage_policies,
    0,
    "vendor documents do not add direct policies to Supabase-owned Storage",
  );
  assert.equal(baseline.auth_vendor_parent_read, false);
  assert.equal(baseline.auth_vendor_self_rpc, true);
  assert.equal(baseline.anon_vendor_self_rpc, false);
  assert.equal(baseline.auth_vendor_queue_rpc, true);
  assert.equal(baseline.anon_vendor_queue_rpc, false);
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
  assert.equal(baseline.review_session_helper_execute, false);
  assert.equal(
    (
      await db`select has_table_privilege('authenticated',
        'public.private_review_moderation_events','select') as allowed`
    )[0].allowed,
    false,
    "moderation audit rows are not directly readable through the client API",
  );
  assert.equal(
    (
      await db`select has_function_privilege('anon',
        'public.moderate_private_review(uuid,text,text)','execute') as allowed`
    )[0].allowed,
    false,
    "anonymous callers cannot execute review moderation",
  );
  for (const signature of [
    "public.list_review_moderation_queue(uuid)",
    "public.list_private_review_moderation_events(uuid)",
    "public.moderate_private_review(uuid,text,text)",
  ]) {
    assert.equal(
      (await db`select has_function_privilege('anon',${signature},'execute') as allowed`)[0]
        .allowed,
      false,
      `anonymous callers cannot execute ${signature}`,
    );
  }
  assert.equal(
    (
      await db`select has_table_privilege('authenticated','public.vendor_application_documents','select') as allowed`
    )[0].allowed,
    false,
    "legacy vendor document rows must not remain directly readable through the client API",
  );
  assert.equal(
    (
      await db`select has_function_privilege('authenticated',
        'public.register_vendor_application_document(uuid,text,text,text,bigint,text)','execute') as allowed`
    )[0].allowed,
    false,
    "legacy vendor document registration must be revoked",
  );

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

  const asUser = (userId, aal, action, options = {}) =>
    db.begin(async (tx) => {
      const sessionId = options.sessionId ?? randomUUID();
      if (options.registerSession !== false) {
        await tx.unsafe(
          "insert into auth.sessions(id,user_id) values ($1,$2) on conflict(id) do nothing",
          [sessionId, userId],
        );
      }
      await tx.unsafe("set local role authenticated");
      await tx.unsafe("select set_config('request.jwt.claim.sub',$1,true)", [userId]);
      await tx.unsafe("select set_config('request.jwt.claim.aal',$1,true)", [aal]);
      await tx.unsafe("select set_config('request.jwt.claim.session_id',$1,true)", [sessionId]);
      await tx.unsafe("select set_config('request.jwt.claims',$1,true)", [
        JSON.stringify({ sub: userId, aal, session_id: sessionId }),
      ]);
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
  const [globalUnitManager] = await db`
    select r.user_id from public.user_roles r
    join auth.mfa_factors f on f.user_id=r.user_id and f.factor_type='totp' and f.status='verified'
    where r.role in ('owner','admin') and r.property_id is null limit 1
  `;
  assert(globalUnitManager, "a global synthetic AAL2 manager is required for operational evidence");
  const housekeepingBookingId = randomUUID();
  const housekeepingReference = `G3-${housekeepingBookingId.replaceAll("-", "").slice(0, 14)}`;
  await db`insert into public.bookings(
    id,reference,property_id,user_id,guest_name,guest_email,guest_token_hash,status,
    arrival,departure,currency,total_minor,deposit_minor,quote
  ) values(
    ${housekeepingBookingId},${housekeepingReference},${unitTask.property_id},${serviceRequest.requester_id},
    'Synthetic Housekeeping Guest','g3-housekeeping@example.invalid','synthetic-only','checked_out',
    current_date-2,current_date-1,'USD',10000,0,'{}'::jsonb
  )`;
  const [taskUnit] = await db`
    select t.unit_id,u.name from public.unit_operational_tasks t
    join public.units u on u.id=t.unit_id where t.id=${unitTask.id}
  `;
  await db`insert into public.booking_units(booking_id,unit_id,unit_name)
    values(${housekeepingBookingId},${taskUnit.unit_id},${taskUnit.name})`;
  const [checkoutEvent] = await db`
    insert into public.booking_events(booking_id,from_status,to_status,actor_id,note)
    values(${housekeepingBookingId},'checked_in','checked_out',${globalUnitManager.user_id},
      'Synthetic G.3 housekeeping attachment fixture') returning id
  `;
  const [housekeepingTask] = await db`
    select id,task_type,status,version from public.unit_operational_tasks
    where source_event_id=${checkoutEvent.id} and unit_id=${taskUnit.unit_id}
  `;
  assert.equal(housekeepingTask?.task_type, "housekeeping");
  assert.notEqual(housekeepingTask.status, "completed");
  await db`update public.unit_operational_tasks
    set scheduled_for=pg_catalog.clock_timestamp()-interval '1 minute'
    where id=${housekeepingTask.id}`;
  let [housekeepingState] = await db`
    select status,version from public.unit_operational_tasks where id=${housekeepingTask.id}
  `;
  assert.equal(
    (
      await asUser(
        globalUnitManager.user_id,
        "aal2",
        (tx) =>
          tx`select public.transition_unit_operational_task(
            ${housekeepingTask.id},'start',null,${housekeepingState.version},${randomUUID()},null) as status`,
      )
    )[0].status,
    "in_progress",
    "a synthetic checkout-created task can enter its assigned operational stage",
  );
  [housekeepingState] = await db`
    select status,version from public.unit_operational_tasks where id=${housekeepingTask.id}
  `;
  assert.equal(
    (
      await asUser(
        globalUnitManager.user_id,
        "aal2",
        (tx) =>
          tx`select public.transition_unit_operational_task(
            ${housekeepingTask.id},'work_completed',null,${housekeepingState.version},${randomUUID()},null) as status`,
      )
    )[0].status,
    "needs_inspection",
    "inspection evidence is tied to a task that actually reached needs_inspection",
  );
  [housekeepingState] = await db`
    select status,version from public.unit_operational_tasks where id=${housekeepingTask.id}
  `;
  assert.equal(housekeepingState.status, "needs_inspection");
  const [housekeepingEvidence] = await asUser(
    globalUnitManager.user_id,
    "aal2",
    (tx) =>
      tx`select * from public.begin_private_attachment_upload(
      'unit_task',${housekeepingTask.id},${randomUUID()},'housekeeping-inspection.png',128,
      'image/png',${"2".repeat(64)})`,
  );
  assert(
    housekeepingEvidence,
    "checkout-created housekeeping records accept scoped private evidence",
  );

  const [equipmentWorkOrder] = await db`
    select t.id,t.asset_id,t.unit_id from public.unit_operational_tasks t
    where t.task_type='maintenance' and t.asset_id is not null
      and t.status not in ('completed','cancelled') order by t.created_at desc limit 1
  `;
  assert(equipmentWorkOrder?.asset_id, "an active synthetic equipment work order is required");
  const [equipmentEvidence] = await asUser(
    globalUnitManager.user_id,
    "aal2",
    (tx) =>
      tx`select * from public.begin_private_attachment_upload(
      'unit_task',${equipmentWorkOrder.id},${randomUUID()},'equipment-service-inspection.png',128,
      'image/png',${"3".repeat(64)})`,
  );
  assert(
    equipmentEvidence,
    "asset-linked maintenance work orders accept scoped inspection evidence",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.unit_operational_tasks t
        join public.private_attachments a on a.context_kind='unit_task' and a.context_id=t.id
        where t.id in (${housekeepingTask.id},${equipmentWorkOrder.id})
          and a.lifecycle_state='uploading'`
    )[0].count,
    2,
    "housekeeping and equipment evidence remain durable upload sessions pending inspection",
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

  const vendorApplicant = randomUUID();
  const otherVendorApplicant = randomUUID();
  const vendorManager = randomUUID();
  const noMfaVendorManager = randomUUID();
  await db.unsafe(
    `insert into auth.users(id,email,email_confirmed_at,is_anonymous) values
      ($1,'vendor-g3-a@example.invalid',now(),false),
      ($2,'vendor-g3-b@example.invalid',now(),false),
      ($3,'vendor-g3-manager@example.invalid',now(),false),
      ($4,'vendor-g3-no-mfa@example.invalid',now(),false)`,
    [vendorApplicant, otherVendorApplicant, vendorManager, noMfaVendorManager],
  );
  await db.unsafe(
    "insert into auth.mfa_factors(user_id,factor_type,status) values ($1,'totp','verified'),($2,'totp','unverified')",
    [vendorManager, noMfaVendorManager],
  );
  await db.unsafe("insert into public.user_roles(user_id,role) values ($1,'admin'),($2,'admin')", [
    vendorManager,
    noMfaVendorManager,
  ]);
  await db`update public.private_attachment_settings
    set enabled=true,vendor_documents_enabled=true,review_evidence_enabled=true where singleton`;
  await db`update public.private_attachment_policies set enabled=true
    where context_kind in ('vendor_application','review_evidence')`;
  const submitVendor = (userId, key = randomUUID()) =>
    asUser(
      userId,
      "aal1",
      (tx) =>
        tx`select public.submit_vendor_application(${key},'G3 Synthetic Ltd','G3 Synthetic','SG',
        'Synthetic application evidence for disposable security acceptance.') as id`,
    );
  const [vendorAppA] = await submitVendor(vendorApplicant);
  const [vendorAppB] = await submitVendor(otherVendorApplicant);
  await assert.rejects(
    asUser(vendorApplicant, "aal1", (tx) => tx`select id from public.vendor_applications`),
    /permission denied for table vendor_applications/i,
    "browser roles cannot read the vendor parent table directly",
  );
  const [ownVendorApps] = await asUser(
    vendorApplicant,
    "aal1",
    (tx) => tx`select * from public.list_my_vendor_applications()`,
  );
  assert.equal(
    ownVendorApps.id,
    vendorAppA.id,
    "the applicant read RPC returns only the caller's application",
  );
  assert.equal(
    (
      await asUser(
        vendorApplicant,
        "aal1",
        (tx) => tx`select count(*)::int as count from public.list_my_vendor_applications()`,
      )
    )[0].count,
    1,
    "the applicant read RPC does not enumerate a different applicant's application",
  );
  await assert.rejects(
    asUser(
      vendorManager,
      "aal1",
      (tx) => tx`select * from public.list_vendor_application_review_queue()`,
    ),
    /VENDOR_MANAGER_AAL2_REQUIRED/,
    "vendor review queue reads require fresh manager AAL2",
  );
  assert.equal(
    (
      await asUser(
        vendorManager,
        "aal2",
        (tx) =>
          tx`select count(*)::int as count from public.list_vendor_application_review_queue()`,
      )
    )[0].count,
    2,
    "fresh AAL2 manager RPC lists only open vendor applications",
  );
  const vendorDocKey = randomUUID();
  const beginVendorDocument = (actor, applicationId, key, category = "business_registration") =>
    asUser(
      actor,
      "aal1",
      (tx) =>
        tx`select * from public.begin_vendor_application_document_upload(
        ${applicationId},${key},'synthetic-registration.pdf',2048,'application/pdf',${"a".repeat(64)},
        ${category},'Synthetic registration for disposable test only.')`,
    );
  const [vendorDocument] = await beginVendorDocument(vendorApplicant, vendorAppA.id, vendorDocKey);
  assert(vendorDocument, "the owning applicant can create a restricted document upload session");
  assert.equal(
    (await beginVendorDocument(vendorApplicant, vendorAppA.id, vendorDocKey))[0].attachment_id,
    vendorDocument.attachment_id,
    "a matching vendor document retry returns the same idempotent session",
  );
  await assert.rejects(
    beginVendorDocument(vendorApplicant, vendorAppA.id, vendorDocKey, "insurance"),
    /PRIVATE_ATTACHMENT_IDEMPOTENCY_KEY_REUSED/,
    "reusing a document key with different classification is rejected",
  );
  await assert.rejects(
    asUser(
      vendorApplicant,
      "aal1",
      (tx) =>
        tx`select * from public.begin_private_attachment_upload(
        'vendor_application',${vendorAppA.id},${randomUUID()},'bypass.pdf',2048,'application/pdf',${"b".repeat(64)})`,
    ),
    /PRIVATE_ATTACHMENT_DEDICATED_METADATA_RPC_REQUIRED/,
    "the generic attachment RPC cannot create unclassified vendor documents",
  );
  await assert.rejects(
    beginVendorDocument(otherVendorApplicant, vendorAppA.id, randomUUID()),
    /VENDOR_APPLICATION_DOCUMENTS_CLOSED/,
    "a different applicant cannot upload to another application",
  );
  await assert.rejects(
    asUser(
      otherVendorApplicant,
      "aal1",
      (tx) =>
        tx`select * from public.list_private_attachments('vendor_application',${vendorAppA.id})`,
    ),
    /PRIVATE_ATTACHMENT_PARENT_ACCESS_DENIED/,
    "vendor application metadata is isolated from another applicant",
  );
  const [vendorListed] = await asUser(
    vendorApplicant,
    "aal1",
    (tx) =>
      tx`select * from public.list_private_attachments('vendor_application',${vendorAppA.id})`,
  );
  assert.equal(vendorListed.id, vendorDocument.attachment_id);
  assert.equal(vendorListed.document_category, "business_registration");
  assert.equal("object_key" in vendorListed, false, "browser metadata must omit storage paths");
  await assert.rejects(
    asUser(
      vendorManager,
      "aal1",
      (tx) =>
        tx`select * from public.list_private_attachments('vendor_application',${vendorAppA.id})`,
    ),
    /PRIVATE_ATTACHMENT_PARENT_ACCESS_DENIED/,
    "vendor document review requires fresh AAL2",
  );
  await assert.rejects(
    asUser(
      noMfaVendorManager,
      "aal2",
      (tx) =>
        tx`select * from public.list_private_attachments('vendor_application',${vendorAppA.id})`,
    ),
    /PRIVATE_ATTACHMENT_PARENT_ACCESS_DENIED/,
    "a claimed AAL2 without a verified TOTP factor cannot review documents",
  );
  assert.equal(
    (
      await asUser(
        vendorManager,
        "aal2",
        (tx) =>
          tx`select * from public.list_private_attachments('vendor_application',${vendorAppA.id})`,
      )
    ).length,
    1,
    "fresh AAL2 global manager can review the scoped application metadata",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.vendor_application_events
        where application_id=${vendorAppA.id} and operation='document_registered'`
    )[0].count,
    1,
    "document registration has one idempotent application audit event",
  );
  await assert.rejects(
    asUser(
      vendorApplicant,
      "aal1",
      (tx) =>
        tx`insert into storage.objects(bucket_id,name)
        values('vendor-application-documents',${`g3-denied/${randomUUID()}`})`,
    ),
    /row-level security|permission denied/i,
    "legacy applicant Storage insertion is denied after Proposal 046",
  );

  const [reviewParent] = await db`
    select q.booking_id,q.requester_id,u.property_id
    from public.unit_service_requests q join public.units u on u.id=q.unit_id
    where not exists(select 1 from public.reviews r where r.booking_id=q.booking_id)
    order by q.created_at desc limit 1`;
  assert(reviewParent, "review-evidence test requires an owned synthetic booking without a review");
  const reviewId = randomUUID();
  await db`insert into public.reviews(id,property_id,booking_id,user_id,author_name,rating,body,status)
    values(${reviewId},${reviewParent.property_id},${reviewParent.booking_id},${reviewParent.requester_id},
      'Synthetic Guest',5,'Synthetic pending review evidence test.','pending')`;
  const reviewKey = randomUUID();
  const beginReviewEvidence = (actor, id, key) =>
    asUser(
      actor,
      "aal1",
      (tx) =>
        tx`select * from public.begin_private_review_evidence_upload(
        ${id},${key},'synthetic-inspection.png',512,'image/png',${"c".repeat(64)},
        'cleanliness','Synthetic review evidence for disposable test only.')`,
    );
  const finalizeReviewEvidenceUpload = async (attachmentId) => {
    const [attachment] = await db`
      select object_key from public.private_attachments where id=${attachmentId}
    `;
    assert(attachment, "synthetic review upload creates a scoped private attachment record");
    await db`insert into storage.objects(bucket_id,name)
      values('private-attachments',${attachment.object_key})`;
    const [finalized] = await asService(
      (tx) =>
        tx`select public.finalize_private_attachment_upload(
          ${attachmentId},'image/png',512,${"c".repeat(64)}) as version`,
    );
    return finalized.version;
  };
  let [reviewEvidence] = await beginReviewEvidence(reviewParent.requester_id, reviewId, reviewKey);
  assert(reviewEvidence, "only the pending review's matching booking owner can add evidence");
  reviewEvidence.attachment_version = await finalizeReviewEvidenceUpload(
    reviewEvidence.attachment_id,
  );
  await assert.rejects(
    asUser(
      reviewParent.requester_id,
      "aal1",
      (tx) =>
        tx`select * from public.begin_private_review_evidence_upload(
          ${reviewId},${randomUUID()},'invalid-type.txt',512,'text/plain',${"c".repeat(64)},
          'other','Synthetic invalid media type test.')`,
    ),
    /PRIVATE_ATTACHMENT_POLICY_REJECTED/,
    "review evidence rejects MIME types outside the managed allowlist",
  );
  await assert.rejects(
    asUser(
      reviewParent.requester_id,
      "aal1",
      (tx) =>
        tx`select * from public.begin_private_review_evidence_upload(
          ${reviewId},${randomUUID()},'oversized.png',10485761,'image/png',${"c".repeat(64)},
          'other','Synthetic oversize media test.')`,
    ),
    /PRIVATE_ATTACHMENT_POLICY_REJECTED/,
    "review evidence rejects files above the 10 MiB per-file bound",
  );
  await assert.rejects(
    asUser(
      reviewParent.requester_id,
      "aal1",
      (tx) =>
        tx`select * from public.begin_private_review_evidence_upload(
          ${reviewId},${randomUUID()},'invalid-category.png',512,'image/png',${"c".repeat(64)},
          'credential','Synthetic invalid category test.')`,
    ),
    /PRIVATE_RESTRICTED_ATTACHMENT_CATEGORY_INVALID/,
    "review evidence rejects unapproved categories",
  );
  await assert.rejects(
    beginReviewEvidence(vendorApplicant, reviewId, randomUUID()),
    /PRIVATE_REVIEW_EVIDENCE_REQUIRES_PENDING_OWNED_REVIEW/,
    "review evidence is tied to both review authorship and booking ownership",
  );
  const crossBookingReference = "MUS-" + randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
  const [crossBooking] = await db`
    insert into public.bookings(
      reference,property_id,user_id,guest_name,guest_email,guest_token_hash,status,
      arrival,departure,currency,total_minor,deposit_minor,quote
    ) values (
      ${crossBookingReference},${reviewParent.property_id},${reviewParent.requester_id},
      'Synthetic Booking Owner','synthetic-owner@example.invalid',${randomUUID()},'completed',
      current_date-2,current_date-1,'PHP',10000,0,
      ${JSON.stringify({ quote: { currency: "PHP", lines: [] }, units: [] })}::jsonb
    ) returning id
  `;
  const crossBookingReviewId = randomUUID();
  await db`insert into public.reviews(id,property_id,booking_id,user_id,author_name,rating,body,status)
    values(${crossBookingReviewId},${reviewParent.property_id},${crossBooking.id},${vendorApplicant},
      'Synthetic Other Guest',5,'Cross-booking evidence must remain inaccessible.','pending')`;
  await assert.rejects(
    beginReviewEvidence(vendorApplicant, crossBookingReviewId, randomUUID()),
    /PRIVATE_REVIEW_EVIDENCE_REQUIRES_PENDING_OWNED_REVIEW/,
    "a review author cannot attach evidence to a booking they do not own",
  );
  await assert.rejects(
    asUser(
      reviewParent.requester_id,
      "aal1",
      (tx) => tx`insert into storage.objects(bucket_id,name)
        values('private-attachments',${`review_evidence/${reviewId}/${randomUUID()}`})`,
    ),
    /row-level security|permission denied/i,
    "review evidence cannot be uploaded through direct Storage access",
  );
  await assert.rejects(
    asUser(
      reviewParent.requester_id,
      "aal1",
      (tx) =>
        tx`select * from public.begin_private_attachment_upload(
        'review_evidence',${reviewId},${randomUUID()},'bypass.png',512,'image/png',${"d".repeat(64)})`,
    ),
    /PRIVATE_ATTACHMENT_DEDICATED_METADATA_RPC_REQUIRED/,
    "generic upload cannot create unclassified review evidence",
  );
  await assert.rejects(
    asUser(
      vendorManager,
      "aal1",
      (tx) => tx`select * from public.list_private_attachments('review_evidence',${reviewId})`,
    ),
    /PRIVATE_ATTACHMENT_PARENT_ACCESS_DENIED/,
    "review evidence requires fresh moderator AAL2",
  );
  assert.equal(
    (
      await asUser(
        vendorManager,
        "aal2",
        (tx) => tx`select * from public.list_private_attachments('review_evidence',${reviewId})`,
      )
    ).length,
    1,
    "only a fresh AAL2 moderator sees private review evidence",
  );
  const [reviewPropertyModerator] = await db`
    select r.user_id
    from public.user_roles r
    join auth.mfa_factors f on f.user_id=r.user_id and f.factor_type='totp' and f.status='verified'
    where r.role='admin' and r.property_id=${reviewParent.property_id}
    limit 1
  `;
  const [otherReviewPropertyModerator] = await db`
    select r.user_id
    from public.user_roles r
    join auth.mfa_factors f on f.user_id=r.user_id and f.factor_type='totp' and f.status='verified'
    where r.role='admin' and r.property_id is not null and r.property_id<>${reviewParent.property_id}
    limit 1
  `;
  assert(
    reviewPropertyModerator,
    "review moderation requires a scoped AAL2 property-admin fixture",
  );
  assert(
    otherReviewPropertyModerator,
    "review moderation requires a different-property AAL2 fixture",
  );
  const archivedReviewVersion = await asUser(
    reviewPropertyModerator.user_id,
    "aal2",
    (tx) =>
      tx`select public.archive_private_attachment(${reviewEvidence.attachment_id},${reviewEvidence.attachment_version},'business_request') as version`,
  );
  assert.equal(archivedReviewVersion[0].version, reviewEvidence.attachment_version + 1);
  const firstReviewEvidenceId = reviewEvidence.attachment_id;
  [reviewEvidence] = await beginReviewEvidence(reviewParent.requester_id, reviewId, randomUUID());
  assert.notEqual(reviewEvidence.attachment_id, firstReviewEvidenceId);
  reviewEvidence.attachment_version = await finalizeReviewEvidenceUpload(
    reviewEvidence.attachment_id,
  );
  const [reviewReplacementState] = await db`
    select
      (select lifecycle_state from public.private_attachments where id=${firstReviewEvidenceId}) as archived_state,
      (select lifecycle_state from public.private_attachments where id=${reviewEvidence.attachment_id}) as replacement_state
  `;
  assert.equal(reviewReplacementState.archived_state, "archived");
  assert.equal(reviewReplacementState.replacement_state, "quarantined");
  assert.equal(
    (
      await db`select count(*)::int as count from public.private_attachment_events
        where attachment_id=${firstReviewEvidenceId} and event_type='archived'`
    )[0].count,
    1,
    "review replacement retains the archived attachment and its audit event",
  );
  await assert.rejects(
    asUser(
      reviewParent.requester_id,
      "aal1",
      (tx) => tx`select * from public.list_review_moderation_queue(${reviewParent.property_id})`,
    ),
    /REVIEW_MODERATOR_PROPERTY_SCOPE_DENIED/,
    "a renter cannot read the property review moderation queue",
  );
  await assert.rejects(
    asUser(
      vendorManager,
      "aal1",
      (tx) => tx`select * from public.list_review_moderation_queue(null)`,
    ),
    /REVIEW_MODERATOR_AAL2_REQUIRED/,
    "a global administrator without fresh AAL2 cannot read the moderation queue",
  );
  await assert.rejects(
    asUser(
      noMfaVendorManager,
      "aal2",
      (tx) => tx`select * from public.list_review_moderation_queue(null)`,
    ),
    /REVIEW_MODERATOR_AAL2_REQUIRED/,
    "a claimed AAL2 without a verified authenticator cannot read the queue",
  );
  const globalReviewQueue = await asUser(
    vendorManager,
    "aal2",
    (tx) => tx`select * from public.list_review_moderation_queue(null)`,
  );
  assert(
    globalReviewQueue.some((row) => row.id === reviewId),
    "a current-session global AAL2 administrator can read an eligible review",
  );
  assert.equal(
    globalReviewQueue.some((row) => row.id === crossBookingReviewId),
    false,
    "the global queue excludes a review whose owner does not match its booking",
  );
  const revokedGlobalReviewSessionId = randomUUID();
  await db`insert into auth.sessions(id,user_id)
    values(${revokedGlobalReviewSessionId},${vendorManager})`;
  await db`delete from auth.sessions where id=${revokedGlobalReviewSessionId}`;
  await assert.rejects(
    asUser(
      vendorManager,
      "aal2",
      (tx) => tx`select * from public.list_review_moderation_queue(null)`,
      { sessionId: revokedGlobalReviewSessionId, registerSession: false },
    ),
    /REVIEW_MODERATOR_AAL2_REQUIRED/,
    "a revoked global moderator session cannot use a still-unexpired AAL2 access token",
  );
  const expiredGlobalReviewSessionId = randomUUID();
  await db`insert into auth.sessions(id,user_id,not_after)
    values(${expiredGlobalReviewSessionId},${vendorManager},statement_timestamp()-interval '1 second')`;
  await assert.rejects(
    asUser(
      vendorManager,
      "aal2",
      (tx) => tx`select * from public.list_review_moderation_queue(null)`,
      { sessionId: expiredGlobalReviewSessionId, registerSession: false },
    ),
    /REVIEW_MODERATOR_AAL2_REQUIRED/,
    "an elapsed Auth session not_after denies an otherwise valid AAL2 moderator",
  );
  await db`delete from auth.sessions where id=${expiredGlobalReviewSessionId}`;
  await assert.rejects(
    asUser(
      assignedSupport,
      "aal2",
      (tx) => tx`select * from public.list_review_moderation_queue(${reviewParent.property_id})`,
    ),
    /REVIEW_MODERATOR_PROPERTY_SCOPE_DENIED/,
    "support staff without a property-admin review grant cannot moderate reviews",
  );
  const scopedReviewQueue = await asUser(
    reviewPropertyModerator.user_id,
    "aal2",
    (tx) => tx`select * from public.list_review_moderation_queue(${reviewParent.property_id})`,
  );
  assert.equal(scopedReviewQueue.length, 1);
  assert.equal(scopedReviewQueue[0].id, reviewId);
  assert.equal(
    scopedReviewQueue.some((row) => row.id === crossBookingReviewId),
    false,
    "moderation queue excludes reviews whose owner does not match the booking owner",
  );
  await assert.rejects(
    asUser(
      otherReviewPropertyModerator.user_id,
      "aal2",
      (tx) => tx`select * from public.list_review_moderation_queue(${reviewParent.property_id})`,
    ),
    /REVIEW_MODERATOR_PROPERTY_SCOPE_DENIED/,
    "an AAL2 moderator assigned to another property cannot inspect this queue",
  );
  assert.equal(
    (
      await asUser(
        reviewPropertyModerator.user_id,
        "aal2",
        (tx) =>
          tx`select public.authorize_private_attachment_download(${reviewEvidence.attachment_id}) as allowed`,
      )
    )[0].allowed,
    false,
    "quarantined review evidence is never downloadable, even by an authorized moderator",
  );
  const [moderatedStatus] = await asUser(
    reviewPropertyModerator.user_id,
    "aal2",
    (tx) => tx`select public.moderate_private_review(${reviewId},'published',null) as status`,
  );
  assert.equal(moderatedStatus.status, "published");
  await assert.rejects(
    asUser(
      reviewParent.requester_id,
      "aal1",
      (tx) =>
        tx`select * from public.begin_private_review_evidence_upload(
        ${reviewId},${randomUUID()},'late.png',512,'image/png',${"e".repeat(64)},
        'cleanliness','Attempt after moderation is closed.')`,
    ),
    /PRIVATE_REVIEW_EVIDENCE_REQUIRES_PENDING_OWNED_REVIEW/,
    "a review owner cannot add or replace evidence after moderation closes",
  );
  await assert.rejects(
    asUser(
      reviewPropertyModerator.user_id,
      "aal2",
      (tx) => tx`select public.moderate_private_review(${reviewId},'rejected','policy')`,
    ),
    /REVIEW_NOT_PENDING/,
    "a second or stale moderator decision cannot overwrite a completed decision",
  );
  const reviewAudit = await asUser(
    reviewPropertyModerator.user_id,
    "aal2",
    (tx) => tx`select * from public.list_private_review_moderation_events(${reviewId})`,
  );
  assert.equal(reviewAudit.length, 1);
  assert.equal(reviewAudit[0].actor_user_id, reviewPropertyModerator.user_id);
  assert.equal(reviewAudit[0].from_status, "pending");
  assert.equal(reviewAudit[0].to_status, "published");
  const revokedReviewSessionId = randomUUID();
  await db`insert into auth.sessions(id,user_id)
    values(${revokedReviewSessionId},${reviewPropertyModerator.user_id})`;
  await db`delete from auth.sessions where id=${revokedReviewSessionId}`;
  await assert.rejects(
    asUser(
      reviewPropertyModerator.user_id,
      "aal2",
      (tx) => tx`select * from public.list_review_moderation_queue(${reviewParent.property_id})`,
      { sessionId: revokedReviewSessionId, registerSession: false },
    ),
    /REVIEW_MODERATOR_PROPERTY_SCOPE_DENIED/,
    "an expired or revoked Auth session cannot read review evidence with a still-asserted AAL2 claim",
  );
  await assert.rejects(
    asUser(
      reviewPropertyModerator.user_id,
      "aal2",
      (tx) => tx`select * from public.private_review_moderation_events`,
    ),
    /permission denied/i,
    "moderation history is available only through its property-scoped safe RPC",
  );
  const archivedVersion = await asUser(
    reviewPropertyModerator.user_id,
    "aal2",
    (tx) =>
      tx`select public.archive_private_attachment(${reviewEvidence.attachment_id},${reviewEvidence.attachment_version},'business_request') as version`,
  );
  assert.equal(archivedVersion[0].version, reviewEvidence.attachment_version + 1);
  assert.equal(
    (
      await asUser(
        reviewParent.requester_id,
        "aal1",
        (tx) =>
          tx`select public.authorize_private_attachment_download(${reviewEvidence.attachment_id}) as allowed`,
      )
    )[0].allowed,
    false,
    "archived evidence is no longer deliverable and its catalog/audit tombstone is retained",
  );
  await db`delete from public.user_roles where user_id=${reviewPropertyModerator.user_id}
    and role='admin' and property_id=${reviewParent.property_id}`;
  await assert.rejects(
    asUser(
      reviewPropertyModerator.user_id,
      "aal2",
      (tx) => tx`select * from public.list_review_moderation_queue(${reviewParent.property_id})`,
    ),
    /REVIEW_MODERATOR_PROPERTY_SCOPE_DENIED/,
    "revoking the property administrator role immediately denies further moderation",
  );
  assert.equal(
    (
      await db`select has_function_privilege('anon',
        'public.begin_private_review_evidence_upload(uuid,uuid,text,bigint,text,text,text,text)','execute') as allowed`
    )[0].allowed,
    false,
    "anonymous users cannot create private review evidence",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.private_attachment_policies
        where context_kind='review_evidence' and not enabled`
    )[0].count,
    0,
    "the disposable test explicitly opened only its local review evidence gate",
  );
  console.log(
    "PASS Proposals 044/045/046/047 disposable contract: original scanner/operations controls, private vendor/review evidence, booking-owner and pending-only upload, property-scoped fresh-AAL2 moderation, cross-property and stale-decision denial, private audit, attachment archive, and direct Storage denial",
  );
}
