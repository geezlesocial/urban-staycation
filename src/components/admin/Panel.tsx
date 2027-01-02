import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatMoney, formatDate, STATUS_LABELS, label } from "@/lib/format";
import { getAdmin, changeAdmin, reconcilePayment, reviewStayRequest } from "@/lib/admin.functions";
import { changeGlobalRole } from "@/lib/owner-bootstrap.functions";
import { decideBooking } from "@/lib/booking.functions";
import {
  deskFilter,
  type DeskFilter,
  editSchema,
  eligibleActions,
  type Section,
  type StaffRole,
} from "@/lib/admin";
import { card, Form, Field, type DeskData, type Save } from "./forms";
import { number, text } from "./values";
import { Inventory } from "./Inventory";
import { Reports } from "./Reports";
import { DateRangeField } from "@/components/stays/fields";
import { occupiedNights } from "@/lib/availability";
import { Inbox } from "@/components/messages/Inbox";
import { CurrencyRates } from "@/components/admin/CurrencyRates";
import { ContentManager } from "@/components/admin/ContentManager";
import { MediaLibraryDashboard } from "@/components/admin/MediaLibraryDashboard";
import { RefundReviewQueue } from "@/components/admin/RefundReviewQueue";
import { OperationalAttachments } from "@/components/private/OperationalAttachments";
import { ReviewEvidencePanel } from "@/components/private/ReviewEvidencePanel";
import type { OperationsScheduleEntry } from "@/lib/admin-operations-schedule";
import {
  emailTemplateVariables,
  simulateEmailTemplate,
  type EmailNotificationEvent,
} from "@/lib/email-templates";
import { bookingBalance } from "@/lib/ledger";
import type { UnitOperationsData } from "@/lib/unit-operations.server";

type Decision = Parameters<typeof decideBooking>[0]["data"];
type Actions = { save: Save; decide: (command: Decision) => void };

function localDateOrdinal(value: string | number | Date, timeZone: string) {
  const instant = typeof value === "string" ? Date.parse(value) : value;
  if (typeof instant === "number" && !Number.isFinite(instant)) return Number.NaN;
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type: "year" | "month" | "day") =>
    Number(parts.find((item) => item.type === type)?.value);
  return Math.floor(Date.UTC(part("year"), part("month") - 1, part("day")) / 86_400_000);
}

