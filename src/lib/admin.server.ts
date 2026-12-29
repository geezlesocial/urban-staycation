import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { currentPolicy, limitActions, securityEvent } from "./policy.server";
import { checked, requireStaff, type Caller } from "./access.server";
import { everyPage } from "./pages.server";
import {
  type DeskFilter,
  adminSearchTerm,
  eligibleActions,
  permission,
  type Edit,
  type Section,
  type decisionSchema,
} from "./admin";
import { localToday } from "./catalog.server";
import {
  buildOperationsSchedule,
  type OperationsScheduleSource,
} from "./admin-operations-schedule";
import { paymongoConfigured, comparePayment } from "./payments/paymongo.server";
import { paymentGatewayReadiness } from "./payments/payment-registry.server";
import { draftPreviews, uploadsEnabled } from "./media.server";
import { archiveContent, loadContentAdmin, saveContent } from "./content.server";
import { emailDeliveryReadiness } from "./email-delivery-readiness.server";
import { z } from "zod";
import { isServiceRoleSupabaseKey } from "./supabase-key";
import { emailNotificationEvents } from "./email-templates";
import { guestStayRequestsReady, readStayRequestsForBookings } from "./stay-requests.server";
import {
  createUnitMaintenanceTask,
  loadUnitOperations,
  overrideUnitOperationalState,
  transitionUnitServiceRequest,
  transitionUnitOperationalTask,
  createUnitWorkOrder,
  updateUnitWorkOrderSchedule,
  controlUnitWorkOrder,
  manageUnitPropertyAsset,
} from "./unit-operations.server";

const emailTemplateSnapshotSchema = z.object({
  eventType: z.enum(emailNotificationEvents),
  subject: z.string().max(180),
  text: z.string().max(10_000),
  version: z.int().positive(),
  updatedAt: z.string().optional(),
});
const emailSettingsSnapshotSchema = z.object({
  provider: z.enum(["smtp", "resend", "postmark"]),
  enabled: z.boolean(),
  pipelineAccepted: z.boolean(),
  senderName: z.string().max(120),
  senderEmail: z.email().max(254),
  replyToEmail: z.union([z.email().max(254), z.null()]),
  version: z.int().positive(),
  updatedAt: z.string(),
  templates: z.record(z.string(), emailTemplateSnapshotSchema),
});
const emailHistorySchema = z.array(
  z.object({
    event_key: z.string(),
    event_type: z.enum(emailNotificationEvents),
    delivery_status: z.enum(["queued", "processing", "sent", "failed"]),
    attempts: z.int().nonnegative(),
    created_at: z.string(),
    delivered_at: z.string().nullable(),
    failed_at: z.string().nullable(),
    provider: z.enum(["smtp", "resend", "postmark"]).nullable(),
    provider_message_id: z.string().nullable(),
    error_code: z.string().nullable(),
    manual_retry_count: z.int().nonnegative().optional(),
    can_manual_retry: z.boolean().optional(),
  }),
);
const emailProviderEventsSchema = z.array(
  z.object({
    provider_event_key: z.string(),
    provider_event_type: z.enum([
      "email.sent",
      "email.delivered",
      "email.delivery_delayed",
      "email.bounced",
      "email.complained",
      "email.failed",
      "email.suppressed",
    ]),
    provider_message_id: z.string(),
    delivery_state: z.enum([
      "accepted",
      "delivered",
      "delayed",
      "bounced",
      "complained",
      "failed",
      "suppressed",
    ]),
    occurred_at: z.string(),
    received_at: z.string(),
  }),
);

type EmailRpcError = { code?: string; message?: string };
type EmailRpc = (
  name: string,
  args?: Record<string, unknown>,
) => Promise<{ data: unknown; error: EmailRpcError | null }>;

function emailRpc(caller: Caller, name: string, args?: Record<string, unknown>) {
  const client = caller.supabase as unknown as { rpc: EmailRpc };
  return client.rpc(name, args);
}

function emailMutationError(error: EmailRpcError | null) {
  const message = error?.message ?? "";
  if (message.includes("EMAIL_DELIVERY_ADMIN_MFA_REQUIRED"))
    return "Verify your authenticator with MFA before changing email settings.";
  if (message.includes("EMAIL_DELIVERY_SETTINGS_VERSION_CONFLICT"))
    return "Email settings changed in another session. Refresh and try again.";
  if (message.includes("EMAIL_DELIVERY_PIPELINE_NOT_ACCEPTED"))
    return "Delivery cannot be enabled until the notification pipeline is accepted.";
  if (message.includes("EMAIL_NOTIFICATION_TEMPLATE_VERSION_CONFLICT"))
    return "This template changed in another session. Refresh and try again.";
  if (message.includes("EMAIL_MANUAL_RETRY_DELIVERY_GATE_CLOSED"))
    return "Manual email retry is unavailable while delivery gates are closed.";
  if (message.includes("EMAIL_MANUAL_RETRY_INPUT_INVALID"))
    return "This email retry request is invalid. Refresh the delivery history.";
  if (
    message.includes("EMAIL_DELIVERY_SETTINGS_INVALID") ||
    message.includes("EMAIL_NOTIFICATION_TEMPLATE_INVALID")
  )
    return "Email settings or template values are invalid.";
  return "Email settings could not be saved. Refresh and try again.";
}

