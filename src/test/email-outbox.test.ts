import { describe, expect, it, vi } from "vitest";
import { EmailDeliveryError } from "@/lib/email-provider.server";
import {
  emailWorkerSecretMatches,
  runNotificationEmailWorker,
  type EmailWorkerDatabase,
} from "@/lib/email-outbox.server";

const secret = "scheduler-secret-".padEnd(40, "x");
const env = {
  EMAIL_WORKER_ENABLED: "true",
  EMAIL_DELIVERY_PIPELINE_ACCEPTED: "true",
  EMAIL_WORKER_SECRET: secret,
  SUPABASE_SERVICE_ROLE_KEY: `sb_secret_${"s".repeat(40)}`,
  EMAIL_DELIVERY_PROVIDER: "resend",
  EMAIL_API_PROVIDER: "resend",
  EMAIL_API_KEY: "synthetic-api-key",
  EMAIL_FROM: "environment@example.test",
};

const config = {
  provider: "resend",
  enabled: true,
  pipelineAccepted: true,
  senderName: "My Urban Staycation",
  senderEmail: "stay@example.test",
  replyToEmail: "help@example.test",
  templates: {
    "payment.confirmed": {
      eventType: "payment.confirmed",
      subject: "Payment {{bookingReference}}",
      text: "Received {{amount}} for {{bookingReference}}",
    },
    "booking.cancelled": {
      eventType: "booking.cancelled",
      subject: "Reservation {{bookingReference}} cancelled",
      text: "The reservation dates were {{arrival}} through {{departure}}.",
    },
    "booking.check_in_reminder": {
      eventType: "booking.check_in_reminder",
      subject: "Your stay at {{propertyName}} starts {{arrival}}",
      text: "Check-in is {{checkInTime}}.",
    },
    "booking.no_show": {
      eventType: "booking.no_show",
      subject: "No-show recorded for {{bookingReference}}",
      text: "The property recorded {{bookingReference}} at {{propertyName}} as a no-show.",
    },
    "booking.refund_settled": {
      eventType: "booking.refund_settled",
      subject: "Refund confirmed for {{bookingReference}}",
      text: "A refund of {{amount}} was confirmed for {{bookingReference}}.",
    },
    "vendor.application_submitted": {
      eventType: "vendor.application_submitted",
      subject: "Vendor application {{applicationReference}} received",
      text: "We received {{applicationReference}}.",
    },
    "support.ticket_updated": {
      eventType: "support.ticket_updated",
      subject: "Support request {{supportReference}} updated",
      text: "Status: {{status}}.",
    },
    "message.unread": {
      eventType: "message.unread",
      subject: "New message in {{supportReference}}",
      text: "Sign in to read the new message.",
    },
    "stay_request.information_requested": {
      eventType: "stay_request.information_requested",
      subject: "More information requested for {{requestReference}}",
      text: "Your {{requestType}} for {{bookingReference}} at {{propertyName}} is {{status}} (version {{version}}).",
    },
  },
};

const event = {
  id: "42",
  event_key: "synthetic-email-event",
  event_type: "payment.confirmed",
  booking_reference: "MUS-12345678",
  recipient_email: "guest@example.test",
  payload: { amount_minor: 12500, currency: "PHP" },
  attempt_number: 1,
  lease_token: "synthetic-lease-token",
};

function makeDatabase(rows: unknown[] = [event], workerConfig = config) {
  const rpc = vi.fn(async (name: string) => {
    if (name === "read_notification_email_worker_config")
      return { data: workerConfig, error: null };
    if (name === "queue_due_booking_email_reminders") return { data: 0, error: null };
    if (name === "claim_notification_email_batch") return { data: rows, error: null };
    if (name === "finish_notification_email_delivery") return { data: true, error: null };
    return { data: null, error: new Error("unexpected rpc") };
  });
  return { database: { rpc } as EmailWorkerDatabase, rpc };
}

