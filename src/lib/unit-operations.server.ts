import type { Caller } from "./access.server";
import { requireStaff } from "./access.server";
import { currentPolicy, limitActions, securityEvent } from "./policy.server";

export function unitOperationsReady() {
  return process.env["MANAGED_UNIT_OPERATIONS_RPC_READY"] === "true" && currentPolicy().allowed;
}

export function unitAssignmentDirectoryReady() {
  return (
    process.env["MANAGED_UNIT_ASSIGNMENT_DIRECTORY_READY"] === "true" && currentPolicy().allowed
  );
}

export function unitOperationsLifecycleReady() {
  return process.env["MANAGED_UNIT_LIFECYCLE_RPC_READY"] === "true" && unitOperationsReady();
}

export function unitOperationsAdvancedReady() {
  return (
    process.env["MANAGED_UNIT_ADVANCED_OPERATIONS_READY"] === "true" &&
    unitOperationsLifecycleReady()
  );
}

export type UnitOperationalState =
  "clean" | "dirty" | "inspection_pending" | "ready" | "occupied" | "out_of_service";

export type UnitOperationalStateEvent = {
  id: number;
  unit_id: string;
  source: "task" | "booking" | "manual_override" | "system";
  from_state: UnitOperationalState;
  to_state: UnitOperationalState;
  reason: string;
  created_at: string;
};

export type UnitOperationsData = Awaited<ReturnType<typeof loadUnitOperations>>;

export type UnitOperationalTask = {
  id: string;
  unit_id: string;
  property_id: string;
  booking_id: string | null;
  task_type: "housekeeping" | "maintenance";
  status: "pending" | "assigned" | "in_progress" | "needs_inspection" | "completed";
  title: string;
  scheduled_for: string;
  assigned_user_id: string | null;
  work_order_reference?: string | null;
  work_order_state?: string;
  category?: string;
  priority?: "low" | "normal" | "high" | "urgent";
  severity?: "low" | "medium" | "high" | "critical" | null;
  due_at?: string;
  estimated_minutes?: number;
  property_timezone?: string;
  started_at?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  version: number;
  unit_name: string;
  property_name: string;
  history: UnitOperationalTaskEvent[];
};

export type UnitOperationalTaskEvent = {
  id: number;
  task_id: string;
  action: string;
  from_status: string | null;
  to_status: string;
  note: string | null;
  task_version: number;
  created_at: string;
};

export type UnitOperationsUnit = {
  id: string;
  property_id: string;
  name: string;
  property_name: string;
  property_timezone: string;
  state: UnitOperationalState | null;
  operational_version: number | null;
  operational_updated_at: string | null;
  history: UnitOperationalStateEvent[];
};

export type UnitServiceRequestEvent = {
  id: number;
  request_id: string;
  action: string;
  from_status: string | null;
  to_status: string;
  note: string | null;
  request_version: number;
  created_at: string;
};

export type UnitServiceRequest = {
  id: string;
  booking_id: string;
  unit_id: string;
  request_type: "maintenance" | "housekeeping" | "amenity" | "other";
  description: string;
  status: "open" | "acknowledged" | "in_progress" | "resolved" | "closed";
  version: number;
  created_at: string;
  unit_name: string;
  property_name: string;
  history: UnitServiceRequestEvent[];
};

export type UnitOperationsAssignee = {
  property_id: string;
  user_id: string;
  display_name: string;
  role: string;
};

export type UnitPropertyAsset = {
  id: string;
  property_id: string;
  unit_id: string | null;
  asset_name: string;
  category: string;
  location: string | null;
  condition: "unknown" | "good" | "fair" | "poor" | "unsafe";
  operational_status: "active" | "needs_service" | "out_of_service" | "retired";
  next_service_at: string | null;
  service_reference: string | null;
  warranty_reference: string | null;
  version: number;
};

export type UnitPropertyAssetEvent = {
  id: number;
  asset_id: string;
  actor_user_id: string | null;
  action: "created" | "updated" | "inspected" | "service_scheduled" | "retired";
  from_condition: UnitPropertyAsset["condition"] | null;
  to_condition: UnitPropertyAsset["condition"];
  from_status: UnitPropertyAsset["operational_status"] | null;
  to_status: UnitPropertyAsset["operational_status"];
  reason: string;
  asset_version: number;
  created_at: string;
};

