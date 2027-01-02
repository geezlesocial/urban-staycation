import { describe, expect, it } from "vitest";
import {
  defaultEmailTemplates,
  emailNotificationEvents,
  emailTemplateVariables,
  renderEmailTemplate,
  simulateEmailTemplate,
  validateEmailTemplate,
} from "@/lib/email-templates";

describe("email notification templates", () => {
  it("defines bounded variables for every supported event", () => {
    expect(emailTemplateVariables("payment.confirmed")).toEqual(["bookingReference", "amount"]);
    expect(emailTemplateVariables("booking.amended")).toEqual([
      "bookingReference",
      "arrival",
      "departure",
      "total",
    ]);
    expect(emailTemplateVariables("booking.cancelled")).toEqual([
      "bookingReference",
      "arrival",
      "departure",
    ]);
    expect(emailTemplateVariables("booking.confirmed")).toContain("checkInTime");
    expect(emailTemplateVariables("booking.check_in_reminder")).toEqual([
      "bookingReference",
      "propertyName",
      "arrival",
      "checkInTime",
    ]);
    expect(emailTemplateVariables("booking.checked_in")).toContain("checkOutTime");
    expect(emailTemplateVariables("booking.check_out_reminder")).toContain("checkOutTime");
    expect(emailTemplateVariables("booking.checked_out")).toEqual([
      "bookingReference",
      "propertyName",
    ]);
    expect(emailTemplateVariables("booking.no_show")).toEqual(["bookingReference", "propertyName"]);
    expect(emailTemplateVariables("booking.refund_settled")).toEqual([
      "bookingReference",
      "amount",
    ]);
    expect(emailTemplateVariables("review.invitation")).toEqual([
      "bookingReference",
      "propertyName",
    ]);
    expect(emailTemplateVariables("vendor.application_submitted")).toEqual([
      "applicationReference",
    ]);
    expect(emailTemplateVariables("vendor.application_needs_information")).toEqual([
      "applicationReference",
    ]);
    expect(emailTemplateVariables("vendor.application_approved")).toEqual(["applicationReference"]);
    expect(emailTemplateVariables("vendor.application_rejected")).toEqual(["applicationReference"]);
    expect(emailTemplateVariables("support.ticket_updated")).toEqual([
      "supportReference",
      "status",
    ]);
    expect(emailTemplateVariables("message.unread")).toEqual(["supportReference"]);
    expect(emailNotificationEvents.filter((type) => type.startsWith("stay_request."))).toEqual([
      "stay_request.submitted",
      "stay_request.information_requested",
      "stay_request.approved_pending_reconciliation",
      "stay_request.declined",
      "stay_request.withdrawn",
    ]);
    expect(emailNotificationEvents.filter((type) => type.startsWith("operations.task_"))).toEqual([
      "operations.task_created",
      "operations.task_assigned",
      "operations.task_ready_for_inspection",
      "operations.task_rework_requested",
      "operations.task_completed",
    ]);
    for (const eventType of emailNotificationEvents.filter((type) =>
      type.startsWith("operations.task_"),
    )) {
      expect(emailTemplateVariables(eventType)).toEqual(["taskReference", "taskType"]);
    }
    for (const eventType of emailNotificationEvents.filter((type) =>
      type.startsWith("stay_request."),
    )) {
      expect(emailTemplateVariables(eventType)).toEqual([
        "bookingReference",
        "propertyName",
        "requestReference",
        "requestType",
        "status",
        "version",
      ]);
    }
    for (const template of Object.values(defaultEmailTemplates))
      expect(validateEmailTemplate(template.eventType, template.subject, template.text)).toEqual(
        [],
      );
  });

  it("rejects unsupported variables, malformed braces, long fields and header injection", () => {
    expect(
      validateEmailTemplate("payment.confirmed", "Hi {{email}}", "Payment {{amount}}"),
    ).toContain("Variable {{email}} is not available here.");
    expect(validateEmailTemplate("payment.confirmed", "Bad {token}", "Text")).toContain(
      "Template braces must form a valid {{variable}} token.",
    );
    expect(validateEmailTemplate("payment.confirmed", `x${"a".repeat(180)}`, "Text")).toContain(
      "Subject must be 1–180 characters and contain no line breaks.",
    );
    expect(validateEmailTemplate("payment.confirmed", "Hi\r\nBcc: x", "Text")).toContain(
      "Subject must be 1–180 characters and contain no line breaks.",
    );
  });

  it("renders plain text and escaped HTML from the same safe template", () => {
    const rendered = renderEmailTemplate(
      {
        eventType: "payment.confirmed",
        subject: "Payment for {{bookingReference}}",
        text: "Hello {{bookingReference}}\n{{amount}}",
      },
      { bookingReference: "MUS-ABC12345 <script>", amount: "$10.00 & tax" },
    );
    expect(rendered.subject).toBe("Payment for MUS-ABC12345 <script>");
    expect(rendered.text).toBe("Hello MUS-ABC12345 <script>\n$10.00 & tax");
    expect(rendered.html).toBe("<p>Hello MUS-ABC12345 &lt;script&gt;<br>$10.00 &amp; tax</p>");
  });

  it("runs a deterministic synthetic email check without contacting a provider", () => {
    const result = simulateEmailTemplate(defaultEmailTemplates["booking.confirmed"]);
    expect(result).toMatchObject({
      status: "simulated",
      delivered: false,
      providerContacted: false,
      recipient: null,
      subject: "Reservation MUS-DEMO1234 is confirmed",
    });
    expect(result.text).toContain("Example Stay");
    expect(result.text).toContain("2030-04-12");
  });

  it("fails the synthetic check when an edited template is invalid", () => {
    expect(() =>
      simulateEmailTemplate({
        eventType: "payment.confirmed",
        subject: "Payment for {{recipientEmail}}",
        text: "Reservation {{bookingReference}}",
      }),
    ).toThrow("EMAIL_TEMPLATE_INVALID");
  });

  it("keeps no-show email factual and separate from payment or refund outcomes", () => {
    const template = defaultEmailTemplates["booking.no_show"];
    expect(template.subject).toContain("{{bookingReference}}");
    expect(template.text).toContain("{{propertyName}}");
    expect(template.text).toContain("after reconciliation");
    expect(validateEmailTemplate(template.eventType, template.subject, template.text)).toEqual([]);
  });

  it("renders a cancellation from booking identity and dates only", () => {
    const template = defaultEmailTemplates["booking.cancelled"];
    expect(
      renderEmailTemplate(template, {
        bookingReference: "MUS-DEMO1234",
        arrival: "2030-04-12",
        departure: "2030-04-15",
      }),
    ).toMatchObject({
      subject: "Reservation MUS-DEMO1234 was cancelled",
      text: "Reservation MUS-DEMO1234 for 2030-04-12 to 2030-04-15 was cancelled.",
    });
    expect(
      validateEmailTemplate("booking.cancelled", "{{amount}}", "{{bookingReference}}"),
    ).toContain("Variable {{amount}} is not available here.");
  });

  it("renders lifecycle notices without accepting unlisted variables", () => {
    const template = defaultEmailTemplates["booking.check_in_reminder"];
    expect(
      renderEmailTemplate(template, {
        bookingReference: "MUS-DEMO1234",
        propertyName: "Sample Stay",
        arrival: "2030-04-12",
        checkInTime: "15:00",
      }),
    ).toMatchObject({
      subject: "Your stay at Sample Stay starts 2030-04-12",
      text: "Your reservation MUS-DEMO1234 starts 2030-04-12. Check-in time is 15:00. Sign in to your account for current stay details.",
    });
    expect(
      validateEmailTemplate("booking.check_in_reminder", "Refund {{amount}}", "{{arrival}}"),
    ).toContain("Variable {{amount}} is not available here.");
  });

  it("fails closed for missing or header-breaking render values", () => {
    const template = defaultEmailTemplates["payment.confirmed"];
    expect(() => renderEmailTemplate(template, { bookingReference: "MUS-12345678" })).toThrow(
      "EMAIL_TEMPLATE_VALUE_MISSING",
    );
    expect(() =>
      renderEmailTemplate(template, {
        bookingReference: "MUS-12345678\r\nBcc: x@example.test",
        amount: "$10.00",
      }),
    ).toThrow("EMAIL_TEMPLATE_VALUE_MISSING");
  });
});
