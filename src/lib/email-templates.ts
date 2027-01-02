export const emailNotificationEvents = [
  "payment.confirmed",
  "booking.amended",
  "booking.cancelled",
  "booking.confirmed",
  "booking.check_in_reminder",
  "booking.checked_in",
  "booking.check_out_reminder",
  "booking.checked_out",
  "booking.no_show",
  "booking.refund_settled",
  "review.invitation",
  "vendor.application_submitted",
  "vendor.application_needs_information",
  "vendor.application_approved",
  "vendor.application_rejected",
  "support.ticket_updated",
  "message.unread",
  "stay_request.submitted",
  "stay_request.information_requested",
  "stay_request.approved_pending_reconciliation",
  "stay_request.declined",
  "stay_request.withdrawn",
  "operations.task_created",
  "operations.task_assigned",
  "operations.task_ready_for_inspection",
  "operations.task_rework_requested",
  "operations.task_completed",
] as const;
export type EmailNotificationEvent = (typeof emailNotificationEvents)[number];

export type EmailTemplate = {
  eventType: EmailNotificationEvent;
  subject: string;
  text: string;
  version: number;
};

export type EmailTemplateValues = Record<string, string>;

export type SyntheticEmailCheck = {
  status: "simulated";
  delivered: false;
  providerContacted: false;
  recipient: null;
  subject: string;
  text: string;
};

const variables: Record<EmailNotificationEvent, readonly string[]> = {
  "payment.confirmed": ["bookingReference", "amount"],
  "booking.amended": ["bookingReference", "arrival", "departure", "total"],
  "booking.cancelled": ["bookingReference", "arrival", "departure"],
  "booking.confirmed": [
    "bookingReference",
    "propertyName",
    "arrival",
    "departure",
    "checkInTime",
    "checkOutTime",
  ],
  "booking.check_in_reminder": ["bookingReference", "propertyName", "arrival", "checkInTime"],
  "booking.checked_in": ["bookingReference", "propertyName", "departure", "checkOutTime"],
  "booking.check_out_reminder": ["bookingReference", "propertyName", "departure", "checkOutTime"],
  "booking.checked_out": ["bookingReference", "propertyName"],
  "booking.no_show": ["bookingReference", "propertyName"],
  "booking.refund_settled": ["bookingReference", "amount"],
  "review.invitation": ["bookingReference", "propertyName"],
  "vendor.application_submitted": ["applicationReference"],
  "vendor.application_needs_information": ["applicationReference"],
  "vendor.application_approved": ["applicationReference"],
  "vendor.application_rejected": ["applicationReference"],
  "support.ticket_updated": ["supportReference", "status"],
  "message.unread": ["supportReference"],
  "stay_request.submitted": [
    "bookingReference",
    "propertyName",
    "requestReference",
    "requestType",
    "status",
    "version",
  ],
  "stay_request.information_requested": [
    "bookingReference",
    "propertyName",
    "requestReference",
    "requestType",
    "status",
    "version",
  ],
  "stay_request.approved_pending_reconciliation": [
    "bookingReference",
    "propertyName",
    "requestReference",
    "requestType",
    "status",
    "version",
  ],
  "stay_request.declined": [
    "bookingReference",
    "propertyName",
    "requestReference",
    "requestType",
    "status",
    "version",
  ],
  "stay_request.withdrawn": [
    "bookingReference",
    "propertyName",
    "requestReference",
    "requestType",
    "status",
    "version",
  ],
  "operations.task_created": ["taskReference", "taskType"],
  "operations.task_assigned": ["taskReference", "taskType"],
  "operations.task_ready_for_inspection": ["taskReference", "taskType"],
  "operations.task_rework_requested": ["taskReference", "taskType"],
  "operations.task_completed": ["taskReference", "taskType"],
};