export type UnitTaskAssignmentEvent = {
  id: number;
  task_id: string;
  previous_assignee_id: string | null;
  assignee_id: string | null;
  task_version: number;
  created_at: string;
};

type RpcError = { message?: string };
type TaskReader = {
  from(name: "unit_operational_tasks"): {
    select(columns: string): {
      order(
        column: "scheduled_for",
        options: { ascending: boolean },
      ): {
        limit(count: number): Promise<{
          data: Array<
            Omit<UnitOperationalTask, "unit_name" | "property_name" | "property_id" | "history">
          > | null;
          error: RpcError | null;
        }>;
      };
    };
  };
  from(name: "unit_operational_task_events"): {
    select(columns: string): {
      in(
        column: "task_id",
        values: string[],
      ): {
        order(
          column: "created_at",
          options: { ascending: boolean },
        ): {
          order(
            column: "id",
            options: { ascending: boolean },
          ): {
            range(
              from: number,
              to: number,
            ): Promise<{
              data: UnitOperationalTaskEvent[] | null;
              error: RpcError | null;
            }>;
          };
        };
      };
    };
  };
  from(name: "unit_operational_status"): {
    select(columns: string): {
      in(
        column: "unit_id",
        values: string[],
      ): Promise<{
        data: Array<{
          unit_id: string;
          state: UnitOperationalState;
          version: number;
          updated_at: string;
        }> | null;
        error: RpcError | null;
      }>;
    };
  };
  from(name: "unit_operational_status_events"): {
    select(columns: string): {
      in(
        column: "unit_id",
        values: string[],
      ): {
        order(
          column: "created_at",
          options: { ascending: boolean },
        ): {
          order(
            column: "id",
            options: { ascending: boolean },
          ): {
            range(
              from: number,
              to: number,
            ): Promise<{ data: UnitOperationalStateEvent[] | null; error: RpcError | null }>;
          };
        };
      };
    };
  };
  from(name: "unit_service_requests"): {
    select(columns: string): {
      order(
        column: "created_at",
        options: { ascending: boolean },
      ): {
        limit(count: number): Promise<{
          data: Array<Omit<UnitServiceRequest, "unit_name" | "property_name" | "history">> | null;
          error: RpcError | null;
        }>;
      };
    };
  };
  from(name: "unit_service_request_events"): {
    select(columns: string): {
      in(
        column: "request_id",
        values: string[],
      ): {
        order(
          column: "created_at",
          options: { ascending: boolean },
        ): {
          order(
            column: "id",
            options: { ascending: boolean },
          ): {
            range(
              from: number,
              to: number,
            ): Promise<{ data: UnitServiceRequestEvent[] | null; error: RpcError | null }>;
          };
        };
      };
    };
  };
  from(name: "property_assets"): {
    select(columns: string): {
      order(
        column: "asset_name",
        options: { ascending: boolean },
      ): {
        limit(count: number): Promise<{ data: UnitPropertyAsset[] | null; error: RpcError | null }>;
      };
    };
  };
  from(name: "unit_task_assignment_events"): {
    select(columns: string): {
      order(
        column: "created_at",
        options: { ascending: boolean },
      ): {
        limit(
          count: number,
        ): Promise<{ data: UnitTaskAssignmentEvent[] | null; error: RpcError | null }>;
      };
    };
  };
  from(name: "property_asset_events"): {
    select(columns: string): {
      in(
        column: "asset_id",
        values: string[],
      ): {
        order(
          column: "created_at",
          options: { ascending: boolean },
        ): {
          limit(
            count: number,
          ): Promise<{ data: UnitPropertyAssetEvent[] | null; error: RpcError | null }>;
        };
      };
    };
  };
  rpc(
    name:
      | "create_unit_maintenance_task"
      | "create_unit_work_order"
      | "update_unit_work_order_schedule"
      | "control_unit_work_order"
      | "manage_property_asset"
      | "transition_unit_operational_task"
      | "list_unit_operation_assignees"
      | "override_unit_operational_state"
      | "transition_unit_service_request"
      | "submit_my_unit_service_request",
    args: Record<string, unknown>,
  ): Promise<{ data: unknown; error: RpcError | null }>;
};

function reader(caller: Caller) {
  return caller.supabase as unknown as TaskReader;
}

