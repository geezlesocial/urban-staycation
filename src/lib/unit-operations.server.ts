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
};

export type UnitOperationsAssignee = {
  property_id: string;
  user_id: string;
  display_name: string;
  role: string;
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
  rpc(
    name:
      | "create_unit_maintenance_task"
      | "transition_unit_operational_task"
      | "list_unit_operation_assignees",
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
      tasks: [],
      units: [],
      assignees: [],
    } as const;
  const client = reader(caller);
  const result = await client
    .from("unit_operational_tasks")
    .select("id,unit_id,booking_id,task_type,status,title,scheduled_for,assigned_user_id,version")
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
    .select("id,name,property_id,properties(name)")
    .eq("is_active", true)
    .order("name")
    .limit(100);
  if (availableUnits.error) throw new Error("Available property units could not be loaded.");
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
  return {
    ready: true,
    assignmentDirectoryReady,
    tasks: shapedTasks,
    assignees,
    units: (availableUnits.data ?? []).map((unit) => ({
      id: unit.id,
      property_id: unit.property_id,
      name: unit.name,
      property_name: unit.properties.name,
    })),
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