export const defaultEmailTemplates: Record<EmailNotificationEvent, EmailTemplate> = {
  "payment.confirmed": {
    eventType: "payment.confirmed",
    subject: "Payment confirmed for {{bookingReference}}",
    text: "We received your payment of {{amount}} for reservation {{bookingReference}}.",
    version: 1,
  },
  "booking.amended": {
    eventType: "booking.amended",
    subject: "Reservation {{bookingReference}} was updated",
    text: "Your stay now runs from {{arrival}} to {{departure}}. The updated total is {{total}}.",
    version: 1,
  },
  "booking.cancelled": {
    eventType: "booking.cancelled",
    subject: "Reservation {{bookingReference}} was cancelled",
    text: "Reservation {{bookingReference}} for {{arrival}} to {{departure}} was cancelled.",
    version: 1,
  },
  "booking.confirmed": {
    eventType: "booking.confirmed",
    subject: "Reservation {{bookingReference}} is confirmed",
    text: "Your stay at {{propertyName}} is confirmed for {{arrival}} to {{departure}}. Check-in is {{checkInTime}} and check-out is {{checkOutTime}}.",
    version: 1,
  },
  "booking.check_in_reminder": {
    eventType: "booking.check_in_reminder",
    subject: "Your stay at {{propertyName}} starts {{arrival}}",
    text: "Your reservation {{bookingReference}} starts {{arrival}}. Check-in time is {{checkInTime}}. Sign in to your account for current stay details.",
    version: 1,
  },
  "booking.checked_in": {
    eventType: "booking.checked_in",
    subject: "Welcome to {{propertyName}}",
    text: "Check-in for reservation {{bookingReference}} is recorded. Your scheduled check-out is {{departure}} at {{checkOutTime}}.",
    version: 1,
  },
  "booking.check_out_reminder": {
    eventType: "booking.check_out_reminder",
    subject: "Check-out reminder for {{bookingReference}}",
    text: "Your stay at {{propertyName}} ends {{departure}}. Please check out by {{checkOutTime}}.",
    version: 1,
  },
  "booking.checked_out": {
    eventType: "booking.checked_out",
    subject: "Check-out recorded for {{bookingReference}}",
    text: "Check-out from {{propertyName}} is recorded. Thank you for staying with us.",
    version: 1,
  },
  "booking.no_show": {
    eventType: "booking.no_show",
    subject: "No-show recorded for reservation {{bookingReference}}",
    text: "The property recorded reservation {{bookingReference}} at {{propertyName}} as a no-show. Contact the property team if you believe this is incorrect. Any payment or refund update will be shared separately after reconciliation.",
    version: 1,
  },
  "booking.refund_settled": {
    eventType: "booking.refund_settled",
    subject: "Refund confirmed for reservation {{bookingReference}}",
    text: "A refund of {{amount}} for reservation {{bookingReference}} was confirmed by the payment provider. Provider settlement timing may vary.",
    version: 1,
  },
  "review.invitation": {
    eventType: "review.invitation",
    subject: "How was your stay at {{propertyName}}?",
    text: "Your stay {{bookingReference}} is complete. Sign in to your account to share feedback about {{propertyName}}.",
    version: 1,
  },
  "vendor.application_submitted": {
    eventType: "vendor.application_submitted",
    subject: "Vendor application {{applicationReference}} received",
    text: "We received your vendor application {{applicationReference}}. We will update you when its status changes.",
    version: 1,
  },
  "vendor.application_needs_information": {
    eventType: "vendor.application_needs_information",
    subject: "More information is needed for {{applicationReference}}",
    text: "Please sign in to your account to review the information request for application {{applicationReference}}.",
    version: 1,
  },
  "vendor.application_approved": {
    eventType: "vendor.application_approved",
    subject: "Vendor application {{applicationReference}} approved",
    text: "Your vendor application {{applicationReference}} was approved. Sign in to review your account access.",
    version: 1,
  },
  "vendor.application_rejected": {
    eventType: "vendor.application_rejected",
    subject: "Vendor application {{applicationReference}} updated",
    text: "A decision was recorded for vendor application {{applicationReference}}. Sign in to review the details.",
    version: 1,
  },
  "support.ticket_updated": {
    eventType: "support.ticket_updated",
    subject: "Support request {{supportReference}} updated",
    text: "The status of your support request {{supportReference}} is now {{status}}. Sign in to view the conversation.",
    version: 1,
  },
  "message.unread": {
    eventType: "message.unread",
    subject: "New message in support request {{supportReference}}",
    text: "There is a new message in support request {{supportReference}}. Sign in to view it securely.",
    version: 1,
  },
  "stay_request.submitted": {
    eventType: "stay_request.submitted",
    subject: "Stay request {{requestReference}} received",
    text: "We received your {{requestType}} request for reservation {{bookingReference}} at {{propertyName}}.",
    version: 1,
  },
  "stay_request.information_requested": {
    eventType: "stay_request.information_requested",
    subject: "More information requested for {{requestReference}}",
    text: "Our team needs more information about your {{requestType}} request for reservation {{bookingReference}}. Sign in to respond.",
    version: 1,
  },
  "stay_request.approved_pending_reconciliation": {
    eventType: "stay_request.approved_pending_reconciliation",
    subject: "Request {{requestReference}} approved for review",
    text: "Your {{requestType}} request for reservation {{bookingReference}} was approved pending pricing and availability reconciliation. No reservation change has been made yet.",
    version: 1,
  },
  "stay_request.declined": {
    eventType: "stay_request.declined",
    subject: "Update to stay request {{requestReference}}",
    text: "A decision was recorded for your {{requestType}} request for reservation {{bookingReference}}. Sign in to review the status and staff message.",
    version: 1,
  },
  "stay_request.withdrawn": {
    eventType: "stay_request.withdrawn",
    subject: "Stay request {{requestReference}} withdrawn",
    text: "Your {{requestType}} request for reservation {{bookingReference}} was withdrawn.",
    version: 1,
  },
  "operations.task_created": {
    eventType: "operations.task_created",
    subject: "Housekeeping task {{taskReference}} ready for assignment",
    text: "A completed check-out created a housekeeping task. Sign in to assign and track the unit turnover.",
    version: 1,
  },
  "operations.task_assigned": {
    eventType: "operations.task_assigned",
    subject: "Operational task {{taskReference}} assigned",
    text: "A {{taskType}} task was assigned to you. Sign in to view its schedule and status.",
    version: 1,
  },
  "operations.task_ready_for_inspection": {
    eventType: "operations.task_ready_for_inspection",
    subject: "Task {{taskReference}} needs inspection",
    text: "A {{taskType}} task is ready for an independent inspection. Sign in to review the unit.",
    version: 1,
  },
  "operations.task_rework_requested": {
    eventType: "operations.task_rework_requested",
    subject: "Task {{taskReference}} needs more work",
    text: "The {{taskType}} task needs additional work before it can be marked ready. Sign in to review the task.",
    version: 1,
  },
  "operations.task_completed": {
    eventType: "operations.task_completed",
    subject: "Task {{taskReference}} passed inspection",
    text: "The {{taskType}} task passed inspection. Sign in to review the updated unit readiness.",
    version: 1,
  },
};

