import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  parseResendEmailProviderEvent,
  verifyResendEmailWebhookSignature,
} from "@/lib/email-provider-webhook.server";

const nowMs = Date.parse("2026-12-28T12:00:00.000Z");
const timestamp = String(Math.floor(nowMs / 1000));
const messageId = "msg.synthetic-123";
const rawBody = new TextEncoder().encode(
  JSON.stringify({
    type: "email.delivered",
    created_at: "2026-12-28T11:59:30.000Z",
    data: {
      email_id: "synthetic-provider-email-1",
      to: ["private@example.test"],
      subject: "Synthetic body must not be persisted",
    },
  }),
);
const currentSecret = `whsec_${Buffer.from("0123456789abcdef0123456789abcdef").toString("base64")}`;
const previousSecret = `whsec_${Buffer.from("fedcba9876543210fedcba9876543210").toString("base64")}`;

function signature(secret: string, body = rawBody, id = messageId, time = timestamp) {
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  return createHmac("sha256", key)
    .update(Buffer.concat([Buffer.from(`${id}.${time}.`), Buffer.from(body)]))
    .digest("base64");
}

describe("Resend provider webhook verification", () => {
  it("accepts a fresh exact-body signature and a rotated previous signing key", () => {
    const current = signature(currentSecret);
    const previous = signature(previousSecret);
    expect(
      verifyResendEmailWebhookSignature({
        rawBody,
        messageId,
        timestamp,
        signatures: `v1,${current} v1,${previous}`,
        secrets: [currentSecret, previousSecret],
        nowMs,
      }),
    ).toBe(true);
  });

  it("rejects tampered bodies, invalid ids, stale timestamps and future timestamps", () => {
    const valid = signature(currentSecret);
    const tampered = new TextEncoder().encode(`${new TextDecoder().decode(rawBody)} `);
    const base = {
      rawBody,
      messageId,
      timestamp,
      signatures: `v1,${valid}`,
      secrets: [currentSecret],
      nowMs,
    };
    expect(verifyResendEmailWebhookSignature({ ...base, rawBody: tampered })).toBe(false);
    expect(verifyResendEmailWebhookSignature({ ...base, messageId: "bad id" })).toBe(false);
    expect(
      verifyResendEmailWebhookSignature({ ...base, timestamp: String(Number(timestamp) - 301) }),
    ).toBe(false);
    expect(
      verifyResendEmailWebhookSignature({ ...base, timestamp: String(Number(timestamp) + 301) }),
    ).toBe(false);
  });

  it("rejects malformed signature versions and secrets", () => {
    expect(
      verifyResendEmailWebhookSignature({
        rawBody,
        messageId,
        timestamp,
        signatures: `v2,${signature(currentSecret)}`,
        secrets: ["not-a-signing-secret"],
        nowMs,
      }),
    ).toBe(false);
  });

  it("normalizes delivery facts without returning recipient or subject fields", () => {
    const parsed = parseResendEmailProviderEvent(rawBody);
    expect(parsed).toMatchObject({
      eventType: "email.delivered",
      deliveryState: "delivered",
      providerMessageId: "synthetic-provider-email-1",
      occurredAt: "2026-12-28T11:59:30.000Z",
    });
    expect(parsed).not.toHaveProperty("recipient");
    expect(parsed).not.toHaveProperty("subject");
    expect(parsed?.payloadSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(parseResendEmailProviderEvent(new TextEncoder().encode("not json"))).toBeNull();
  });
});
