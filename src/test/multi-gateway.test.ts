import { describe, expect, it, vi } from "vitest";
import { paymongoConfigured } from "@/lib/payments/paymongo.server";
import {
  createFlutterwaveCheckout,
  verifyFlutterwaveTransaction,
  verifyFlutterwaveWebhook,
} from "@/lib/payments/flutterwave.server";
import {
  capturePaypalOrder,
  createPaypalOrder,
  verifyPaypalOrder,
  verifyPaypalWebhook,
} from "@/lib/payments/paypal.server";
import { PaymentCapabilityError } from "@/lib/payments/payment-errors";
import {
  createPaystackCheckout,
  verifyPaystackTransaction,
  verifyPaystackWebhook,
} from "@/lib/payments/paystack.server";
import {
  paymentGatewayReadiness,
  requireUnsupportedGatewayOperation,
} from "@/lib/payments/payment-registry.server";
import {
  createStripeCheckout,
  verifyStripeCheckout,
  verifyStripeWebhook,
} from "@/lib/payments/stripe.server";
import {
  createXenditSession,
  verifyXenditSession,
  verifyXenditWebhook,
} from "@/lib/payments/xendit.server";
import {
  hmacHex,
  minorToDecimal,
  minorToProviderNumber,
} from "@/lib/payments/provider-common.server";
import type { HostedCheckoutInput } from "@/lib/payments/payment-types";

const input: HostedCheckoutInput = {
  reference: "MUS-ABCDEFGH-attempt-01",
  bookingReference: "MUS-ABCDEFGH",
  amountMinor: 12_345,
  currency: "PHP",
  description: "Synthetic stay deposit",
  customerEmail: "synthetic@example.test",
  country: "PH",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fetchMock(...responses: unknown[]) {
  const queue = [...responses];
  return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    jsonResponse(queue.shift()),
  );
}

const base = {
  RETURN_ORIGIN: "https://stay.example.test",
  CURRENCIES: "PHP,USD",
};

