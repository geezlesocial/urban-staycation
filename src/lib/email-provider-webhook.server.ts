import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const signatureToleranceMs = 5 * 60 * 1000;
const emailEventTypes = [
  "email.sent",
  "email.delivered",
  "email.delivery_delayed",
  "email.bounced",
  "email.complained",
  "email.failed",
  "email.suppressed",
] as const;

const eventStates = {
  "email.sent": "accepted",
  "email.delivered": "delivered",
  "email.delivery_delayed": "delayed",
  "email.bounced": "bounced",
  "email.complained": "complained",
  "email.failed": "failed",
  "email.suppressed": "suppressed",
} as const;

export type ResendEmailEventType = keyof typeof eventStates;

function decodedSecret(secret: string): Buffer | null {
  if (!secret.startsWith("whsec_")) return null;
  const encoded = secret.slice("whsec_".length);
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64").replace(/=+$/, "") !== encoded.replace(/=+$/, ""))
    return null;
  return key;
}

/** Verify Svix-compatible Resend signatures over the exact raw request bytes. */
export function verifyResendEmailWebhookSignature(input: {
  rawBody: Uint8Array;
  messageId: string | null;
  timestamp: string | null;
  signatures: string | null;
  secrets: Array<string | undefined>;
  nowMs?: number;
}) {
  if (
    !input.messageId ||
    input.messageId.length > 200 ||
    !/^[A-Za-z0-9._-]+$/.test(input.messageId) ||
    !input.timestamp ||
    !/^\d{1,12}$/.test(input.timestamp) ||
    !input.signatures ||
    input.signatures.length > 2000
  )
    return false;
  const timestampSeconds = Number(input.timestamp);
  if (!Number.isSafeInteger(timestampSeconds) || timestampSeconds <= 0) return false;
  const nowMs = input.nowMs ?? Date.now();
  if (Math.abs(nowMs - timestampSeconds * 1000) > signatureToleranceMs) return false;

  const supplied = input.signatures
    .split(/\s+/)
    .map((candidate) => /^v1,([A-Za-z0-9+/]+={0,2})$/.exec(candidate)?.[1])
    .filter((value): value is string => Boolean(value))
    .map((value) => Buffer.from(value, "base64"))
    .filter((value) => value.length === 32);
  if (supplied.length === 0) return false;

  const signedContent = Buffer.concat([
    Buffer.from(`${input.messageId}.${input.timestamp}.`, "utf8"),
    Buffer.from(input.rawBody),
  ]);
  const keys = [...new Set(input.secrets.filter((secret): secret is string => Boolean(secret)))];
  for (const secret of keys) {
    const key = decodedSecret(secret);
    if (!key) continue;
    const expected = createHmac("sha256", key).update(signedContent).digest();
    for (const candidate of supplied) {
      if (timingSafeEqual(expected, candidate)) return true;
    }
  }
  return false;
}

const providerEventSchema = z.object({
  type: z.enum(emailEventTypes),
  created_at: z.iso.datetime({ offset: true }),
  data: z.object({ email_id: z.string().trim().min(1).max(200) }).passthrough(),
});

const postmarkEventSchema = z
  .object({
    RecordType: z.enum(["Delivery", "Bounce", "SpamComplaint"]),
    MessageID: z.string().trim().min(1).max(200),
    Recipient: z.string().trim().min(1).max(320),
    DeliveredAt: z.iso.datetime({ offset: true }).optional(),
    BouncedAt: z.iso.datetime({ offset: true }).optional(),
  })
  .passthrough();

function constantTimeTextEqual(left: string, right: string) {
  const leftDigest = createHash("sha256").update(left, "utf8").digest();
  const rightDigest = createHash("sha256").update(right, "utf8").digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

/** Postmark does not sign webhooks. Verify its configured HTTPS Basic Auth pair. */
export function verifyPostmarkWebhookBasicAuth(input: {
  authorizationHeader: string | null;
  credentialPairs: Array<{ username?: string; password?: string }>;
}) {
  const header = input.authorizationHeader;
  if (!header || header.length > 2048) return false;
  const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(header);
  if (!match) return false;
  const encoded = match[1];
  if (!encoded) return false;
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.toString("base64") !== encoded) return false;
  let decoded: string;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  const separator = decoded.indexOf(":");
  if (separator < 1) return false;
  const username = decoded.slice(0, separator);
  const password = decoded.slice(separator + 1);
  if (username.length > 256 || password.length > 512) return false;
  const supplied = `${username}:${password}`;
  let accepted = false;
  for (const pair of input.credentialPairs) {
    if (
      !pair.username ||
      !pair.password ||
      pair.username.length > 256 ||
      pair.password.length > 512
    )
      continue;
    accepted = constantTimeTextEqual(supplied, `${pair.username}:${pair.password}`) || accepted;
  }
  return accepted;
}

/** Normalize only delivery, bounce and complaint facts; recipient data is never returned. */
export function parsePostmarkEmailProviderEvent(rawBody: Uint8Array, traceId: string | null) {
  let untrusted: unknown;
  try {
    untrusted = JSON.parse(Buffer.from(rawBody).toString("utf8")) as unknown;
  } catch {
    return null;
  }
  const parsed = postmarkEventSchema.safeParse(untrusted);
  if (!parsed.success) return null;
  const record = parsed.data;
  const eventType =
    record.RecordType === "Delivery"
      ? "email.delivered"
      : record.RecordType === "Bounce"
        ? "email.bounced"
        : "email.complained";
  const occurredAt = record.RecordType === "Delivery" ? record.DeliveredAt : record.BouncedAt;
  if (!occurredAt) return null;
  const stableTrace = traceId && /^[A-Za-z0-9._:-]{1,200}$/.test(traceId) ? traceId : null;
  const eventMaterial = stableTrace
    ? `trace\u0000${stableTrace}`
    : [record.RecordType, record.MessageID, record.Recipient.toLowerCase(), occurredAt].join(
        "\u0000",
      );
  return {
    eventType,
    deliveryState:
      eventType === "email.delivered"
        ? "delivered"
        : eventType === "email.bounced"
          ? "bounced"
          : "complained",
    providerMessageId: record.MessageID,
    occurredAt,
    providerEventKey: `postmark:${createHash("sha256").update(eventMaterial).digest("hex")}`,
    payloadSha256: createHash("sha256").update(rawBody).digest("hex"),
  } as const;
}

export function parseResendEmailProviderEvent(rawBody: Uint8Array) {
  let untrusted: unknown;
  try {
    untrusted = JSON.parse(Buffer.from(rawBody).toString("utf8")) as unknown;
  } catch {
    return null;
  }
  const parsed = providerEventSchema.safeParse(untrusted);
  if (!parsed.success) return null;
  return {
    eventType: parsed.data.type,
    deliveryState: eventStates[parsed.data.type],
    providerMessageId: parsed.data.data.email_id,
    occurredAt: parsed.data.created_at,
    payloadSha256: createHash("sha256").update(rawBody).digest("hex"),
  } as const;
}
