import { describe, expect, it } from "vitest";
import { emailDeliveryReadiness } from "@/lib/email-delivery-readiness.server";

describe("email delivery configuration readiness", () => {
  it("fails closed when no provider secrets are configured", () => {
    expect(emailDeliveryReadiness({})).toEqual({
      smtp: { configured: false, tlsMode: null },
      api: { provider: null, configured: false },
      selectedProvider: null,
      deliveryActive: false,
    });
  });

  it("recognizes complete TLS SMTP configuration without returning credentials", () => {
    const result = emailDeliveryReadiness({
      EMAIL_DELIVERY_PROVIDER: "smtp",
      SMTP_HOST: "mail.example.test",
      SMTP_PORT: "587",
      SMTP_USERNAME: "mailer",
      SMTP_PASSWORD: "synthetic-secret",
      SMTP_TLS_MODE: "starttls",
      EMAIL_FROM: "stay@example.test",
    });

    expect(result.smtp).toEqual({ configured: true, tlsMode: "starttls" });
    expect(result.selectedProvider).toBe("smtp");
    expect(result.deliveryActive).toBe(false);
    expect(JSON.stringify(result)).not.toContain("synthetic-secret");
  });

  it("recognizes a supported API provider without exposing its credential", () => {
    const result = emailDeliveryReadiness({
      EMAIL_DELIVERY_PROVIDER: "resend",
      EMAIL_API_PROVIDER: "resend",
      EMAIL_API_KEY: "synthetic-secret",
      EMAIL_FROM: "stay@example.test",
    });

    expect(result.api).toEqual({ provider: "resend", configured: true });
    expect(result.selectedProvider).toBe("resend");
    expect(JSON.stringify(result)).not.toContain("synthetic-secret");
  });

  it("rejects incomplete, invalid TLS, and unsupported provider configuration", () => {
    expect(
      emailDeliveryReadiness({
        SMTP_HOST: "mail.example.test",
        SMTP_PORT: "25",
        SMTP_USERNAME: "mailer",
        SMTP_PASSWORD: "secret",
        SMTP_TLS_MODE: "none",
        EMAIL_FROM: "stay@example.test",
      }).smtp.configured,
    ).toBe(false);
    expect(
      emailDeliveryReadiness({ EMAIL_DELIVERY_PROVIDER: "unknown-provider" }).selectedProvider,
    ).toBe("invalid");
    expect(
      emailDeliveryReadiness({
        EMAIL_API_PROVIDER: "unsupported",
        EMAIL_API_KEY: "secret",
        EMAIL_FROM: "stay@example.test",
      }).api.configured,
    ).toBe(false);
  });
});