function readyOrThrow() {
  if (!unitOperationsReady())
    throw new Error(
      "Housekeeping and maintenance actions are unavailable until their managed security contract passes acceptance.",
    );
}

function advancedReadyOrThrow() {
  if (!unitOperationsAdvancedReady())
    throw new Error(
      "Advanced work-order controls are unavailable until their managed security contract passes acceptance.",
    );
}

function operationError(error: RpcError | null) {
  const message = error?.message ?? "";
  if (message.includes("MFA_ACTIVE_IDENTITY_REQUIRED"))
    return "Verify your authenticator with MFA before changing property operations.";
  if (message.includes("VERSION_CONFLICT"))
    return "This task changed in another session. Refresh the task queue.";
  if (message.includes("IDEMPOTENCY_CONFLICT"))
    return "This operation key was already used for a different task change.";
  if (message.includes("INVENTORY_CONFLICT"))
    return "The maintenance dates overlap a reservation or another inventory block.";
  if (message.includes("NOT_DUE")) return "This task is not scheduled to start yet.";
  if (message.includes("NOT_READY"))
    return "The unit is not ready for guest check-in. Complete and inspect its open work first.";
  if (message.includes("FORBIDDEN") || message.includes("ASSIGNEE_NOT_ELIGIBLE"))
    return "You or the selected assignee do not have access to this property task.";
  if (message.includes("INSPECTION_NOTE_REQUIRED"))
    return "Add the inspection finding before returning this task for rework.";
  if (message.includes("INPUT_INVALID"))
    return "The task details are invalid. Review the dates and description.";
  return "The property operation was not recorded. Refresh the task queue and review its current version.";
}

