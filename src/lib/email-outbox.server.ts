import { timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  deliverTransactionalEmail,
  emailProviderConfigFromEnvironment,
  EmailDeliveryError,
  type EmailProviderConfig,
} from "./email-provider.server";
import { emailDeliveryReadiness } from "./email-delivery-readiness.server";
import {
  emailNotificationEvents,
  renderEmailTemplate,
  type EmailNotificationEvent,
  type EmailTemplate,
} from "./email-templates";
import { isServiceRoleSupabaseKey } from "./supabase-key";

type Environment = Record<string, string | undefined>;
type RpcResponse = { data: unknown; error: unknown | null };
export type EmailWorkerDatabase = {
  rpc(name: string, args?: Record<string, unknown>): Promise<RpcResponse>;
};
type WorkerTemplate = Pick<EmailTemplate, "eventType" | "subject" | "text">;
type WorkerConfig = {
  provider: EmailProviderConfig["provider"];
  enabled: boolean;
  pipelineAccepted: boolean;
  senderName: string;
  senderEmail: string;
  replyToEmail: string | null;
  templates: Partial<Record<EmailNotificationEvent, WorkerTemplate>>;
};
type ClaimedEmail = {
  id: number | string;
  event_key: string;
  event_type: EmailNotificationEvent;
  booking_reference: string;
  recipient_email: string | null;
  payload: unknown;
  attempt_number: number;
  lease_token: string;
};
type WorkerDependencies = {
  database?: EmailWorkerDatabase;
  env?: Environment;
  send?: typeof deliverTransactionalEmail;
};

const defaultDatabase = supabaseAdmin as unknown as EmailWorkerDatabase;
const safeDatabaseError = "EMAIL_DELIVERY_DATABASE_UNAVAILABLE";

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isEmailNotificationEvent(value: unknown): value is EmailNotificationEvent {
  return (
    typeof value === "string" && emailNotificationEvents.some((eventType) => eventType === value)
  );
}

function isClaimedEmail(value: unknown): value is ClaimedEmail {
  const row = object(value);
  return Boolean(
    row &&
    (typeof row["id"] === "number" || typeof row["id"] === "string") &&
    typeof row["event_key"] === "string" &&
    isEmailNotificationEvent(row["event_type"]) &&
    typeof row["booking_reference"] === "string" &&
    (row["recipient_email"] === null || typeof row["recipient_email"] === "string") &&
    object(row["payload"]) &&
    typeof row["attempt_number"] === "number" &&
    typeof row["lease_token"] === "string",
  );
}

function parseWorkerConfig(value: unknown): WorkerConfig | null {
  const row = object(value);
  if (!row) return null;
  if (
    (row["provider"] !== "smtp" &&
      row["provider"] !== "resend" &&
      row["provider"] !== "postmark") ||
    typeof row["enabled"] !== "boolean" ||
    typeof row["pipelineAccepted"] !== "boolean" ||
    typeof row["senderName"] !== "string" ||
    typeof row["senderEmail"] !== "string" ||
    (row["replyToEmail"] !== null && typeof row["replyToEmail"] !== "string")
  )
    return null;

  const rawTemplates = object(row["templates"]);
  if (!rawTemplates) return null;
  const templates: WorkerConfig["templates"] = {};
  for (const eventType of emailNotificationEvents) {
    const template = object(rawTemplates[eventType]);
    if (
      template &&
      template["eventType"] === eventType &&
      typeof template["subject"] === "string" &&
      typeof template["text"] === "string"
    ) {
      templates[eventType] = {
        eventType,
        subject: template["subject"],
        text: template["text"],
      };
    }
  }
  return {
    provider: row["provider"],
    enabled: row["enabled"],
    pipelineAccepted: row["pipelineAccepted"],
    senderName: row["senderName"],
    senderEmail: row["senderEmail"],
    replyToEmail: row["replyToEmail"],
    templates,
  };
}