describe("sandbox multi-gateway hosted checkout adapters", () => {
  it("refuses every sandbox checkout adapter in production even if misconfigured", async () => {
    const fetcher = vi.fn();
    const env = { URBAN_ENV: "production", PAYMENT_LIVE_PROCESSING_ENABLED: "false" };
    expect(
      paymongoConfigured({
        ...env,
        PAYMONGO_SANDBOX_ENABLED: "true",
        PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY: "true",
        PAYMONGO_SECRET_KEY: "sk_test_synthetic",
        PAYMONGO_WEBHOOK_SECRET: "synthetic-webhook",
        PAYMONGO_ORGANIZATION_ID: "synthetic-org",
        PAYMONGO_RETURN_ORIGIN: base.RETURN_ORIGIN,
        PAYMONGO_METHODS: "card",
      }),
    ).toBe(false);
    await expect(
      createPaypalOrder(
        input,
        {
          ...env,
          PAYPAL_SANDBOX_ENABLED: "true",
          PAYPAL_ENVIRONMENT: "sandbox",
          PAYPAL_CLIENT_ID: "synthetic-client",
          PAYPAL_CLIENT_SECRET: "synthetic-secret",
          PAYPAL_RETURN_ORIGIN: base.RETURN_ORIGIN,
          PAYPAL_CURRENCIES: "PHP",
        },
        fetcher,
      ),
    ).rejects.toThrow("PAYPAL_DISABLED");
    await expect(
      createXenditSession(
        input,
        {
          ...env,
          XENDIT_SANDBOX_ENABLED: "true",
          XENDIT_SECRET_KEY: "xnd_development_synthetic",
          XENDIT_RETURN_ORIGIN: base.RETURN_ORIGIN,
          XENDIT_CURRENCIES: "PHP",
          XENDIT_COUNTRY: "PH",
        },
        fetcher,
      ),
    ).rejects.toThrow();
    await expect(
      createStripeCheckout(
        input,
        {
          ...env,
          STRIPE_SANDBOX_ENABLED: "true",
          STRIPE_SECRET_KEY: "sk_test_synthetic",
          STRIPE_RETURN_ORIGIN: base.RETURN_ORIGIN,
          STRIPE_CURRENCIES: "PHP",
        },
        fetcher,
      ),
    ).rejects.toThrow();
    await expect(
      createPaystackCheckout(
        input,
        {
          ...env,
          PAYSTACK_SANDBOX_ENABLED: "true",
          PAYSTACK_SECRET_KEY: "sk_test_synthetic",
          PAYSTACK_RETURN_ORIGIN: base.RETURN_ORIGIN,
          PAYSTACK_CURRENCIES: "PHP",
        },
        fetcher,
      ),
    ).rejects.toThrow();
    await expect(
      createFlutterwaveCheckout(
        input,
        {
          ...env,
          FLUTTERWAVE_SANDBOX_ENABLED: "true",
          FLUTTERWAVE_SECRET_KEY: "FLWSECK_TEST-synthetic",
          FLUTTERWAVE_RETURN_ORIGIN: base.RETURN_ORIGIN,
          FLUTTERWAVE_CURRENCIES: "PHP",
        },
        fetcher,
      ),
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("converts minor units without floating-point arithmetic", () => {
    expect(minorToDecimal(12_345, "PHP")).toBe("123.45");
    expect(minorToDecimal(123, "JPY")).toBe("123");
    expect(minorToDecimal(12_345, "BHD")).toBe("12.345");
    expect(minorToProviderNumber(12_345, "PHP")).toBe(123.45);
    expect(() => minorToDecimal(0.1, "PHP")).toThrow("PAYMENT_AMOUNT_INVALID");
    expect(() => minorToProviderNumber(Number.MAX_SAFE_INTEGER, "PHP")).toThrow(
      "PAYMENT_AMOUNT_PRECISION_UNSUPPORTED",
    );
  });

  it("creates PayPal Orders v2 using sandbox OAuth and validates the approval host", async () => {
    const fetcher = fetchMock(
      { access_token: "sandbox-token" },
      {
        id: "ORDER-1",
        links: [
          { rel: "payer-action", href: "https://www.sandbox.paypal.com/checkoutnow?token=ORDER-1" },
        ],
      },
    );
    const result = await createPaypalOrder(
      input,
      {
        PAYPAL_SANDBOX_ENABLED: "true",
        PAYPAL_ENVIRONMENT: "sandbox",
        PAYPAL_CLIENT_ID: "sandbox-client",
        PAYPAL_CLIENT_SECRET: "sandbox-secret",
        PAYPAL_RETURN_ORIGIN: base.RETURN_ORIGIN,
        PAYPAL_CURRENCIES: base.CURRENCIES,
      },
      fetcher,
    );
    expect(result.id).toBe("ORDER-1");
    expect(result.url).toContain("www.sandbox.paypal.com");
    expect(fetcher).toHaveBeenCalledTimes(2);
    const orderRequest = fetcher.mock.calls[1]?.[1];
    expect(String(orderRequest?.body)).toContain('"value":"123.45"');
    expect(String(orderRequest?.body)).toContain('"experience_context"');
  });

  it("verifies PayPal capture identity, amount and currency from the API", async () => {
    const fetcher = fetchMock(
      { access_token: "sandbox-token" },
      {
        id: "ORDER-1",
        status: "COMPLETED",
        purchase_units: [
          {
            reference_id: input.reference,
            payments: {
              captures: [
                {
                  id: "CAPTURE-1",
                  status: "COMPLETED",
                  amount: { currency_code: "PHP", value: "123.45" },
                },
              ],
            },
          },
        ],
      },
    );
    const result = await verifyPaypalOrder(
      {
        id: "ORDER-1",
        reference: input.reference,
        amountMinor: input.amountMinor,
        currency: input.currency,
      },
      {
        PAYPAL_SANDBOX_ENABLED: "true",
        PAYPAL_ENVIRONMENT: "sandbox",
        PAYPAL_CLIENT_ID: "id",
        PAYPAL_CLIENT_SECRET: "secret",
        PAYPAL_RETURN_ORIGIN: base.RETURN_ORIGIN,
        PAYPAL_CURRENCIES: base.CURRENCIES,
      },
      fetcher,
    );
    expect(result).toMatchObject({
      provider: "paypal",
      id: "CAPTURE-1",
      amountMinor: 12345,
      status: "paid",
    });
  });

  it("captures a buyer-approved PayPal sandbox order with an idempotent request ID", async () => {
    const fetcher = fetchMock(
      { access_token: "sandbox-token" },
      {
        id: "ORDER-1",
        status: "COMPLETED",
        purchase_units: [{ payments: { captures: [{ id: "CAPTURE-1", status: "COMPLETED" }] } }],
      },
    );
    await expect(
      capturePaypalOrder(
        { orderId: "ORDER-1", requestId: input.reference },
        {
          PAYPAL_SANDBOX_ENABLED: "true",
          PAYPAL_ENVIRONMENT: "sandbox",
          PAYPAL_CLIENT_ID: "id",
          PAYPAL_CLIENT_SECRET: "secret",
          PAYPAL_RETURN_ORIGIN: base.RETURN_ORIGIN,
          PAYPAL_CURRENCIES: base.CURRENCIES,
        },
        fetcher,
      ),
    ).resolves.toMatchObject({ orderId: "ORDER-1", status: "COMPLETED" });
    expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).get("PayPal-Request-Id")).toBe(
      input.reference,
    );
  });

  it("asks PayPal to verify webhook authenticity using the sandbox webhook ID", async () => {
    const fetcher = fetchMock(
      { access_token: "sandbox-token" },
      { verification_status: "SUCCESS" },
    );
    const result = await verifyPaypalWebhook(
      {
        "paypal-transmission-id": "transmission-1",
        "paypal-transmission-time": "2026-12-22T12:00:00Z",
        "paypal-cert-url": "https://api-m.sandbox.paypal.com/cert.pem",
        "paypal-auth-algo": "SHA256withRSA",
        "paypal-transmission-sig": "synthetic-signature",
      },
      { id: "WH-1", event_type: "PAYMENT.CAPTURE.COMPLETED" },
      {
        PAYPAL_SANDBOX_ENABLED: "true",
        PAYPAL_ENVIRONMENT: "sandbox",
        PAYPAL_CLIENT_ID: "id",
        PAYPAL_CLIENT_SECRET: "secret",
        PAYPAL_RETURN_ORIGIN: base.RETURN_ORIGIN,
        PAYPAL_CURRENCIES: base.CURRENCIES,
        PAYPAL_WEBHOOK_ID: "sandbox-webhook-id",
      },
      fetcher,
    );
    expect(result).toBe(true);
    expect(String(fetcher.mock.calls[1]?.[1]?.body)).toContain('"webhook_id":"sandbox-webhook-id"');
  });

  it("creates Stripe hosted Checkout with the exact integer amount and sandbox key", async () => {
    const fetcher = fetchMock({
      id: "cs_test_123",
      url: "https://checkout.stripe.com/c/pay/cs_test_123",
    });
    const result = await createStripeCheckout(
      input,
      {
        STRIPE_SANDBOX_ENABLED: "true",
        STRIPE_SECRET_KEY: "sk_test_synthetic",
        STRIPE_RETURN_ORIGIN: base.RETURN_ORIGIN,
        STRIPE_CURRENCIES: base.CURRENCIES,
      },
      fetcher,
    );
    expect(result).toMatchObject({
      provider: "stripe",
      id: "cs_test_123",
      reference: input.reference,
    });
    const request = fetcher.mock.calls[0]?.[1];
    expect(
      new URLSearchParams(String(request?.body)).get("line_items[0][price_data][unit_amount]"),
    ).toBe("12345");
    expect(String(request?.headers && new Headers(request.headers).get("Idempotency-Key"))).toBe(
      input.reference,
    );
  });

  it("verifies Stripe Checkout by server session, client reference, amount and currency", async () => {
    const fetcher = fetchMock({
      id: "cs_test_123",
      client_reference_id: input.reference,
      amount_total: input.amountMinor,
      currency: "php",
      status: "complete",
      payment_status: "paid",
    });
    const result = await verifyStripeCheckout(
      {
        id: "cs_test_123",
        reference: input.reference,
        amountMinor: input.amountMinor,
        currency: input.currency,
      },
      {
        STRIPE_SANDBOX_ENABLED: "true",
        STRIPE_SECRET_KEY: "sk_test_synthetic",
        STRIPE_RETURN_ORIGIN: base.RETURN_ORIGIN,
        STRIPE_CURRENCIES: base.CURRENCIES,
      },
      fetcher,
    );
    expect(result.status).toBe("paid");
    const mismatchFetcher = fetchMock({
      id: "cs_test_123",
      client_reference_id: input.reference,
      amount_total: input.amountMinor + 1,
      currency: "php",
      status: "complete",
      payment_status: "paid",
    });
    await expect(
      verifyStripeCheckout(
        {
          id: "cs_test_123",
          reference: input.reference,
          amountMinor: input.amountMinor,
          currency: input.currency,
        },
        {
          STRIPE_SANDBOX_ENABLED: "true",
          STRIPE_SECRET_KEY: "sk_test_synthetic",
          STRIPE_RETURN_ORIGIN: base.RETURN_ORIGIN,
          STRIPE_CURRENCIES: base.CURRENCIES,
        },
        mismatchFetcher,
      ),
    ).resolves.toMatchObject({ status: "review" });
  });

  it("checks Stripe raw-body signature and timestamp", async () => {
    const now = 1_800_000_000_000;
    const body = '{"id":"evt_test","type":"checkout.session.completed"}';
    const signature = await hmacHex("whsec_synthetic", `${now / 1000}.${body}`, "SHA-256");
    const env = { STRIPE_SANDBOX_ENABLED: "true", STRIPE_WEBHOOK_SECRET: "whsec_synthetic" };
    expect(await verifyStripeWebhook(body, `t=${now / 1000},v1=${signature}`, env, now)).toBe(true);
    expect(await verifyStripeWebhook(`${body} `, `t=${now / 1000},v1=${signature}`, env, now)).toBe(
      false,
    );
    expect(await verifyStripeWebhook(body, `t=${now / 1000 - 600},v1=${signature}`, env, now)).toBe(
      false,
    );
  });

  it("creates Xendit hosted Payment Session only for configured country and currency", async () => {
    const fetcher = fetchMock({
      payment_session_id: "ps-661f87c614802d6c402cd82d",
      payment_link_url: "https://checkout-staging.xendit.co/sessions/ps-661f87c614802d6c402cd82d",
      status: "ACTIVE",
    });
    const result = await createXenditSession(
      input,
      {
        XENDIT_SANDBOX_ENABLED: "true",
        XENDIT_SECRET_KEY: "xnd_development_synthetic",
        XENDIT_RETURN_ORIGIN: base.RETURN_ORIGIN,
        XENDIT_CURRENCIES: base.CURRENCIES,
        XENDIT_COUNTRY: "PH",
      },
      fetcher,
    );
    expect(result).toMatchObject({ provider: "xendit", id: "ps-661f87c614802d6c402cd82d" });
    await expect(
      createXenditSession(
        { ...input, country: "NG" },
        {
          XENDIT_SANDBOX_ENABLED: "true",
          XENDIT_SECRET_KEY: "xnd_development_synthetic",
          XENDIT_RETURN_ORIGIN: base.RETURN_ORIGIN,
          XENDIT_CURRENCIES: base.CURRENCIES,
          XENDIT_COUNTRY: "PH",
        },
        fetchMock({}),
      ),
    ).rejects.toThrow("XENDIT_DISABLED_OR_INPUT_INVALID");
  });

  it("verifies Xendit session details and callback token", async () => {
    const fetcher = fetchMock(
      {
        payment_session_id: "ps-661f87c614802d6c402cd82d",
        reference_id: input.reference,
        status: "COMPLETED",
        amount: 123.45,
        currency: "PHP",
        payment_request_id: "pr-90392f42-d98a-49ef-a7f3-abcezas123",
      },
      {
        payment_request_id: "pr-90392f42-d98a-49ef-a7f3-abcezas123",
        reference_id: input.reference,
        request_amount: 123.45,
        currency: "PHP",
        status: "SUCCEEDED",
      },
    );
    const env = {
      XENDIT_SANDBOX_ENABLED: "true",
      XENDIT_SECRET_KEY: "xnd_development_synthetic",
      XENDIT_RETURN_ORIGIN: base.RETURN_ORIGIN,
      XENDIT_CURRENCIES: base.CURRENCIES,
      XENDIT_COUNTRY: "PH",
      XENDIT_WEBHOOK_TOKEN: "synthetic-callback-token",
    };
    await expect(
      verifyXenditSession(
        {
          id: "ps-661f87c614802d6c402cd82d",
          reference: input.reference,
          amountMinor: input.amountMinor,
          currency: input.currency,
        },
        env,
        fetcher,
      ),
    ).resolves.toMatchObject({
      provider: "xendit",
      amountMinor: input.amountMinor,
      status: "paid",
    });
    expect(verifyXenditWebhook("synthetic-callback-token", env)).toBe(true);
    expect(verifyXenditWebhook("wrong-token", env)).toBe(false);
  });

  it("creates and verifies Paystack transactions with integer minor units", async () => {
    const paystackInput = { ...input, currency: "NGN" };
    const initFetcher = fetchMock({
      status: true,
      data: {
        authorization_url: "https://checkout.paystack.com/synthetic",
        reference: paystackInput.reference,
      },
    });
    const env = {
      PAYSTACK_SANDBOX_ENABLED: "true",
      PAYSTACK_SECRET_KEY: "sk_test_synthetic",
      PAYSTACK_RETURN_ORIGIN: base.RETURN_ORIGIN,
      PAYSTACK_CURRENCIES: "NGN",
    };
    const checkout = await createPaystackCheckout(paystackInput, env, initFetcher);
    expect(checkout.provider).toBe("paystack");
    expect(String(initFetcher.mock.calls[0]?.[1]?.body)).toContain('"amount":12345');
    const verifyFetcher = fetchMock({
      status: true,
      data: {
        id: 22,
        reference: paystackInput.reference,
        amount: paystackInput.amountMinor,
        currency: "NGN",
        status: "success",
      },
    });
    await expect(
      verifyPaystackTransaction(
        {
          reference: paystackInput.reference,
          amountMinor: paystackInput.amountMinor,
          currency: paystackInput.currency,
        },
        env,
        verifyFetcher,
      ),
    ).resolves.toMatchObject({ provider: "paystack", id: "22", status: "paid" });
    await expect(createPaystackCheckout(input, env, fetchMock({}))).rejects.toThrow(
      "PAYSTACK_DISABLED_OR_INPUT_INVALID",
    );
  });

  it("verifies Paystack webhook signatures over the raw body", async () => {
    const body = '{"event":"charge.success"}';
    const secret = "sk_test_synthetic";
    const signature = await hmacHex(secret, body, "SHA-512");
    expect(
      await verifyPaystackWebhook(
        body,
        { legacy: signature },
        {
          PAYSTACK_SANDBOX_ENABLED: "true",
          PAYSTACK_SECRET_KEY: secret,
        },
      ),
    ).toBe(true);
    expect(
      await verifyPaystackWebhook(
        `${body} `,
        { legacy: signature },
        {
          PAYSTACK_SANDBOX_ENABLED: "true",
          PAYSTACK_SECRET_KEY: secret,
        },
      ),
    ).toBe(false);
  });

  it("creates and verifies Flutterwave Standard hosted checkout", async () => {
    const env = {
      FLUTTERWAVE_SANDBOX_ENABLED: "true",
      FLUTTERWAVE_SECRET_KEY: "FLWSECK_TEST-synthetic",
      FLUTTERWAVE_RETURN_ORIGIN: base.RETURN_ORIGIN,
      FLUTTERWAVE_CURRENCIES: base.CURRENCIES,
    };
    const createFetcher = fetchMock({
      status: "success",
      data: { link: "https://checkout.flutterwave.com/v3/hosted/pay/test" },
    });
    const checkout = await createFlutterwaveCheckout(input, env, createFetcher);
    expect(checkout.provider).toBe("flutterwave");
    expect(String(createFetcher.mock.calls[0]?.[1]?.body)).toContain('"amount":"123.45"');
    const verifyFetcher = fetchMock({
      status: "success",
      data: {
        id: 7,
        tx_ref: input.reference,
        status: "successful",
        amount: "123.45",
        currency: "PHP",
      },
    });
    await expect(
      verifyFlutterwaveTransaction(
        {
          id: "7",
          reference: input.reference,
          amountMinor: input.amountMinor,
          currency: input.currency,
        },
        env,
        verifyFetcher,
      ),
    ).resolves.toMatchObject({
      provider: "flutterwave",
      id: "7",
      amountMinor: input.amountMinor,
      status: "paid",
    });
  });

  it("requires exact Flutterwave webhook token and sandbox-only configuration", () => {
    const env = {
      FLUTTERWAVE_SANDBOX_ENABLED: "true",
      FLUTTERWAVE_WEBHOOK_SECRET: "synthetic-hook",
    };
    expect(verifyFlutterwaveWebhook("synthetic-hook", env)).toBe(true);
    expect(verifyFlutterwaveWebhook("wrong", env)).toBe(false);
    expect(
      verifyFlutterwaveWebhook("synthetic-hook", { ...env, FLUTTERWAVE_SANDBOX_ENABLED: "false" }),
    ).toBe(false);
  });

  it("does not enable gateways from live credentials or implicit currency assumptions", () => {
    const rows = paymentGatewayReadiness({
      STRIPE_SANDBOX_ENABLED: "true",
      STRIPE_SECRET_KEY: "sk_live_never",
      ...base,
      PAYSTACK_SANDBOX_ENABLED: "true",
      PAYSTACK_SECRET_KEY: "sk_test_synthetic",
      PAYSTACK_RETURN_ORIGIN: base.RETURN_ORIGIN,
    });
    expect(rows.find((row) => row.provider === "stripe")?.sandboxConfigured).toBe(false);
    expect(rows.find((row) => row.provider === "paystack")?.sandboxConfigured).toBe(false);
  });

  it("reports sandbox configuration without exposing credential values or verified capabilities", () => {
    const rows = paymentGatewayReadiness({
      PAYPAL_SANDBOX_ENABLED: "true",
      PAYPAL_ENVIRONMENT: "sandbox",
      PAYPAL_CLIENT_ID: "sandbox-client-secret-marker",
      PAYPAL_CLIENT_SECRET: "sandbox-private-secret-marker",
      PAYPAL_RETURN_ORIGIN: base.RETURN_ORIGIN,
      PAYPAL_CURRENCIES: "php,usd",
    });
    const paypal = rows.find((row) => row.provider === "paypal");
    expect(paypal).toMatchObject({
      sandboxEnabled: true,
      sandboxConfigured: true,
      configuredCurrencies: ["PHP", "USD"],
      configuredCountry: null,
      merchantCapabilitiesVerified: false,
      settlementReady: false,
      refundReady: false,
    });
    expect(JSON.stringify(paypal)).not.toContain("secret-marker");
  });

  it("returns explicit capability errors for unfinished financial operations", () => {
    try {
      requireUnsupportedGatewayOperation("stripe", "refund");
      throw new Error("Expected capability error");
    } catch (error) {
      expect(error).toBeInstanceOf(PaymentCapabilityError);
      expect(error).toMatchObject({
        provider: "stripe",
        operation: "refund",
        code: "PAYMENT_CAPABILITY_UNAVAILABLE",
      });
    }
  });
});