export async function loadUnitOperations(caller: Caller) {
  if (!unitOperationsReady())
    return {
      ready: false,
      assignmentDirectoryReady: false,
      lifecycleReady: false,
      tasks: [],
      units: [],
      assignees: [],
      serviceRequests: [],
      advancedReady: false,
      assets: [],
      assetHistory: [],
      assignmentHistory: [],
    } as const;
  const client = reader(caller);
  const advancedReady = unitOperationsAdvancedReady();
  const result = await client
    .from("unit_operational_tasks")
    .select(
      advancedReady
        ? "id,unit_id,booking_id,task_type,status,title,scheduled_for,assigned_user_id,version,work_order_reference,work_order_state,category,priority,severity,due_at,estimated_minutes,property_timezone,started_at,completed_at,cancelled_at"
        : "id,unit_id,booking_id,task_type,status,title,scheduled_for,assigned_user_id,version",
    )
    .order("scheduled_for", { ascending: true })
    .limit(100);
  if (result.error) throw new Error("The property operations queue could not be loaded.");
  const tasks = result.data ?? [];
  const unitIds = [...new Set(tasks.map((task) => task.unit_id))];
  const taskIds = tasks.map((task) => task.id);
  const taskEvents: UnitOperationalTaskEvent[] = [];
  for (let offset = 0; taskIds.length; offset += 500) {
    const eventsResult = await client
      .from("unit_operational_task_events")
      .select("id,task_id,action,from_status,to_status,note,task_version,created_at")
      .in("task_id", taskIds)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + 499);
    if (eventsResult.error) throw new Error("Property operation history could not be loaded.");
    taskEvents.push(...(eventsResult.data ?? []));
    if ((eventsResult.data?.length ?? 0) < 500) break;
  }
  const eventsByTask = new Map<string, UnitOperationalTaskEvent[]>();
  for (const event of taskEvents) {
    const events = eventsByTask.get(event.task_id) ?? [];
    events.push(event);
    eventsByTask.set(event.task_id, events);
  }
  const unitsResult = unitIds.length
    ? await caller.supabase
        .from("units")
        .select("id,name,property_id,properties(name)")
        .in("id", unitIds)
    : { data: [], error: null };
  if (unitsResult.error) throw new Error("Property unit details could not be loaded.");
  const unitMap = new Map(
    (unitsResult.data ?? []).map((unit) => [
      unit.id,
      { name: unit.name, property: unit.properties.name, property_id: unit.property_id },
    ]),
  );
  const shapedTasks = tasks.map((task) => {
    const unit = unitMap.get(task.unit_id);
    return {
      ...task,
      property_id: unit?.property_id ?? "",
      unit_name: unit?.name ?? "Unit details unavailable",
      property_name: unit?.property ?? "Property details unavailable",
      history: eventsByTask.get(task.id) ?? [],
    };
  });
  const availableUnits = await caller.supabase
    .from("units")
    .select("id,name,property_id,properties(name,timezone)")
    .eq("is_active", true)
    .order("name")
    .limit(100);
  if (availableUnits.error) throw new Error("Available property units could not be loaded.");
  const lifecycleReady = unitOperationsLifecycleReady();
  const requestResult = lifecycleReady
    ? await client
        .from("unit_service_requests")
        .select("id,booking_id,unit_id,request_type,description,status,version,created_at")
        .order("created_at", { ascending: false })
        .limit(100)
    : { data: [], error: null };
  if (requestResult.error) throw new Error("Guest service requests could not be loaded.");
  const serviceRequestRows = requestResult.data ?? [];
  const serviceRequestIds = serviceRequestRows.map((request) => request.id);
  const serviceRequestEvents: UnitServiceRequestEvent[] = [];
  for (let offset = 0; serviceRequestIds.length; offset += 500) {
    const eventsResult = await client
      .from("unit_service_request_events")
      .select("id,request_id,action,from_status,to_status,note,request_version,created_at")
      .in("request_id", serviceRequestIds)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + 499);
    if (eventsResult.error) throw new Error("Guest service request history could not be loaded.");
    serviceRequestEvents.push(...(eventsResult.data ?? []));
    if ((eventsResult.data?.length ?? 0) < 500) break;
  }
  const serviceEventsByRequest = new Map<string, UnitServiceRequestEvent[]>();
  for (const event of serviceRequestEvents) {
    const events = serviceEventsByRequest.get(event.request_id) ?? [];
    events.push(event);
    serviceEventsByRequest.set(event.request_id, events);
  }
  const allUnitIds = [
    ...new Set([
      ...unitIds,
      ...serviceRequestRows.map((request) => request.unit_id),
      ...(availableUnits.data ?? []).map((unit) => unit.id),
    ]),
  ];
  const stateResult =
    lifecycleReady && allUnitIds.length
      ? await client
          .from("unit_operational_status")
          .select("unit_id,state,version,updated_at")
          .in("unit_id", allUnitIds)
      : { data: [], error: null };
  if (stateResult.error) throw new Error("Unit readiness status could not be loaded.");
  const stateByUnit = new Map((stateResult.data ?? []).map((row) => [row.unit_id, row]));
  const stateEvents: UnitOperationalStateEvent[] = [];
  for (let offset = 0; lifecycleReady && allUnitIds.length; offset += 500) {
    const historyResult = await client
      .from("unit_operational_status_events")
      .select("id,unit_id,source,from_state,to_state,reason,created_at")
      .in("unit_id", allUnitIds)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + 499);
    if (historyResult.error) throw new Error("Unit readiness history could not be loaded.");
    stateEvents.push(...(historyResult.data ?? []));
    if ((historyResult.data?.length ?? 0) < 500) break;
  }
  const stateEventsByUnit = new Map<string, UnitOperationalStateEvent[]>();
  for (const event of stateEvents) {
    const events = stateEventsByUnit.get(event.unit_id) ?? [];
    events.push(event);
    stateEventsByUnit.set(event.unit_id, events);
  }
  const detailsResult = allUnitIds.length
    ? await caller.supabase
        .from("units")
        .select("id,name,property_id,properties(name)")
        .in("id", allUnitIds)
    : { data: [], error: null };
  if (detailsResult.error) throw new Error("Property unit details could not be loaded.");
  const assignmentDirectoryReady = unitAssignmentDirectoryReady();
  const assignees: UnitOperationsAssignee[] = [];
  if (assignmentDirectoryReady) {
    const propertyIds = [...new Set(shapedTasks.map((task) => task.property_id).filter(Boolean))];
    const directories: Array<{ data: unknown; error: RpcError | null }> = [];
    for (let offset = 0; offset < propertyIds.length; offset += 10) {
      directories.push(
        ...(await Promise.all(
          propertyIds
            .slice(offset, offset + 10)
            .map((propertyId) =>
              client.rpc("list_unit_operation_assignees", { p_property: propertyId }),
            ),
        )),
      );
    }
    for (const directory of directories) {
      if (directory.error || !Array.isArray(directory.data))
        throw new Error("Eligible property assignees could not be loaded.");
      for (const value of directory.data) {
        if (
          !value ||
          typeof value !== "object" ||
          !("property_id" in value) ||
          !("user_id" in value) ||
          !("display_name" in value) ||
          !("role" in value) ||
          typeof value.property_id !== "string" ||
          typeof value.user_id !== "string" ||
          typeof value.display_name !== "string" ||
          typeof value.role !== "string"
        ) {
          throw new Error("Eligible property assignee data was invalid.");
        }
        assignees.push({
          property_id: value.property_id,
          user_id: value.user_id,
          display_name: value.display_name,
          role: value.role,
        });
      }
    }
  }
  const assetsResult = advancedReady
    ? await client
        .from("property_assets")
        .select(
          "id,property_id,unit_id,asset_name,category,location,condition,operational_status,next_service_at,service_reference,warranty_reference,version",
        )
        .order("asset_name", { ascending: true })
        .limit(300)
    : { data: [], error: null };
  if (assetsResult.error) throw new Error("Property equipment could not be loaded.");
  const assetIds = (assetsResult.data ?? []).map((asset) => asset.id);
  const assetEventsResult =
    advancedReady && assetIds.length
      ? await client
          .from("property_asset_events")
          .select(
            "id,asset_id,actor_user_id,action,from_condition,to_condition,from_status,to_status,reason,asset_version,created_at",
          )
          .in("asset_id", assetIds)
          .order("created_at", { ascending: false })
          .limit(500)
      : { data: [], error: null };
  if (assetEventsResult.error) throw new Error("Property equipment history could not be loaded.");
  const assignmentsResult = advancedReady
    ? await client
        .from("unit_task_assignment_events")
        .select("id,task_id,previous_assignee_id,assignee_id,task_version,created_at")
        .order("created_at", { ascending: false })
        .limit(500)
    : { data: [], error: null };
  if (assignmentsResult.error) throw new Error("Property assignment history could not be loaded.");
  return {
    ready: true,
    assignmentDirectoryReady,
    lifecycleReady,
    tasks: shapedTasks,
    assignees,
    units: (availableUnits.data ?? []).map((unit) => {
      const status = stateByUnit.get(unit.id);
      return {
        id: unit.id,
        property_id: unit.property_id,
        name: unit.name,
        property_name: unit.properties.name,
        property_timezone: unit.properties.timezone,
        state: status?.state ?? null,
        operational_version: status?.version ?? null,
        operational_updated_at: status?.updated_at ?? null,
        history: stateEventsByUnit.get(unit.id) ?? [],
      };
    }),
    serviceRequests: serviceRequestRows.map((request) => {
      const unit = (detailsResult.data ?? []).find((candidate) => candidate.id === request.unit_id);
      return {
        ...request,
        unit_name: unit?.name ?? "Unit details unavailable",
        property_name: unit?.properties.name ?? "Property details unavailable",
        history: serviceEventsByRequest.get(request.id) ?? [],
      };
    }),
    advancedReady,
    assets: assetsResult.data ?? [],
    assetHistory: assetEventsResult.data ?? [],
    assignmentHistory: assignmentsResult.data ?? [],
  } as const;
}

