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
const advancedOperationsProposal = readFileSync(
  new URL(
    "../docs/managed-proposals/034_advanced_property_operations_and_guest_privacy.sql",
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
  await db.unsafe(advancedOperationsProposal);
  const [workOrderDefaultTrigger] = await db`
    select count(*)::int as count from pg_catalog.pg_trigger
    where tgrelid='public.unit_operational_tasks'::regclass
      and tgname='unit_work_order_defaults' and not tgisinternal and tgenabled='O'`;
  assert.equal(
    workOrderDefaultTrigger.count,
    1,
    "legacy task inserts must receive advanced defaults",
  );
  const [advancedTablePrivileges] = await db`
    select
      has_table_privilege('authenticated','public.property_assets','select') as staff_asset_read,
      has_table_privilege('service_role','public.property_assets','select') as service_asset_read,
      has_table_privilege('service_role','public.property_asset_events','select') as service_asset_history_read,
      has_table_privilege('service_role','public.unit_task_assignment_events','select') as service_assignment_read,
      has_table_privilege('service_role','public.unit_work_order_attachments','select') as service_attachment_read,
      has_table_privilege('authenticated','public.unit_work_order_attachments','insert') as direct_attachment_write`;
  assert.equal(advancedTablePrivileges.staff_asset_read, true);
  assert.equal(advancedTablePrivileges.service_asset_read, false);
  assert.equal(advancedTablePrivileges.service_asset_history_read, false);
  assert.equal(advancedTablePrivileges.service_assignment_read, false);
  assert.equal(advancedTablePrivileges.service_attachment_read, false);
  assert.equal(advancedTablePrivileges.direct_attachment_write, false);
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
  const secondHousekeeper = randomUUID();
  const otherManager = randomUUID();
  const guest = randomUUID();
  await db`
    insert into auth.users(id,email,email_confirmed_at,is_anonymous) values
      (${manager},'unit-manager@example.test',clock_timestamp(),false),
      (${housekeeper},'unit-housekeeper@example.test',clock_timestamp(),false),
      (${secondHousekeeper},'unit-housekeeper-two@example.test',clock_timestamp(),false),
      (${otherManager},'unit-other-manager@example.test',clock_timestamp(),false),
      (${guest},'unit-guest@example.test',clock_timestamp(),false)`;
  await db`
    insert into auth.mfa_factors(user_id,factor_type,status) values
      (${manager},'totp','verified'),(${housekeeper},'totp','verified'),
      (${secondHousekeeper},'totp','verified'),
      (${otherManager},'totp','verified')`;

  const destination = randomUUID();
  const property = randomUUID();
  const otherProperty = randomUUID();
  const firstUnit = randomUUID();
  const secondUnit = randomUUID();
  const overrideUnit = randomUUID();
  const workOrderUnit = randomUUID();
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
  // Keep synthetic booking and work-order dates in the property's local date,
  // not the disposable PostgreSQL server's timezone (which can differ around
  // UTC midnight on developer machines).
  const [{ operationsToday }] = await db`
    select (clock_timestamp() at time zone 'UTC')::date::text as "operationsToday"`;
  await db`
    insert into public.units(id,property_id,name,base_price_minor)
    values(${firstUnit},${property},'Turnover Unit',9000),
      (${secondUnit},${property},'Maintenance Unit',9000),
      (${overrideUnit},${property},'Readiness Override Unit',9000),
      (${workOrderUnit},${property},'Work Order Unit',9000)`;
  await db`
    insert into public.user_roles(user_id,role,property_id) values
      (${manager},'admin',${property}),(${housekeeper},'housekeeping',${property}),
      (${secondHousekeeper},'housekeeping',${property}),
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
      ${operationsToday}::date-1,${operationsToday}::date,'USD',5000,5000,'{}'::jsonb
    )`;
  await db`insert into public.booking_units(booking_id,unit_id,unit_name)
    values(${booking},${firstUnit},'Turnover Unit')`;
  const readinessBooking = randomUUID();
  await db`insert into public.bookings(
    id,reference,property_id,user_id,guest_name,guest_email,guest_token_hash,status,
    arrival,departure,currency,total_minor,deposit_minor,quote
  ) values(
    ${readinessBooking},${`OPS-${readinessBooking.replaceAll("-", "").slice(0, 14).toUpperCase()}`},
    ${property},${guest},'Synthetic Readiness Guest','unit-guest@example.test','synthetic-only',
    'confirmed',${operationsToday}::date+2,${operationsToday}::date+4,'USD',5000,5000,'{}'::jsonb
  )`;
  await db`insert into public.booking_units(booking_id,unit_id,unit_name) values
    (${readinessBooking},${overrideUnit},'Readiness Unit A'),
    (${readinessBooking},${secondUnit},'Readiness Unit B')`;
  await db`insert into public.unit_allocations(unit_id,booking_id,stay,kind,status)
    values(${firstUnit},${booking},daterange(${operationsToday}::date-1,${operationsToday}::date,'[)'),'booking','active')`;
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
      ${operationsToday}::date,${operationsToday}::date+1,'USD',5000,5000,'{}'::jsonb
    )`;
  await db`insert into public.booking_units(booking_id,unit_id,unit_name)
    values(${blockedBooking},${firstUnit},'Turnover Unit')`;
  await db`insert into public.unit_allocations(unit_id,booking_id,stay,kind,status)
    values(${firstUnit},${blockedBooking},daterange(${operationsToday}::date,${operationsToday}::date+1,'[)'),'booking','active')`;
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
  const [allReadyReadiness] = await asUser(
    guest,
    "aal1",
    (sql) => sql`select readiness from public.read_my_booking_unit_readiness(${readinessBooking})`,
  );
  assert.equal(allReadyReadiness.readiness, "ready", "a complete multi-unit booking can be ready");
  await db`delete from public.unit_operational_status where unit_id=${secondUnit}`;
  const [missingUnitReadiness] = await asUser(
    guest,
    "aal1",
    (sql) => sql`select readiness from public.read_my_booking_unit_readiness(${readinessBooking})`,
  );
  assert.equal(missingUnitReadiness.readiness, "preparing", "a missing unit state is never ready");
  await db`insert into public.unit_operational_status(unit_id,state) values(${secondUnit},'ready')`;
  await db`alter table public.unit_operational_status drop constraint unit_operational_status_state_check`;
  await db`alter table public.unit_operational_status disable trigger unit_operational_state_history_capture`;
  await db`update public.unit_operational_status set state='unknown' where unit_id=${secondUnit}`;
  const [unknownUnitReadiness] = await asUser(
    guest,
    "aal1",
    (sql) => sql`select readiness from public.read_my_booking_unit_readiness(${readinessBooking})`,
  );
  assert.equal(unknownUnitReadiness.readiness, "preparing", "an unknown unit state is never ready");
  await db`update public.unit_operational_status set state='ready' where unit_id=${secondUnit}`;
  await db`alter table public.unit_operational_status enable trigger unit_operational_state_history_capture`;
  await db`alter table public.unit_operational_status add constraint unit_operational_status_state_check
    check (state in ('clean','dirty','inspection_pending','ready','occupied','out_of_service'))`;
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
    0,
    "renters cannot directly read request rows, even for their own booking",
  );
  assert.equal(
    (
      await asUser(
        guest,
        "aal2",
        (sql) => sql`select count(*)::int as count
        from public.unit_service_request_events where request_id=${serviceRequest.id}`,
      )
    )[0].count,
    0,
    "renters cannot directly read internal service-request notes or staff identities at AAL2",
  );
  assert.equal(
    (
      await managerCall(
        (sql) => sql`select count(*)::int as count
        from public.unit_service_requests where id=${serviceRequest.id}`,
        "aal1",
      )
    )[0].count,
    0,
    "staff direct service-request reads require AAL2",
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
  const [guestSafeHistory] = await asUser(
    guest,
    "aal1",
    (sql) => sql`select * from public.read_my_unit_service_request_history(${blockedBooking})
      where request_id=${serviceRequest.id}`,
  );
  assert.equal(guestSafeHistory.status, "in_progress");
  assert.equal(guestSafeHistory.history.length, 6);
  assert.equal(JSON.stringify(guestSafeHistory).includes("Replaced the failed light."), false);
  assert.equal(JSON.stringify(guestSafeHistory).includes(manager), false);
  assert.deepEqual(
    Object.keys(guestSafeHistory).sort(),
    [
      "booking_id",
      "created_at",
      "description",
      "history",
      "request_id",
      "request_type",
      "status",
      "unit_id",
      "updated_at",
    ].sort(),
    "the guest history projection only returns explicitly allowlisted fields",
  );
  assert.equal(
    (
      await asUser(
        guest,
        "aal2",
        (sql) => sql`select count(*)::int as count
      from public.unit_service_requests where id=${serviceRequest.id}`,
      )
    )[0].count,
    0,
    "a renter cannot read the raw request row through PostgREST, even for their own booking",
  );
  assert.equal(
    (
      await asUser(
        guest,
        "aal2",
        (sql) => sql`select count(*)::int as count
      from public.unit_service_request_events where request_id=${serviceRequest.id}`,
      )
    )[0].count,
    0,
    "a renter cannot read internal request notes or actor identities through PostgREST",
  );
  assert.equal(
    (
      await managerCall(
        (sql) => sql`select count(*)::int as count
      from public.unit_service_request_events where request_id=${serviceRequest.id}`,
        "aal1",
      )
    )[0].count,
    0,
    "staff without AAL2 cannot read operational event notes",
  );
  assert.equal(
    (
      await asUser(
        otherManager,
        "aal2",
        (sql) => sql`select count(*)::int as count
      from public.unit_service_request_events where request_id=${serviceRequest.id}`,
      )
    )[0].count,
    0,
    "staff scoped to another property cannot read request history",
  );
  await assert.rejects(
    asUser(
      guest,
      "aal1",
      (sql) => sql`select * from public.read_my_unit_service_request_history(${randomUUID()})`,
    ),
    /BOOKING_NOT_FOUND/,
    "guest history cannot be read across bookings",
  );
  assert.equal(
    (
      await managerCall(
        (sql) => sql`select count(*)::int as count
        from public.unit_service_request_events where request_id=${serviceRequest.id}`,
      )
    )[0].count,
    6,
    "property staff can read internal request history only with AAL2",
  );

  const assetCreateKey = randomUUID();
  const assetNextServiceAt = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString();
  const assetCreateArgs = (sql) => sql`select public.manage_property_asset(
    'create',${property},null,${workOrderUnit},'Water heater','appliance','Utility closet',
    'good','active','warranty-ref-synthetic','service-ref-synthetic',
    ${assetNextServiceAt},180,null,${assetCreateKey},'Synthetic asset registration') as id`;
  const [asset] = await managerCall(assetCreateArgs);
  const [assetReplay] = await managerCall(assetCreateArgs);
  assert.equal(assetReplay.id, asset.id, "equipment registration is idempotent");
  assert.equal(
    (
      await managerCall(
        (sql) => sql`select count(*)::int as count
    from public.property_asset_events where asset_id=${asset.id}`,
      )
    )[0].count,
    1,
    "equipment registration is audited once",
  );
  const inspectAssetKey = randomUUID();
  const inspectAsset = (sql) => sql`select public.manage_property_asset(
    'inspect',${property},${asset.id},null,null,null,null,'good',null,null,null,null,null,
    1,${inspectAssetKey},'Synthetic inspection passed') as id`;
  const [inspectedAsset] = await managerCall(inspectAsset);
  const [inspectionReplay] = await managerCall(inspectAsset);
  assert.equal(inspectedAsset.id, asset.id);
  assert.equal(inspectionReplay.id, asset.id, "equipment inspection replay is idempotent");
  assert.equal(
    (
      await db`select version,last_inspected_at from public.property_assets
    where id=${asset.id}`
    )[0].version,
    2,
    "equipment inspection advances its version",
  );
  await assert.rejects(
    managerCall(
      (sql) => sql`select public.manage_property_asset(
    'inspect',${property},${asset.id},null,null,null,null,'poor',null,null,null,null,null,
    2,${inspectAssetKey},'Changed replay payload')`,
    ),
    /PROPERTY_ASSET_IDEMPOTENCY_CONFLICT/,
    "asset operation keys cannot be reused with changed inspection data",
  );
  await assert.rejects(
    managerCall(
      (sql) => sql`select public.manage_property_asset(
    'inspect',${property},${asset.id},null,null,null,null,'good','out_of_service',null,null,null,null,
    2,${randomUUID()},'Inspection cannot edit unrelated equipment status')`,
    ),
    /PROPERTY_ASSET_INPUT_INVALID/,
    "inspection commands cannot smuggle unrelated asset changes",
  );
  const serviceScheduleKey = randomUUID();
  const nextServiceAt = new Date(Date.now() + 120 * 24 * 60 * 60 * 1000).toISOString();
  const scheduleAssetService = (sql) => sql`select public.manage_property_asset(
    'service_schedule',${property},${asset.id},null,null,null,null,null,null,null,null,
    ${nextServiceAt},90,2,${serviceScheduleKey},'Synthetic preventive service schedule') as id`;
  await managerCall(scheduleAssetService);
  await managerCall(scheduleAssetService);
  assert.equal(
    (
      await db`select version,service_interval_days from public.property_assets
      where id=${asset.id}`
    )[0].version,
    3,
    "service scheduling is idempotent and versioned",
  );
  const updateAssetKey = randomUUID();
  const updateAsset = (sql) => sql`select public.manage_property_asset(
    'update',${property},${asset.id},null,'Water heater east','appliance','Service closet',
    'good','active',null,null,null,null,3,${updateAssetKey},'Corrected equipment location') as id`;
  await managerCall(updateAsset);
  await managerCall(updateAsset);
  assert.equal(
    (await db`select version,location from public.property_assets where id=${asset.id}`)[0].version,
    4,
    "asset edits are idempotent and retain the latest version",
  );
  assert.equal(
    (
      await asUser(
        otherManager,
        "aal2",
        (sql) => sql`select count(*)::int as count
    from public.property_assets where id=${asset.id}`,
      )
    )[0].count,
    0,
    "equipment cannot be listed across property tenants",
  );
  assert.equal(
    (
      await asUser(
        guest,
        "aal2",
        (sql) => sql`select count(*)::int as count
    from public.property_assets where id=${asset.id}`,
      )
    )[0].count,
    0,
    "renters cannot read staff equipment inventory",
  );
  assert.equal(
    (
      await managerCall(
        (sql) => sql`select count(*)::int as count
    from public.property_assets where id=${asset.id}`,
        "aal1",
      )
    )[0].count,
    0,
    "staff must have fresh AAL2 to read equipment inventory",
  );
  await assert.rejects(
    asUser(
      otherManager,
      "aal2",
      (sql) => sql`select public.manage_property_asset(
    'inspect',${property},${asset.id},null,null,null,null,'good',null,null,null,null,null,
    2,${randomUUID()},'Cross-property inspection attempt')`,
    ),
    /PROPERTY_ASSET_FORBIDDEN/,
  );
  const workOrderKey = randomUUID();
  const workOrderArgs = (sql, key, priority = "high") => sql`select public.create_unit_work_order(
    ${workOrderUnit},${operationsToday}::date+3,${operationsToday}::date+4,'Inspect water heater','preventive',${priority},
    'medium',(((${operationsToday}::date)+3)::timestamp+interval '12 hours'),120,true,
    ${asset.id},${key}) as id`;
  const [createdWorkOrder] = await managerCall((sql) => workOrderArgs(sql, workOrderKey));
  const [workOrderReplay] = await managerCall((sql) => workOrderArgs(sql, workOrderKey));
  assert.equal(workOrderReplay.id, createdWorkOrder.id, "work-order creation is idempotent");
  await assert.rejects(
    managerCall((sql) => workOrderArgs(sql, workOrderKey, "urgent")),
    /UNIT_WORK_ORDER_IDEMPOTENCY_CONFLICT/,
    "reusing a work-order key for different metadata is rejected",
  );
  const [workOrderRow] = await managerCall(
    (sql) => sql`select work_order_reference,work_order_state,
    category,priority,severity,estimated_minutes,property_timezone,asset_id
    from public.unit_operational_tasks where id=${createdWorkOrder.id}`,
  );
  assert.match(workOrderRow.work_order_reference, /^WO-[A-F0-9]{16}$/);
  assert.equal(workOrderRow.work_order_state, "pending");
  assert.equal(workOrderRow.category, "preventive");
  assert.equal(workOrderRow.priority, "high");
  assert.equal(workOrderRow.severity, "medium");
  assert.equal(workOrderRow.estimated_minutes, 120);
  assert.equal(workOrderRow.property_timezone, "UTC");
  assert.equal(workOrderRow.asset_id, asset.id);
  const [assignedWorkOrder] = await managerCall(
    (sql) => sql`select public.transition_unit_operational_task(
    ${createdWorkOrder.id},'assign',${housekeeper},1,${randomUUID()},null) as status`,
  );
  assert.equal(assignedWorkOrder.status, "assigned");
  assert.equal(
    (
      await managerCall(
        (sql) => sql`select count(*)::int as count
      from public.unit_task_assignment_events where task_id=${createdWorkOrder.id}`,
      )
    )[0].count,
    1,
    "assignment changes append property-scoped history",
  );
  const [assignmentAudit] = await managerCall(
    (sql) => sql`select actor_user_id,assignee_id
    from public.unit_task_assignment_events where task_id=${createdWorkOrder.id}`,
  );
  assert.equal(
    assignmentAudit.actor_user_id,
    manager,
    "assignment history records the authenticated actor",
  );
  const assignmentRace = await Promise.allSettled([
    managerCall(
      (sql) => sql`select public.transition_unit_operational_task(
      ${createdWorkOrder.id},'assign',${secondHousekeeper},2,${randomUUID()},null)`,
    ),
    managerCall(
      (sql) => sql`select public.transition_unit_operational_task(
      ${createdWorkOrder.id},'assign',${manager},2,${randomUUID()},null)`,
    ),
  ]);
  assert.equal(
    assignmentRace.filter((result) => result.status === "fulfilled").length,
    1,
    "concurrent assignments accept only one writer for a task version",
  );
  assert.equal(
    assignmentRace.filter((result) => result.status === "rejected").length,
    1,
    "the competing stale assignment is rejected",
  );
  assert.equal(
    (
      await managerCall(
        (sql) => sql`select count(*)::int as count
      from public.unit_task_assignment_events where task_id=${createdWorkOrder.id}`,
      )
    )[0].count,
    2,
    "both successful assignment versions are retained in history",
  );
  assert.equal(
    (
      await managerCall(
        (sql) => sql`select count(*)::int as count
      from public.unit_task_assignment_events where task_id=${createdWorkOrder.id}
        and actor_user_id=${manager}`,
      )
    )[0].count,
    2,
    "reassignment history records the authenticated actor for every version",
  );
  const scheduleConflictBooking = randomUUID();
  await db`insert into public.bookings(
    id,reference,property_id,user_id,guest_name,guest_email,guest_token_hash,status,
    arrival,departure,currency,total_minor,deposit_minor,quote
  ) values(
    ${scheduleConflictBooking},${`OPS-${scheduleConflictBooking.replaceAll("-", "").slice(0, 14).toUpperCase()}`},
    ${property},${guest},'Synthetic Conflict Guest','unit-guest@example.test','synthetic-only','confirmed',
    ${operationsToday}::date+7,${operationsToday}::date+9,'USD',5000,5000,'{}'::jsonb
  )`;
  await db`insert into public.booking_units(booking_id,unit_id,unit_name)
    values(${scheduleConflictBooking},${workOrderUnit},'Work Order Unit')`;
  await db`insert into public.unit_allocations(unit_id,booking_id,stay,kind,status)
    values(${workOrderUnit},${scheduleConflictBooking},daterange(${operationsToday}::date+7,${operationsToday}::date+9,'[)'),
      'booking','active')`;
  await assert.rejects(
    managerCall(
      (sql) => sql`select public.update_unit_work_order_schedule(
    ${createdWorkOrder.id},(((${operationsToday}::date)+7)::timestamp+interval '10 hours'),
    (((${operationsToday}::date)+7)::timestamp+interval '15 hours'),'urgent','high',180,
    3,${randomUUID()},'Synthetic overlapping reservation test')`,
    ),
    /UNIT_MAINTENANCE_INVENTORY_CONFLICT/,
    "work-order rescheduling cannot reserve dates already held by a guest booking",
  );
  const [scheduledWorkOrder] = await managerCall(
    (sql) => sql`select public.update_unit_work_order_schedule(
    ${createdWorkOrder.id},(((${operationsToday}::date)+3)::timestamp+interval '10 hours'),
    (((${operationsToday}::date)+3)::timestamp+interval '15 hours'),'urgent','high',180,
    3,${randomUUID()},'Vendor confirmed the maintenance window.') as version`,
  );
  assert.equal(scheduledWorkOrder.version, 4);
  const cancelKey = randomUUID();
  const [cancelledWorkOrder] = await managerCall(
    (sql) => sql`select public.control_unit_work_order(
    ${createdWorkOrder.id},'cancel',4,${cancelKey},'Replacement part is unavailable.') as status`,
  );
  assert.equal(cancelledWorkOrder.status, "cancelled");
  const [cancelAudit] = await managerCall(
    (sql) => sql`select from_status,to_status,note
    from public.unit_operational_task_events where task_id=${createdWorkOrder.id}
      and action='cancel'`,
  );
  assert.equal(
    cancelAudit.from_status,
    "assigned",
    "cancellation audit records the prior task state",
  );
  assert.equal(cancelAudit.to_status, "cancelled");
  assert.equal(
    (
      await db`select work_order_state from public.unit_operational_tasks
    where id=${createdWorkOrder.id}`
    )[0].work_order_state,
    "cancelled",
  );
  assert.equal(
    (
      await db`select status from public.unit_allocations
    where id=(select blocked_allocation_id from public.unit_operational_tasks where id=${createdWorkOrder.id})`
    )[0].status,
    "released",
  );
  const [reopenedWorkOrder] = await managerCall(
    (sql) => sql`select public.control_unit_work_order(
    ${createdWorkOrder.id},'reopen',5,${randomUUID()},'Replacement part received.') as status`,
  );
  assert.equal(reopenedWorkOrder.status, "pending");
  assert.equal(
    (
      await db`select status from public.unit_allocations
    where id=(select blocked_allocation_id from public.unit_operational_tasks where id=${createdWorkOrder.id})`
    )[0].status,
    "active",
    "reopening reestablishes the protected inventory block",
  );
  const [retiredAsset] = await managerCall(
    (sql) => sql`select public.manage_property_asset(
    'retire',${property},${asset.id},null,null,null,null,null,null,null,null,null,null,
    4,${randomUUID()},'Synthetic equipment lifecycle ended') as id`,
  );
  assert.equal(retiredAsset.id, asset.id);
  assert.equal(
    (await db`select operational_status from public.property_assets where id=${asset.id}`)[0]
      .operational_status,
    "retired",
    "retired equipment remains available in historical records",
  );
  assert.equal(
    (
      await managerCall(
        (sql) => sql`select count(*)::int as count
    from public.property_asset_events where asset_id=${asset.id}`,
      )
    )[0].count,
    5,
    "creation, inspection, service schedule, update and retirement have append-only audit events",
  );

  const conversionRequestKey = randomUUID();
  const [conversionRequest] = await asUser(
    guest,
    "aal1",
    (sql) => sql`select public.submit_my_unit_service_request(
    ${readinessBooking},${overrideUnit},'maintenance','Synthetic fan service request.',${conversionRequestKey}) as id`,
  );
  const convert = (sql, key) => sql`select public.convert_unit_service_request_to_work_order(
    ${conversionRequest.id},${operationsToday}::date+5,${operationsToday}::date+6,'appliance','normal','low',
    (((${operationsToday}::date)+5)::timestamp+interval '12 hours'),60,${key}) as id`;
  const [convertedWorkOrder] = await managerCall((sql) => convert(sql, randomUUID()));
  const [convertedWorkOrderReplay] = await managerCall((sql) => convert(sql, randomUUID()));
  assert.equal(
    convertedWorkOrderReplay.id,
    convertedWorkOrder.id,
    "converting a guest request creates at most one work order",
  );
  assert.equal(
    (
      await db`select count(*)::int as count from public.unit_operational_tasks
    where source_service_request_id=${conversionRequest.id}`
    )[0].count,
    1,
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
        ${secondUnit},${operationsToday}::date,${operationsToday}::date+1,'Synthetic repair',${maintenanceKey}) as id`,
  );
  const [maintenanceReplay] = await managerCall(
    (sql) => sql`select public.create_unit_maintenance_task(
        ${secondUnit},${operationsToday}::date,${operationsToday}::date+1,'Synthetic repair',${maintenanceKey}) as id`,
  );
  assert.equal(maintenanceReplay.id, maintenance.id, "maintenance creation must be idempotent");
  await assert.rejects(
    managerCall(
      (sql) => sql`select public.create_unit_maintenance_task(
        ${secondUnit},${operationsToday}::date,${operationsToday}::date+1,'Different request',${maintenanceKey})`,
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
      ${operationsToday}::date+2,${operationsToday}::date+4,'USD',5000,5000,'{}'::jsonb
    )`;
  await db`insert into public.booking_units(booking_id,unit_id,unit_name)
    values(${conflictBooking},${secondUnit},'Maintenance Unit')`;
  await db`insert into public.unit_allocations(unit_id,booking_id,stay,kind,status)
    values(${secondUnit},${conflictBooking},daterange(${operationsToday}::date+2,${operationsToday}::date+4,'[)'),'booking','active')`;
  await assert.rejects(
    managerCall(
      (sql) => sql`select public.create_unit_maintenance_task(
        ${secondUnit},${operationsToday}::date+2,${operationsToday}::date+3,'Overlapping repair',${randomUUID()})`,
    ),
    /UNIT_MAINTENANCE_INVENTORY_CONFLICT/,
    "a maintenance block must not overlap an existing reservation",
  );

  const futureKey = randomUUID();
  const createFutureMaintenance = () =>
    managerCall(
      (sql) => sql`select public.create_unit_maintenance_task(
      ${secondUnit},${operationsToday}::date+5,${operationsToday}::date+6,'Future inspection',${futureKey}) as id`,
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
      ${operationsToday}::date-2,${operationsToday}::date-1,'USD',5000,5000,'{}'::jsonb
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
      ${operationsToday}::date-2,${operationsToday}::date-1,'USD',5000,5000,'{}'::jsonb,true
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

  await db`update public.properties set timezone='America/New_York' where id=${property}`;
  await assert.rejects(
    managerCall(
      (sql) => sql`select public.create_unit_work_order(
      ${workOrderUnit},date '2027-03-14',date '2027-03-15','DST gap check','preventive',
      'normal','low',timestamp '2027-03-14 02:30',60,true,null,${randomUUID()})`,
    ),
    /UNIT_WORK_ORDER_LOCAL_TIME_INVALID/,
    "a nonexistent property-local DST time is rejected rather than silently shifted",
  );
  const [timezoneWorkOrder] = await managerCall(
    (sql) => sql`select public.create_unit_work_order(
    ${workOrderUnit},date '2027-03-14',date '2027-03-15','DST valid-time check','preventive',
    'normal','low',timestamp '2027-03-14 03:30',60,true,null,${randomUUID()}) as id`,
  );
  assert.equal(
    (
      await db`select due_at from public.unit_operational_tasks where id=${timezoneWorkOrder.id}`
    )[0].due_at.toISOString(),
    "2027-03-14T07:30:00.000Z",
    "valid property-local scheduling is stored as the correct UTC instant after the DST boundary",
  );

  console.log(
    "PASS property operations: atomic checkout tasks, fail-closed multi-unit readiness, sanitized guest history and direct-read denial, property/AAL2 isolation, idempotent asset lifecycle and retained audit history, work-order scheduling and reassignment concurrency, reservation conflict protection, cancel/reopen inventory blocks, request conversion, inspection controls, and property-local DST validation",
  );
}
