export const emailNotificationEvents = [
  "payment.confirmed",
  "booking.amended",
  "booking.cancelled",
] as const;
export type EmailNotificationEvent = (typeof emailNotificationEvents)[number];

export type EmailTemplate = {
  eventType: EmailNotificationEvent;
  subject: string;
  text: string;
  version: number;
};

export type EmailTemplateValues = Record<string, string>;

const variables: Record<EmailNotificationEvent, readonly string[]> = {
  "payment.confirmed": ["bookingReference", "amount"],
  "booking.amended": ["bookingReference", "arrival", "departure", "total"],
  "booking.cancelled": ["bookingReference", "arrival", "departure"],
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