export async function createUnitMaintenanceTask(
  caller: Caller,
  command: {
    unitId: string;
    startsOn: string;
    endsOn: string;
    title: string;
    idempotencyKey: string;
  },
) {
  await requireStaff(caller, "bookings");
  readyOrThrow();
  limitActions("mutation", caller.userId, 60);
  const result = await reader(caller).rpc("create_unit_maintenance_task", {
    p_unit: command.unitId,
    p_starts_on: command.startsOn,
    p_ends_on: command.endsOn,
    p_title: command.title,
    p_idempotency_key: command.idempotencyKey,
  });
  if (result.error || typeof result.data !== "string")
    throw new Error(operationError(result.error));
  securityEvent("staff_write", "unit_maintenance:create");
  return result.data;
}

export async function createUnitWorkOrder(
  caller: Caller,
  command: {
    unitId: string;
    startsOn: string;
    endsOn: string;
    title: string;
    category: string;
    priority: "low" | "normal" | "high" | "urgent";
    severity: "low" | "medium" | "high" | "critical";
    dueAtLocal: string;
    estimatedMinutes: number;
    inspectionRequired: boolean;
    assetId?: string;
    idempotencyKey: string;
  },
) {
  await requireStaff(caller, "bookings");
  advancedReadyOrThrow();
  limitActions("mutation", caller.userId, 40);
  const result = await reader(caller).rpc("create_unit_work_order", {
    p_unit: command.unitId,
    p_starts_on: command.startsOn,
    p_ends_on: command.endsOn,
    p_title: command.title,
    p_category: command.category,
    p_priority: command.priority,
    p_severity: command.severity,
    p_due_at_local: command.dueAtLocal,
    p_estimated_minutes: command.estimatedMinutes,
    p_inspection_required: command.inspectionRequired,
    p_asset: command.assetId ?? null,
    p_idempotency_key: command.idempotencyKey,
  });
  if (result.error || typeof result.data !== "string")
    throw new Error(operationError(result.error));
  securityEvent("staff_write", "unit_work_order:create");
  return result.data;
}