const tokenPattern = /\{\{([A-Za-z][A-Za-z0-9]*)\}\}/g;
const addressControlPattern = /[\r\n\0]/;

export function validateEmailTemplate(
  eventType: EmailNotificationEvent,
  subject: string,
  text: string,
): string[] {
  const errors: string[] = [];
  if (!subject.trim() || subject.length > 180 || addressControlPattern.test(subject))
    errors.push("Subject must be 1–180 characters and contain no line breaks.");
  if (!text.trim() || text.length > 10_000) errors.push("Message must be 1–10,000 characters.");

  const combined = `${subject}\n${text}`;
  const stripped = combined.replace(tokenPattern, "");
  if (/[{}]/.test(stripped)) errors.push("Template braces must form a valid {{variable}} token.");

  const allowed = new Set(variables[eventType]);
  for (const match of combined.matchAll(tokenPattern)) {
    const token = match[1];
    if (!token || !allowed.has(token))
      errors.push(`Variable {{${token ?? ""}}} is not available here.`);
  }
  return [...new Set(errors)];
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderEmailTemplate(
  template: Pick<EmailTemplate, "eventType" | "subject" | "text">,
  values: EmailTemplateValues,
) {
  const errors = validateEmailTemplate(template.eventType, template.subject, template.text);
  if (errors.length) throw new Error("EMAIL_TEMPLATE_INVALID");
  const replace = (source: string) =>
    source.replace(tokenPattern, (_whole, key: string) => {
      const value = values[key];
      if (typeof value !== "string" || /[\r\n\0]/.test(value))
        throw new Error("EMAIL_TEMPLATE_VALUE_MISSING");
      return value;
    });
  const subject = replace(template.subject);
  const text = replace(template.text);
  if (!subject.trim() || subject.length > 180 || addressControlPattern.test(subject))
    throw new Error("EMAIL_TEMPLATE_SUBJECT_INVALID");
  return {
    subject,
    text,
    html: `<p>${escapeHtml(text).replaceAll("\n", "<br>")}</p>`,
  };
}

export function emailTemplateVariables(eventType: EmailNotificationEvent) {
  return variables[eventType];
}

const syntheticSamples: Record<string, string> = {
  bookingReference: "MUS-DEMO1234",
  amount: "PHP 12,500.00",
  arrival: "2030-04-12",
  departure: "2030-04-15",
  total: "PHP 18,750.00",
  applicationReference: "APP-DEMO12345",
  supportReference: "SUP-DEMO12345",
  requestReference: "REQ-DEMO12345",
  requestType: "Early check-in",
  propertyName: "Example Stay",
  version: "2",
  status: "open",
  checkInTime: "15:00",
  checkOutTime: "11:00",
  taskReference: "TASK-DEMO12345",
  taskType: "Housekeeping",
};

/** Renders a deterministic local test envelope. It never contacts a provider or sends mail. */
export function simulateEmailTemplate(
  template: Pick<EmailTemplate, "eventType" | "subject" | "text">,
): SyntheticEmailCheck {
  const values = Object.fromEntries(
    emailTemplateVariables(template.eventType).map((key) => [
      key,
      syntheticSamples[key] ?? "Example",
    ]),
  );
  const rendered = renderEmailTemplate(template, values);
  return {
    status: "simulated",
    delivered: false,
    providerContacted: false,
    recipient: null,
    subject: rendered.subject,
    text: rendered.text,
  };
}
