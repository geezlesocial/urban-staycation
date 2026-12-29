import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const proposal = readFileSync(
  new URL("../docs/managed-proposals/025_housekeeping_maintenance_operations.sql", import.meta.url),
  "utf8",
);
const notificationProposal = readFileSync(
  new URL("../docs/managed-proposals/026_unit_operations_notifications.sql", import.meta.url),
  "utf8",
);
const assigneeDirectoryProposal = readFileSync(
  new URL("../docs/managed-proposals/027_unit_operation_assignee_directory.sql", import.meta.url),
  "utf8",
);
const noShowNotificationProposal = readFileSync(
  new URL("../docs/managed-proposals/029_booking_no_show_notification.sql", import.meta.url),
  "utf8",
);
const unitLifecycleProposal = readFileSync(
  new URL(
    "../docs/managed-proposals/033_unit_operations_lifecycle_and_guest_requests.sql",
    import.meta.url,
  ),
  "utf8",
);

export async function runUnitOperationalFoundationCheck(db) {
  await db.unsafe(proposal);
  await db.unsafe(notificationProposal);
  await db.unsafe(assigneeDirectoryProposal);
  await db.unsafe(noShowNotificationProposal);
  await db.unsafe(unitLifecycleProposal);
  const [ownerRow] = await db`
    select r.user_id from public.user_roles r
    join auth.users u on u.id=r.user_id
    where r.role='owner' and r.property_id is null
      and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,false)
      and exists(select 1 from auth.mfa_factors f where f.user_id=u.id
        and f.factor_type='totp' and f.status='verified')
    order by r.created_at limit 1`;
  assert(ownerRow, "the disposable database must have a verified synthetic owner");
  const owner = ownerRow.user_id;
  const manager = randomUUID();
  const housekeeper = randomUUID();
  const otherManager = randomUUID();
  const guest = randomUUID();
  await db`
    insert into auth.users(id,email,email_confirmed_at,is_anonymous) values
      (${manager},'unit-manager@example.test',clock_timestamp(),false),
      (${housekeeper},'unit-housekeeper@example.test',clock_timestamp(),false),
      (${otherManager},'unit-other-manager@example.test',clock_timestamp(),false),
      (${guest},'unit-guest@example.test',clock_timestamp(),false)`;
  await db`
    insert into auth.mfa_factors(user_id,factor_type,status) values
      (${manager},'totp','verified'),(${housekeeper},'totp','verified'),
      (${otherManager},'totp','verified')`;

  const destination = randomUUID();
  const property = randomUUID();
  const otherProperty = randomUUID();
  const firstUnit = randomUUID();
  const secondUnit = randomUUID();
  const overrideUnit = randomUUID();
  await db`
    insert into public.destinations(id,slug,name,country,timezone)
    values(${destination},${`ops-${destination}`},'Operations Test','Test','UTC')`;
  await db`
    insert into public.properties(
      id,slug,name,property_type,destination_id,timezone,currency,status,check_out_time
    ) values(
      ${property},${`ops-${property}`},'Operations Test Stay','apartment',${destination},
      'UTC','USD','published','00:01'
    )`;
  await db`
    insert into public.properties(
      id,slug,name,property_type,destination_id,timezone,currency,status,check_out_time
    ) values(
      ${otherProperty},${`ops-${otherProperty}`},'Other Operations Test Stay','apartment',
      ${destination},'UTC','USD','published','00:01'
    )`;
  await db`
    insert into public.units(id,property_id,name,base_price_minor)
    values(${firstUnit},${property},'Turnover Unit',9000),
      (${secondUnit},${property},'Maintenance Unit',9000),
      (${overrideUnit},${property},'Readiness Override Unit',9000)`;
  await db`
    insert into public.user_roles(user_id,role,property_id) values
      (${manager},'admin',${property}),(${housekeeper},'housekeeping',${property}),
      (${otherManager},'admin',${otherProperty})`;

  const asUser = (user, aal, action) =>
    db.begin(async (sql) => {
      await sql`set local role authenticated`;
      await sql`select set_config('request.jwt.claim.sub',${user},true)`;
      await sql`select set_config('request.jwt.claim.aal',${aal},true)`;
      return action(sql);
    });
  const managerCall = (action, aal = "aal2") => asUser(manager, aal, action);
  const housekeeperCall = (action, aal = "aal2") => asUser(housekeeper, aal, action);

  const directory = await managerCall(
    (sql) => sql`select property_id,user_id,display_name,role
      from public.list_unit_operation_assignees(${property})`,
  );
  assert(directory.some((candidate) => candidate.user_id === manager));
  assert(directory.some((candidate) => candidate.user_id === housekeeper));
  assert.equal(
    directory.some((candidate) => candidate.user_id === otherManager),
    false,
    "the assignee directory must exclude users scoped to another property",
  );
  assert(directory.every((candidate) => candidate.property_id === property));
  await assert.rejects(
    managerCall(
      (sql) => sql`select * from public.list_unit_operation_assignees(${property})`,
      "aal1",
    ),
    /UNIT_OPERATION_ASSIGNEE_DIRECTORY_MFA_ACTIVE_IDENTITY_REQUIRED/,
  );
  await assert.rejects(
    asUser(
      otherManager,
      "aal2",
      (sql) => sql`select * from public.list_unit_operation_assignees(${property})`,
    ),
    /UNIT_OPERATION_ASSIGNEE_DIRECTORY_FORBIDDEN/,
  );
  const [directoryAcl] = await db`
    select has_function_privilege('authenticated',
      'public.list_unit_operation_assignees(uuid)','execute') as authenticated_execute,
      has_function_privilege('anon',
      'public.list_unit_operation_assignees(uuid)','execute') as anon_execute,
      has_function_privilege('service_role',
      'public.list_unit_operation_assignees(uuid)','execute') as service_execute`;
  assert.deepEqual(directoryAcl, {
    authenticated_execute: true,
    anon_execute: false,
    service_execute: false,
  });

  const booking = randomUUID();
  const bookingReference = `OPS-${booking.replaceAll("-", "").slice(0, 14).toUpperCase()}`;
  await db`
    insert into public.bookings(
      id,reference,property_id,user_id,guest_name,guest_email,guest_token_hash,status,
      arrival,departure,currency,total_minor,deposit_minor,quote
    ) values(
      ${booking},${bookingReference},${property},${guest},'Synthetic Guest',
      'unit-guest@example.test','synthetic-only','checked_in',
      current_date-1,current_date,'USD',5000,5000,'{}'::jsonb
    )`;
  await db`insert into public.booking_units(booking_id,unit_id,unit_name)
    values(${booking},${firstUnit},'Turnover Unit')`;
  await db`insert into public.unit_allocations(unit_id,booking_id,stay,kind,status)
    values(${firstUnit},${booking},daterange(current_date-1,current_date,'[)'),'booking','active')`;
  await db`insert into public.payments(
    booking_id,provider,provider_ref,kind,status,amount_minor,currency,idempotency_key
  ) values(${booking},'synthetic','ops-full-payment','full','paid',5000,'USD',${randomUUID()})`;

  const checkoutKey = randomUUID();
  const [checkout] = await managerCall(
    (sql) =>
      sql`select public.perform_staff_booking_operation(${booking},'check_out',${checkoutKey},false) as status`,
  );
  assert.equal(checkout.status, "checked_out");
  const [taskRow] = await db`
    select t.id,t.status,t.version,s.state from public.unit_operational_tasks t
    join public.unit_operational_status s using(unit_id)
    where t.booking_id=${booking} and t.unit_id=${firstUnit} and t.task_type='housekeeping'`;
  assert(taskRow, "check-out must atomically create a housekeeping task");
  assert.equal(taskRow.status, "pending");
  assert.equal(taskRow.state, "dirty");
  const task = taskRow.id;
  const [createdNotice] = await db`
    select recipient_user_id,payload from public.notification_outbox
    where event_type='operations.task_created' and payload->>'taskReference'=
      ${`OPS-${task.replaceAll("-", "").slice(0, 10).toUpperCase()}`}
      and recipient_user_id=${manager}`;
  assert.equal(createdNotice.recipient_user_id, manager);
  assert.equal(createdNotice.payload.taskType, "housekeeping");
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
      where event_type='operations.task_created' and recipient_user_id=${otherManager}`
    )[0].count,
    0,
    "housekeeping notifications must not cross property boundaries",
  );

  const blockedBooking = randomUUID();
  await db`
    insert into public.bookings(
      id,reference,property_id,user_id,guest_name,guest_email,guest_token_hash,status,
      arrival,departure,currency,total_minor,deposit_minor,quote
    ) values(
      ${blockedBooking},${`OPS-${blockedBooking.replaceAll("-", "").slice(0, 14).toUpperCase()}`},
      ${property},${guest},'Synthetic Guest','unit-guest@example.test','synthetic-only','confirmed',
      current_date,current_date+1,'USD',5000,5000,'{}'::jsonb
    )`;
  await db`insert into public.booking_units(booking_id,unit_id,unit_name)
    values(${blockedBooking},${firstUnit},'Turnover Unit')`;
  await db`insert into public.unit_allocations(unit_id,booking_id,stay,kind,status)
    values(${firstUnit},${blockedBooking},daterange(current_date,current_date+1,'[)'),'booking','active')`;
  await assert.rejects(
    db`update public.bookings set status='checked_in' where id=${blockedBooking}`,
    /UNIT_OPERATION_UNIT_NOT_READY/,
    "the check-in guard must reject an uninspected turnover unit",
  );

  assert.equal(
    (
      await managerCall(
        (sql) => sql`select count(*)::int as count from public.unit_operational_tasks`,
      )
    )[0].count,
    1,
  );
  assert.equal(
    (
      await asUser(
        otherManager,
        "aal2",
        (sql) => sql`select count(*)::int as count
      from public.unit_operational_tasks`,
      )
    )[0].count,
    0,
    "another property's manager must not see this task",
  );
  await assert.rejects(
    asUser(
      manager,
      "aal2",
      (sql) => sql`insert into public.unit_operational_tasks(
      unit_id,task_type,title,scheduled_for) values(${firstUnit},'housekeeping','Unauthorized',now())`,
    ),
    /permission denied/,
  );
  await assert.rejects(
    managerCall(
      (sql) => sql`select public.transition_unit_operational_task(
        ${task},'assign',${housekeeper},1,${randomUUID()},null)`,
      "aal1",
    ),
    /UNIT_OPERATIONS_MFA_ACTIVE_IDENTITY_REQUIRED/,
  );

  const assignKey = randomUUID();
  const [assigned] = await managerCall(
    (sql) => sql`select public.transition_unit_operational_task(
      ${task},'assign',${housekeeper},1,${assignKey},null) as status`,
  );
  assert.equal(assigned.status, "assigned");
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
      where event_type='operations.task_assigned' and recipient_user_id=${housekeeper}
        and payload->>'taskReference'=${`OPS-${task.replaceAll("-", "").slice(0, 10).toUpperCase()}`}`
    )[0].count,
    1,
    "assignment notifications must be queued in the assignment transaction",
  );
  assert.equal(
    (
      await managerCall(
        (sql) => sql`select count(*)::int as count
          from public.unit_operational_task_events where task_id=${task}`,
      )
    )[0].count,
    2,
    "property managers must see both task creation and assignment history",
  );
  assert.equal(
    (
      await asUser(
        otherManager,
        "aal2",
        (sql) => sql`select count(*)::int as count
          from public.unit_operational_task_events where task_id=${task}`,
      )
    )[0].count,
    0,
    "task history must remain isolated across properties",
  );
  const [assignmentReplay] = await managerCall(
    (sql) => sql`select public.transition_unit_operational_task(
      ${task},'assign',${housekeeper},1,${assignKey},null) as status`,
  );
  assert.equal(assignmentReplay.status, "assigned");
  await assert.rejects(
    managerCall(
      (sql) => sql`select public.transition_unit_operational_task(
        ${task},'start',null,1,${randomUUID()},null)`,
    ),
    /UNIT_OPERATION_TASK_VERSION_CONFLICT/,
  );
  const [started] = await housekeeperCall(
    (sql) => sql`select public.transition_unit_operational_task(
      ${task},'start',null,2,${randomUUID()},null) as status`,
  );
  assert.equal(started.status, "in_progress");
  const [workComplete] = await housekeeperCall(
    (sql) => sql`select public.transition_unit_operational_task(
      ${task},'work_completed',null,3,${randomUUID()},null) as status`,
  );
  assert.equal(workComplete.status, "needs_inspection");
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
      where event_type='operations.task_ready_for_inspection'
        and recipient_user_id=${manager}`
    )[0].count,
    1,
  );
  await assert.rejects(
    housekeeperCall(
      (sql) => sql`select public.transition_unit_operational_task(
        ${task},'inspection_pass',null,4,${randomUUID()},null)`,
    ),
    /UNIT_OPERATION_TASK_INSPECTION_FORBIDDEN/,
    "housekeeping cannot approve its own inspection",
  );
  await assert.rejects(
    managerCall(
      (sql) => sql`select public.transition_unit_operational_task(
        ${task},'inspection_fail',null,4,${randomUUID()},'  ')`,
    ),
    /UNIT_OPERATION_TASK_INSPECTION_NOTE_REQUIRED/,
  );
  const [failedInspection] = await managerCall(
    (sql) => sql`select public.transition_unit_operational_task(
      ${task},'inspection_fail',null,4,${randomUUID()},'Bathroom needs another clean') as status`,
  );
  assert.equal(failedInspection.status, "in_progress");
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
      where event_type='operations.task_rework_requested'
        and recipient_user_id=${housekeeper}`
    )[0].count,
    1,
  );
  const [recleaned] = await housekeeperCall(
    (sql) => sql`select public.transition_unit_operational_task(
      ${task},'work_completed',null,5,${randomUUID()},null) as status`,
  );
  assert.equal(recleaned.status, "needs_inspection");
  assert.equal(
    (await db`select state from public.unit_operational_status where unit_id=${firstUnit}`)[0]
      .state,
    "inspection_pending",
    "completed housekeeping must remain unavailable until independent inspection",
  );
  const passKey = randomUUID();
  const [inspected] = await managerCall(
    (sql) => sql`select public.transition_unit_operational_task(
      ${task},'inspection_pass',null,6,${passKey},null) as status`,
  );
  assert.equal(inspected.status, "completed");
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
      where event_type='operations.task_completed' and recipient_user_id=${housekeeper}`
    )[0].count,
    1,
  );
  const [passReplay] = await managerCall(
    (sql) => sql`select public.transition_unit_operational_task(
      ${task},'inspection_pass',null,6,${passKey},null) as status`,
  );
  assert.equal(passReplay.status, "completed");
  assert.equal(
    (await db`select state from public.unit_operational_status where unit_id=${firstUnit}`)[0]
      .state,
    "ready",
  );
  await db`update public.bookings set status='checked_in' where id=${blockedBooking}`;
  assert.equal(
    (await db`select state from public.unit_operational_status where unit_id=${firstUnit}`)[0]
      .state,
    "occupied",
    "reservation check-in must set operational occupancy",
  );
  const [guestReadiness] = await asUser(
    guest,
    "aal1",
    (sql) => sql`select readiness from public.read_my_booking_unit_readiness(${blockedBooking})`,
  );
  assert.equal(guestReadiness.readiness, "occupied");
  await assert.rejects(
    asUser(
      housekeeper,
      "aal1",
      (sql) => sql`select readiness from public.read_my_booking_unit_readiness(${blockedBooking})`,
    ),
    /BOOKING_NOT_FOUND/,
    "a different account cannot read the booking readiness summary",
  );
  const [occupiedOperationalStatus] = await db`
    select version from public.unit_operational_status where unit_id=${firstUnit}`;
  await assert.rejects(
    managerCall(
      (sql) => sql`select public.override_unit_operational_state(
        ${firstUnit},'ready',${occupiedOperationalStatus.version},${randomUUID()},
        'Unsafe occupied-unit override')`,
    ),
    /UNIT_OPERATION_OVERRIDE_READY_UNSAFE/,
    "manual readiness override must not release an occupied unit",
  );

  const serviceRequestKey = randomUUID();
  const [serviceRequest] = await asUser(
    guest,
    "aal1",
    (sql) =>
      sql`select public.submit_my_unit_service_request(
      ${blockedBooking},${firstUnit},'maintenance','The bathroom light is out.',${serviceRequestKey}) as id`,
  );
  const [serviceRequestReplay] = await asUser(
    guest,
    "aal1",
    (sql) =>
      sql`select public.submit_my_unit_service_request(
      ${blockedBooking},${firstUnit},'maintenance','The bathroom light is out.',${serviceRequestKey}) as id`,
  );
  assert.equal(
    serviceRequestReplay.id,
    serviceRequest.id,
    "service request submission must be idempotent",
  );
  await assert.rejects(
    asUser(
      housekeeper,
      "aal1",
      (sql) =>
        sql`select public.submit_my_unit_service_request(
        ${blockedBooking},${firstUnit},'maintenance','Cross-account report.',${randomUUID()})`,
    ),
    /UNIT_SERVICE_REQUEST_BOOKING_FORBIDDEN/,
    "another signed-in user must not submit against the guest reservation",
  );
  assert.equal(
    (
      await asUser(
        guest,
        "aal1",
        (sql) =>
          sql`select count(*)::int as count from public.unit_service_requests where id=${serviceRequest.id}`,
      )
    )[0].count,
    1,
    "requester can read their own service request",
  );
  assert.equal(
    (
      await asUser(
        otherManager,
        "aal2",
        (sql) =>
          sql`select count(*)::int as count from public.unit_service_requests where id=${serviceRequest.id}`,
      )
    )[0].count,
    0,
    "another property's staff cannot read this guest request",
  );
  await assert.rejects(
    asUser(
      guest,
      "aal1",
      (sql) =>
        sql`select public.transition_unit_service_request(
        ${serviceRequest.id},'acknowledge',1,${randomUUID()},null)`,
    ),
    /UNIT_OPERATIONS_MFA_ACTIVE_IDENTITY_REQUIRED/,
    "guest cannot perform privileged service-request transitions",
  );
  const requestActionKey = randomUUID();
  const [acknowledgedRequest] = await managerCall(
    (sql) =>
      sql`select public.transition_unit_service_request(
      ${serviceRequest.id},'acknowledge',1,${requestActionKey},null) as status`,
  );
  assert.equal(acknowledgedRequest.status, "acknowledged");
  const [requestReplay] = await managerCall(
    (sql) =>
      sql`select public.transition_unit_service_request(
      ${serviceRequest.id},'acknowledge',1,${requestActionKey},null) as status`,
  );
  assert.equal(requestReplay.status, "acknowledged", "service transitions are idempotent");
  await assert.rejects(
    asUser(
      otherManager,
      "aal2",
      (sql) =>
        sql`select public.transition_unit_service_request(
        ${serviceRequest.id},'start',2,${randomUUID()},null)`,
    ),
    /UNIT_SERVICE_REQUEST_FORBIDDEN/,
    "another property's manager cannot change this request",
  );
  await assert.rejects(
    managerCall(
      (sql) =>
        sql`select public.transition_unit_service_request(
        ${serviceRequest.id},'start',1,${randomUUID()},null)`,
    ),
    /UNIT_SERVICE_REQUEST_VERSION_CONFLICT/,
    "stale service-request versions must be rejected",
  );
  await assert.rejects(
    managerCall(
      (sql) =>
        sql`select public.transition_unit_service_request(
        ${serviceRequest.id},'resolve',2,${randomUUID()},'Unstarted work cannot be resolved.')`,
    ),
    /UNIT_SERVICE_REQUEST_TRANSITION_INVALID/,
    "a request cannot be resolved before work starts",
  );
  const [startedRequest] = await managerCall(
    (sql) =>
      sql`select public.transition_unit_service_request(
      ${serviceRequest.id},'start',2,${randomUUID()},null) as status`,
  );
  assert.equal(startedRequest.status, "in_progress");
  await assert.rejects(
    managerCall(
      (sql) =>
        sql`select public.transition_unit_service_request(
        ${serviceRequest.id},'resolve',3,${randomUUID()},null)`,
    ),
    /UNIT_SERVICE_REQUEST_NOTE_REQUIRED/,
    "resolution requires a recorded operator note",
  );
  const resolveKey = randomUUID();
  const [resolvedRequest] = await managerCall(
    (sql) =>
      sql`select public.transition_unit_service_request(
      ${serviceRequest.id},'resolve',3,${resolveKey},'Replaced the failed light.') as status`,
  );
  assert.equal(resolvedRequest.status, "resolved");
  const [closedRequest] = await managerCall(
    (sql) =>
      sql`select public.transition_unit_service_request(
      ${serviceRequest.id},'close',4,${randomUUID()},null) as status`,
  );
  assert.equal(closedRequest.status, "closed");
  const reopenKey = randomUUID();
  const [reopenedRequest] = await managerCall(
    (sql) =>
      sql`select public.transition_unit_service_request(
      ${serviceRequest.id},'reopen',5,${reopenKey},'Guest reports the issue returned.') as status`,
  );
  assert.equal(reopenedRequest.status, "in_progress");
  const [reopenReplay] = await managerCall(
    (sql) =>
      sql`select public.transition_unit_service_request(
      ${serviceRequest.id},'reopen',5,${reopenKey},'Guest reports the issue returned.') as status`,
  );
  assert.equal(reopenReplay.status, "in_progress", "service reopen replay is idempotent");
  const serviceRequestHistory = await db`
      select action,from_status,to_status,request_version,note
      from public.unit_service_request_events
      where request_id=${serviceRequest.id}
      order by request_version`;
  assert.deepEqual(
    serviceRequestHistory.map((event) => ({ ...event })),
    [
      {
        action: "submitted",
        from_status: null,
        to_status: "open",
        request_version: 1,
        note: null,
      },
      {
        action: "acknowledge",
        from_status: "open",
        to_status: "acknowledged",
        request_version: 2,
        note: null,
      },
      {
        action: "start",
        from_status: "acknowledged",
        to_status: "in_progress",
        request_version: 3,
        note: null,
      },
      {
        action: "resolve",
        from_status: "in_progress",
        to_status: "resolved",
        request_version: 4,
        note: "Replaced the failed light.",
      },
      {
        action: "close",
        from_status: "resolved",
        to_status: "closed",
        request_version: 5,
        note: null,
      },
      {
        action: "reopen",
        from_status: "closed",
        to_status: "in_progress",
        request_version: 6,
        note: "Guest reports the issue returned.",
      },
    ],
    "service request lifecycle must append the complete versioned history",
  );

  const overrideKey = randomUUID();
  const [manualDirty] = await managerCall(
    (sql) =>
      sql`select public.override_unit_operational_state(
      ${overrideUnit},'dirty',1,${overrideKey},'Quality review requested a re-clean.') as state`,
  );
  assert.equal(manualDirty.state, "dirty");
  const [manualDirtyReplay] = await managerCall(
    (sql) =>
      sql`select public.override_unit_operational_state(
      ${overrideUnit},'dirty',1,${overrideKey},'Quality review requested a re-clean.') as state`,
  );
  assert.equal(manualDirtyReplay.state, "dirty", "manual override replay is idempotent");
  await assert.rejects(
    managerCall(
      (sql) =>
        sql`select public.override_unit_operational_state(
        ${overrideUnit},'ready',1,${randomUUID()},'Stale readiness approval.')`,
    ),
    /UNIT_OPERATION_OVERRIDE_VERSION_CONFLICT/,
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.unit_operational_status_events
      where unit_id=${overrideUnit} and source='manual_override'
        and reason='Quality review requested a re-clean.'`
    )[0].count,
    1,
    "manual overrides must retain a single audited reason",
  );

  const maintenanceKey = randomUUID();
  const [maintenance] = await managerCall(
    (sql) => sql`select public.create_unit_maintenance_task(
      ${secondUnit},current_date,current_date+1,'Synthetic repair',${maintenanceKey}) as id`,
  );
  const [maintenanceReplay] = await managerCall(
    (sql) => sql`select public.create_unit_maintenance_task(
      ${secondUnit},current_date,current_date+1,'Synthetic repair',${maintenanceKey}) as id`,
  );
  assert.equal(maintenanceReplay.id, maintenance.id, "maintenance creation must be idempotent");
  await assert.rejects(
    managerCall(
      (sql) => sql`select public.create_unit_maintenance_task(
        ${secondUnit},current_date,current_date+1,'Different request',${maintenanceKey})`,
    ),
    /UNIT_OPERATIONS_IDEMPOTENCY_CONFLICT/,
  );
  const [maintenanceState] = await db`
    select s.state,a.status as allocation_status from public.unit_operational_status s
    join public.unit_operational_tasks t using(unit_id)
    join public.unit_allocations a on a.id=t.blocked_allocation_id
    where t.id=${maintenance.id}`;
  assert.equal(maintenanceState.state, "out_of_service");
  assert.equal(maintenanceState.allocation_status, "active");
  const [maintenanceAssigned] = await managerCall(
    (sql) => sql`select public.transition_unit_operational_task(
      ${maintenance.id},'assign',${housekeeper},1,${randomUUID()},null) as status`,
  );
  assert.equal(maintenanceAssigned.status, "assigned");
  const [maintenanceStarted] = await housekeeperCall(
    (sql) => sql`select public.transition_unit_operational_task(
      ${maintenance.id},'start',null,2,${randomUUID()},null) as status`,
  );
  assert.equal(maintenanceStarted.status, "in_progress");
  const [maintenanceDone] = await housekeeperCall(
    (sql) => sql`select public.transition_unit_operational_task(
      ${maintenance.id},'work_completed',null,3,${randomUUID()},null) as status`,
  );
  assert.equal(maintenanceDone.status, "needs_inspection");
  const [maintenanceInspected] = await managerCall(
    (sql) => sql`select public.transition_unit_operational_task(
      ${maintenance.id},'inspection_pass',null,4,${randomUUID()},null) as status`,
  );
  assert.equal(maintenanceInspected.status, "completed");
  const [released] = await db`
    select s.state,a.status as allocation_status from public.unit_operational_status s
    join public.unit_operational_tasks t using(unit_id)
    join public.unit_allocations a on a.id=t.blocked_allocation_id
    where t.id=${maintenance.id}`;
  assert.equal(released.state, "ready");
  assert.equal(released.allocation_status, "released");
  assert.equal(
    (await db`select state from public.unit_operational_status where unit_id=${secondUnit}`)[0]
      .state,
    "ready",
    "maintenance can return the unit only after inspection and block release",
  );

  const conflictBooking = randomUUID();
  await db`
    insert into public.bookings(
      id,reference,property_id,user_id,guest_name,guest_email,guest_token_hash,status,
      arrival,departure,currency,total_minor,deposit_minor,quote
    ) values(
      ${conflictBooking},${`OPS-${conflictBooking.replaceAll("-", "").slice(0, 14).toUpperCase()}`},
      ${property},${guest},'Synthetic Guest','unit-guest@example.test','synthetic-only','confirmed',
      current_date+2,current_date+4,'USD',5000,5000,'{}'::jsonb
    )`;
  await db`insert into public.booking_units(booking_id,unit_id,unit_name)
    values(${conflictBooking},${secondUnit},'Maintenance Unit')`;
  await db`insert into public.unit_allocations(unit_id,booking_id,stay,kind,status)
    values(${secondUnit},${conflictBooking},daterange(current_date+2,current_date+4,'[)'),'booking','active')`;
  await assert.rejects(
    managerCall(
      (sql) => sql`select public.create_unit_maintenance_task(
        ${secondUnit},current_date+2,current_date+3,'Overlapping repair',${randomUUID()})`,
    ),
    /UNIT_MAINTENANCE_INVENTORY_CONFLICT/,
    "a maintenance block must not overlap an existing reservation",
  );

  const futureKey = randomUUID();
  const createFutureMaintenance = () =>
    managerCall(
      (sql) => sql`select public.create_unit_maintenance_task(
      ${secondUnit},current_date+5,current_date+6,'Future inspection',${futureKey}) as id`,
    );
  const concurrent = await Promise.all([createFutureMaintenance(), createFutureMaintenance()]);
  assert.equal(concurrent[0][0].id, concurrent[1][0].id);
  assert.equal(
    (
      await db`select count(*)::int as count from public.unit_operational_tasks
      where creation_key=${futureKey}`
    )[0].count,
    1,
  );

  const noShowBooking = randomUUID();
  const noShowKey = randomUUID();
  await db`
    insert into public.bookings(
      id,reference,property_id,user_id,guest_name,guest_email,guest_token_hash,status,
      arrival,departure,currency,total_minor,deposit_minor,quote
    ) values(
      ${noShowBooking},${`OPS-${noShowBooking.replaceAll("-", "").slice(0, 14).toUpperCase()}`},
      ${property},${guest},'Synthetic Guest','unit-guest@example.test','synthetic-only','confirmed',
      current_date-2,current_date-1,'USD',5000,5000,'{}'::jsonb
    )`;
  const [noShow] = await managerCall(
    (sql) => sql`select public.perform_staff_booking_operation(
      ${noShowBooking},'no_show',${noShowKey},false) as status`,
  );
  assert.equal(noShow.status, "no_show");
  const [noShowNotice] = await db`
    select event_key,event_type,payload from public.notification_outbox
    where booking_id=${noShowBooking} and event_type='booking.no_show'`;
  assert.equal(noShowNotice?.event_type, "booking.no_show");
  assert.equal(noShowNotice?.event_key, `booking-no-show:${noShowBooking}`);
  assert.equal(noShowNotice?.payload.propertyName, "Operations Test Stay");
  const [noShowReplay] = await managerCall(
    (sql) => sql`select public.perform_staff_booking_operation(
      ${noShowBooking},'no_show',${noShowKey},false) as status`,
  );
  assert.equal(noShowReplay.status, "no_show");
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
        where booking_id=${noShowBooking} and event_type='booking.no_show'`
    )[0].count,
    1,
    "idempotent no-show replay must not duplicate the customer notice",
  );

  const demoNoShowBooking = randomUUID();
  await db`
    insert into public.bookings(
      id,reference,property_id,user_id,guest_name,guest_email,guest_token_hash,status,
      arrival,departure,currency,total_minor,deposit_minor,quote,is_demo
    ) values(
      ${demoNoShowBooking},${`OPS-${demoNoShowBooking.replaceAll("-", "").slice(0, 14).toUpperCase()}`},
      ${property},${guest},'Synthetic Guest','unit-guest@example.test','synthetic-only','confirmed',
      current_date-2,current_date-1,'USD',5000,5000,'{}'::jsonb,true
    )`;
  await managerCall(
    (sql) => sql`select public.perform_staff_booking_operation(
      ${demoNoShowBooking},'no_show',${randomUUID()},false)`,
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.notification_outbox
        where booking_id=${demoNoShowBooking} and event_type='booking.no_show'`
    )[0].count,
    0,
    "demo no-show events must not enqueue customer email",
  );

  console.log(
    "PASS housekeeping, maintenance, unit readiness, guest service requests, and no-show operations: atomic checkout tasks, six-state readiness, reasoned versioned override, RLS/ACL isolation, MFA-protected staff lifecycle, idempotency and complete append-only request history, inspection/rework, block-safe return to service, transactional task notices, and no-show inventory release",
  );
}