export async function updateUnitWorkOrderSchedule(
  caller: Caller,
  command: {
    taskId: string;
    scheduledLocal: string;
    dueLocal: string;
    priority: "low" | "normal" | "high" | "urgent";
    severity: "low" | "medium" | "high" | "critical";
    estimatedMinutes: number;
    expectedVersion: number;
    operationKey: string;
    reason: string;
  },
) {
  await requireStaff(caller, "bookings");
  advancedReadyOrThrow();
  limitActions("mutation", caller.userId, 40);
  const result = await reader(caller).rpc("update_unit_work_order_schedule", {
    p_task: command.taskId,
    p_scheduled_local: command.scheduledLocal,
    p_due_local: command.dueLocal,
    p_priority: command.priority,
    p_severity: command.severity,
    p_estimated_minutes: command.estimatedMinutes,
    p_expected_version: command.expectedVersion,
    p_operation_key: command.operationKey,
    p_reason: command.reason,
  });
  if (result.error || typeof result.data !== "number")
    throw new Error(operationError(result.error));
  securityEvent("staff_write", "unit_work_order:schedule");
  return result.data;
}

export async function controlUnitWorkOrder(
  caller: Caller,
  command: {
    taskId: string;
    action: "cancel" | "reopen";
    expectedVersion: number;
    operationKey: string;
    reason: string;
  },
) {
  await requireStaff(caller, "bookings");
  advancedReadyOrThrow();
  limitActions("mutation", caller.userId, 40);
  const result = await reader(caller).rpc("control_unit_work_order", {
    p_task: command.taskId,
    p_action: command.action,
    p_expected_version: command.expectedVersion,
    p_operation_key: command.operationKey,
    p_reason: command.reason,
  });
  if (result.error || typeof result.data !== "string")
    throw new Error(operationError(result.error));
  securityEvent("staff_write", `unit_work_order:${command.action}`);
  return result.data;
}

export async function manageUnitPropertyAsset(
  caller: Caller,
  command: {
    action: "create" | "update" | "inspect" | "service_schedule" | "retire";
    propertyId: string;
    assetId?: string;
    unitId?: string;
    name?: string;
    category?: string;
    location?: string;
    condition?: "unknown" | "good" | "fair" | "poor" | "unsafe";
    status?: "active" | "needs_service" | "out_of_service";
    warrantyReference?: string;
    serviceReference?: string;
    nextServiceAt?: string;
    intervalDays?: number;
    expectedVersion?: number;
    operationKey: string;
    reason: string;
  },
) {
  await requireStaff(caller, "units");
  advancedReadyOrThrow();
  limitActions("mutation", caller.userId, 40);
  const result = await reader(caller).rpc("manage_property_asset", {
    p_action: command.action,
    p_property: command.propertyId,
    p_asset: command.assetId ?? null,
    p_unit: command.unitId ?? null,
    p_name: command.name ?? null,
    p_category: command.category ?? null,
    p_location: command.location ?? null,
    p_condition: command.condition ?? null,
    p_status: command.status ?? null,
    p_warranty: command.warrantyReference ?? null,
    p_service_reference: command.serviceReference ?? null,
    p_next_service: command.nextServiceAt ?? null,
    p_interval_days: command.intervalDays ?? null,
    p_expected_version: command.expectedVersion ?? null,
    p_operation_key: command.operationKey,
    p_reason: command.reason,
  });
  if (result.error || typeof result.data !== "string")
    throw new Error(operationError(result.error));
  securityEvent("staff_write", `property_asset:${command.action}`);
  return result.data;
}

