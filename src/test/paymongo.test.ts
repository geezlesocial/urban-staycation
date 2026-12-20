import { describe, expect, it } from "vitest";
import { signPaymongoPayload, verifyPaymongoSignature } from "@/lib/payments/paymongo.server";

describe("PayMongo webhook signature", () => {
  const secret = "whsk_test_secret";
  const body = '{"data":{"id":"evt_1"}}';
  const now = 1_800_000_000_000;
  const t = String(now / 1000);
  it("accepts a correctly signed, fresh payload", async () => {
    const sig = await signPaymongoPayload(secret, `${t}.${body}`);
    expect(await verifyPaymongoSignature(`t=${t},te=${sig},li=`, body, secret, now)).toBe(true);
  });
  it("rejects a tampered body, a wrong secret, a replayed timestamp and a missing header", async () => {
    const sig = await signPaymongoPayload(secret, `${t}.${body}`);
    expect(await verifyPaymongoSignature(`t=${t},te=${sig},li=`, body + " ", secret, now)).toBe(
      false,
    );
    expect(await verifyPaymongoSignature(`t=${t},te=${sig},li=`, body, "other", now)).toBe(false);
    expect(await verifyPaymongoSignature(`t=${t},te=${sig},li=`, body, secret, now + 301_000)).toBe(
      false,
    );
    expect(await verifyPaymongoSignature(null, body, secret, now)).toBe(false);
  });
});