function requireServerServiceCredential(capability: string) {
  if (!isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"]))
    throw new Error(
      `${capability} is unavailable because its server credential is not configured.`,
    );
}

function bookingOperationsReady() {
  return process.env["MANAGED_BOOKING_OPERATIONS_RPC_READY"] === "true" && currentPolicy().allowed;
}

type BookingOperationResult = {
  data: unknown;
  error: { message?: string } | null;
};
type BookingOperationRpc = (
  name: "perform_staff_booking_operation",
  args: Record<string, unknown>,
) => Promise<BookingOperationResult>;

async function performBookingOperation(
  caller: Caller,
  command: Extract<Edit, { kind: "booking_operation" }>,
) {
  if (!bookingOperationsReady())
    throw new Error(
      "Stay operations are unavailable until the managed security contract is accepted.",
    );
  const client = caller.supabase as unknown as { rpc: BookingOperationRpc };
  const result = await client.rpc("perform_staff_booking_operation", {
    p_booking: command.id,
    p_operation: command.operation,
    p_idempotency_key: command.idempotencyKey,
    p_guest_verified: command.guestVerified,
  });
  if (
    result.error ||
    result.data !==
      (
        {
          check_in: "checked_in",
          check_out: "checked_out",
          complete: "completed",
          no_show: "no_show",
        } as const
      )[command.operation]
  ) {
    const message = result.error?.message ?? "";
    if (message.includes("MFA_REQUIRED"))
      throw new Error("Complete an authenticator MFA step-up before processing this stay.");
    if (message.includes("FINANCIAL_RECONCILIATION_REQUIRED"))
      throw new Error("Resolve the outstanding payment ledger before checking out.");
    if (message.includes("LEDGER_AMBIGUOUS"))
      throw new Error("The payment ledger needs finance review before checkout.");
    if (message.includes("OPEN_GUEST_REQUEST"))
      throw new Error("Resolve the guest's open stay request before check-out.");
    if (message.includes("INVENTORY_NOT_ALLOCATED"))
      throw new Error("The reservation's unit allocation is not valid. Review inventory first.");
    if (message.includes("IDEMPOTENCY_CONFLICT"))
      throw new Error("This operation key was already used for a different stay action.");
    throw new Error(
      "The stay operation was not recorded. Refresh and check the reservation history.",
    );
  }
  securityEvent("staff_write", command.operation);
}

async function reservation(caller: Caller, id: string) {
  const booking = checked(
    await caller.supabase
      .from("bookings")
      .select("status,arrival,departure,properties(timezone),booking_events(to_status)")
      .eq("id", id)
      .single(),
  );
  const checkedIn = booking.booking_events.some((event) => event.to_status === "checked_in");
  const actions = eligibleActions(
    booking.status,
    checkedIn,
    booking.arrival,
    booking.departure,
    localToday(booking.properties.timezone),
    bookingOperationsReady(),
  );
  return { booking, actions };
}

export async function decide(caller: Caller, command: z.infer<typeof decisionSchema>) {
  await requireStaff(caller, "bookings");
  requireServerServiceCredential("Booking decisions");
  limitActions("mutation", caller.userId, 60);
  const { actions } = await reservation(caller, command.bookingId);
  if (!actions.includes(command.next))
    throw new Error("That action is not available for this booking.");
  const result = await supabaseAdmin.rpc("staff_decide_booking", {
    p_booking: command.bookingId,
    p_actor: caller.userId,
    p_next: command.next,
    p_note: command.note ?? "",
  });
  if (result.error || result.data !== command.next)
    throw new Error("Booking not changed. Refresh to check its status.");
  securityEvent("staff_write", command.next);
}

export async function edit(caller: Caller, command: Edit) {
  await requireStaff(caller, permission[command.kind]);
  if (["block", "release", "customer", "reservation", "review", "settings"].includes(command.kind))
    requireServerServiceCredential("This administrative operation");
  limitActions("mutation", caller.userId, 60);
  const db = caller.supabase;
  switch (command.kind) {
    case "destination":
      checked(await db.from("destinations").insert(command.fields).select("id").single());
      break;
    case "property": {
      const dest = checked(
        await db
          .from("destinations")
          .select("timezone,is_demo")
          .eq("id", command.fields.destination_id)
          .single(),
      );
      const fields = {
        ...command.fields,
        timezone: dest.timezone,
        updated_at: new Date().toISOString(),
      };
      if (command.id) {
        const current = checked(
          await db.from("properties").select("is_demo,currency,slug").eq("id", command.id).single(),
        );
        if (
          current.is_demo !== dest.is_demo ||
          current.currency !== fields.currency ||
          current.slug !== fields.slug
        )
          throw new Error("Keep the original currency, slug and inventory type.");
        checked(
          await db.from("properties").update(fields).eq("id", command.id).select("id").single(),
        );
      } else {
        checked(
          await db
            .from("properties")
            .insert({ ...fields, is_demo: dest.is_demo, status: "draft" })
            .select("id")
            .single(),
        );
      }
      break;
    }
    case "publish": {
      if (command.publish) {
        const property = checked(
          await db
            .from("properties")
            .select("cover_image,property_images(id),units(is_active,base_price_minor)")
            .eq("id", command.id)
            .single(),
        );
        if (
          !property.cover_image ||
          !property.property_images.length ||
          !property.units.some((unit) => unit.is_active && unit.base_price_minor > 0)
        )
          throw new Error("Add a gallery photo, select a cover and activate a priced unit first.");
      }
      checked(
        await db
          .from("properties")
          .update({
            status: command.publish ? "published" : "draft",
            updated_at: new Date().toISOString(),
          })
          .eq("id", command.id)
          .select("id")
          .single(),
      );
      break;
    }
    case "unit":
      if (command.id) {
        checked(
          await db
            .from("units")
            .update(command.fields)
            .eq("property_id", command.propertyId)
            .eq("id", command.id)
            .select("id")
            .single(),
        );
      } else
        checked(
          await db
            .from("units")
            .insert({ ...command.fields, property_id: command.propertyId })
            .select("id")
            .single(),
        );
      break;
    case "image":
      checked(
        await db
          .from("property_images")
          .insert({ ...command.fields, property_id: command.propertyId })
          .select("id")
          .single(),
      );
      break;
    case "photo": {
      const image = checked(
        await db
          .from("property_images")
          .update({ sort_order: command.sort })
          .eq("id", command.id)
          .select("url,property_id")
          .single(),
      );
      if (command.cover)
        checked(
          await db
            .from("properties")
            .update({ cover_image: image.url })
            .eq("id", image.property_id)
            .select("id")
            .single(),
        );
      break;
    }
    case "rate_rule":
    case "remove_future_rate": {
      const property = checked(
        await db.from("properties").select("timezone").eq("id", command.propertyId).single(),
      );
      const today = localToday(property.timezone);
      if (command.kind === "remove_future_rate") {
        if (command.starts <= today)
          throw new Error(
            "Only future rates can be removed. Edit the end date for an active rate.",
          );
        checked(
          await db
            .from("rate_rules")
            .delete()
            .eq("property_id", command.propertyId)
            .eq("id", command.id)
            .eq("starts_on", command.starts)
            .eq("ends_on", command.ends)
            .eq("adjust_bps", command.adjustment)
            .eq("label", command.label)
            .eq("kind", command.rateType)
            .select("id")
            .single(),
        );
      } else if (command.id) {
        const previous = checked(
          await db
            .from("rate_rules")
            .select("*")
            .eq("property_id", command.propertyId)
            .eq("id", command.id)
            .single(),
        );
        if (
          previous.starts_on <= today &&
          (command.fields.starts_on !== previous.starts_on ||
            command.fields.adjust_bps !== previous.adjust_bps ||
            command.fields.label !== previous.label ||
            command.fields.kind !== previous.kind)
        )
          throw new Error("Only the end date of an active rate can change.");
        if (
          previous.ends_on < today ||
          command.fields.ends_on < today ||
          (command.fields.starts_on < today && command.fields.starts_on !== previous.starts_on)
        )
          throw new Error(
            "Keep historical dates unchanged and choose a current or future end date.",
          );
        checked(
          await db
            .from("rate_rules")
            .update(command.fields)
            .eq("property_id", command.propertyId)
            .eq("id", command.id)
            .eq("starts_on", previous.starts_on)
            .eq("ends_on", previous.ends_on)
            .eq("adjust_bps", previous.adjust_bps)
            .eq("label", previous.label)
            .eq("kind", previous.kind)
            .select("id")
            .single(),
        );
      } else {
        if (command.fields.starts_on < today)
          throw new Error("Choose a current or future start date.");
        checked(
          await db
            .from("rate_rules")
            .insert({ ...command.fields, property_id: command.propertyId })
            .select("id")
            .single(),
        );
      }
      break;
    }
    case "extra": {
      if (command.id)
        checked(
          await db
            .from("addons")
            .update(command.fields)
            .eq("id", command.id)
            .eq("property_id", command.propertyId)
            .select("id")
            .single(),
        );
      else
        checked(
          await db
            .from("addons")
            .insert({ ...command.fields, property_id: command.propertyId })
            .select("id")
            .single(),
        );
      break;
    }
    case "pricing":
      checked(
        await db
          .from("properties")
          .update({ ...command.fields, updated_at: new Date().toISOString() })
          .eq("id", command.id)
          .select("id")
          .single(),
      );
      break;
    case "block": {
      const unit = checked(
        await db.from("units").select("id,properties(timezone)").eq("id", command.unitId).single(),
      );
      if (command.arrival < localToday(unit.properties.timezone))
        throw new Error("Choose current or future dates.");
      const release = await supabaseAdmin.rpc("release_expired_holds");
      if (release.error) throw new Error("Availability could not be verified.");
      checked(
        await supabaseAdmin
          .from("unit_allocations")
          .insert({
            kind: "block",
            unit_id: command.unitId,
            stay: `[${command.arrival},${command.departure})`,
            note: `${command.note} · ${caller.userId}`,
          })
          .select("id")
          .single(),
      );
      break;
    }
    case "release":
      checked(
        await supabaseAdmin
          .from("unit_allocations")
          .update({ status: "released" })
          .eq("id", command.id)
          .eq("kind", "block")
          .eq("status", "active")
          .is("booking_id", null)
          .select("id")
          .single(),
      );
      break;
    case "customer": {
      const grants = checked(
        await db.from("user_roles").select("id").eq("user_id", command.id).limit(1),
      );
      if (grants.length) throw new Error("Staff profiles cannot be edited here.");
      checked(
        await supabaseAdmin
          .from("profiles")
          .update({
            display_name: command.name || null,
            phone: command.phone || null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", command.id)
          .eq("updated_at", command.version)
          .select("id")
          .single(),
      );
      break;
    }
    case "reservation":
      checked(
        await supabaseAdmin
          .from("bookings")
          .update({ guest_phone: command.phone, special_requests: command.requests })
          .eq("id", command.id)
          .eq("updated_at", command.version)
          .in("status", ["confirmed", "pending_request"])
          .select("id")
          .single(),
      );
      break;
    case "booking_operation": {
      await performBookingOperation(caller, command);
      break;
    }
    case "unit_maintenance_task": {
      await createUnitMaintenanceTask(caller, command);
      break;
    }
    case "unit_task": {
      await transitionUnitOperationalTask(caller, {
        taskId: command.taskId,
        action: command.action,
        expectedVersion: command.expectedVersion,
        operationKey: command.operationKey,
        ...(command.assigneeId ? { assigneeId: command.assigneeId } : {}),
        ...(command.note ? { note: command.note } : {}),
      });
      break;
    }
    case "unit_work_order_create": {
      await createUnitWorkOrder(caller, {
        unitId: command.unitId,
        startsOn: command.startsOn,
        endsOn: command.endsOn,
        title: command.title,
        category: command.category,
        priority: command.priority,
        severity: command.severity,
        dueAtLocal: command.dueAtLocal,
        estimatedMinutes: command.estimatedMinutes,
        inspectionRequired: command.inspectionRequired,
        ...(command.assetId ? { assetId: command.assetId } : {}),
        idempotencyKey: command.idempotencyKey,
      });
      break;
    }
    case "unit_work_order_schedule": {
      await updateUnitWorkOrderSchedule(caller, command);
      break;
    }
    case "unit_work_order_control": {
      await controlUnitWorkOrder(caller, command);
      break;
    }
    case "unit_asset": {
      await manageUnitPropertyAsset(caller, {
        action: command.action,
        propertyId: command.propertyId,
        operationKey: command.operationKey,
        reason: command.reason,
        ...(command.assetId === undefined ? {} : { assetId: command.assetId }),
        ...(command.unitId === undefined ? {} : { unitId: command.unitId }),
        ...(command.name === undefined ? {} : { name: command.name }),
        ...(command.category === undefined ? {} : { category: command.category }),
        ...(command.location === undefined ? {} : { location: command.location }),
        ...(command.condition === undefined ? {} : { condition: command.condition }),
        ...(command.status === undefined ? {} : { status: command.status }),
        ...(command.warrantyReference === undefined
          ? {}
          : { warrantyReference: command.warrantyReference }),
        ...(command.serviceReference === undefined
          ? {}
          : { serviceReference: command.serviceReference }),
        ...(command.nextServiceAt === undefined ? {} : { nextServiceAt: command.nextServiceAt }),
        ...(command.intervalDays === undefined ? {} : { intervalDays: command.intervalDays }),
        ...(command.expectedVersion === undefined
          ? {}
          : { expectedVersion: command.expectedVersion }),
      });
      break;
    }
    case "unit_state_override": {
      await overrideUnitOperationalState(caller, {
        unitId: command.unitId,
        state: command.state,
        expectedVersion: command.expectedVersion,
        operationKey: command.operationKey,
        reason: command.reason,
      });
      break;
    }
    case "unit_service_request": {
      await transitionUnitServiceRequest(caller, {
        requestId: command.requestId,
        action: command.action,
        expectedVersion: command.expectedVersion,
        operationKey: command.operationKey,
        ...(command.note ? { note: command.note } : {}),
      });
      break;
    }
    case "offer": {
      const property = checked(
        await db
          .from("properties")
          .select("is_demo,timezone")
          .eq("id", command.propertyId)
          .single(),
      );
      if (command.ends < localToday(property.timezone))
        throw new Error("That promotion already ended.");
      checked(
        await db
          .from("promotions")
          .insert({
            property_id: command.propertyId,
            is_demo: property.is_demo,
            code: command.code,
            label: command.label,
            kind: command.discount,
            value: command.value,
            min_nights: command.minimum,
            max_redemptions: command.limit,
            starts_on: command.starts,
            ends_on: command.ends,
            is_public: command.visible,
            is_active: false,
          })
          .select("id")
          .single(),
      );
      break;
    }
    case "promotion":
      checked(
        await db
          .from("promotions")
          .update({ is_active: command.active })
          .eq("id", command.id)
          .select("id")
          .single(),
      );
      break;
    case "review":
      checked(
        await supabaseAdmin
          .from("reviews")
          .update({ status: command.status })
          .eq("id", command.id)
          .eq("status", "pending")
          .not("booking_id", "is", null)
          .select("id")
          .single(),
      );
      break;
    case "announcement": {
      const end = new Date(command.ends + "T00:00:00Z");
      if (end.getTime() <= Date.now()) throw new Error("Choose a future end date.");
      checked(
        await db
          .from("announcements")
          .insert({ message: command.message, ends_at: end.toISOString() })
          .select("id")
          .single(),
      );
      break;
    }
    case "withdraw":
      checked(
        await db
          .from("announcements")
          .update({ is_active: false })
          .eq("id", command.id)
          .select("id")
          .single(),
      );
      break;
    case "settings": {
      const result = await supabaseAdmin
        .from("site_settings")
        .update({ value: command.minutes, updated_at: new Date().toISOString() })
        .eq("key", "hold_minutes")
        .eq("updated_at", command.expectedUpdatedAt)
        .select("key")
        .maybeSingle();
      if (result.error) throw new Error("Settings could not be saved.");
      if (!result.data)
        throw new Error("This setting changed since you opened it. Refresh and try again.");
      break;
    }
    case "email_settings": {
      const result = await emailRpc(caller, "save_notification_delivery_settings", {
        p_provider: command.provider,
        p_enabled: command.enabled,
        p_sender_name: command.senderName,
        p_sender_email: command.senderEmail,
        p_reply_to_email: command.replyToEmail.trim() || null,
        p_expected_version: command.expectedVersion,
      });
      if (result.error || typeof result.data !== "number")
        throw new Error(emailMutationError(result.error));
      break;
    }
    case "email_template": {
      const result = await emailRpc(caller, "save_notification_email_template", {
        p_event_type: command.eventType,
        p_subject: command.subject,
        p_body: command.text,
        p_expected_version: command.expectedVersion,
      });
      if (result.error || typeof result.data !== "number")
        throw new Error(emailMutationError(result.error));
      break;
    }
    case "email_manual_retry": {
      const result = await emailRpc(caller, "request_notification_email_manual_retry", {
        p_event_key: command.eventKey,
        p_expected_attempts: command.expectedAttempts,
        p_expected_manual_retry_count: command.expectedManualRetryCount,
      });
      if (result.error || result.data !== true) {
        throw new Error(
          result.error
            ? emailMutationError(result.error)
            : "This delivery changed or is not eligible for a safe manual retry.",
        );
      }
      break;
    }
    case "content_item":
      await saveContent(caller, command);
      break;
    case "content_archive":
      await archiveContent(caller, command);
      break;
  }
  securityEvent("staff_write", command.kind);
}

export async function compareSandbox(caller: Caller, id: string) {
  await requireStaff(caller, "payments");
  const payment = checked(
    await caller.supabase
      .from("payments")
      .select("provider_ref,status,amount_minor,currency,bookings(reference)")
      .eq("id", id)
      .eq("provider", "paymongo")
      .in("kind", ["deposit", "full"])
      .single(),
  );
  if (!payment.provider_ref || !paymongoConfigured())
    throw new Error("Sandbox checkout unavailable.");
  try {
    return await comparePayment({
      id: payment.provider_ref,
      reference: payment.bookings.reference,
      amount: payment.amount_minor,
      currency: payment.currency,
      status: payment.status,
    });
  } catch {
    throw new Error("No verified paid checkout available. Check the sandbox provider directly.");
  }
}

export async function searchAdminRecords(caller: Caller, input: string) {
  await requireStaff(caller, "customers");
  const term = adminSearchTerm.parse(input);
  const pattern = `%${term}%`;
  const db = caller.supabase;
  const bookingFields = "id,reference,guest_name,status,arrival,departure,is_demo,properties(name)";
  const [bookingsByReference, bookingsByGuest, propertiesByName, propertiesBySlug] =
    await Promise.all([
      db
        .from("bookings")
        .select(bookingFields)
        .ilike("reference", pattern)
        .order("created_at", { ascending: false })
        .limit(6),
      db
        .from("bookings")
        .select(bookingFields)
        .ilike("guest_name", pattern)
        .order("created_at", { ascending: false })
        .limit(6),
      db.from("properties").select("id,name,slug,status,is_demo").ilike("name", pattern).limit(6),
      db.from("properties").select("id,name,slug,status,is_demo").ilike("slug", pattern).limit(6),
    ]);
  const bookings = new Map(
    [...checked(bookingsByReference), ...checked(bookingsByGuest)].map((row) => [row.id, row]),
  );
  const properties = new Map(
    [...checked(propertiesByName), ...checked(propertiesBySlug)].map((row) => [row.id, row]),
  );
  return {
    bookings: [...bookings.values()].slice(0, 6),
    properties: [...properties.values()].slice(0, 6),
  };
}

export async function loadAdmin(
  caller: Caller,
  section: Section,
  offset: number,
  filter?: DeskFilter,
) {
  const role = await requireStaff(caller, section);
  const db = caller.supabase;
  const end = offset + 49;
  const ascending = filter?.ascending ?? false;
  const term = filter?.term;
  const start = filter?.from;
  const until = filter?.until;
  switch (section) {
    case "dashboard": {
      const count = async (
        label: string,
        query: PromiseLike<{ error: unknown; count: number | null }>,
      ) => {
        const result = await query;
        if (result.error || result.count === null) throw new Error("Could not load counts");
        return { label, value: result.count };
      };
      const metrics = await Promise.all([
        count(
          role === "staff" || role === "support"
            ? "Assigned open conversations"
            : "Open conversations",
          role === "staff" || role === "support"
            ? db
                .from("conversations")
                .select("id", { count: "exact", head: true })
                .eq("status", "open")
                .eq("assigned_to", caller.userId)
            : db
                .from("conversations")
                .select("id", { count: "exact", head: true })
                .eq("status", "open"),
        ),
        ...(role === "support"
          ? []
          : [
              count(
                "Non-demo booking requests",
                db
                  .from("bookings")
                  .select("id", { count: "exact", head: true })
                  .eq("status", "pending_request")
                  .eq("is_demo", false),
              ),
              count(
                "Non-demo confirmed bookings",
                db
                  .from("bookings")
                  .select("id", { count: "exact", head: true })
                  .eq("status", "confirmed")
                  .eq("is_demo", false),
              ),
              count(
                "Non-demo published properties",
                db
                  .from("properties")
                  .select("id", { count: "exact", head: true })
                  .eq("status", "published")
                  .eq("is_demo", false),
              ),
              count(
                "Demo properties",
                db
                  .from("properties")
                  .select("id", { count: "exact", head: true })
                  .eq("is_demo", true),
              ),
              count(
                "Active units (all inventory)",
                db.from("units").select("id", { count: "exact", head: true }).eq("is_active", true),
              ),
            ]),
      ]);
      return { section, metrics } as const;
    }
    case "properties":
    case "pricing":
    case "units": {
      let propertiesQuery = db
        .from("properties")
        .select("*,units(*),property_images(*),rate_rules(*),addons(*)")
        .order("name")
        .order("id");
      if (section === "properties" && term)
        propertiesQuery = propertiesQuery.or(`name.ilike.*${term}*,slug.ilike.*${term}*`);
      const [properties, destinations] = await Promise.all([
        propertiesQuery.range(offset, end),
        db.from("destinations").select("id,name,is_demo").order("name"),
      ]);
      const rows = checked(properties).map((property) => ({
        ...property,
        today: localToday(property.timezone),
      }));
      const shared = {
        rows,
        destinations: checked(destinations),
        uploads: uploadsEnabled(),
      };
      if (section === "units")
        return {
          section: "units",
          ...shared,
          unitOperations: await loadUnitOperations(caller),
        } as const;
      if (section === "properties")
        return { section: "properties", ...shared, previews: await draftPreviews(rows) } as const;
      return { section: "pricing", ...shared, previews: {} as Record<string, string> } as const;
    }
    case "bookings":
    case "notifications": {
      const operationsReady = bookingOperationsReady();
      const fields =
        "id,reference,status,arrival,departure,guest_name,guest_email,guest_phone,special_requests,adults,children,infants,updated_at,properties(name,timezone,is_demo),booking_units(unit_name),booking_events(to_status,note,created_at)";
      let query = (
        role === "staff"
          ? db.from("bookings").select(fields)
          : db
              .from("bookings")
              .select(`${fields},total_minor,currency,payments(kind,status,amount_minor,currency)`)
      )
        .order(filter ? "arrival" : "created_at", { ascending })
        .order("id");
      if (term) query = query.or(`reference.ilike.*${term}*,guest_name.ilike.*${term}*`);
      if (start) query = query.gte("arrival", start);
      if (until) query = query.lt("arrival", until);
      if (filter?.status) query = query.eq("status", filter.status);
      if (section === "notifications") {
        const arrivals = checked(
          await db
            .from("booking_events")
            .select("booking_id,to_status,bookings!inner(status)")
            .in("to_status", ["check_in_requested", "checked_in"])
            .eq("bookings.status", "confirmed"),
        );
        const checkedIn = new Set(
          arrivals
            .filter((event) => event.to_status === "checked_in")
            .map((event) => event.booking_id),
        );
        const waiting = arrivals
          .filter((event) => !checkedIn.has(event.booking_id))
          .map((event) => event.booking_id);
        query = waiting.length
          ? query.or(
              `status.eq.pending_request,and(status.eq.confirmed,id.in.(${waiting.join(",")}))`,
            )
          : query.eq("status", "pending_request");
      }
      const bookingRows = checked(await query.range(offset, end));
      const stayRequests = guestStayRequestsReady()
        ? await readStayRequestsForBookings(
            caller,
            bookingRows.map((row) => row.id),
          )
        : [];
      const requestsByBooking = new Map<string, typeof stayRequests>();
      for (const request of stayRequests) {
        const current = requestsByBooking.get(request.booking_id) ?? [];
        current.push(request);
        requestsByBooking.set(request.booking_id, current);
      }
      const rows = bookingRows.map((row) => ({
        ...row,
        stay_requests: (requestsByBooking.get(row.id) ?? []).sort((a, b) =>
          a.created_at.localeCompare(b.created_at),
        ),
        finance:
          "payments" in row
            ? { payments: row.payments, total: row.total_minor, currency: row.currency }
            : null,
        today: localToday(row.properties.timezone),
        booking_operations_ready: operationsReady,
        check_in_guest_verified:
          operationsReady &&
          row.booking_events.some(
            (event) =>
              event.to_status === "checked_in" && /guest identity verified/i.test(event.note ?? ""),
          ),
      }));
      if (section === "bookings") {
        const [unitOperations, operationsSchedule] = await Promise.all([
          loadUnitOperations(caller),
          readOperationsSchedule(caller),
        ]);
        return {
          section: "bookings",
          unitOperations,
          ...(operationsSchedule ? { operationsSchedule } : {}),
          rows,
        } as const;
      }
      return { section: "notifications", rows } as const;
    }
    case "calendar": {
      const units = checked(
        await db
          .from("units")
          .select(
            "id,name,properties(name,timezone),unit_allocations(id,stay,kind,status,note,expires_at)",
          )
          .eq("unit_allocations.status", "active")
          .order("name")
          .order("id")
          .range(offset, end),
      );
      return {
        section,
        rows: units.map((unit) => ({
          ...unit,
          today: localToday(unit.properties.timezone),
          allocations: unit.unit_allocations
            .filter((item) => !item.expires_at || Date.parse(item.expires_at) > Date.now())
            .map((item) => ({ ...item, stay: String(item.stay) })),
          unit_allocations: undefined,
        })),
      } as const;
    }
    case "customers": {
      const rows = checked(
        await db
          .from("profiles")
          .select("id,display_name,phone,created_at,updated_at,marketing_consent")
          .order("created_at", { ascending: false })
          .order("id")
          .range(offset, end),
      );
      const grants = rows.length
        ? checked(
            await db
              .from("user_roles")
              .select("user_id")
              .in(
                "user_id",
                rows.map((row) => row.id),
              ),
          )
        : [];
      const staff = new Set(grants.map((grant) => grant.user_id));
      return {
        section,
        rows: rows.map((row) => ({
          ...row,
          editable:
            !staff.has(row.id) &&
            isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"]),
        })),
      } as const;
    }
    case "staff":
      return {
        section,
        rows: checked(
          await db
            .from("user_roles")
            .select("id,user_id,role,property_id,created_at")
            .order("created_at")
            .range(offset, end),
        ),
      } as const;
    case "audit-logs": {
      let query = db
        .from("booking_events")
        .select("id,from_status,to_status,actor_id,created_at,note,bookings(reference)")
        .order("created_at", { ascending })
        .order("id");
      if (term) query = query.ilike("to_status", `%${term}%`);
      if (start) query = query.gte("created_at", start + "T00:00:00Z");
      if (until) query = query.lt("created_at", until + "T00:00:00Z");
      return { section, rows: checked(await query.range(offset, end)) } as const;
    }
    case "payments":
    case "refunds": {
      let query = db
        .from("payments")
        .select(
          "id,kind,status,provider,amount_minor,currency,created_at,bookings(reference,status),payment_events(event_type,outcome,received_at)",
        )
        .order("created_at", { ascending })
        .order("id");
      if (term) query = query.ilike("provider", `%${term}%`);
      if (start) query = query.gte("created_at", start + "T00:00:00Z");
      if (until) query = query.lt("created_at", until + "T00:00:00Z");
      if (filter?.status) query = query.eq("status", filter.status);
      if (section === "refunds")
        query = query.or("kind.eq.refund,status.in.(refunded,review,paid)");
      return {
        section,
        rows: checked(await query.range(offset, end)),
        sandbox: paymongoConfigured(),
        gateways: section === "payments" ? paymentGatewayReadiness() : [],
      } as const;
    }
    case "promotions":
      return {
        properties: await everyPage((first, last) =>
          db
            .from("properties")
            .select("id,name,currency,is_demo", { count: "exact" })
            .order("name")
            .order("id")
            .range(first, last),
        ),
        section,
        rows: checked(
          await db
            .from("promotions")
            .select(
              "id,code,label,kind,value,is_active,redeemed_count,max_redemptions,is_demo,starts_on,ends_on,property_id,properties(name,currency)",
            )
            .order("code")
            .range(offset, end),
        ),
      } as const;
    case "reviews":
      return {
        section,
        rows: checked(
          await db
            .from("reviews")
            .select("id,author_name,body,rating,status,booking_id,properties(name)")
            .order("created_at", { ascending: false })
            .range(offset, end),
        ),
      } as const;
    case "settings": {
      const setting = checked(
        await db
          .from("site_settings")
          .select("value,updated_at")
          .eq("key", "hold_minutes")
          .single(),
      );
      const emailResult = await emailRpc(caller, "read_notification_delivery_settings");
      let emailSettings:
        | {
            status: "ready";
            settings: z.infer<typeof emailSettingsSnapshotSchema>;
            history: z.infer<typeof emailHistorySchema>;
            providerEvents: z.infer<typeof emailProviderEventsSchema>;
            providerEventsAvailable: boolean;
          }
        | { status: "not_installed" }
        | { status: "mfa_required" };
      if (!emailResult.error) {
        const parsedEmailSettings = emailSettingsSnapshotSchema.safeParse(emailResult.data);
        if (!parsedEmailSettings.success)
          throw new Error("Email settings returned an invalid shape.");
        const historyResult = await emailRpc(caller, "read_notification_delivery_history", {
          p_limit: 50,
        });
        const parsedHistory = emailHistorySchema.safeParse(historyResult.data);
        if (historyResult.error || !parsedHistory.success)
          throw new Error("Email delivery history could not be loaded.");
        const providerEventsAvailable =
          process.env["EMAIL_PROVIDER_WEBHOOK_RPC_READY"] === "true" && currentPolicy().allowed;
        let providerEvents: z.infer<typeof emailProviderEventsSchema> = [];
        if (providerEventsAvailable) {
          const providerEventsResult = await emailRpc(caller, "read_notification_provider_events", {
            p_limit: 50,
          });
          const parsedProviderEvents = emailProviderEventsSchema.safeParse(
            providerEventsResult.data,
          );
          if (providerEventsResult.error || !parsedProviderEvents.success)
            throw new Error("Provider webhook diagnostics could not be loaded.");
          providerEvents = parsedProviderEvents.data;
        }
        emailSettings = {
          status: "ready",
          settings: parsedEmailSettings.data,
          history: parsedHistory.data,
          providerEvents,
          providerEventsAvailable,
        };
      } else if (emailResult.error.message?.includes("EMAIL_DELIVERY_ADMIN_MFA_REQUIRED")) {
        emailSettings = { status: "mfa_required" };
      } else if (emailResult.error.code === "PGRST202" || emailResult.error.code === "42883") {
        emailSettings = { status: "not_installed" };
      } else {
        throw new Error("Email settings could not be loaded.");
      }
      return {
        section,
        minutes: setting.value,
        updatedAt: setting.updated_at,
        emailDelivery: emailDeliveryReadiness(),
        emailSettings,
        announcements: checked(
          await db
            .from("announcements")
            .select("id,message,ends_at")
            .eq("is_active", true)
            .order("starts_at", { ascending: false }),
        ),
      } as const;
    }
    case "content":
      return loadContentAdmin(caller, offset, filter);
    case "security": {
      const owners = await db
        .from("user_roles")
        .select("id", { head: true, count: "exact" })
        .is("property_id", null)
        .eq("role", "owner");
      if (owners.error || owners.count === null) throw new Error("Could not verify owner count.");
      return {
        section,
        owners: owners.count,
        assurance: caller.claims?.aal === "aal2" ? "MFA verified" : "Single factor",
        requireMfa: currentPolicy().requireMfa,
        role,
        userId: caller.userId,
        sandbox: paymongoConfigured(),
        service: isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"]),
      } as const;
    }
    case "reports":
      return { section } as const;
    case "messages":
      return { section, userId: caller.userId } as const;
  }
}

function dateOffset(day: string, offset: number) {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

async function readOperationsSchedule(caller: Caller) {
  const today = new Date().toISOString().slice(0, 10);
  // Stored booking dates are property-local calendar dates. Include two days of
  // timezone margin, then filter each row using its property's own timezone.
  const start = dateOffset(today, -2);
  const until = dateOffset(today, 17);
  const read = async (dateColumn: "arrival" | "departure", status: "confirmed" | "checked_in") => {
    const all: OperationsScheduleSource[] = [];
    for (let offset = 0; offset < 10_000; offset += 500) {
      const result = checked(
        await caller.supabase
          .from("bookings")
          .select(
            "id,reference,status,arrival,departure,guest_name,properties(name,timezone),booking_units(unit_name),booking_events(to_status)",
          )
          .eq("status", status)
          .gte(dateColumn, start)
          .lt(dateColumn, until)
          .order(dateColumn, { ascending: true })
          .order("id", { ascending: true })
          .range(offset, offset + 499),
      ) as unknown as OperationsScheduleSource[];
      all.push(...result);
      if (result.length < 500) return all;
    }
    throw new Error("The 14-day stay operations schedule exceeds the supported read window.");
  };
  const [arrivals, departures] = await Promise.all([
    read("arrival", "confirmed"),
    read("departure", "checked_in"),
  ]);
  return buildOperationsSchedule([...arrivals, ...departures]);
}