export async function transitionUnitOperationalTask(
  caller: Caller,
  command: {
    taskId: string;
    action: "assign" | "start" | "work_completed" | "inspection_pass" | "inspection_fail";
    assigneeId?: string;
    expectedVersion: number;
    operationKey: string;
    note?: string;
  },
) {
  await requireStaff(caller, "bookings");
  readyOrThrow();
  limitActions("mutation", caller.userId, 60);
  const result = await reader(caller).rpc("transition_unit_operational_task", {
    p_task: command.taskId,
    p_action: command.action,
    p_assignee: command.assigneeId ?? null,
    p_expected_version: command.expectedVersion,
    p_operation_key: command.operationKey,
    p_note: command.note ?? null,
  });
  if (result.error || typeof result.data !== "string")
    throw new Error(operationError(result.error));
  securityEvent("staff_write", `unit_operation:${command.action}`);
  return result.data;
}

export async function overrideUnitOperationalState(
  caller: Caller,
  command: {
    unitId: string;
    state: UnitOperationalState;
    expectedVersion: number;
    operationKey: string;
    reason: string;
  },
) {
  await requireStaff(caller, "bookings");
  if (!unitOperationsLifecycleReady())
    throw new Error(
      "Unit readiness overrides are unavailable until the managed lifecycle contract passes acceptance.",
    );
  limitActions("mutation", caller.userId, 30);
  const result = await reader(caller).rpc("override_unit_operational_state", {
    p_unit: command.unitId,
    p_state: command.state,
    p_expected_version: command.expectedVersion,
    p_operation_key: command.operationKey,
    p_reason: command.reason,
  });
  if (result.error || typeof result.data !== "string")
    throw new Error(operationError(result.error));
  securityEvent("staff_write", "unit_operational_state:override");
  return result.data;
}

export async function transitionUnitServiceRequest(
  caller: Caller,
  command: {
    requestId: string;
    action: "acknowledge" | "start" | "resolve" | "close" | "reopen";
    expectedVersion: number;
    operationKey: string;
    note?: string;
  },
) {
  await requireStaff(caller, "bookings");
  if (!unitOperationsLifecycleReady())
    throw new Error(
      "Guest service requests are unavailable until the managed lifecycle contract passes acceptance.",
    );
  limitActions("mutation", caller.userId, 60);
  const result = await reader(caller).rpc("transition_unit_service_request", {
    p_request: command.requestId,
    p_action: command.action,
    p_expected_version: command.expectedVersion,
    p_operation_key: command.operationKey,
    p_note: command.note ?? null,
  });
  if (result.error || typeof result.data !== "string")
    throw new Error(operationError(result.error));
  securityEvent("staff_write", `unit_service_request:${command.action}`);
  return result.data;
}

export async function submitGuestUnitServiceRequest(
  caller: Caller,
  command: {
    bookingId: string;
    unitId: string;
    type: "maintenance" | "housekeeping" | "amenity" | "other";
    description: string;
    idempotencyKey: string;
  },
) {
  if (!unitOperationsLifecycleReady())
    throw new Error(
      "Guest service requests are unavailable until the managed lifecycle contract passes acceptance.",
    );
  const { data, error: authError } = await caller.supabase.auth.getUser();
  if (
    authError ||
    data.user?.id !== caller.userId ||
    !data.user.email_confirmed_at ||
    data.user.is_anonymous
  )
    throw new Error("Verify your account before sending a stay service request.");
  limitActions("mutation", caller.userId, 12, "guest-unit-service-request");
  const result = await reader(caller).rpc("submit_my_unit_service_request", {
    p_booking: command.bookingId,
    p_unit: command.unitId,
    p_type: command.type,
    p_description: command.description.trim(),
    p_idempotency_key: command.idempotencyKey,
  });
  if (result.error || typeof result.data !== "string")
    throw new Error(operationError(result.error));
  return result.data;
}