function OperationsSchedule({
  schedule,
}: {
  schedule: { arrivals: OperationsScheduleEntry[]; departures: OperationsScheduleEntry[] };
}) {
  const lists = [
    {
      title: "Arrivals · next 14 days",
      entries: schedule.arrivals,
      empty: "No upcoming arrivals.",
    },
    {
      title: "Departures · next 14 days",
      entries: schedule.departures,
      empty: "No upcoming departures.",
    },
  ];
  return (
    <section aria-label="Arrival and departure schedule" className={`${card} mb-5`}>
      <div>
        <h2 className="text-lg font-semibold">Stay operations schedule</h2>
        <p className="text-muted-foreground">
          Confirmed arrivals and active stays due to depart. Dates follow each property’s local
          timezone.
        </p>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        {lists.map(({ title, entries, empty }) => (
          <section key={title} aria-label={title}>
            <h3 className="font-semibold">{title}</h3>
            {entries.length === 0 ? (
              <p className="mt-2 text-muted-foreground">{empty}</p>
            ) : (
              <ol className="mt-2 divide-y rounded-xl border">
                {entries.map((entry) => (
                  <li key={entry.id} className="grid gap-1 px-3 py-3 sm:grid-cols-[7rem_1fr]">
                    <time className="font-semibold" dateTime={entry.date}>
                      {formatDate(entry.date)}
                    </time>
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {entry.propertyName} · {entry.guestName}
                      </p>
                      <p className="text-muted-foreground">
                        {entry.reference}
                        {entry.unitNames.length ? ` · ${entry.unitNames.join(", ")}` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}

const emailEventLabels: Record<string, string> = {
  "payment.confirmed": "Payment confirmation",
  "booking.amended": "Reservation update",
  "booking.cancelled": "Reservation cancellation",
  "booking.confirmed": "Reservation confirmation",
  "booking.check_in_reminder": "Check-in reminder",
  "booking.checked_in": "Check-in confirmation",
  "booking.check_out_reminder": "Check-out reminder",
  "booking.checked_out": "Check-out confirmation",
  "booking.no_show": "No-show recorded",
  "booking.refund_settled": "Refund settlement confirmed",
  "review.invitation": "Post-stay review invitation",
  "vendor.application_submitted": "Vendor application received",
  "vendor.application_needs_information": "Vendor information requested",
  "vendor.application_approved": "Vendor application approved",
  "vendor.application_rejected": "Vendor application decision",
  "support.ticket_updated": "Support request update",
  "message.unread": "Unread message",
  "stay_request.submitted": "Stay request received",
  "stay_request.information_requested": "Stay request information requested",
  "stay_request.approved_pending_reconciliation": "Stay request approved for reconciliation",
  "stay_request.declined": "Stay request declined",
  "stay_request.withdrawn": "Stay request withdrawn",
};
const emailDeliveryStatusLabels: Record<string, string> = {
  queued: "Queued",
  processing: "Processing",
  sent: "Sent",
  failed: "Failed",
};
const emailProviderLabels: Record<string, string> = {
  smtp: "SMTP",
  resend: "Resend",
  postmark: "Postmark",
};
const actionLabels = {
  confirmed: "Approve request",
  declined: "Decline request",
  cancelled: "Cancel reservation",
  check_in: "Check in",
  check_out: "Check out",
  complete: "Complete stay",
  no_show: "Mark no-show",
};

function EmailTemplatePreview({
  template,
}: {
  template: {
    eventType: EmailNotificationEvent;
    subject: string;
    text: string;
  };
}) {
  const [simulation, setSimulation] = useState<{
    key: string;
    subject: string;
    text: string;
  } | null>(null);
  const key = `${template.eventType}:${template.subject}:${template.text}`;
  try {
    const rendered = simulateEmailTemplate(template);
    return (
      <div className="space-y-2 rounded-lg border p-3">
        <details>
          <summary className="cursor-pointer font-medium">Preview with synthetic values</summary>
          <p className="mt-3 font-medium">{rendered.subject}</p>
          <pre className="mt-2 whitespace-pre-wrap font-sans text-muted-foreground">
            {rendered.text}
          </pre>
        </details>
        <Button
          type="button"
          variant="outline"
          onClick={() => setSimulation({ key, subject: rendered.subject, text: rendered.text })}
        >
          Run synthetic email check
        </Button>
        {simulation?.key === key && (
          <div role="status" className="rounded-md bg-muted p-3 text-sm">
            <p className="font-medium">Synthetic check passed. No email was sent.</p>
            <p className="text-muted-foreground">
              This validates template rendering only. It did not contact the selected provider,
              verify credentials or domain ownership, or create a delivery record.
            </p>
            <p className="mt-2 font-medium">{simulation.subject}</p>
            <pre className="mt-1 whitespace-pre-wrap font-sans text-muted-foreground">
              {simulation.text}
            </pre>
          </div>
        )}
      </div>
    );
  } catch {
    return (
      <p className="text-sm text-destructive">This template needs correction before preview.</p>
    );
  }
}

function StaffRoles({
  data,
  owner,
}: {
  data: Extract<DeskData, { section: "staff" }>;
  owner: boolean;
}) {
  const cache = useQueryClient();
  const change = useMutation({
    mutationFn: (command: Parameters<typeof changeGlobalRole>[0]["data"]) =>
      changeGlobalRole({ data: command }),
    onSuccess: () => {
      toast.success("Role change recorded in the security audit.");
      void cache.invalidateQueries({ queryKey: ["desk"] });
    },
    onError: (error) => toast.error(error.message || "Role change was rejected."),
  });
  const submit = (
    fields: FormData,
    target: string,
    role: "owner" | "admin" | "staff" | "support",
    action: "grant" | "revoke",
  ) => {
    if (action === "revoke" && !window.confirm(`Revoke the global ${role} role from ${target}?`))
      return;
    change.mutate({
      target,
      role,
      action,
      changeRef: text(fields, "changeRef"),
      reason: text(fields, "reason"),
    });
  };
  return (
    <>
      {owner && (
        <section className={card} aria-labelledby="global-role-controls">
          <h2 id="global-role-controls" className="text-lg font-semibold">
            Global role controls
          </h2>
          <p className="text-muted-foreground">
            Only a confirmed, authenticator-verified owner in an MFA session can grant or revoke
            global owner, admin, staff or support access. The target account must also have a
            confirmed email and verified authenticator. Property assignments use a separate managed
            workflow.
          </p>
          <fieldset disabled={change.isPending}>
            <Form
              action="Grant global role"
              submit={(fields) =>
                submit(
                  fields,
                  text(fields, "target"),
                  text(fields, "role") as "owner" | "admin" | "staff" | "support",
                  "grant",
                )
              }
            >
              <Field label="Target account UUID" name="target" />
              <Field label="Global role" name="role">
                <option value="admin">Admin</option>
                <option value="staff">Staff</option>
                <option value="support">Support</option>
                <option value="owner">Owner</option>
              </Field>
              <Field label="Change reference" name="changeRef" />
              <Field label="Reason" name="reason" />
            </Form>
          </fieldset>
        </section>
      )}
      {data.rows.map((row) => {
        const globalRole =
          row.property_id === null && ["owner", "admin", "staff", "support"].includes(row.role)
            ? (row.role as "owner" | "admin" | "staff" | "support")
            : null;
        return (
          <article key={row.id} className={card}>
            <strong>
              {row.role} · {row.user_id}
            </strong>
            <p>
              Scope: {row.property_id ?? "Global"} · Granted{" "}
              {new Date(row.created_at).toLocaleString()}
            </p>
            {owner && globalRole && (
              <fieldset disabled={change.isPending}>
                <Form
                  action={`Revoke global ${globalRole}`}
                  submit={(fields) => submit(fields, row.user_id, globalRole, "revoke")}
                >
                  <Field label="Change reference" name="changeRef" />
                  <Field label="Reason" name="reason" />
                </Form>
              </fieldset>
            )}
          </article>
        );
      })}
    </>
  );
}

function UnitOperationsQueue({
  operations,
  save,
  userId,
  allowOverride = false,
}: {
  operations: UnitOperationsData;
  save: Save;
  userId: string;
  allowOverride?: boolean;
}) {
  const [taskFilter, setTaskFilter] = useState("open");
  const [scheduleWindow, setScheduleWindow] = useState("week");
  if (!operations.ready)
    return (
      <section className={card} aria-label="Housekeeping and maintenance">
        <h2 className="font-semibold">Housekeeping and maintenance</h2>
        <p className="text-muted-foreground">
          Operational task controls remain unavailable until the managed schema and security
          acceptance gate is enabled.
        </p>
      </section>
    );

  const transition = (
    taskId: string,
    action: "assign" | "start" | "work_completed" | "inspection_pass" | "inspection_fail",
    expectedVersion: number,
    note?: string,
    assigneeId?: string,
  ) =>
    save({
      kind: "unit_task",
      taskId,
      action,
      ...(action === "assign" ? { assigneeId: assigneeId ?? userId } : {}),
      expectedVersion,
      operationKey: crypto.randomUUID(),
      ...(note ? { note } : {}),
    });

  const transitionRequest = (
    requestId: string,
    action: "acknowledge" | "start" | "resolve" | "close" | "reopen",
    expectedVersion: number,
    note?: string,
  ) =>
    save({
      kind: "unit_service_request",
      requestId,
      action,
      expectedVersion,
      operationKey: crypto.randomUUID(),
      ...(note ? { note } : {}),
    });

  const now = Date.now();
  const visibleTasks = operations.tasks.filter((task) => {
    const state = task.work_order_state ?? task.status;
    if (scheduleWindow !== "all" && taskFilter !== "overdue") {
      const timeZone = task.property_timezone ?? "UTC";
      const offset =
        localDateOrdinal(task.scheduled_for, timeZone) - localDateOrdinal(now, timeZone);
      if (!Number.isFinite(offset)) return false;
      if (scheduleWindow === "today" && offset !== 0) return false;
      if (scheduleWindow === "week" && (offset < 0 || offset > 6)) return false;
    }
    if (taskFilter === "all") return true;
    if (taskFilter === "inspection") return task.status === "needs_inspection";
    if (taskFilter === "overdue")
      return Boolean(
        task.due_at && Date.parse(task.due_at) < now && !["completed", "cancelled"].includes(state),
      );
    if (taskFilter === "completed") return ["completed", "cancelled"].includes(state);
    return !["completed", "cancelled"].includes(state);
  });

  return (
    <section className={card} aria-label="Housekeeping and maintenance">
      <h2 className="text-lg font-semibold">Housekeeping and maintenance</h2>
      <p className="text-muted-foreground">
        Check-out creates turnover work. Units stay unavailable for check-in until inspection
        passes. Maintenance blocks use the reservation overlap guard.
      </p>
      {operations.lifecycleReady && (
        <section aria-label="Unit operational readiness" className="space-y-3">
          <h3 className="font-semibold">Unit readiness</h3>
          {operations.units.length ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {operations.units.map((unit) => (
                <article className="rounded-xl border p-3" key={unit.id}>
                  <p className="font-semibold">
                    {unit.property_name} · {unit.name}
                  </p>
                  <p className="mt-1 text-sm">
                    Status: {unit.state?.replaceAll("_", " ") ?? "Not reported"}
                  </p>
                  {unit.operational_updated_at && (
                    <time
                      className="text-xs text-muted-foreground"
                      dateTime={unit.operational_updated_at}
                    >
                      Updated {new Date(unit.operational_updated_at).toLocaleString()}
                    </time>
                  )}
                  {operations.lifecycleReady && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-sm font-semibold">
                        Readiness history ({unit.history.length})
                      </summary>
                      {unit.history.length ? (
                        <ol className="mt-2 space-y-2 border-l pl-4 text-sm">
                          {unit.history.map((event) => (
                            <li key={event.id}>
                              <span className="font-medium">
                                {event.from_state.replaceAll("_", " ")} →{" "}
                                {event.to_state.replaceAll("_", " ")}
                              </span>
                              <span className="block text-xs text-muted-foreground">
                                {event.source.replaceAll("_", " ")} ·{" "}
                                {new Date(event.created_at).toLocaleString()}
                              </span>
                              <p className="text-sm">{event.reason}</p>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p className="mt-2 text-sm text-muted-foreground">
                          No readiness transitions recorded.
                        </p>
                      )}
                    </details>
                  )}
                  {allowOverride &&
                    unit.state &&
                    unit.state !== "occupied" &&
                    unit.operational_version && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-sm font-semibold">
                          Audited readiness override
                        </summary>
                        <form
                          className="mt-2 grid gap-2"
                          onSubmit={(event) => {
                            event.preventDefault();
                            const form = new FormData(event.currentTarget);
                            const reason = text(form, "overrideReason");
                            if (!reason) {
                              toast.error("Enter a reason for this readiness override.");
                              return;
                            }
                            void save({
                              kind: "unit_state_override",
                              unitId: unit.id,
                              state: text(form, "overrideState") as
                                "clean" | "dirty" | "ready" | "out_of_service",
                              expectedVersion: unit.operational_version!,
                              operationKey: crypto.randomUUID(),
                              reason,
                            });
                          }}
                        >
                          <Field
                            label="Set operational state"
                            name="overrideState"
                            value={
                              ["clean", "dirty", "ready", "out_of_service"].includes(unit.state)
                                ? unit.state
                                : "dirty"
                            }
                          >
                            <option value="clean">Clean · inspection still required</option>
                            <option value="dirty">Dirty</option>
                            <option value="ready">Ready</option>
                            <option value="out_of_service">Out of service</option>
                          </Field>
                          <Field label="Required reason" name="overrideReason" />
                          <Button type="submit" variant="outline">
                            Save audited override
                          </Button>
                        </form>
                      </details>
                    )}
                </article>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No active units are visible in this scope.
            </p>
          )}
        </section>
      )}
      {operations.advancedReady && (
        <Form
          action="Create maintenance work order"
          submit={(fields) =>
            save({
              kind: "unit_work_order_create",
              unitId: text(fields, "workOrderUnit"),
              startsOn: text(fields, "workOrderStart"),
              endsOn: text(fields, "workOrderEnd"),
              title: text(fields, "workOrderTitle"),
              category: text(fields, "workOrderCategory"),
              priority: text(fields, "workOrderPriority") as "low" | "normal" | "high" | "urgent",
              severity: text(fields, "workOrderSeverity") as "low" | "medium" | "high" | "critical",
              dueAtLocal: text(fields, "workOrderDueLocal"),
              estimatedMinutes: Number(text(fields, "workOrderMinutes")),
              inspectionRequired: true,
              ...(text(fields, "workOrderAsset")
                ? { assetId: text(fields, "workOrderAsset") }
                : {}),
              idempotencyKey: crypto.randomUUID(),
            })
          }
        >
          <Field label="Unit · property timezone shown" name="workOrderUnit">
            {operations.units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.property_name} · {unit.name} ({unit.property_timezone})
              </option>
            ))}
          </Field>
          <Field label="Work order title" name="workOrderTitle" />
          <Field label="Category" name="workOrderCategory" value="general" />
          <Field label="Priority" name="workOrderPriority" value="normal">
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </Field>
          <Field label="Severity" name="workOrderSeverity" value="medium">
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="critical">Critical</option>
          </Field>
          <Field label="Inventory block starts" name="workOrderStart" type="date" />
          <Field label="Inventory block ends (exclusive)" name="workOrderEnd" type="date" />
          <Field
            label="Due date/time · property local"
            name="workOrderDueLocal"
            type="datetime-local"
          />
          <Field
            label="Estimated minutes"
            name="workOrderMinutes"
            type="number"
            value="60"
            min="1"
            max="10080"
          />
          <Field label="Linked equipment (optional)" name="workOrderAsset" optional>
            <option value="">No equipment linked</option>
            {operations.assets
              .filter((asset) => asset.operational_status !== "retired")
              .map((asset) => (
                <option key={asset.id} value={asset.id}>
                  {asset.asset_name} · {asset.category}
                </option>
              ))}
          </Field>
        </Form>
      )}
      {operations.advancedReady && (
        <section className="space-y-3 rounded-xl border p-3" aria-label="Property equipment">
          <h3 className="font-semibold">Property equipment</h3>
          <Form
            action="Register equipment"
            submit={(fields) => {
              const unitId = text(fields, "assetUnit");
              const unit = operations.units.find((candidate) => candidate.id === unitId);
              if (!unit) {
                toast.error("Choose a unit in your authorized property scope.");
                return;
              }
              return save({
                kind: "unit_asset",
                action: "create",
                propertyId: unit.property_id,
                unitId,
                name: text(fields, "assetName"),
                category: text(fields, "assetCategory"),
                location: text(fields, "assetLocation"),
                warrantyReference: text(fields, "assetWarrantyReference") || undefined,
                serviceReference: text(fields, "assetServiceReference") || undefined,
                condition: text(fields, "assetCondition") as
                  "unknown" | "good" | "fair" | "poor" | "unsafe",
                intervalDays: Number(text(fields, "assetIntervalDays")) || undefined,
                operationKey: crypto.randomUUID(),
                reason: text(fields, "assetReason"),
              });
            }}
          >
            <Field label="Unit" name="assetUnit">
              {operations.units.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.property_name} · {unit.name}
                </option>
              ))}
            </Field>
            <Field label="Equipment name" name="assetName" />
            <Field label="Category" name="assetCategory" />
            <Field label="Location" name="assetLocation" optional />
            <Field label="Warranty reference" name="assetWarrantyReference" optional />
            <Field label="Service reference" name="assetServiceReference" optional />
            <Field label="Condition" name="assetCondition" value="unknown">
              <option value="unknown">Unknown</option>
              <option value="good">Good</option>
              <option value="fair">Fair</option>
              <option value="poor">Poor</option>
              <option value="unsafe">Unsafe</option>
            </Field>
            <Field
              label="Service interval · days"
              name="assetIntervalDays"
              type="number"
              min="1"
              max="3650"
              optional
            />
            <Field label="Registration reason" name="assetReason" />
          </Form>
          {operations.assets.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No equipment records in this authorized scope.
            </p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {operations.assets.map((asset) => (
                <li key={asset.id} className="rounded-lg border p-3 text-sm">
                  <p className="font-semibold">
                    {asset.asset_name} · {asset.category}
                  </p>
                  <p>
                    {asset.condition.replaceAll("_", " ")} ·{" "}
                    {asset.operational_status.replaceAll("_", " ")} · v{asset.version}
                  </p>
                  {asset.location && <p>Location: {asset.location}</p>}
                  {asset.warranty_reference && <p>Warranty: {asset.warranty_reference}</p>}
                  {asset.service_reference && <p>Service: {asset.service_reference}</p>}
                  {asset.next_service_at && (
                    <p>Next service: {new Date(asset.next_service_at).toLocaleString()} (UTC)</p>
                  )}
                  <details className="mt-1">
                    <summary className="cursor-pointer">
                      Equipment history (
                      {
                        operations.assetHistory.filter((event) => event.asset_id === asset.id)
                          .length
                      }
                      )
                    </summary>
                    <ol className="mt-2 space-y-1 text-xs">
                      {operations.assetHistory
                        .filter((event) => event.asset_id === asset.id)
                        .map((event) => (
                          <li key={event.id}>
                            {event.action.replaceAll("_", " ")} · {event.from_status ?? "new"} →{" "}
                            {event.to_status} · {event.reason} ·{" "}
                            {new Date(event.created_at).toLocaleString()}
                          </li>
                        ))}
                    </ol>
                  </details>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {asset.operational_status !== "retired" && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void save({
                              kind: "unit_asset",
                              action: "inspect",
                              propertyId: asset.property_id,
                              assetId: asset.id,
                              condition: asset.condition === "unsafe" ? "unsafe" : "good",
                              expectedVersion: asset.version,
                              operationKey: crypto.randomUUID(),
                              reason: "Inspection recorded from the property operations desk.",
                            })
                          }
                        >
                          Record inspection
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void save({
                              kind: "unit_asset",
                              action: "retire",
                              propertyId: asset.property_id,
                              assetId: asset.id,
                              expectedVersion: asset.version,
                              operationKey: crypto.randomUUID(),
                              reason: "Retired from active equipment inventory.",
                            })
                          }
                        >
                          Retire
                        </Button>
                        <details className="w-full rounded-md border px-2">
                          <summary className="cursor-pointer py-2">Update equipment record</summary>
                          <Form
                            action="Save equipment"
                            submit={(fields) =>
                              save({
                                kind: "unit_asset",
                                action: "update",
                                propertyId: asset.property_id,
                                assetId: asset.id,
                                name: text(fields, "assetEditName"),
                                category: text(fields, "assetEditCategory"),
                                location: text(fields, "assetEditLocation"),
                                warrantyReference:
                                  text(fields, "assetEditWarrantyReference") || undefined,
                                serviceReference:
                                  text(fields, "assetEditServiceReference") || undefined,
                                condition: text(fields, "assetEditCondition") as
                                  "unknown" | "good" | "fair" | "poor" | "unsafe",
                                status: text(fields, "assetEditStatus") as
                                  "active" | "needs_service" | "out_of_service",
                                expectedVersion: asset.version,
                                operationKey: crypto.randomUUID(),
                                reason: text(fields, "assetEditReason"),
                              })
                            }
                          >
                            <Field label="Name" name="assetEditName" value={asset.asset_name} />
                            <Field
                              label="Category"
                              name="assetEditCategory"
                              value={asset.category}
                            />
                            <Field
                              label="Location"
                              name="assetEditLocation"
                              value={asset.location}
                              optional
                            />
                            <Field
                              label="Warranty reference"
                              name="assetEditWarrantyReference"
                              value={asset.warranty_reference}
                              optional
                            />
                            <Field
                              label="Service reference"
                              name="assetEditServiceReference"
                              value={asset.service_reference}
                              optional
                            />
                            <Field
                              label="Condition"
                              name="assetEditCondition"
                              value={asset.condition}
                            >
                              <option value="unknown">Unknown</option>
                              <option value="good">Good</option>
                              <option value="fair">Fair</option>
                              <option value="poor">Poor</option>
                              <option value="unsafe">Unsafe</option>
                            </Field>
                            <Field
                              label="Status"
                              name="assetEditStatus"
                              value={asset.operational_status}
                            >
                              <option value="active">Active</option>
                              <option value="needs_service">Needs service</option>
                              <option value="out_of_service">Out of service</option>
                            </Field>
                            <Field label="Reason" name="assetEditReason" />
                          </Form>
                        </details>
                        <details className="w-full rounded-md border px-2">
                          <summary className="cursor-pointer py-2">Schedule servicing</summary>
                          <Form
                            action="Save service schedule"
                            submit={(fields) => {
                              const serviceLocal = text(fields, "assetServiceAt");
                              const parsed = new Date(`${serviceLocal}:00Z`);
                              if (!serviceLocal || Number.isNaN(parsed.getTime())) {
                                toast.error("Enter a valid service time in UTC.");
                                return;
                              }
                              return save({
                                kind: "unit_asset",
                                action: "service_schedule",
                                propertyId: asset.property_id,
                                assetId: asset.id,
                                serviceReference:
                                  text(fields, "assetServiceReferenceUpdate") || undefined,
                                nextServiceAt: parsed.toISOString(),
                                intervalDays:
                                  Number(text(fields, "assetServiceInterval")) || undefined,
                                expectedVersion: asset.version,
                                operationKey: crypto.randomUUID(),
                                reason: text(fields, "assetServiceReason"),
                              });
                            }}
                          >
                            <Field
                              label="Next service · UTC"
                              name="assetServiceAt"
                              type="datetime-local"
                            />
                            <Field
                              label="Service reference"
                              name="assetServiceReferenceUpdate"
                              value={asset.service_reference}
                              optional
                            />
                            <Field
                              label="Repeat interval · days"
                              name="assetServiceInterval"
                              type="number"
                              min="1"
                              max="3650"
                              optional
                            />
                            <Field label="Reason" name="assetServiceReason" />
                          </Form>
                        </details>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {!operations.advancedReady && (
        <Form
          action="Schedule maintenance"
          submit={(fields) =>
            save({
              kind: "unit_maintenance_task",
              unitId: text(fields, "maintenanceUnit"),
              startsOn: text(fields, "maintenanceStart"),
              endsOn: text(fields, "maintenanceEnd"),
              title: text(fields, "maintenanceTitle"),
              idempotencyKey: crypto.randomUUID(),
            })
          }
        >
          <Field label="Unit" name="maintenanceUnit">
            {operations.units.map((unit) => (
              <option key={unit.id} value={unit.id}>
                {unit.property_name} · {unit.name}
              </option>
            ))}
          </Field>
          <Field label="Work order" name="maintenanceTitle" />
          <Field label="Unavailable from" name="maintenanceStart" type="date" />
          <Field label="Unavailable until" name="maintenanceEnd" type="date" />
        </Form>
      )}
      {operations.lifecycleReady && (
        <section className="space-y-3" aria-label="Guest service requests">
          <h3 className="font-semibold">Guest service requests</h3>
          {operations.serviceRequests.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No service requests in your property scope.
            </p>
          ) : (
            operations.serviceRequests.map((request) => (
              <article className="space-y-2 rounded-xl border p-3" key={request.id}>
                <p className="font-semibold">
                  {request.property_name} · {request.unit_name} · {request.request_type}
                </p>
                <p>{request.description}</p>
                <p className="text-xs text-muted-foreground">
                  {request.status.replaceAll("_", " ")} · version {request.version} ·{" "}
                  {new Date(request.created_at).toLocaleString()}
                </p>
                <OperationalAttachments
                  contextKind="guest_service_request"
                  contextId={request.id}
                  allowChanges={["open", "acknowledged", "in_progress"].includes(request.status)}
                />
                {request.history.length > 0 && (
                  <details>
                    <summary className="cursor-pointer text-sm font-semibold">
                      Request history ({request.history.length})
                    </summary>
                    <ol className="mt-2 space-y-1 text-sm">
                      {request.history.map((event) => (
                        <li key={event.id}>
                          {event.action.replaceAll("_", " ")} · {event.from_status ?? "submitted"} →{" "}
                          {event.to_status}
                          {event.note ? ` · ${event.note}` : ""}
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
                <div className="flex flex-wrap gap-2">
                  {request.status === "open" && (
                    <>
                      <Button
                        variant="outline"
                        onClick={() =>
                          void transitionRequest(request.id, "acknowledge", request.version)
                        }
                      >
                        Acknowledge
                      </Button>
                      <Button
                        onClick={() => void transitionRequest(request.id, "start", request.version)}
                      >
                        Start request
                      </Button>
                    </>
                  )}
                  {request.status === "acknowledged" && (
                    <Button
                      onClick={() => void transitionRequest(request.id, "start", request.version)}
                    >
                      Start request
                    </Button>
                  )}
                  {request.status === "in_progress" && (
                    <form
                      className="flex flex-wrap items-end gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const note = text(new FormData(event.currentTarget), "requestResolution");
                        if (!note) {
                          toast.error("Add a resolution note before completing this request.");
                          return;
                        }
                        void transitionRequest(request.id, "resolve", request.version, note);
                      }}
                    >
                      <Field label="Resolution note" name="requestResolution" />
                      <Button type="submit">Resolve request</Button>
                    </form>
                  )}
                  {request.status === "resolved" && (
                    <Button
                      variant="outline"
                      onClick={() => void transitionRequest(request.id, "close", request.version)}
                    >
                      Close request
                    </Button>
                  )}
                  {(request.status === "resolved" || request.status === "closed") && (
                    <form
                      className="flex flex-wrap items-end gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const note = text(new FormData(event.currentTarget), "requestReopenNote");
                        if (!note) {
                          toast.error("Add a reason before reopening this request.");
                          return;
                        }
                        void transitionRequest(request.id, "reopen", request.version, note);
                      }}
                    >
                      <Field label="Reopen reason" name="requestReopenNote" />
                      <Button type="submit" variant="outline">
                        Reopen
                      </Button>
                    </form>
                  )}
                </div>
              </article>
            ))
          )}
        </section>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="font-semibold">Operational schedule and work queue</h3>
          <p className="text-xs text-muted-foreground">
            Sorted by scheduled start. Overdue comparisons use each work order's stored due instant.
          </p>
        </div>
        <label className="grid gap-1 text-sm font-semibold">
          Show
          <select
            className="h-10 rounded-lg border bg-background px-2"
            value={taskFilter}
            onChange={(event) => setTaskFilter(event.currentTarget.value)}
          >
            <option value="open">Open tasks</option>
            <option value="overdue">Overdue</option>
            <option value="inspection">Needs inspection</option>
            <option value="completed">Completed or cancelled</option>
            <option value="all">All tasks</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          Property-local schedule
          <select
            aria-label="Property-local schedule"
            className="h-10 rounded-lg border bg-background px-2"
            value={scheduleWindow}
            onChange={(event) => setScheduleWindow(event.currentTarget.value)}
          >
            <option value="today">Today</option>
            <option value="week">Today through next 6 days</option>
            <option value="all">All scheduled dates</option>
          </select>
        </label>
      </div>
      {operations.advancedReady && operations.assignmentDirectoryReady && (
        <section
          className="grid gap-2 rounded-lg bg-secondary/40 p-3 sm:grid-cols-2 lg:grid-cols-3"
          aria-label="Property team task workload"
        >
          <h4 className="font-semibold sm:col-span-full">Current workload</h4>
          {operations.assignees.map((assignee) => (
            <p key={`${assignee.property_id}:${assignee.user_id}`} className="text-sm">
              {assignee.display_name} · {assignee.role}:{" "}
              {
                operations.tasks.filter(
                  (task) =>
                    task.property_id === assignee.property_id &&
                    task.assigned_user_id === assignee.user_id &&
                    !["completed", "cancelled"].includes(task.work_order_state ?? task.status),
                ).length
              }{" "}
              open tasks
            </p>
          ))}
        </section>
      )}
      {visibleTasks.length === 0 ? (
        <p>No operational tasks recorded.</p>
      ) : (
        visibleTasks.map((task) => (
          <article key={task.id} className="space-y-2 rounded-xl border p-3">
            <p className="font-semibold">
              {task.property_name} · {task.unit_name} · {task.task_type.replaceAll("_", " ")}
            </p>
            <p>{task.title}</p>
            <p className="text-xs text-muted-foreground">
              {new Date(task.scheduled_for).toLocaleString()} · {task.status.replaceAll("_", " ")} ·
              version {task.version}
            </p>
            <OperationalAttachments
              contextKind="unit_task"
              contextId={task.id}
              allowChanges={
                !["completed", "cancelled"].includes(task.work_order_state ?? task.status)
              }
            />
            {operations.advancedReady && task.task_type === "maintenance" && (
              <div className="grid gap-1 rounded-lg bg-secondary/40 p-3 text-sm sm:grid-cols-2">
                <p>
                  <strong>{task.work_order_reference}</strong> ·{" "}
                  {task.work_order_state?.replaceAll("_", " ")}
                </p>
                <p>
                  {task.category} · {task.priority} priority · {task.severity} severity
                </p>
                <p>
                  Due{" "}
                  {task.due_at
                    ? new Date(task.due_at).toLocaleString(undefined, {
                        timeZone: task.property_timezone,
                      })
                    : "not set"}{" "}
                  · {task.property_timezone}
                </p>
                <p>
                  Estimate {task.estimated_minutes} min
                  {task.started_at
                    ? ` · started ${new Date(task.started_at).toLocaleString()}`
                    : ""}
                  {task.completed_at
                    ? ` · completed ${new Date(task.completed_at).toLocaleString()}`
                    : ""}
                </p>
              </div>
            )}
            {task.booking_id && <p className="text-xs">Reservation-linked turnover task</p>}
            {operations.advancedReady && (
              <details className="rounded-lg bg-secondary/40 px-3 py-2">
                <summary className="cursor-pointer text-sm font-semibold">
                  Assignment history (
                  {operations.assignmentHistory.filter((event) => event.task_id === task.id).length}
                  )
                </summary>
                <ol className="mt-2 space-y-1 text-xs">
                  {operations.assignmentHistory
                    .filter((event) => event.task_id === task.id)
                    .map((event) => (
                      <li key={event.id}>
                        {event.previous_assignee_id ? "Reassigned" : "Assigned"} ·{" "}
                        {event.assignee_id ?? "unassigned"} ·{" "}
                        {new Date(event.created_at).toLocaleString()}
                      </li>
                    ))}
                </ol>
              </details>
            )}
            <details className="rounded-lg bg-secondary px-3 py-2">
              <summary className="cursor-pointer text-sm font-semibold">
                Task history ({task.history.length})
              </summary>
              {task.history.length ? (
                <ol className="mt-3 space-y-2 border-l pl-4 text-sm">
                  {task.history.map((event) => (
                    <li key={event.id}>
                      <span className="font-medium">{event.action.replaceAll("_", " ")}</span>
                      <span>
                        {" "}
                        · {event.from_status ?? "created"} → {event.to_status}
                      </span>
                      <time
                        className="block text-xs text-muted-foreground"
                        dateTime={event.created_at}
                      >
                        {new Date(event.created_at).toLocaleString()}
                      </time>
                      {event.note && <p className="mt-1 text-muted-foreground">{event.note}</p>}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-2 text-sm text-muted-foreground">No task actions recorded yet.</p>
              )}
            </details>
            {task.status !== "completed" && (
              <div className="flex flex-wrap gap-2">
                {task.status === "pending" && !operations.assignmentDirectoryReady && (
                  <Button onClick={() => void transition(task.id, "assign", task.version)}>
                    Assign to me
                  </Button>
                )}
                {operations.assignmentDirectoryReady &&
                  (task.status === "pending" || task.status === "assigned") &&
                  (() => {
                    const eligible = operations.assignees.filter(
                      (assignee) => assignee.property_id === task.property_id,
                    );
                    const selected = eligible.some(
                      (assignee) => assignee.user_id === task.assigned_user_id,
                    )
                      ? task.assigned_user_id
                      : eligible.some((assignee) => assignee.user_id === userId)
                        ? userId
                        : (eligible[0]?.user_id ?? "");
                    return (
                      <form
                        className="flex min-w-0 flex-wrap items-end gap-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const assigneeId = text(new FormData(event.currentTarget), "assigneeId");
                          if (!assigneeId) {
                            toast.error("Choose an eligible property team member.");
                            return;
                          }
                          void transition(task.id, "assign", task.version, undefined, assigneeId);
                        }}
                      >
                        <Field
                          label="Assign to"
                          name="assigneeId"
                          value={selected}
                          optional={!eligible.length}
                        >
                          {eligible.map((assignee) => (
                            <option key={assignee.user_id} value={assignee.user_id}>
                              {assignee.display_name} · {assignee.role}
                            </option>
                          ))}
                        </Field>
                        <Button type="submit" disabled={!eligible.length}>
                          {task.status === "assigned" ? "Reassign" : "Assign task"}
                        </Button>
                      </form>
                    );
                  })()}
                {task.status === "assigned" && (
                  <Button onClick={() => void transition(task.id, "start", task.version)}>
                    Start work
                  </Button>
                )}
                {task.status === "in_progress" && (
                  <Button onClick={() => void transition(task.id, "work_completed", task.version)}>
                    Send for inspection
                  </Button>
                )}
                {task.status === "needs_inspection" && (
                  <>
                    <Button
                      onClick={() => void transition(task.id, "inspection_pass", task.version)}
                    >
                      Pass inspection
                    </Button>
                    <form
                      className="flex min-w-0 flex-wrap gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const note = text(new FormData(event.currentTarget), "inspectionNote");
                        if (!note) {
                          toast.error("Add the inspection finding before requesting rework.");
                          return;
                        }
                        void transition(task.id, "inspection_fail", task.version, note);
                      }}
                    >
                      <Input name="inspectionNote" aria-label="Inspection finding" required />
                      <Button type="submit" variant="outline">
                        Fail and return for rework
                      </Button>
                    </form>
                  </>
                )}
              </div>
            )}
            {operations.advancedReady && task.task_type === "maintenance" && (
              <div className="flex flex-wrap gap-2">
                {(task.work_order_state ?? task.status) === "cancelled" ? (
                  <Form
                    action="Reopen work order"
                    submit={(fields) =>
                      save({
                        kind: "unit_work_order_control",
                        taskId: task.id,
                        action: "reopen",
                        expectedVersion: task.version,
                        operationKey: crypto.randomUUID(),
                        reason: text(fields, "workOrderReason"),
                      })
                    }
                  >
                    <Field label="Reopen reason" name="workOrderReason" />
                  </Form>
                ) : ["pending", "assigned"].includes(task.work_order_state ?? task.status) ? (
                  <>
                    <Form
                      action="Cancel work order"
                      submit={(fields) =>
                        save({
                          kind: "unit_work_order_control",
                          taskId: task.id,
                          action: "cancel",
                          expectedVersion: task.version,
                          operationKey: crypto.randomUUID(),
                          reason: text(fields, "workOrderReason"),
                        })
                      }
                    >
                      <Field label="Cancellation reason" name="workOrderReason" />
                    </Form>
                    <details className="min-w-0 flex-1 rounded-lg border px-3">
                      <summary className="cursor-pointer py-2 text-sm font-semibold">
                        Reschedule work order
                      </summary>
                      <Form
                        action="Save schedule"
                        submit={(fields) =>
                          save({
                            kind: "unit_work_order_schedule",
                            taskId: task.id,
                            scheduledLocal: text(fields, "scheduledLocal"),
                            dueLocal: text(fields, "dueLocal"),
                            priority: text(fields, "schedulePriority") as
                              "low" | "normal" | "high" | "urgent",
                            severity: text(fields, "scheduleSeverity") as
                              "low" | "medium" | "high" | "critical",
                            estimatedMinutes: Number(text(fields, "scheduleMinutes")),
                            expectedVersion: task.version,
                            operationKey: crypto.randomUUID(),
                            reason: text(fields, "scheduleReason"),
                          })
                        }
                      >
                        <Field
                          label={`Start · ${task.property_timezone ?? "property local"}`}
                          name="scheduledLocal"
                          type="datetime-local"
                        />
                        <Field
                          label={`Due · ${task.property_timezone ?? "property local"}`}
                          name="dueLocal"
                          type="datetime-local"
                        />
                        <Field
                          label="Priority"
                          name="schedulePriority"
                          value={task.priority ?? "normal"}
                        >
                          <option value="low">Low</option>
                          <option value="normal">Normal</option>
                          <option value="high">High</option>
                          <option value="urgent">Urgent</option>
                        </Field>
                        <Field
                          label="Severity"
                          name="scheduleSeverity"
                          value={task.severity ?? "medium"}
                        >
                          <option value="low">Low</option>
                          <option value="medium">Medium</option>
                          <option value="high">High</option>
                          <option value="critical">Critical</option>
                        </Field>
                        <Field
                          label="Estimated minutes"
                          name="scheduleMinutes"
                          type="number"
                          value={task.estimated_minutes ?? 60}
                          min="1"
                          max="10080"
                        />
                        <Field label="Reason" name="scheduleReason" />
                      </Form>
                    </details>
                  </>
                ) : null}
              </div>
            )}
          </article>
        ))
      )}
    </section>
  );
}

function Reservations({
  data,
  save,
  decide,
  userId,
}: {
  data: Extract<DeskData, { section: "bookings" | "notifications" }>;
  userId: string;
} & Actions) {
  const cache = useQueryClient();
  const requestReview = useMutation({
    mutationFn: (data: Parameters<typeof reviewStayRequest>[0]["data"]) =>
      reviewStayRequest({ data }),
    onSuccess: () => toast.success("Request review saved. Reservation and payment are unchanged."),
    onError: (error) => toast.error(error.message || "Request review could not be saved."),
    onSettled: () => cache.invalidateQueries({ queryKey: ["desk"] }),
  });
  const [filter, setFilter] = useState("");
  const records = data.rows.filter((row) =>
    [row.reference, row.guest_name, row.properties.name, row.status]
      .join(" ")
      .toLowerCase()
      .includes(filter.toLowerCase()),
  );
  return (
    <>
      {data.section === "bookings" && (
        <UnitOperationsQueue operations={data.unitOperations} save={save} userId={userId} />
      )}
      <Input
        aria-label="Filter bookings on this page"
        placeholder="Filter this page by guest, reference, stay or status"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      {!records.length && filter && <p>No matches on this page.</p>}
      {records.map((row) => {
        const checkedIn = row.booking_events.some((event) => event.to_status === "checked_in");
        const actions = eligibleActions(
          row.status,
          checkedIn,
          row.arrival,
          row.departure,
          row.today,
          row.booking_operations_ready,
        );
        return (
          <details key={row.id} className={card}>
            <summary className="cursor-pointer font-bold">
              {row.reference} · {row.guest_name} ·{" "}
              <span className="text-primary">
                {label(STATUS_LABELS, row.status)}
                {row.status === "checked_in" && row.check_in_guest_verified && " · Guest verified"}
              </span>
              <span className="mt-2 block font-normal">
                {row.properties.name}
                {row.properties.is_demo ? " (demo)" : ""} · {formatDate(row.arrival)} –{" "}
                {formatDate(row.departure)}{" "}
                {row.finance && " · " + formatMoney(row.finance.total, row.finance.currency)}
              </span>
            </summary>
            <p>
              {row.booking_units.map((unit) => unit.unit_name).join(", ")} · {row.adults} adults ·{" "}
              {row.children} children · {row.infants} infants
            </p>
            <p>
              {row.guest_email} · {row.guest_phone}
              <br />
              {row.special_requests}
            </p>
            <h3 className="font-bold">Booking history</h3>
            {[...row.booking_events]
              .sort((left, right) => left.created_at.localeCompare(right.created_at))
              .map((event, index) => (
                <p key={index}>
                  {new Date(event.created_at).toLocaleString()} · {event.to_status} · {event.note}
                </p>
              ))}
            {row.finance && (
              <>
                <h3 className="font-bold">Payments</h3>
                {row.finance.payments.length === 0 ? (
                  <p>No payments recorded.</p>
                ) : (
                  row.finance.payments.map((payment, index) => (
                    <p key={index}>
                      {payment.kind} · {payment.status} ·{" "}
                      {formatMoney(payment.amount_minor, payment.currency)}
                    </p>
                  ))
                )}
                {(() => {
                  const position = bookingBalance(
                    row.finance.total,
                    row.finance.currency,
                    row.finance.payments.map((payment) => ({
                      kind: payment.kind,
                      status: payment.status,
                      currency: payment.currency,
                      amountMinor: payment.amount_minor,
                    })),
                  );
                  return (
                    <section
                      aria-label="Reconciled booking payment summary"
                      className="mt-3 rounded-lg border p-3"
                    >
                      <h4 className="font-semibold">Recorded booking payment position</h4>
                      {position.status === "review" ? (
                        <p className="mt-1 text-sm text-destructive">
                          {position.exceptionCount} ledger exception(s) found. Balance and refund
                          availability require finance review.
                        </p>
                      ) : (
                        <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                          <div>
                            <dt className="text-muted-foreground">Recorded captures</dt>
                            <dd>{formatMoney(position.capturedMinor, row.finance.currency)}</dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Pending collection</dt>
                            <dd>
                              {formatMoney(position.pendingCollectionMinor, row.finance.currency)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Confirmed refunds</dt>
                            <dd>{formatMoney(position.refundedMinor, row.finance.currency)}</dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Pending refunds</dt>
                            <dd>
                              {formatMoney(position.pendingRefundMinor, row.finance.currency)}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Net recorded collection</dt>
                            <dd>{formatMoney(position.netCollectedMinor, row.finance.currency)}</dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Outstanding booking balance</dt>
                            <dd>{formatMoney(position.outstandingMinor, row.finance.currency)}</dd>
                          </div>
                          <div>
                            <dt className="text-muted-foreground">Additional refund ceiling</dt>
                            <dd>
                              {formatMoney(
                                position.maximumAdditionalRefundMinor,
                                row.finance.currency,
                              )}
                            </dd>
                          </div>
                          {position.status === "over_collected" && (
                            <div>
                              <dt className="text-destructive">Over-collected · review required</dt>
                              <dd>
                                {formatMoney(position.overCollectedMinor, row.finance.currency)}
                              </dd>
                            </div>
                          )}
                        </dl>
                      )}
                      <p className="mt-2 text-xs text-muted-foreground">
                        This is a read-only projection of recorded booking payments. A separate
                        security-deposit ledger and verified fiscal receipt are not available here.
                      </p>
                    </section>
                  );
                })()}
              </>
            )}
            {(row.stay_requests ?? []).length > 0 && (
              <section aria-label="Guest stay requests" className="space-y-3 border-t pt-4">
                <h3 className="font-bold">Guest stay requests</h3>
                {(row.stay_requests ?? []).map((request) => (
                  <article key={request.id} className="rounded-xl bg-secondary p-4">
                    <p className="font-semibold">{request.request_type.replaceAll("_", " ")}</p>
                    <p className="mt-1">Status: {request.status.replaceAll("_", " ")}</p>
                    <p className="mt-1 text-xs">
                      {Object.entries(request.details)
                        .map(
                          ([name, value]) =>
                            `${name.replaceAll("_", " ")}: ${Array.isArray(value) ? value.join(", ") : String(value)}`,
                        )
                        .join(" · ")}
                    </p>
                    {request.applicant_response && (
                      <p className="mt-2">Guest response: {request.applicant_response}</p>
                    )}
                    {request.review_message && (
                      <p className="mt-2">Previous review note: {request.review_message}</p>
                    )}
                    {["submitted", "information_requested"].includes(request.status) && (
                      <form
                        className="mt-3 grid gap-2"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const fields = new FormData(event.currentTarget);
                          const submitter = (event.nativeEvent as SubmitEvent)
                            .submitter as HTMLButtonElement | null;
                          const decision = submitter?.value;
                          if (
                            !decision ||
                            ![
                              "request_information",
                              "approve_pending_reconciliation",
                              "decline",
                            ].includes(decision)
                          )
                            return;
                          requestReview.mutate({
                            requestId: request.id,
                            expectedVersion: request.version,
                            decision: decision as Parameters<
                              typeof reviewStayRequest
                            >[0]["data"]["decision"],
                            message: text(fields, "requestMessage") || undefined,
                          });
                        }}
                      >
                        <Field
                          name="requestMessage"
                          label="Review note (required for information requests and declines)"
                          optional
                          type="textarea"
                        />
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="submit"
                            value="request_information"
                            variant="outline"
                            disabled={requestReview.isPending}
                          >
                            Request information
                          </Button>
                          <Button
                            type="submit"
                            value="approve_pending_reconciliation"
                            disabled={requestReview.isPending}
                          >
                            Approve for reconciliation
                          </Button>
                          <Button
                            type="submit"
                            value="decline"
                            variant="destructive"
                            disabled={requestReview.isPending}
                          >
                            Decline
                          </Button>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          An approval does not change dates, unit allocation, price, payment, or
                          refund.
                        </p>
                      </form>
                    )}
                  </article>
                ))}
              </section>
            )}
            {actions.length > 0 && (
              <form
                className="space-y-3 border-t pt-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  const button = (event.nativeEvent as SubmitEvent)
                    .submitter as HTMLButtonElement | null;
                  if (!button || !actions.includes(button.value)) return;
                  if (
                    !window.confirm(
                      `${button.textContent} for ${row.reference}? No payment or refund will be issued.`,
                    )
                  )
                    return;
                  if (["check_in", "check_out", "complete", "no_show"].includes(button.value)) {
                    const operation = button.value as
                      "check_in" | "check_out" | "complete" | "no_show";
                    const guestVerified =
                      operation === "check_in" &&
                      new FormData(event.currentTarget).get("guestVerified") === "on";
                    if (operation === "check_in" && !guestVerified) {
                      toast.error("Confirm guest identity verification before checking them in.");
                      return;
                    }
                    void save({
                      kind: "booking_operation",
                      id: row.id,
                      operation,
                      idempotencyKey: crypto.randomUUID(),
                      guestVerified,
                    });
                  } else
                    decide({
                      bookingId: row.id,
                      next: button.value as Decision["next"],
                      note: text(new FormData(event.currentTarget), "note"),
                    });
                }}
              >
                {actions.includes("check_in") && (
                  <label className="flex items-start gap-2 text-sm">
                    <input name="guestVerified" type="checkbox" className="mt-1" />
                    <span>
                      I checked the guest’s identity in person or through the approved arrival
                      process.
                    </span>
                  </label>
                )}
                {actions.some((action) =>
                  ["confirmed", "declined", "cancelled"].includes(action),
                ) && <Field name="note" label="Decision note visible to the guest" optional />}
                <div className="flex flex-wrap gap-2">
                  {actions.map((action) => (
                    <Button
                      key={action}
                      value={action}
                      type="submit"
                      variant={
                        action === "cancelled" || action === "declined" ? "destructive" : "default"
                      }
                    >
                      {actionLabels[action as keyof typeof actionLabels]}
                    </Button>
                  ))}
                </div>
              </form>
            )}
            {["confirmed", "pending_request"].includes(row.status) && (
              <Form
                action="Update guest details"
                submit={(fields) =>
                  save({
                    kind: "reservation",
                    id: row.id,
                    version: row.updated_at,
                    phone: text(fields, "phone"),
                    requests: text(fields, "requests"),
                  })
                }
              >
                <Field name="phone" label="Guest phone" value={row.guest_phone} optional />
                <Field
                  name="requests"
                  label="Special requests"
                  type="textarea"
                  value={row.special_requests}
                  optional
                />
              </Form>
            )}
          </details>
        );
      })}
    </>
  );
}

function BlockDates({
  unit,
  save,
}: {
  unit: Extract<DeskData, { section: "calendar" }>["rows"][number];
  save: Save;
}) {
  const [arrival, setArrival] = useState<string>();
  const [departure, setDeparture] = useState<string>();
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (arrival && departure)
          save({
            kind: "block",
            unitId: unit.id,
            arrival,
            departure,
            note: text(new FormData(event.currentTarget), "note"),
          });
      }}
    >
      <DateRangeField
        minDate={unit.today}
        arrival={arrival}
        departure={departure}
        occupied={unit.allocations.flatMap((item) => occupiedNights(item.stay))}
        onChange={(start, end) => {
          setArrival(start);
          setDeparture(end);
        }}
      />
      <Field name="note" label="Reason" />
      <Button disabled={!arrival || !departure}>Block dates</Button>
    </form>
  );
}

function CheckPayment({ id }: { id: string }) {
  const check = useMutation({ mutationFn: () => reconcilePayment({ data: { id } }) });
  return (
    <div className="space-y-2">
      <Button variant="outline" disabled={check.isPending} onClick={() => check.mutate()}>
        Compare sandbox checkout
      </Button>
      {check.data && <p role="status">{check.data} No records changed.</p>}
      {check.isError && <p role="alert">No verified result. Check the provider directly.</p>}
    </div>
  );
}

function BookingRequestAttachments({ operations }: { operations: UnitOperationsData }) {
  if (!operations.lifecycleReady || operations.serviceRequests.length === 0) return null;
  return (
    <section className={`${card} mb-5`} aria-label="Guest request attachments">
      <h2 className="text-lg font-semibold">Guest request evidence</h2>
      <p className="text-muted-foreground">
        Access is rechecked against the current request, property role and authentication assurance.
      </p>
      <div className="grid gap-3">
        {operations.serviceRequests.map((request) => (
          <article key={request.id} className="space-y-2 rounded-xl border p-3">
            <h3 className="font-semibold">
              {request.property_name} · {request.unit_name} ·{" "}
              {request.request_type.replaceAll("_", " ")}
            </h3>
            <p className="text-sm">{request.description}</p>
            <OperationalAttachments
              contextKind="guest_service_request"
              contextId={request.id}
              allowChanges={["open", "acknowledged", "in_progress"].includes(request.status)}
            />
          </article>
        ))}
      </div>
    </section>
  );
}

function Content({
  data,
  save,
  decide,
  role,
  userId,
}: { data: DeskData; role: StaffRole; userId: string } & Actions) {
  const [reviewReasons, setReviewReasons] = useState<
    Record<string, "privacy" | "policy" | "irrelevant" | "other">
  >({});
  switch (data.section) {
    case "dashboard":
      return (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.metrics.map((metric) => (
              <div className={card} key={metric.label}>
                <p className="font-semibold text-muted-foreground">{metric.label}</p>
                <p className="text-4xl font-bold text-primary">{metric.value}</p>
              </div>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            Booking and property counts exclude records marked as demo. Active unit totals include
            all inventory. A confirmed booking is a reservation status, not proof of payment; use
            Reports for payment ledger totals.
          </p>
          <Link
            className="font-bold text-primary underline"
            to="/admin/$section"
            params={{ section: "messages" }}
          >
            Open support inbox
          </Link>
        </>
      );
    case "properties":
    case "pricing":
      return <Inventory catalog={data} save={save} />;
    case "units":
      return (
        <>
          <UnitOperationsQueue
            operations={data.unitOperations}
            save={save}
            userId={userId}
            allowOverride={role === "owner" || role === "admin"}
          />
          <Inventory catalog={data} save={save} />
        </>
      );
    case "bookings":
    case "notifications":
      return (
        <>
          {data.section === "bookings" && data.operationsSchedule && (
            <OperationsSchedule schedule={data.operationsSchedule} />
          )}
          {data.section === "bookings" && (
            <BookingRequestAttachments operations={data.unitOperations} />
          )}
          {data.section === "notifications" && (
            <p>Booking requests and arrivals awaiting a host decision</p>
          )}
          <Reservations data={data} save={save} decide={decide} userId={userId} />
        </>
      );
    case "calendar":
      return (
        <>
          <p>Dates use local time. The end date is available for the next arrival.</p>
          {data.rows.map((unit) => (
            <details key={unit.id} className={card}>
              <summary className="cursor-pointer font-bold">
                {unit.properties.name} · {unit.name} · {unit.allocations.length} reservations and
                blocks
              </summary>
              {[...unit.allocations]
                .sort((left, right) => left.stay.localeCompare(right.stay))
                .map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 border-b py-2"
                  >
                    <span>
                      {item.stay.slice(1, -1).replace(",", " → ")} · {item.kind} · {item.note}
                    </span>
                    {item.kind === "block" && (
                      <Button
                        variant="outline"
                        onClick={() => save({ kind: "release", id: item.id })}
                      >
                        Release block
                      </Button>
                    )}
                  </div>
                ))}
              <BlockDates key={unit.allocations.length} unit={unit} save={save} />
            </details>
          ))}
        </>
      );
    case "customers":
      return (
        <>
          {data.rows.map((row) => (
            <div key={row.id} className={card}>
              <strong>{row.display_name || "Unnamed profile"}</strong>
              <p>
                {row.phone || "No phone"} · Joined {new Date(row.created_at).toLocaleDateString()} ·
                Marketing: {row.marketing_consent ? "opted in" : "not opted in"}
              </p>
              <p>{row.id}</p>
              {row.editable && (
                <details key={row.updated_at}>
                  <summary className="cursor-pointer font-semibold text-primary">
                    Correct contact details
                  </summary>
                  <Form
                    action="Update contact"
                    submit={(fields) =>
                      save({
                        kind: "customer",
                        id: row.id,
                        version: row.updated_at,
                        name: text(fields, "name"),
                        phone: text(fields, "phone"),
                      })
                    }
                  >
                    <Field label="Display name" name="name" value={row.display_name} optional />
                    <Field label="Phone" name="phone" value={row.phone} type="tel" optional />
                  </Form>
                </details>
              )}
            </div>
          ))}
        </>
      );
    case "payments":
    case "refunds":
      return (
        <>
          {data.section === "payments" && (
            <section aria-labelledby="gateway-readiness" className={card}>
              <h2 id="gateway-readiness" className="text-xl font-semibold">
                Gateway setup and capability status
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                This view reports server-side sandbox settings only. It does not contact providers,
                confirm merchant eligibility, enable checkout, or settle a booking. Secret values
                are never returned to the browser.
              </p>
              <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {data.gateways.map((gateway) => (
                  <article key={gateway.provider} className="rounded-xl border p-4">
                    <h3 className="font-semibold capitalize">{gateway.provider}</h3>
                    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                      <dt>Sandbox switch</dt>
                      <dd>{gateway.sandboxEnabled ? "On" : "Off"}</dd>
                      <dt>Settings</dt>
                      <dd>{gateway.sandboxConfigured ? "Complete" : "Incomplete"}</dd>
                      <dt>Hosted checkout adapter</dt>
                      <dd>{gateway.hostedCheckoutImplemented ? "Implemented" : "Unavailable"}</dd>
                      <dt>Merchant capabilities</dt>
                      <dd>{gateway.merchantCapabilitiesVerified ? "Verified" : "Unverified"}</dd>
                      <dt>Booking settlement</dt>
                      <dd>
                        {gateway.provider === "paymongo" && gateway.settlementReady
                          ? "Gate enabled"
                          : "Unavailable"}
                      </dd>
                      <dt>Refund operations</dt>
                      <dd>{gateway.refundReady ? "Available" : "Unavailable"}</dd>
                      {gateway.configuredCountry && (
                        <>
                          <dt>Configured country</dt>
                          <dd>{gateway.configuredCountry}</dd>
                        </>
                      )}
                      {gateway.configuredCurrencies.length > 0 && (
                        <>
                          <dt>Configured currencies</dt>
                          <dd>{gateway.configuredCurrencies.join(", ")}</dd>
                        </>
                      )}
                      {gateway.configuredMethods.length > 0 && (
                        <>
                          <dt>Configured methods</dt>
                          <dd>{gateway.configuredMethods.join(", ")}</dd>
                        </>
                      )}
                    </dl>
                  </article>
                ))}
              </div>
              <p className="mt-4 text-sm">
                Gateway editing, live activation, refund actions, and provider health checks are
                unavailable until the audited managed database contract and merchant configuration
                are verified.
              </p>
            </section>
          )}
          {data.section === "refunds" && (
            <div className="space-y-4">
              <p>
                Recorded refunds, exceptions and payments to check against cancellations. No money
                is moved by this dashboard.
              </p>
              <RefundReviewQueue />
            </div>
          )}
          {data.rows.map((row) => (
            <article key={row.id} className={card}>
              <strong>
                {row.bookings.reference} · {row.bookings.status}
              </strong>
              <p>
                {row.provider} · {row.kind} · {formatMoney(row.amount_minor, row.currency)} ·{" "}
                {row.status}
              </p>
              {row.payment_events.map((event, index) => (
                <p key={index}>
                  {new Date(event.received_at).toLocaleString()} · {event.event_type} ·{" "}
                  {event.outcome}
                </p>
              ))}
              {data.sandbox &&
                row.provider === "paymongo" &&
                ["deposit", "full"].includes(row.kind) && (
                  <CheckPayment key={row.status} id={row.id} />
                )}
            </article>
          ))}
        </>
      );
    case "promotions":
      return (
        <>
          {data.properties.length > 0 && (
            <details className={card}>
              <summary className="cursor-pointer font-bold">Create promotion</summary>
              <Form
                action="Save paused promotion"
                submit={(fields) =>
                  save({
                    kind: "offer",
                    propertyId: text(fields, "property"),
                    label: text(fields, "label"),
                    code: text(fields, "code"),
                    discount: text(fields, "discount") === "percent" ? "percent" : "fixed",
                    value: number(fields, "value"),
                    minimum: number(fields, "minimum"),
                    limit: number(fields, "limit"),
                    starts: text(fields, "starts"),
                    ends: text(fields, "ends"),
                    visible: fields.has("visible"),
                  })
                }
              >
                <Field name="property" label="Property">
                  <option value="">Choose a property</option>
                  {data.properties.map((property) => (
                    <option key={property.id} value={property.id}>
                      {property.name} · {property.currency}
                      {property.is_demo ? " (demo)" : ""}
                    </option>
                  ))}
                </Field>
                <Field name="label" label="Offer title" />
                <Field name="code" label="Code (3–40 letters, numbers or hyphens)" />
                <Field name="discount" label="Discount">
                  <option value="percent">Basis points (1000 = 10%)</option>
                  <option value="fixed">Fixed amount in minor currency units</option>
                </Field>
                <Field type="number" name="value" label="Discount value" />
                <Field type="number" name="minimum" label="Minimum nights" value={1} />
                <Field type="number" name="limit" label="Redemption limit" />
                <Field type="date" name="starts" label="First booking date" />
                <Field type="date" name="ends" label="Last booking date" />
                <label>
                  <input type="checkbox" name="visible" /> Show publicly when active
                </label>
              </Form>
            </details>
          )}
          {data.rows.map((row) => (
            <div key={row.id} className={card}>
              <strong>
                {row.code} · {row.label}
                {row.is_demo ? " (demo)" : ""}
              </strong>
              <p>
                {row.properties?.name ?? "All properties"} ·{" "}
                {row.kind === "percent"
                  ? row.value / 100 + "%"
                  : row.properties
                    ? formatMoney(row.value, row.properties.currency)
                    : row.value + " minor units"}{" "}
                · {row.starts_on ?? "Any start"} – {row.ends_on ?? "No end"}
              </p>
              <p>
                {row.redeemed_count} used · {row.max_redemptions ?? "Unlimited"} limit
              </p>
              <Button
                variant="outline"
                onClick={() => {
                  if (window.confirm(`${row.is_active ? "Pause" : "Activate"} ${row.code}?`))
                    save({ kind: "promotion", id: row.id, active: !row.is_active });
                }}
              >
                {row.is_active ? "Pause" : "Activate"}
              </Button>
            </div>
          ))}
        </>
      );
    case "reviews":
      return (
        <>
          {data.rows.map((row) => (
            <article className={card} key={row.id}>
              <strong>
                {row.properties.name} · {row.rating}/5 · {row.status}
              </strong>
              <p>
                {row.author_name}: {row.body}
              </p>
              {data.privateEvidenceReady && row.booking_id && (
                <ReviewEvidencePanel reviewId={row.id} mode="moderator" status={row.status} />
              )}
              {row.booking_id && row.status === "pending" && (
                <div className="grid gap-2 sm:flex sm:flex-wrap sm:items-end">
                  {data.privateEvidenceReady && (
                    <label className="grid gap-1 text-xs font-semibold">
                      Rejection reason
                      <select
                        value={reviewReasons[row.id] ?? "other"}
                        onChange={(event) => {
                          const reason = event.currentTarget.value as
                            "privacy" | "policy" | "irrelevant" | "other";
                          setReviewReasons((previous) => ({
                            ...previous,
                            [row.id]: reason,
                          }));
                        }}
                        className="min-h-10 rounded-lg border bg-background px-3 text-sm"
                      >
                        <option value="privacy">Privacy or personal information</option>
                        <option value="policy">Policy violation</option>
                        <option value="irrelevant">Not relevant to the stay</option>
                        <option value="other">Other moderation reason</option>
                      </select>
                    </label>
                  )}
                  <Button onClick={() => save({ kind: "review", id: row.id, status: "published" })}>
                    Publish
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() =>
                      save({
                        kind: "review",
                        id: row.id,
                        status: "rejected",
                        ...(data.privateEvidenceReady
                          ? { reasonCode: reviewReasons[row.id] ?? "other" }
                          : {}),
                      })
                    }
                  >
                    Reject
                  </Button>
                </div>
              )}
            </article>
          ))}
        </>
      );
    case "staff":
      return <StaffRoles data={data} owner={role === "owner"} />;
    case "audit-logs":
      return (
        <>
          <p>Booking activity · most recent first</p>
          {data.rows.map((row) => (
            <div key={row.id} className={card}>
              <strong>
                {row.bookings.reference} · {row.from_status ?? "Created"} → {row.to_status}
              </strong>
              <p>
                {row.note} · {new Date(row.created_at).toLocaleString()}
              </p>
              <p>Actor: {row.actor_id ?? "Guest or system"}</p>
            </div>
          ))}
        </>
      );
    case "settings": {
      return (
        <>
          <section aria-labelledby="booking-settings" className={card}>
            <h2 id="booking-settings" className="text-xl font-semibold">
              Booking and reservation settings
            </h2>
            <p className="text-muted-foreground">
              The hold duration controls how long checkout can reserve dates before payment.
              Concurrent edits are rejected so a stale tab cannot overwrite a newer value.
            </p>
            <Form
              submit={(fields) =>
                save({
                  kind: "settings",
                  minutes: number(fields, "minutes"),
                  expectedUpdatedAt: text(fields, "expectedUpdatedAt"),
                })
              }
            >
              <input type="hidden" name="expectedUpdatedAt" value={data.updatedAt} />
              <Field
                type="number"
                name="minutes"
                value={Number(data.minutes)}
                label="Hold duration (5–60 minutes)"
              />
            </Form>
          </section>
          <section aria-label="Currency display settings" className="space-y-3">
            <CurrencyRates />
          </section>
          <section aria-labelledby="email-delivery-settings" className={card}>
            <h2 id="email-delivery-settings" className="text-xl font-semibold">
              Email delivery configuration
            </h2>
            <p className="text-muted-foreground">
              Provider credentials are read on the server and are never returned to this page. Email
              delivery stays inactive until the notification outbox and provider adapter pass their
              security checks.
            </p>
            <dl className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border p-3">
                <dt className="font-semibold">Secure SMTP</dt>
                <dd className="mt-1 text-muted-foreground">
                  {data.emailDelivery.smtp.configured
                    ? `Server-side configuration present · ${data.emailDelivery.smtp.tlsMode === "implicit" ? "implicit TLS" : "STARTTLS"} · provider not contacted`
                    : "Not configured · requires host, port, username, password, TLS mode, and sender address"}
                </dd>
              </div>
              <div className="rounded-xl border p-3">
                <dt className="font-semibold">External email API</dt>
                <dd className="mt-1 text-muted-foreground">
                  {data.emailDelivery.api.configured
                    ? `${data.emailDelivery.api.provider} server-side configuration present · provider not contacted`
                    : "Not configured · supported provider credentials and sender address are required"}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-muted-foreground">
              Selected server provider: {data.emailDelivery.selectedProvider ?? "none"}. Provider
              credentials stay in the hosting secret manager; never enter secrets in this dashboard
              or save them in website settings. The separate background worker must pass its server
              and database gates and be scheduled before it can send.
            </p>
            {data.emailSettings.status === "not_installed" ? (
              <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
                Managed email settings are not installed in the connected database. Provider
                credentials remain server-secret-manager only; no email can be sent from this view.
              </p>
            ) : data.emailSettings.status === "mfa_required" ? (
              <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
                Verify your authenticator and refresh to manage sender settings and templates.
              </p>
            ) : (
              <>
                <section aria-labelledby="managed-email-settings" className="rounded-xl border p-4">
                  <h3 id="managed-email-settings" className="font-semibold">
                    Sender and delivery controls
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Delivery can only be enabled after the pipeline acceptance gate passes. SMTP
                    credentials and API keys are managed as server secrets and are never shown here.
                  </p>
                  <Form
                    action="Save email settings"
                    submit={(fields) =>
                      save({
                        kind: "email_settings",
                        provider: text(fields, "provider") as "smtp" | "resend" | "postmark",
                        enabled: fields.get("enabled") === "on",
                        senderName: text(fields, "senderName"),
                        senderEmail: text(fields, "senderEmail"),
                        replyToEmail: text(fields, "replyToEmail"),
                        expectedVersion: number(fields, "expectedVersion"),
                      })
                    }
                  >
                    <input
                      type="hidden"
                      name="expectedVersion"
                      value={data.emailSettings.settings.version}
                    />
                    <Field
                      name="provider"
                      label="Provider"
                      value={data.emailSettings.settings.provider}
                    >
                      <option value="smtp">SMTP</option>
                      <option value="resend">Resend</option>
                      <option value="postmark">Postmark</option>
                    </Field>
                    <Field
                      name="senderName"
                      label="Sender name"
                      value={data.emailSettings.settings.senderName}
                    />
                    <Field
                      name="senderEmail"
                      label="Sender email address"
                      type="email"
                      value={data.emailSettings.settings.senderEmail}
                    />
                    <Field
                      name="replyToEmail"
                      label="Reply-to address"
                      type="email"
                      value={data.emailSettings.settings.replyToEmail}
                      optional
                    />
                    <label className="flex items-center gap-2 self-center text-sm">
                      <input
                        type="checkbox"
                        name="enabled"
                        defaultChecked={data.emailSettings.settings.enabled}
                        disabled={!data.emailSettings.settings.pipelineAccepted}
                      />
                      Enable application email delivery
                    </label>
                    <p className="self-center text-sm text-muted-foreground">
                      Pipeline acceptance:{" "}
                      {data.emailSettings.settings.pipelineAccepted ? "passed" : "blocked"}. This
                      control does not enable Supabase Auth email.
                    </p>
                  </Form>
                  <p className="mt-3 text-sm text-muted-foreground">
                    Provider credential validation and sender-domain verification are not available
                    in this application. Delivery remains disabled until a separately accepted
                    live-delivery gate passes.
                  </p>
                </section>
                <section aria-labelledby="managed-email-templates" className="space-y-3">
                  <h3 id="managed-email-templates" className="font-semibold">
                    Transactional templates
                  </h3>
                  {Object.values(data.emailSettings.settings.templates).map((template) => (
                    <div className="rounded-xl border p-4" key={template.eventType}>
                      <h4 className="font-medium">{label(emailEventLabels, template.eventType)}</h4>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Available variables:{" "}
                        {emailTemplateVariables(template.eventType)
                          .map((key) => `{{${key}}}`)
                          .join(", ")}
                      </p>
                      <Form
                        action="Save template"
                        submit={(fields) =>
                          save({
                            kind: "email_template",
                            eventType: template.eventType,
                            subject: text(fields, "subject"),
                            text: text(fields, "text"),
                            expectedVersion: number(fields, "expectedVersion"),
                          })
                        }
                      >
                        <input type="hidden" name="expectedVersion" value={template.version} />
                        <Field name="subject" label="Subject" value={template.subject} />
                        <Field
                          name="text"
                          label="Plain-text body"
                          value={template.text}
                          type="textarea"
                        />
                        <EmailTemplatePreview template={template} />
                      </Form>
                    </div>
                  ))}
                  <p className="text-sm text-muted-foreground">
                    Live test-email delivery and domain verification are not available until a
                    separately accepted provider and scheduler are configured. This preview uses
                    synthetic values only.
                  </p>
                </section>
                <section aria-labelledby="managed-email-history" className="space-y-3">
                  <h3 id="managed-email-history" className="font-semibold">
                    Recent application-email delivery history
                  </h3>
                  {data.emailSettings.history.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No application-email events recorded.
                    </p>
                  ) : (
                    <div className="divide-y rounded-xl border">
                      {data.emailSettings.history.map((entry) => (
                        <div
                          className="grid gap-1 p-3 text-sm sm:grid-cols-[1fr_auto]"
                          key={entry.event_key}
                        >
                          <div>
                            <p className="font-medium">
                              {label(emailEventLabels, entry.event_type)} ·{" "}
                              {label(emailDeliveryStatusLabels, entry.delivery_status)}
                            </p>
                            <p className="text-muted-foreground">
                              {entry.provider
                                ? label(emailProviderLabels, entry.provider)
                                : "Provider not selected"}{" "}
                              · {entry.attempts} attempt(s)
                            </p>
                            {entry.error_code && (
                              <p className="text-muted-foreground">
                                Delivery code: {entry.error_code}
                              </p>
                            )}
                            {(entry.manual_retry_count ?? 0) > 0 && (
                              <p className="text-muted-foreground">
                                Manual retry cycle(s): {entry.manual_retry_count}
                              </p>
                            )}
                            {entry.can_manual_retry === true && (
                              <Form
                                action="Queue safe retry"
                                submit={(fields) =>
                                  save({
                                    kind: "email_manual_retry",
                                    eventKey: text(fields, "eventKey"),
                                    expectedAttempts: number(fields, "expectedAttempts"),
                                    expectedManualRetryCount: number(
                                      fields,
                                      "expectedManualRetryCount",
                                    ),
                                  })
                                }
                              >
                                <input type="hidden" name="eventKey" value={entry.event_key} />
                                <input
                                  type="hidden"
                                  name="expectedAttempts"
                                  value={entry.attempts}
                                />
                                <input
                                  type="hidden"
                                  name="expectedManualRetryCount"
                                  value={entry.manual_retry_count ?? 0}
                                />
                                <p className="text-xs text-muted-foreground">
                                  Only an explicit provider rejection is retryable here. Timeouts
                                  are not replayed because delivery may already have occurred.
                                </p>
                              </Form>
                            )}
                          </div>
                          <time
                            className="text-xs text-muted-foreground"
                            dateTime={entry.created_at}
                          >
                            {new Date(entry.created_at).toLocaleString()}
                          </time>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
                <section aria-labelledby="provider-email-events" className="space-y-3">
                  <h3 id="provider-email-events" className="font-semibold">
                    Provider delivery events
                  </h3>
                  {!data.emailSettings.providerEventsAvailable ? (
                    <p className="text-sm text-muted-foreground">
                      Signed Resend event intake is disabled until its managed database and server
                      acceptance gates pass. Postmark callbacks need a separate HTTPS, Basic Auth,
                      and ingress IP allowlist review.
                    </p>
                  ) : data.emailSettings.providerEvents.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No authenticated provider delivery events recorded.
                    </p>
                  ) : (
                    <ol className="divide-y rounded-xl border">
                      {data.emailSettings.providerEvents.map((entry) => (
                        <li
                          className="grid gap-1 p-3 text-sm sm:grid-cols-[1fr_auto]"
                          key={entry.provider_event_key}
                        >
                          <span>
                            <span className="font-medium">{entry.provider_event_type}</span>
                            <span className="text-muted-foreground"> · {entry.delivery_state}</span>
                          </span>
                          <time
                            className="text-xs text-muted-foreground"
                            dateTime={entry.occurred_at}
                          >
                            {new Date(entry.occurred_at).toLocaleString()}
                          </time>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              </>
            )}
          </section>
          <section aria-labelledby="site-announcements" className={card}>
            <h2 id="site-announcements" className="text-xl font-semibold">
              Public website announcements
            </h2>
            <p className="text-muted-foreground">
              Publish a time-limited message or withdraw an active announcement.
            </p>
            <Form
              action="Publish announcement"
              submit={(fields) =>
                save({
                  kind: "announcement",
                  message: text(fields, "message"),
                  ends: text(fields, "ends"),
                })
              }
            >
              <Field name="message" label="Public message" />
              <Field name="ends" type="date" label="Ends at midnight UTC" />
            </Form>
            {data.announcements.map((row) => (
              <div className="flex flex-wrap items-center justify-between gap-2" key={row.id}>
                {row.message}
                <Button variant="outline" onClick={() => save({ kind: "withdraw", id: row.id })}>
                  Withdraw
                </Button>
              </div>
            ))}
          </section>
        </>
      );
    }
    case "security":
      return (
        <div className={card}>
          <strong>Verified global role: {data.role}</strong>
          <p>Account: {data.userId}</p>
          <p>
            Global owner grants: {data.owners}. {data.assurance}.
          </p>
          <p>
            MFA policy: {data.requireMfa ? "Required for all staff" : "Required for enrolled staff"}
          </p>
          <Link className="underline" to="/account/profile">
            Manage sign-in security
          </Link>
          <p>Privileged server credential: {data.service ? "configured" : "missing"}</p>
          <p>PayMongo configuration: {data.sandbox ? "configured" : "disabled"}</p>
          <p>
            Role grants require an independently verified administrator. Registration never grants
            desk access.
          </p>
        </div>
      );
    case "reports":
      return <Reports />;
    case "content":
      return <ContentManager data={data} save={save} />;
    case "media":
      return <MediaLibraryDashboard userId={userId} />;
    case "messages":
      return <Inbox key={data.userId} userId={data.userId} staff />;
  }
}

export function Panel({
  section,
  userId,
  role,
  initialTerm,
}: {
  section: Section;
  userId: string;
  role: StaffRole;
  initialTerm?: string;
}) {
  const [offset, setOffset] = useState(0);
  const [term, setTerm] = useState(initialTerm ?? "");
  const [filters, setFilters] = useState<DeskFilter | undefined>(() =>
    initialTerm ? { term: initialTerm, ascending: false } : undefined,
  );
  const bookings = section === "bookings" || section === "notifications";
  const payments = section === "payments" || section === "refunds";
  const properties = section === "properties";
  const statuses = bookings
    ? [
        "hold",
        "pending_request",
        "awaiting_payment",
        "confirmed",
        "declined",
        "cancelled",
        "expired",
        "completed",
      ]
    : ["pending", "paid", "failed", "review", "refunded"];
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ["desk", userId, role, section, offset, filters],
    queryFn: () => getAdmin({ data: { section, offset, filter: filters } }),
    retry: false,
    gcTime: 0,
    refetchInterval: bookings ? 30000 : false,
  });
  const mutation = useMutation({
    mutationFn: async (command: Parameters<Save>[0] | Decision) => {
      if ("next" in command) return decideBooking({ data: command });
      const result = editSchema.safeParse(command);
      if (!result.success) {
        const issue = result.error.issues[0];
        throw new Error(`${issue?.path.join(" ")}: ${issue?.message}`);
      }
      return changeAdmin({ data: result.data });
    },
    onSuccess: () => toast.success("Changes saved"),
    onError: (error) => toast.error(error.message || "Could not save changes"),
    onSettled: () => cache.invalidateQueries(),
  });
  const save: Save = async (command) => {
    try {
      await mutation.mutateAsync(command);
      return true;
    } catch {
      // The mutation's onError handler already reports the failure to the operator.
      return false;
    }
  };
  const data = query.data;
  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold capitalize">{section.replace("-", " ")}</h1>
        <Button
          variant="outline"
          disabled={query.isFetching}
          onClick={() => void cache.invalidateQueries()}
        >
          Refresh
        </Button>
      </header>
      {(bookings ||
        payments ||
        properties ||
        section === "audit-logs" ||
        section === "content") && (
        <form
          className="grid min-w-0 gap-3 rounded-xl border p-3 sm:grid-cols-2 xl:grid-cols-3"
          onReset={() => {
            setOffset(0);
            setFilters(undefined);
            setTerm("");
          }}
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const result = deskFilter.safeParse({
              term: text(fields, "term"),
              from: text(fields, "from") || undefined,
              until: text(fields, "until") || undefined,
              status: text(fields, "status") || undefined,
              ascending: fields.get("order") === "ascending",
            });
            if (!result.success) {
              toast.error(result.error.issues[0]?.message);
              return;
            }
            setFilters(result.data);
            setOffset(0);
          }}
        >
          <label className="grid min-w-0 content-start gap-1.5 text-sm font-semibold">
            {bookings
              ? "Reference or guest name"
              : payments
                ? "Payment provider"
                : properties
                  ? "Property name or slug"
                  : section === "content"
                    ? "Content title"
                    : "New status"}
            <Input
              name="term"
              value={term}
              maxLength={60}
              onChange={(event) => setTerm(event.target.value)}
            />
          </label>
          <Field
            label={bookings ? "Arrivals from" : "From (UTC)"}
            name="from"
            optional
            type="date"
          />
          <Field
            label={bookings ? "Arrivals before" : "Before (UTC)"}
            name="until"
            optional
            type="date"
          />
          {(payments || bookings) && (
            <Field label="Status" name="status" optional>
              <option value="">All</option>
              {statuses.map((status) => (
                <option key={status} value={status}>
                  {status.replaceAll("_", " ")}
                </option>
              ))}
            </Field>
          )}
          <Field label={bookings ? "Sort by arrival" : "Sort by creation"} name="order">
            <option value="descending">Newest first</option>
            <option value="ascending">Oldest first</option>
          </Field>
          <div className="flex flex-wrap items-end gap-2">
            <Button type="submit">Apply filters</Button>
            <Button type="reset" variant="outline">
              Reset
            </Button>
          </div>
        </form>
      )}
      {query.isPending ? (
        <p role="status">Loading records…</p>
      ) : query.isError ? (
        <p role="alert">Unable to load this section. Check your access and refresh.</p>
      ) : (
        data && (
          <fieldset className="min-w-0 space-y-4" disabled={mutation.isPending} key={offset}>
            <Content data={data} save={save} decide={mutation.mutate} role={role} userId={userId} />
            {"rows" in data && (
              <>
                {data.rows.length === 0 && <p className={card}>No matching records.</p>}
                {(offset > 0 || data.rows.length === 50) && (
                  <div className="flex gap-3">
                    <Button disabled={!offset} onClick={() => setOffset(offset - 50)}>
                      Previous
                    </Button>
                    <Button disabled={data.rows.length < 50} onClick={() => setOffset(offset + 50)}>
                      Next
                    </Button>
                  </div>
                )}
              </>
            )}
          </fieldset>
        )
      )}
    </section>
  );
}
