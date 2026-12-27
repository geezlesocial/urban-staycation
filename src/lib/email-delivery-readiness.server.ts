export type EmailDeliveryReadiness = {
  smtp: {
    configured: boolean;
    tlsMode: "implicit" | "starttls" | null;
  };
  api: {
    provider: "resend" | "postmark" | null;
    configured: boolean;
  };
  selectedProvider: "smtp" | "resend" | "postmark" | "invalid" | null;
  deliveryActive: false;
};

type Environment = Record<string, string | undefined>;

function present(value: string | undefined) {
  return typeof value === "string" && value.trim().length > 0;
}

function validPort(value: string | undefined) {
  if (!value || !/^\d{1,5}$/.test(value.trim())) return false;
  const port = Number(value);
  return port >= 1 && port <= 65535;
}

function validEmail(value: string | undefined) {
  if (!value || value.length > 254 || /[\r\n\0]/.test(value)) return false;
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value.trim());
}

export function emailDeliveryReadiness(env: Environment = process.env): EmailDeliveryReadiness {
  const tlsMode = env["SMTP_TLS_MODE"];
  const normalizedTlsMode = tlsMode === "implicit" || tlsMode === "starttls" ? tlsMode : null;
  const smtpConfigured =
    present(env["SMTP_HOST"]) &&
    validPort(env["SMTP_PORT"]) &&
    present(env["SMTP_USERNAME"]) &&
    present(env["SMTP_PASSWORD"]) &&
    normalizedTlsMode !== null &&
    validEmail(env["EMAIL_FROM"]);

  const rawApiProvider = env["EMAIL_API_PROVIDER"]?.trim().toLowerCase();
  const apiProvider =
    rawApiProvider === "resend" || rawApiProvider === "postmark" ? rawApiProvider : null;
  const apiConfigured =
    apiProvider !== null && present(env["EMAIL_API_KEY"]) && validEmail(env["EMAIL_FROM"]);
  const configuredProvider = env["EMAIL_DELIVERY_PROVIDER"]?.trim().toLowerCase();
  const selectedProvider =
    configuredProvider === "smtp"
      ? "smtp"
      : configuredProvider === "resend" || configuredProvider === "postmark"
        ? configuredProvider
        : present(configuredProvider)
          ? "invalid"
          : null;

  return {
    smtp: { configured: smtpConfigured, tlsMode: smtpConfigured ? normalizedTlsMode : null },
    api: { provider: apiProvider, configured: apiConfigured },
    selectedProvider,
    // A provider secret alone must never imply that a delivery/outbox pipeline is active.
    deliveryActive: false,
  };
}