function amountLabel(amountMinor: unknown, currency: unknown) {
  const amount = typeof amountMinor === "string" ? Number(amountMinor) : amountMinor;
  if (
    typeof amount !== "number" ||
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    typeof currency !== "string" ||
    !/^[A-Z]{3}$/.test(currency)
  )
    throw new Error("EMAIL_TEMPLATE_VALUE_MISSING");
  try {
    const digits =
      new Intl.NumberFormat("en", {
        style: "currency",
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2;
    return new Intl.NumberFormat("en", { style: "currency", currency }).format(
      amount / 10 ** digits,
    );
  } catch {
    throw new Error("EMAIL_TEMPLATE_VALUE_MISSING");
  }
}

function templateValues(
  event: ClaimedEmail,
  payload: Record<string, unknown>,
): Record<string, string> {
  const requiredText = (key: string) => {
    const value = payload[key];
    if (typeof value !== "string" || value.length === 0)
      throw new Error("EMAIL_TEMPLATE_VALUE_MISSING");
    return value;
  };
  if (event.event_type === "payment.confirmed") {
    return {
      bookingReference: event.booking_reference,
      amount: amountLabel(payload["amount_minor"], payload["currency"]),
    };
  }
  if (event.event_type === "booking.refund_settled") {
    return {
      bookingReference: event.booking_reference,
      amount: amountLabel(payload["amountMinor"], payload["currency"]),
    };
  }
  if (event.event_type === "booking.amended" || event.event_type === "booking.cancelled") {
    const arrival = requiredText("arrival");
    const departure = requiredText("departure");
    const values = {
      bookingReference: event.booking_reference,
      arrival,
      departure,
    };
    if (event.event_type === "booking.cancelled") return values;
    return { ...values, total: amountLabel(payload["totalMinor"], payload["currency"]) };
  }
  if (event.event_type === "booking.confirmed") {
    return {
      bookingReference: event.booking_reference,
      propertyName: requiredText("propertyName"),
      arrival: requiredText("arrival"),
      departure: requiredText("departure"),
      checkInTime: requiredText("checkInTime"),
      checkOutTime: requiredText("checkOutTime"),
    };
  }
  if (event.event_type === "booking.check_in_reminder") {
    return {
      bookingReference: event.booking_reference,
      propertyName: requiredText("propertyName"),
      arrival: requiredText("arrival"),
      checkInTime: requiredText("checkInTime"),
    };
  }
  if (
    event.event_type === "booking.checked_in" ||
    event.event_type === "booking.check_out_reminder"
  ) {
    return {
      bookingReference: event.booking_reference,
      propertyName: requiredText("propertyName"),
      departure: requiredText("departure"),
      checkOutTime: requiredText("checkOutTime"),
    };
  }
  if (
    event.event_type === "booking.checked_out" ||
    event.event_type === "booking.no_show" ||
    event.event_type === "review.invitation"
  ) {
    return {
      bookingReference: event.booking_reference,
      propertyName: requiredText("propertyName"),
    };
  }
  if (
    event.event_type === "vendor.application_submitted" ||
    event.event_type === "vendor.application_needs_information" ||
    event.event_type === "vendor.application_approved" ||
    event.event_type === "vendor.application_rejected"
  ) {
    return { applicationReference: requiredText("applicationReference") };
  }
  if (event.event_type === "support.ticket_updated") {
    return {
      supportReference: requiredText("supportReference"),
      status: requiredText("status"),
    };
  }
  if (event.event_type === "message.unread") {
    return { supportReference: requiredText("supportReference") };
  }
  if (
    event.event_type === "stay_request.submitted" ||
    event.event_type === "stay_request.information_requested" ||
    event.event_type === "stay_request.approved_pending_reconciliation" ||
    event.event_type === "stay_request.declined" ||
    event.event_type === "stay_request.withdrawn"
  ) {
    const version = payload["version"];
    if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 1)
      throw new Error("EMAIL_TEMPLATE_VALUE_MISSING");
    return {
      bookingReference: event.booking_reference,
      propertyName: requiredText("propertyName"),
      requestReference: requiredText("requestReference"),
      requestType: requiredText("requestType"),
      status: requiredText("status"),
      version: String(version),
    };
  }
  if (event.event_type.startsWith("operations.task_")) {
    const taskType = requiredText("taskType");
    if (taskType !== "housekeeping" && taskType !== "maintenance")
      throw new Error("EMAIL_TEMPLATE_VALUE_MISSING");
    return {
      taskReference: requiredText("taskReference"),
      taskType: taskType === "housekeeping" ? "housekeeping" : "maintenance",
    };
  }
  throw new Error("EMAIL_TEMPLATE_INVALID");
}

function deliveryFailure(error: unknown) {
  if (error instanceof EmailDeliveryError) {
    const retryable =
      error.code === "provider_unavailable" ||
      (error.code === "provider_rejected" &&
        (error.status === 408 ||
          error.status === 429 ||
          (error.status !== undefined && error.status >= 500)));
    return { code: error.code, retryable };
  }
  if (error instanceof Error && error.message === "EMAIL_TEMPLATE_INVALID")
    return { code: "template_invalid" as const, retryable: false };
  if (error instanceof Error && error.message === "EMAIL_TEMPLATE_VALUE_MISSING")
    return { code: "template_invalid" as const, retryable: false };
  return { code: "provider_unavailable" as const, retryable: true };
}

/**
 * Bounded at-least-once worker. Every gate is required and defaults closed.
 * The caller is an authenticated scheduler route; provider credentials stay
 * in server environment secrets. No recipient or provider response is logged.
 */
export async function runNotificationEmailWorker(dependencies: WorkerDependencies = {}): Promise<
  | { status: "disabled" | "not_ready"; reason: string }
  | {
      status: "processed";
      claimed: number;
      sent: number;
      retrying: number;
      failed: number;
      stale: number;
    }
> {
  const env = dependencies.env ?? process.env;
  if (env["EMAIL_WORKER_ENABLED"] !== "true")
    return { status: "disabled", reason: "worker_switch_off" };
  if (env["EMAIL_DELIVERY_PIPELINE_ACCEPTED"] !== "true")
    return { status: "disabled", reason: "pipeline_not_accepted" };
  if (!isServiceRoleSupabaseKey(env["SUPABASE_SERVICE_ROLE_KEY"]))
    return { status: "not_ready", reason: "server_credential_missing" };

  const database = dependencies.database ?? defaultDatabase;
  const configResult = await database.rpc("read_notification_email_worker_config");
  if (configResult.error) return { status: "not_ready", reason: safeDatabaseError };
  const config = parseWorkerConfig(configResult.data);
  if (!config) return { status: "not_ready", reason: "delivery_schema_unavailable" };
  if (!config.enabled || !config.pipelineAccepted)
    return { status: "disabled", reason: "database_delivery_gate_off" };

  const readiness = emailDeliveryReadiness(env);
  if (
    readiness.selectedProvider !== config.provider ||
    (config.provider === "smtp" && !readiness.smtp.configured) ||
    ((config.provider === "resend" || config.provider === "postmark") &&
      (!readiness.api.configured || readiness.api.provider !== config.provider))
  )
    return { status: "not_ready", reason: "provider_secret_or_selection_mismatch" };

  let provider: EmailProviderConfig;
  try {
    provider = emailProviderConfigFromEnvironment(env, { email: config.senderEmail });
  } catch {
    return { status: "not_ready", reason: "provider_not_configured" };
  }

  // Queue time-based reminders before claiming. This RPC only inserts deduplicated
  // outbox rows; the delivery gates above remain authoritative and closed by default.
  const remindersResult = await database.rpc("queue_due_booking_email_reminders");
  if (remindersResult.error || typeof remindersResult.data !== "number")
    return { status: "not_ready", reason: safeDatabaseError };

  const claimedResult = await database.rpc("claim_notification_email_batch", {
    p_limit: 3,
    p_lease_seconds: 90,
  });
  if (claimedResult.error || !Array.isArray(claimedResult.data))
    return { status: "not_ready", reason: safeDatabaseError };

  let sent = 0;
  let retrying = 0;
  let failed = 0;
  let stale = 0;
  const send = dependencies.send ?? deliverTransactionalEmail;
  for (const raw of claimedResult.data) {
    if (!isClaimedEmail(raw)) {
      return { status: "not_ready", reason: "claimed_event_contract_invalid" };
    }
    const event = raw;

    let errorCode: string | null = null;
    let retryable = false;
    let providerMessageId: string | null = null;
    try {
      if (!event.recipient_email) throw new EmailDeliveryError("invalid_message");
      const payload = object(event.payload);
      const template = config.templates[event.event_type];
      if (!payload || !template) throw new Error("EMAIL_TEMPLATE_INVALID");
      const rendered = renderEmailTemplate(template, templateValues(event, payload));
      const result = await send(
        provider,
        {
          to: event.recipient_email,
          ...rendered,
          fromName: config.senderName,
          ...(config.replyToEmail ? { replyTo: config.replyToEmail } : {}),
        },
        { pipelineAccepted: true, enabled: true },
      );
      providerMessageId = result.providerMessageId;
    } catch (error) {
      const failure = deliveryFailure(error);
      errorCode = failure.code;
      retryable = failure.retryable;
    }

    const finishResult = await database.rpc("finish_notification_email_delivery", {
      p_outbox_id: event.id,
      p_lease_token: event.lease_token,
      p_provider: provider.provider,
      p_provider_message_id: providerMessageId,
      p_error_code: errorCode,
      p_retryable: retryable,
    });
    if (finishResult.error || typeof finishResult.data !== "boolean")
      throw new Error("EMAIL_DELIVERY_RESULT_WRITE_FAILED");
    if (finishResult.data === false) {
      stale += 1;
      continue;
    }
    if (!errorCode) sent += 1;
    else if (retryable) retrying += 1;
    else failed += 1;
  }
  return {
    status: "processed",
    claimed: claimedResult.data.length,
    sent,
    retrying,
    failed,
    stale,
  };
}

export function emailWorkerSecretMatches(presented: string | null, configured: string | undefined) {
  if (
    !presented ||
    !configured ||
    presented.length > 512 ||
    configured.length > 512 ||
    configured.length < 32
  )
    return false;
  const providedBuffer = Buffer.from(presented);
  const configuredBuffer = Buffer.from(configured);
  if (providedBuffer.byteLength !== configuredBuffer.byteLength) return false;
  return timingSafeEqual(providedBuffer, configuredBuffer);
}
