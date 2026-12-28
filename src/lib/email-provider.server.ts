import nodemailer from "nodemailer";
import { emailDeliveryReadiness } from "./email-delivery-readiness.server";

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  fromName?: string;
  replyTo?: string;
};

export type EmailProviderConfig =
  | {
      provider: "smtp";
      from: string;
      host: string;
      port: number;
      username: string;
      password: string;
      tlsMode: "implicit" | "starttls";
    }
  | { provider: "resend" | "postmark"; from: string; apiKey: string };

export type EmailDeliveryGate = {
  /** Set only after the durable outbox, authorization and provider acceptance gates pass. */
  pipelineAccepted: boolean;
  /** A separately controlled runtime switch; false in all current app routes. */
  enabled: boolean;
};

export type EmailDeliveryResult = {
  provider: EmailProviderConfig["provider"];
  providerMessageId: string | null;
};

export class EmailDeliveryError extends Error {
  constructor(
    readonly code:
      | "delivery_disabled"
      | "invalid_message"
      | "provider_rejected"
      | "provider_unavailable"
      | "provider_not_configured",
    readonly status?: number,
  ) {
    super(code);
    this.name = "EmailDeliveryError";
  }
}

type Environment = Record<string, string | undefined>;
export type EmailSenderIdentity = {
  email: string;
  name?: string;
  replyToEmail?: string | null;
};
type SmtpMessage = EmailMessage & { from: string };
type SmtpClient = {
  sendMail(message: SmtpMessage): Promise<{ messageId?: string }>;
};
type SmtpOptions = {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  auth: { user: string; pass: string };
  tls: { rejectUnauthorized: true; minVersion: "TLSv1.2" };
  connectionTimeout: number;
  greetingTimeout: number;
  socketTimeout: number;
  disableFileAccess: true;
  disableUrlAccess: true;
};
type DeliveryDependencies = {
  fetchImpl?: typeof fetch;
  createSmtpClient?: (options: SmtpOptions) => SmtpClient;
};

const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const maxBodyBytes = 1_000_000;

function validAddress(value: string) {
  return value.length <= 254 && !/[\r\n\0]/.test(value) && emailPattern.test(value.trim());
}

function validMessage(message: EmailMessage) {
  return (
    validAddress(message.to) &&
    (message.replyTo === undefined || validAddress(message.replyTo)) &&
    (message.fromName === undefined ||
      (message.fromName.length > 0 &&
        message.fromName.length <= 120 &&
        !/[\r\n\0]/.test(message.fromName))) &&
    message.subject.length > 0 &&
    message.subject.length <= 998 &&
    !/[\r\n\0]/.test(message.subject) &&
    typeof message.text === "string" &&
    (message.html === undefined || typeof message.html === "string") &&
    Buffer.byteLength(message.text, "utf8") <= maxBodyBytes &&
    Buffer.byteLength(message.html ?? "", "utf8") <= maxBodyBytes &&
    (message.text.length > 0 || Boolean(message.html))
  );
}

function formatFrom(name: string | undefined, email: string) {
  if (!name) return email;
  const quoted = name.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  return `"${quoted}" <${email}>`;
}

function createSmtpClient(options: SmtpOptions): SmtpClient {
  return nodemailer.createTransport(options);
}

function providerMessageId(body: unknown) {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const value = record["id"] ?? record["MessageID"];
  return typeof value === "string" && value.length <= 200 ? value : null;
}

function providerRequest(
  config: Extract<EmailProviderConfig, { apiKey: string }>,
  message: EmailMessage,
) {
  if (config.provider === "resend") {
    return {
      url: "https://api.resend.com/emails",
      headers: { Authorization: `Bearer ${config.apiKey}` },
      body: {
        from: formatFrom(message.fromName, config.from),
        to: [message.to],
        subject: message.subject,
        text: message.text || undefined,
        html: message.html,
        reply_to: message.replyTo,
      },
    };
  }

  return {
    url: "https://api.postmarkapp.com/email",
    headers: { "X-Postmark-Server-Token": config.apiKey },
    body: {
      From: formatFrom(message.fromName, config.from),
      To: message.to,
      Subject: message.subject,
      TextBody: message.text || undefined,
      HtmlBody: message.html,
      ReplyTo: message.replyTo,
      MessageStream: "outbound",
    },
  };
}

/** Build credentials only in server code. Secret values are never returned to a UI. */
export function emailProviderConfigFromEnvironment(
  env: Environment = process.env,
  sender?: EmailSenderIdentity,
): EmailProviderConfig {
  const readiness = emailDeliveryReadiness(env);
  const from = sender?.email.trim() || env["EMAIL_FROM"]?.trim();
  const provider = readiness.selectedProvider;

  if (!from || !provider || provider === "invalid") {
    throw new EmailDeliveryError("provider_not_configured");
  }

  if (provider === "smtp" && readiness.smtp.configured) {
    const port = Number(env["SMTP_PORT"]);
    return {
      provider,
      from,
      host: env["SMTP_HOST"]!.trim(),
      port,
      username: env["SMTP_USERNAME"]!,
      password: env["SMTP_PASSWORD"]!,
      tlsMode: env["SMTP_TLS_MODE"] as "implicit" | "starttls",
    };
  }

  if (
    (provider === "resend" || provider === "postmark") &&
    readiness.api.configured &&
    readiness.api.provider === provider
  ) {
    return { provider, from, apiKey: env["EMAIL_API_KEY"]! };
  }

  throw new EmailDeliveryError("provider_not_configured");
}

/**
 * Server-only adapter boundary. Sending fails closed unless both the outbox
 * pipeline and the independent runtime enable switch have passed acceptance.
 */
export async function deliverTransactionalEmail(
  config: EmailProviderConfig,
  message: EmailMessage,
  gate: EmailDeliveryGate,
  dependencies: DeliveryDependencies = {},
): Promise<EmailDeliveryResult> {
  if (!gate.pipelineAccepted || !gate.enabled) {
    throw new EmailDeliveryError("delivery_disabled");
  }
  if (!validAddress(config.from) || !validMessage(message)) {
    throw new EmailDeliveryError("invalid_message");
  }

  if (config.provider === "smtp") {
    if (
      !config.host.trim() ||
      !Number.isInteger(config.port) ||
      config.port < 1 ||
      config.port > 65535 ||
      !config.username.trim() ||
      !config.password
    ) {
      throw new EmailDeliveryError("provider_not_configured");
    }

    const client = (dependencies.createSmtpClient ?? createSmtpClient)({
      host: config.host,
      port: config.port,
      secure: config.tlsMode === "implicit",
      requireTLS: config.tlsMode === "starttls",
      auth: { user: config.username, pass: config.password },
      tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });

    try {
      const { fromName, ...transportMessage } = message;
      const result = await client.sendMail({
        from: formatFrom(fromName, config.from),
        ...transportMessage,
      });
      return { provider: config.provider, providerMessageId: result.messageId ?? null };
    } catch {
      throw new EmailDeliveryError("provider_unavailable");
    }
  }

  const request = providerRequest(config, message);
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(request.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...request.headers },
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    if (!response.ok) throw new EmailDeliveryError("provider_rejected", response.status);

    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      // Some successful providers return an empty body; message ID is optional.
    }
    return { provider: config.provider, providerMessageId: providerMessageId(body) };
  } catch (error) {
    if (error instanceof EmailDeliveryError) throw error;
    throw new EmailDeliveryError("provider_unavailable");
  }
}
