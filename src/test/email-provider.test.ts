import { describe, expect, it, vi } from "vitest";
import {
  deliverTransactionalEmail,
  emailProviderConfigFromEnvironment,
  EmailDeliveryError,
} from "@/lib/email-provider.server";
import { emailDeliveryReadiness } from "@/lib/email-delivery-readiness.server";

const message = {
  to: "guest@example.test",
  subject: "Booking update",
  text: "Your booking has an update.",
};
const enabledGate = { pipelineAccepted: true, enabled: true };

describe("server email provider adapters", () => {
  it("fails closed before invoking an SMTP provider", async () => {
    const createSmtpClient = vi.fn();
    const config = {
      provider: "smtp" as const,
      from: "stay@example.test",
      host: "smtp.example.test",
      port: 587,
      username: "synthetic-user",
      password: "synthetic-password",
      tlsMode: "starttls" as const,
    };

    await expect(
      deliverTransactionalEmail(
        config,
        message,
        { pipelineAccepted: false, enabled: true },
        {
          createSmtpClient,
        },
      ),
    ).rejects.toMatchObject({ code: "delivery_disabled" });
    expect(createSmtpClient).not.toHaveBeenCalled();
  });

  it("requires verified TLS for SMTP and never includes credentials in the result", async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: "synthetic-message-id" });
    const createSmtpClient = vi.fn(() => ({ sendMail }));
    const config = {
      provider: "smtp" as const,
      from: "stay@example.test",
      host: "smtp.example.test",
      port: 587,
      username: "synthetic-user",
      password: "synthetic-password",
      tlsMode: "starttls" as const,
    };

    const result = await deliverTransactionalEmail(config, message, enabledGate, {
      createSmtpClient,
    });

    expect(result).toEqual({ provider: "smtp", providerMessageId: "synthetic-message-id" });
    expect(createSmtpClient).toHaveBeenCalledWith(
      expect.objectContaining({
        requireTLS: true,
        secure: false,
        tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
        disableFileAccess: true,
        disableUrlAccess: true,
      }),
    );
    expect(JSON.stringify(result)).not.toContain("synthetic-password");
  });

  it("formats sender names and reply-to addresses through the synthetic SMTP adapter", async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: "synthetic-message-id" });
    const createSmtpClient = vi.fn(() => ({ sendMail }));
    await deliverTransactionalEmail(
      {
        provider: "smtp",
        from: "stay@example.test",
        host: "smtp.example.test",
        port: 587,
        username: "synthetic-user",
        password: "synthetic-password",
        tlsMode: "starttls",
      },
      { ...message, fromName: 'Stay "Direct"', replyTo: "help@example.test" },
      enabledGate,
      { createSmtpClient },
    );
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: '"Stay \\"Direct\\"" <stay@example.test>',
        replyTo: "help@example.test",
      }),
    );
  });

  it.each([
    ["resend", "https://api.resend.com/emails"],
    ["postmark", "https://api.postmarkapp.com/email"],
  ] as const)("sends a bounded API request through %s", async (provider, url) => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify(
          provider === "resend" ? { id: "synthetic-id" } : { MessageID: "synthetic-id" },
        ),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    const config = {
      provider,
      from: "stay@example.test",
      apiKey: "synthetic-api-key",
    } as const;

    const result = await deliverTransactionalEmail(config, message, enabledGate, { fetchImpl });

    expect(fetchImpl).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ method: "POST", redirect: "error" }),
    );
    expect(result).toEqual({ provider, providerMessageId: "synthetic-id" });
    expect(JSON.stringify(result)).not.toContain("synthetic-api-key");
  });

  it("passes sender identity to API providers without adding secret data to the message", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: "synthetic-id" }), { status: 200 }));
    await deliverTransactionalEmail(
      { provider: "resend", from: "stay@example.test", apiKey: "synthetic-api-key" },
      { ...message, fromName: "My Urban Staycation", replyTo: "help@example.test" },
      enabledGate,
      { fetchImpl },
    );
    const body = JSON.parse(fetchImpl.mock.calls[0]?.[1]?.body as string) as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      from: '"My Urban Staycation" <stay@example.test>',
      reply_to: "help@example.test",
    });
    expect(JSON.stringify(body)).not.toContain("synthetic-api-key");
  });

  it("does not leak provider response text when the API rejects a request", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response("private provider response", { status: 401 }));

    await expect(
      deliverTransactionalEmail(
        { provider: "resend", from: "stay@example.test", apiKey: "synthetic-api-key" },
        message,
        enabledGate,
        { fetchImpl },
      ),
    ).rejects.toMatchObject({ code: "provider_rejected", status: 401 });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("rejects header injection and invalid addresses before network access", async () => {
    const fetchImpl = vi.fn();

    await expect(
      deliverTransactionalEmail(
        { provider: "postmark", from: "stay@example.test", apiKey: "synthetic-api-key" },
        { ...message, subject: "hello\r\nBcc: intruder@example.test" },
        enabledGate,
        { fetchImpl },
      ),
    ).rejects.toMatchObject({ code: "invalid_message" });
    await expect(
      deliverTransactionalEmail(
        { provider: "resend", from: "stay@example.test", apiKey: "synthetic-api-key" },
        { ...message, to: "not an address" },
        enabledGate,
        { fetchImpl },
      ),
    ).rejects.toMatchObject({ code: "invalid_message" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("creates configuration from server environment without exposing values to readiness output", () => {
    const env = {
      EMAIL_DELIVERY_PROVIDER: "postmark",
      EMAIL_API_PROVIDER: "postmark",
      EMAIL_API_KEY: "synthetic-api-key",
      EMAIL_FROM: "stay@example.test",
    };
    const config = emailProviderConfigFromEnvironment(env);
    const readiness = emailDeliveryReadiness(env);

    expect(config).toMatchObject({ provider: "postmark", from: "stay@example.test" });
    expect(JSON.stringify(readiness)).not.toContain("synthetic-api-key");
  });

  it("uses a stable error code for provider network failure", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("secret-bearing mock error"));

    try {
      await deliverTransactionalEmail(
        { provider: "resend", from: "stay@example.test", apiKey: "synthetic-api-key" },
        message,
        enabledGate,
        { fetchImpl },
      );
      throw new Error("expected adapter to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(EmailDeliveryError);
      expect((error as Error).message).toBe("provider_unavailable");
      expect((error as Error).message).not.toContain("secret-bearing");
    }
  });
});
