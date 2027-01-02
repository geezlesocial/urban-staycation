import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkoutSettings,
  comparePayment,
  createPaymongoCheckout,
  paidEvent,
  signPaymongoPayload,
  verifyCheckout,
  verifyPaymongoSignature,
} from "@/lib/payments/paymongo.server";

describe("PayMongo webhook signature", () => {
  const secret = "whsk_test_secret";
  const body = '{"data":{"id":"evt_1"}}';
  const now = 1_800_000_000_000;
  const t = String(now / 1000);
  it("accepts a correctly signed, fresh payload", async () => {
    const sig = await signPaymongoPayload(secret, `${t}.${body}`);
    expect(await verifyPaymongoSignature(`t=${t},te=${sig},li=`, body, secret, now)).toBe(true);
    expect(await verifyPaymongoSignature(`t=${t},te=,li=${sig}`, body, secret, now)).toBe(false);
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
    expect(await verifyPaymongoSignature(`t=${t},te=${sig},te=${sig}`, body, secret, now)).toBe(
      false,
    );
    expect(await verifyPaymongoSignature(`t=${t},te=${sig},li=live,li=`, body, secret, now)).toBe(
      false,
    );
    expect(await verifyPaymongoSignature(null, body, secret, now)).toBe(false);
  });
});

describe("Sandbox checkout", () => {
  const settings = {
    PAYMONGO_SECRET_KEY: "sk_test_fixture",
    PAYMONGO_WEBHOOK_SECRET: "fixture",
    PAYMONGO_ORGANIZATION_ID: "org_test_fixture",
    PAYMONGO_SANDBOX_ENABLED: "true",
    PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY: "true",
    PAYMONGO_RETURN_ORIGIN: "http://localhost:8080",
    PAYMONGO_METHODS: "card,gcash,paymaya",
  };
  const session = {
    id: "cs_example",
    attributes: {
      livemode: false,
      reference_number: "MUS-12345678",
      payments: [
        {
          id: "pay_example",
          attributes: { status: "paid", amount: 12000, currency: "PHP", livemode: false },
        },
      ],
    },
  };
  const event = {
    data: {
      id: "event",
      attributes: {
        livemode: false,
        type: "checkout_session.payment.paid",
        organization_id: "org_test_fixture",
        data: session,
      },
    },
  };
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it("requires opt-in, test credentials, safe return origin and known methods", () => {
    expect(checkoutSettings(settings)?.methods).toEqual(["card", "gcash", "paymaya"]);
    for (const override of [
      { PAYMONGO_SECRET_KEY: "sk_live_fixture" },
      { PAYMONGO_SANDBOX_ENABLED: "false" },
      { PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY: "false" },
      { PAYMONGO_WEBHOOK_SECRET: "" },
      { PAYMONGO_ORGANIZATION_ID: "" },
      { PAYMONGO_METHODS: "wire" },
      { PAYMONGO_METHODS: undefined },
      { PAYMONGO_METHODS: "" },
      { PAYMONGO_RETURN_ORIGIN: "http://example.org" },
    ])
      expect(checkoutSettings({ ...settings, ...override })).toBeNull();
  });
  it("rejects live, ambiguous, unpaid or zero-amount payloads", () => {
    expect(paidEvent.safeParse(event).success).toBe(true);
    for (const change of [
      { livemode: true },
      { payments: [] },
      { payments: session.attributes.payments.concat(session.attributes.payments) },
      {
        payments: [
          {
            id: "p",
            attributes: { status: "pending", amount: 100, currency: "PHP", livemode: false },
          },
        ],
      },
      {
        payments: [
          { id: "p", attributes: { status: "paid", amount: 0, currency: "PHP", livemode: false } },
        ],
      },
    ]) {
      const copy = structuredClone(event);
      Object.assign(copy.data.attributes.data.attributes, change);
      expect(paidEvent.safeParse(copy).success).toBe(false);
    }
    const retried = structuredClone(event);
    retried.data.attributes.data.attributes.payments.unshift({
      id: "pay_failed_attempt",
      attributes: { status: "failed", amount: 12000, currency: "PHP", livemode: false },
    });
    expect(paidEvent.safeParse(retried).success).toBe(true);
    retried.data.attributes.data.attributes.payments.push({
      id: "pay_second_paid_attempt",
      attributes: { status: "paid", amount: 12000, currency: "PHP", livemode: false },
    });
    expect(paidEvent.safeParse(retried).success).toBe(false);
  });
  it("reconciles against the server ledger without changing payments", async () => {
    for (const [key, value] of Object.entries(settings)) vi.stubEnv(key, value);
    const retried = structuredClone(session);
    retried.attributes.payments.unshift({
      id: "pay_failed_attempt",
      attributes: { status: "failed", amount: 12000, currency: "PHP", livemode: false },
    });
    const request = vi.fn(async () => Response.json({ data: retried }));
    vi.stubGlobal("fetch", request);
    const local = {
      id: session.id,
      reference: session.attributes.reference_number,
      amount: 12000,
      currency: "PHP",
      status: "paid",
    };
    expect(await comparePayment(local)).toContain("match the sandbox");
    expect(await comparePayment({ ...local, status: "pending" })).toContain("not paid");
    expect(await comparePayment({ ...local, amount: 1 })).toContain("differ");
    await expect(comparePayment({ ...local, id: "../other" })).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(3);
  });
  it("compares provider data and refuses foreign checkout URLs", async () => {
    for (const [key, value] of Object.entries(settings)) vi.stubEnv(key, value);
    const request = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          data: {
            ...session,
            attributes: {
              ...session.attributes,
              payments: [
                {
                  id: "pay_failed_attempt",
                  attributes: { status: "failed", amount: 12000, currency: "PHP", livemode: false },
                },
                ...session.attributes.payments,
              ],
            },
          },
        }),
      )
      .mockResolvedValueOnce(Response.json({ data: { ...session, id: "cs_other" } }))
      .mockResolvedValueOnce(
        Response.json({
          data: {
            id: "cs_example",
            attributes: { livemode: false, checkout_url: "https://paymongo.com.example.org" },
          },
        }),
      );
    vi.stubGlobal("fetch", request);
    const payment = paidEvent.parse({
      data: {
        ...event.data,
        attributes: {
          ...event.data.attributes,
          data: {
            ...session,
            attributes: {
              ...session.attributes,
              payments: [
                {
                  id: "pay_failed_attempt",
                  attributes: { status: "failed", amount: 12000, currency: "PHP", livemode: false },
                },
                ...session.attributes.payments,
              ],
            },
          },
        },
      },
    }).data.attributes.data;
    expect(await verifyCheckout(payment)).toBe(true);
    expect(await verifyCheckout(payment)).toBe(false);
    await expect(
      createPaymongoCheckout({
        amountMinor: 12000,
        currency: "PHP",
        description: "Stay",
        reference: "MUS-12345678",
      }),
    ).rejects.toThrow("PAYMENT_PROVIDER_ERROR");
    expect(JSON.parse(request.mock.calls[2]?.[1].body).data.attributes.success_url).toBe(
      "http://localhost:8080/booking/MUS-12345678",
    );
  });
  it("requires the provider session payment currency and paid status to match", async () => {
    for (const [key, value] of Object.entries(settings)) vi.stubEnv(key, value);
    const [providerPayment] = session.attributes.payments;
    if (!providerPayment) throw new Error("The provider fixture must include a payment.");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            data: {
              ...session,
              attributes: {
                ...session.attributes,
                payments: [
                  {
                    ...providerPayment,
                    attributes: { ...providerPayment.attributes, currency: "USD" },
                  },
                ],
              },
            },
          }),
        )
        .mockResolvedValueOnce(
          Response.json({
            data: {
              ...session,
              attributes: {
                ...session.attributes,
                payments: [
                  {
                    ...providerPayment,
                    attributes: { ...providerPayment.attributes, status: "pending" },
                  },
                ],
              },
            },
          }),
        ),
    );
    expect(await verifyCheckout(session)).toBe(false);
    expect(await verifyCheckout(session)).toBe(false);
  });
  it("surfaces provider verification failures for webhook retry", async () => {
    for (const [key, value] of Object.entries(settings)) vi.stubEnv(key, value);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new DOMException("Timed out", "TimeoutError")),
    );
    await expect(verifyCheckout(session)).rejects.toThrow("Timed out");
  });
});