describe("notification email worker", () => {
  it("fails closed before database access when the worker switch is off", async () => {
    const { database, rpc } = makeDatabase();
    const result = await runNotificationEmailWorker({
      database,
      env: { ...env, EMAIL_WORKER_ENABLED: "false" },
    });
    expect(result).toEqual({ status: "disabled", reason: "worker_switch_off" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not claim messages when provider selection or pipeline acceptance mismatches", async () => {
    const mismatch = makeDatabase();
    const mismatchResult = await runNotificationEmailWorker({
      database: mismatch.database,
      env: { ...env, EMAIL_DELIVERY_PROVIDER: "postmark" },
    });
    expect(mismatchResult).toEqual({
      status: "not_ready",
      reason: "provider_secret_or_selection_mismatch",
    });
    expect(mismatch.rpc).toHaveBeenCalledTimes(1);

    const notAccepted = makeDatabase();
    const notAcceptedResult = await runNotificationEmailWorker({
      database: notAccepted.database,
      env: { ...env, EMAIL_DELIVERY_PIPELINE_ACCEPTED: "false" },
    });
    expect(notAcceptedResult).toEqual({ status: "disabled", reason: "pipeline_not_accepted" });
    expect(notAccepted.rpc).not.toHaveBeenCalled();
  });

  it("renders one claimed event, includes configured sender identity, and records delivery", async () => {
    const { database, rpc } = makeDatabase();
    const send = vi.fn(async () => ({
      provider: "resend" as const,
      providerMessageId: "synthetic-id",
    }));
    const result = await runNotificationEmailWorker({ database, env, send });
    expect(result).toEqual({
      status: "processed",
      claimed: 1,
      sent: 1,
      retrying: 0,
      failed: 0,
      stale: 0,
    });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "resend", from: "stay@example.test" }),
      expect.objectContaining({
        to: "guest@example.test",
        subject: "Payment MUS-12345678",
        text: "Received ₱125.00 for MUS-12345678",
        fromName: "My Urban Staycation",
        replyTo: "help@example.test",
      }),
      { pipelineAccepted: true, enabled: true },
    );
    expect(rpc).toHaveBeenCalledWith(
      "finish_notification_email_delivery",
      expect.objectContaining({
        p_outbox_id: event.id,
        p_lease_token: event.lease_token,
        p_provider_message_id: "synthetic-id",
        p_error_code: null,
        p_retryable: false,
      }),
    );
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      "read_notification_email_worker_config",
      "queue_due_booking_email_reminders",
      "claim_notification_email_batch",
      "finish_notification_email_delivery",
    ]);
  });

  it("does not claim or send when due-reminder scheduling fails", async () => {
    const rpc = vi.fn(async (name: string) => {
      if (name === "read_notification_email_worker_config") return { data: config, error: null };
      if (name === "queue_due_booking_email_reminders")
        return { data: null, error: new Error("synthetic scheduler failure") };
      return { data: null, error: new Error("unexpected rpc after scheduler failure") };
    });
    const send = vi.fn();
    const result = await runNotificationEmailWorker({
      database: { rpc } as EmailWorkerDatabase,
      env,
      send: send as never,
    });
    expect(result).toEqual({ status: "not_ready", reason: "EMAIL_DELIVERY_DATABASE_UNAVAILABLE" });
    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      "read_notification_email_worker_config",
      "queue_due_booking_email_reminders",
    ]);
    expect(send).not.toHaveBeenCalled();
  });

  it("renders a cancellation event with the booking identity and dates", async () => {
    const cancelled = {
      ...event,
      event_key: "synthetic-booking-cancelled",
      event_type: "booking.cancelled",
      payload: { arrival: "2030-04-12", departure: "2030-04-15" },
    };
    const { database } = makeDatabase([cancelled]);
    const send = vi.fn(async () => ({
      provider: "resend" as const,
      providerMessageId: "synthetic-cancellation-id",
    }));
    const result = await runNotificationEmailWorker({ database, env, send });
    expect(result).toMatchObject({ status: "processed", claimed: 1, sent: 1, failed: 0 });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "resend", from: "stay@example.test" }),
      expect.objectContaining({
        to: "guest@example.test",
        subject: "Reservation MUS-12345678 cancelled",
        text: "The reservation dates were 2030-04-12 through 2030-04-15.",
      }),
      { pipelineAccepted: true, enabled: true },
    );
  });

  it("renders a check-in reminder using property schedule data", async () => {
    const reminder = {
      ...event,
      event_key: "synthetic-booking-check-in-reminder",
      event_type: "booking.check_in_reminder",
      payload: {
        propertyName: "Sample Stay",
        arrival: "2030-04-12",
        checkInTime: "15:00",
      },
    };
    const { database } = makeDatabase([reminder]);
    const send = vi.fn(async () => ({
      provider: "resend" as const,
      providerMessageId: "synthetic-check-in-reminder-id",
    }));
    const result = await runNotificationEmailWorker({ database, env, send });
    expect(result).toMatchObject({ status: "processed", claimed: 1, sent: 1, failed: 0 });
    expect(send).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        subject: "Your stay at Sample Stay starts 2030-04-12",
        text: "Check-in is 15:00.",
      }),
      { pipelineAccepted: true, enabled: true },
    );
  });

  it("renders vendor and support messages from recipient-scoped payloads", async () => {
    const vendor = {
      ...event,
      event_key: "synthetic-vendor-submission",
      event_type: "vendor.application_submitted",
      booking_reference: "APP-ABC1234567",
      payload: { applicationReference: "APP-ABC1234567" },
    };
    const support = {
      ...event,
      event_key: "synthetic-support-update",
      event_type: "support.ticket_updated",
      booking_reference: "SUP-ABC1234567",
      payload: { supportReference: "SUP-ABC1234567", status: "resolved" },
    };
    const { database } = makeDatabase([vendor, support]);
    const send = vi.fn(async () => ({
      provider: "resend" as const,
      providerMessageId: "synthetic-recipient-notice-id",
    }));
    const result = await runNotificationEmailWorker({ database, env, send });
    expect(result).toMatchObject({ status: "processed", claimed: 2, sent: 2, failed: 0 });
    expect(send).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        to: "guest@example.test",
        subject: "Vendor application APP-ABC1234567 received",
        text: "We received APP-ABC1234567.",
      }),
      { pipelineAccepted: true, enabled: true },
    );
    expect(send).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({
        subject: "Support request SUP-ABC1234567 updated",
        text: "Status: resolved.",
      }),
      { pipelineAccepted: true, enabled: true },
    );
  });

  it("renders stay-request notices from a safe recipient payload without request messages", async () => {
    const stayRequest = {
      ...event,
      event_key: "synthetic-stay-request-information",
      event_type: "stay_request.information_requested",
      booking_reference: "MUS-STAY12345",
      payload: {
        propertyName: "Sample Stay",
        requestReference: "REQ-ABC1234567",
        requestType: "early_check_in",
        status: "information_requested",
        version: 3,
        message: "Private guest text is not an email template variable.",
      },
    };
    const { database } = makeDatabase([stayRequest]);
    const send = vi.fn(async () => ({
      provider: "resend" as const,
      providerMessageId: "synthetic-stay-request-id",
    }));
    const result = await runNotificationEmailWorker({ database, env, send });
    expect(result).toMatchObject({ status: "processed", claimed: 1, sent: 1, failed: 0 });
    expect(send).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        subject: "More information requested for REQ-ABC1234567",
        text: "Your early_check_in for MUS-STAY12345 at Sample Stay is information_requested (version 3).",
      }),
      { pipelineAccepted: true, enabled: true },
    );
  });

  it("renders a no-show notice without treating it as a payment or refund confirmation", async () => {
    const noShow = {
      ...event,
      event_key: "synthetic-booking-no-show",
      event_type: "booking.no_show" as const,
      payload: { propertyName: "Sample Stay", amount_minor: 12500, refund_status: "paid" },
    };
    const { database } = makeDatabase([noShow]);
    const send = vi.fn(async () => ({
      provider: "resend" as const,
      providerMessageId: "synthetic-no-show-event-id",
    }));
    const result = await runNotificationEmailWorker({ database, env, send });
    expect(result).toMatchObject({ status: "processed", claimed: 1, sent: 1, failed: 0 });
    expect(send).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        subject: "No-show recorded for MUS-12345678",
        text: "The property recorded MUS-12345678 at Sample Stay as a no-show.",
      }),
      { pipelineAccepted: true, enabled: true },
    );
  });

  it("renders a refund notice only from the settled refund amount payload", async () => {
    const refund = {
      ...event,
      event_key: "synthetic-booking-refund-settled",
      event_type: "booking.refund_settled" as const,
      payload: { amountMinor: 12500, currency: "PHP" },
    };
    const { database } = makeDatabase([refund], config);
    const send = vi.fn(async () => ({
      provider: "resend" as const,
      providerMessageId: "synthetic-refund-settlement-notice",
    }));
    const result = await runNotificationEmailWorker({ database, env, send });
    expect(result).toMatchObject({ status: "processed", claimed: 1, sent: 1, failed: 0 });
    expect(send).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        subject: "Refund confirmed for MUS-12345678",
        text: "A refund of ₱125.00 was confirmed for MUS-12345678.",
      }),
      { pipelineAccepted: true, enabled: true },
    );
  });

  it("renders operational task notices using only the task reference and enum type", async () => {
    const operational = {
      ...event,
      event_key: "synthetic-unit-task-assigned",
      event_type: "operations.task_assigned",
      booking_reference: "OPS-ABC1234567",
      payload: {
        taskReference: "OPS-ABC1234567",
        taskType: "housekeeping",
        note: "Private operational notes are not template variables.",
      },
    };
    const operationalConfig = {
      ...config,
      templates: {
        ...config.templates,
        "operations.task_assigned": {
          eventType: "operations.task_assigned" as const,
          subject: "Operational task {{taskReference}} assigned",
          text: "A {{taskType}} task was assigned to you.",
        },
      },
    };
    const { database } = makeDatabase([operational], operationalConfig);
    const send = vi.fn(async () => ({
      provider: "resend" as const,
      providerMessageId: "synthetic-unit-task-notice-id",
    }));
    const result = await runNotificationEmailWorker({ database, env, send });
    expect(result).toMatchObject({ status: "processed", claimed: 1, sent: 1, failed: 0 });
    expect(send).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        subject: "Operational task OPS-ABC1234567 assigned",
        text: "A housekeeping task was assigned to you.",
      }),
      { pipelineAccepted: true, enabled: true },
    );
  });

  it("records transient provider failure as retryable without exposing provider details", async () => {
    const { database, rpc } = makeDatabase();
    const send = vi.fn(async () => {
      throw new EmailDeliveryError("provider_unavailable");
    });
    const result = await runNotificationEmailWorker({ database, env, send });
    expect(result).toEqual({
      status: "processed",
      claimed: 1,
      sent: 0,
      retrying: 1,
      failed: 0,
      stale: 0,
    });
    expect(rpc).toHaveBeenCalledWith(
      "finish_notification_email_delivery",
      expect.objectContaining({
        p_error_code: "provider_unavailable",
        p_retryable: true,
        p_provider_message_id: null,
      }),
    );
  });

  it("sends no message and records invalid templates as terminal failures", async () => {
    const brokenConfig = {
      ...config,
      templates: {
        "payment.confirmed": {
          eventType: "payment.confirmed",
          subject: "Receipt {{privateEmail}}",
          text: "Payment complete",
        },
      },
    };
    const rpc = vi.fn(async (name: string) => {
      if (name === "read_notification_email_worker_config")
        return { data: brokenConfig, error: null };
      if (name === "queue_due_booking_email_reminders") return { data: 0, error: null };
      if (name === "claim_notification_email_batch") return { data: [event], error: null };
      if (name === "finish_notification_email_delivery") return { data: true, error: null };
      return { data: null, error: null };
    });
    const send = vi.fn();
    const result = await runNotificationEmailWorker({
      database: { rpc } as EmailWorkerDatabase,
      env,
      send: send as never,
    });
    expect(result).toEqual({
      status: "processed",
      claimed: 1,
      sent: 0,
      retrying: 0,
      failed: 1,
      stale: 0,
    });
    expect(send).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      "finish_notification_email_delivery",
      expect.objectContaining({ p_error_code: "template_invalid", p_retryable: false }),
    );
  });

  it("uses a bounded bearer secret check", () => {
    expect(emailWorkerSecretMatches(secret, secret)).toBe(true);
    expect(emailWorkerSecretMatches(`${secret}x`, secret)).toBe(false);
    expect(emailWorkerSecretMatches(secret.slice(0, 20), secret.slice(0, 20))).toBe(false);
    expect(emailWorkerSecretMatches(null, secret)).toBe(false);
  });
});
