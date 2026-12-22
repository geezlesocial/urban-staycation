import { describe, expect, it, vi } from "vitest";
import { refundPaymongoPayment } from "@/lib/payments/paymongo.server";
import { refundPaypalCapture } from "@/lib/payments/paypal.server";
import { refundPaystackTransaction } from "@/lib/payments/paystack.server";
import { refundStripePayment } from "@/lib/payments/stripe.server";
import { refundXenditPayment } from "@/lib/payments/xendit.server";
import type { ProviderRefundInput } from "@/lib/payments/payment-types";

const refund: ProviderRefundInput = {
  paymentProviderId: "pay_synthetic_123",
  reference: "refund_MUS-ABCDEFGH_01",
  amountMinor: 12_345,
  currency: "PHP",
  reason: "requested_by_customer",
};
const allowed = {
  PAYMENT_REFUNDS_SANDBOX_ENABLED: "true",
  PAYMENT_REFUND_MANAGED_WORKFLOW_READY: "true",
};
const origin = "https://stay.example.test";

function fetchMock(...responses: unknown[]) {
  const queue = [...responses];
  return vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(queue.shift()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  );
}

describe("provider refund transport fixtures", () => {
  it("refuses sandbox refund transports in production despite both enable flags", async () => {
    const fetcher = vi.fn();
    const production = {
      ...allowed,
      URBAN_ENV: "production",
      PAYMENT_LIVE_PROCESSING_ENABLED: "false",
    };
    await expect(
      refundPaymongoPayment(
        refund,
        {
          ...production,
          PAYMONGO_SANDBOX_ENABLED: "true",
          PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY: "true",
          PAYMONGO_SECRET_KEY: "sk_test_synthetic",
          PAYMONGO_WEBHOOK_SECRET: "synthetic-webhook",
          PAYMONGO_ORGANIZATION_ID: "synthetic-org",
          PAYMONGO_RETURN_ORIGIN: origin,
          PAYMONGO_METHODS: "card",
        },
        fetcher,
      ),
    ).rejects.toThrow("PAYMENT_REFUND_UNAVAILABLE");
    await expect(
      refundStripePayment(
        refund,
        {
          ...production,
          STRIPE_SANDBOX_ENABLED: "true",
          STRIPE_SECRET_KEY: "sk_test_synthetic",
          STRIPE_RETURN_ORIGIN: origin,
          STRIPE_CURRENCIES: "PHP",
        },
        fetcher,
      ),
    ).rejects.toThrow("PAYMENT_REFUND_UNAVAILABLE");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps refund mutations gated until both sandbox and managed workflow are enabled", async () => {
    const fetcher = vi.fn();
    await expect(
      refundStripePayment(
        refund,
        {
          ...allowed,
          PAYMENT_REFUND_MANAGED_WORKFLOW_READY: "false",
          STRIPE_SANDBOX_ENABLED: "true",
          STRIPE_SECRET_KEY: "sk_test_synthetic",
          STRIPE_RETURN_ORIGIN: origin,
          STRIPE_CURRENCIES: "PHP",
        },
        fetcher,
      ),
    ).rejects.toThrow("PAYMENT_REFUND_UNAVAILABLE");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sends an idempotent PayMongo sandbox refund for the verified payment ID", async () => {
    const fetcher = fetchMock({
      data: {
        id: "rf_synthetic_01",
        attributes: {
          payment_id: refund.paymentProviderId,
          amount: refund.amountMinor,
          currency: "PHP",
          status: "pending",
        },
      },
    });
    const result = await refundPaymongoPayment(
      refund,
      {
        ...allowed,
        PAYMONGO_SANDBOX_ENABLED: "true",
        PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY: "true",
        PAYMONGO_SECRET_KEY: "sk_test_synthetic",
        PAYMONGO_WEBHOOK_SECRET: "test-hook",
        PAYMONGO_ORGANIZATION_ID: "org_synthetic",
        PAYMONGO_RETURN_ORIGIN: origin,
        PAYMONGO_METHODS: "card",
      },
      fetcher,
    );
    expect(result).toMatchObject({
      provider: "paymongo",
      refundProviderId: "rf_synthetic_01",
      paymentProviderId: refund.paymentProviderId,
      amountMinor: refund.amountMinor,
      status: "pending",
    });
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({
      "Idempotency-Key": refund.reference,
    });
  });

  it("creates an idempotent PayPal partial refund and validates the returned amount", async () => {
    const payment = { ...refund, paymentProviderId: "CAPTURE-SYNTHETIC-1" };
    const fetcher = fetchMock(
      { access_token: "sandbox-token" },
      {
        id: "REFUND-1",
        status: "PENDING",
        amount: { currency_code: "PHP", value: "123.45" },
      },
    );
    const result = await refundPaypalCapture(
      payment,
      {
        ...allowed,
        PAYPAL_SANDBOX_ENABLED: "true",
        PAYPAL_ENVIRONMENT: "sandbox",
        PAYPAL_CLIENT_ID: "sandbox-client",
        PAYPAL_CLIENT_SECRET: "sandbox-secret",
        PAYPAL_RETURN_ORIGIN: origin,
        PAYPAL_CURRENCIES: "PHP",
      },
      fetcher,
    );
    expect(result).toMatchObject({
      provider: "paypal",
      refundProviderId: "REFUND-1",
      status: "pending",
    });
    expect(fetcher.mock.calls[1]?.[1]?.headers).toMatchObject({
      "PayPal-Request-Id": refund.reference,
    });
  });

  it("creates an Xendit v3 refund using a stable merchant reference", async () => {
    const payment = { ...refund, paymentProviderId: "py-synthetic-payment" };
    const fetcher = fetchMock({
      refund_id: "rfd-synthetic-01",
      reference_id: refund.reference,
      payment_id: payment.paymentProviderId,
      amount: 123.45,
      currency: "PHP",
      status: "PENDING",
    });
    const result = await refundXenditPayment(
      payment,
      {
        ...allowed,
        XENDIT_SANDBOX_ENABLED: "true",
        XENDIT_SECRET_KEY: "xnd_development_synthetic",
        XENDIT_RETURN_ORIGIN: origin,
        XENDIT_CURRENCIES: "PHP",
        XENDIT_COUNTRY: "PH",
      },
      fetcher,
    );
    expect(result).toMatchObject({
      provider: "xendit",
      refundProviderId: "rfd-synthetic-01",
      paymentProviderId: payment.paymentProviderId,
      status: "pending",
    });
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({ "api-version": "2024-11-11" });
  });

  it("creates a Stripe refund with its idempotency key and validates the payment association", async () => {
    const payment = { ...refund, paymentProviderId: "pi_synthetic12345678" };
    const fetcher = fetchMock({
      id: "re_synthetic_01",
      payment_intent: payment.paymentProviderId,
      amount: payment.amountMinor,
      currency: "php",
      status: "pending",
    });
    const result = await refundStripePayment(
      payment,
      {
        ...allowed,
        STRIPE_SANDBOX_ENABLED: "true",
        STRIPE_SECRET_KEY: "sk_test_synthetic",
        STRIPE_RETURN_ORIGIN: origin,
        STRIPE_CURRENCIES: "PHP",
      },
      fetcher,
    );
    expect(result).toMatchObject({ provider: "stripe", refundProviderId: "re_synthetic_01" });
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({
      "Idempotency-Key": refund.reference,
    });
  });

  it("creates a Paystack refund with the unique refund reference", async () => {
    const payment: ProviderRefundInput = {
      ...refund,
      paymentProviderId: "12345678",
      reference: "refund-unique-001",
      amountMinor: 1000,
      currency: "NGN",
    };
    const fetcher = fetchMock({
      status: true,
      data: {
        id: 1001,
        transaction: { id: 12345678, reference: "paystack-transaction-12345678" },
        reference: payment.reference,
        amount: payment.amountMinor,
        currency: "NGN",
        status: "pending",
      },
    });
    const result = await refundPaystackTransaction(
      payment,
      {
        ...allowed,
        PAYSTACK_SANDBOX_ENABLED: "true",
        PAYSTACK_SECRET_KEY: "sk_test_synthetic",
        PAYSTACK_RETURN_ORIGIN: origin,
        PAYSTACK_CURRENCIES: "NGN",
      },
      fetcher,
    );
    expect(result).toMatchObject({
      provider: "paystack",
      refundProviderId: "1001",
      status: "pending",
    });
  });

  it("retrieves a Paystack refund after the provider reports the reference already exists", async () => {
    const payment: ProviderRefundInput = {
      ...refund,
      paymentProviderId: "12345678",
      reference: "refund-existing-001",
      amountMinor: 1000,
      currency: "NGN",
    };
    const fetcher = vi.fn(async (request: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST")
        return new Response(JSON.stringify({ status: false, message: "already exists" }), {
          status: 409,
        });
      expect(String(request)).toContain(`reference=${payment.reference}`);
      return new Response(
        JSON.stringify({
          status: true,
          data: [
            {
              id: 1001,
              transaction: 12345678,
              reference: payment.reference,
              amount: payment.amountMinor,
              currency: "NGN",
              status: "processed",
            },
          ],
        }),
        { status: 200 },
      );
    });
    const result = await refundPaystackTransaction(
      payment,
      {
        ...allowed,
        PAYSTACK_SANDBOX_ENABLED: "true",
        PAYSTACK_SECRET_KEY: "sk_test_synthetic",
        PAYSTACK_RETURN_ORIGIN: origin,
        PAYSTACK_CURRENCIES: "NGN",
      },
      fetcher,
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      provider: "paystack",
      refundProviderId: "1001",
      status: "completed",
    });
  });

  it("rejects a Paystack refund returned for a different transaction", async () => {
    const payment: ProviderRefundInput = {
      ...refund,
      paymentProviderId: "12345678",
      reference: "refund-mismatch-001",
      amountMinor: 1000,
      currency: "NGN",
    };
    const fetcher = fetchMock({
      status: true,
      data: {
        id: 1002,
        transaction: { id: 98765432, reference: "other-payment-reference" },
        reference: payment.reference,
        amount: payment.amountMinor,
        currency: "NGN",
        status: "pending",
      },
    });
    await expect(
      refundPaystackTransaction(
        payment,
        {
          ...allowed,
          PAYSTACK_SANDBOX_ENABLED: "true",
          PAYSTACK_SECRET_KEY: "sk_test_synthetic",
          PAYSTACK_RETURN_ORIGIN: origin,
          PAYSTACK_CURRENCIES: "NGN",
        },
        fetcher,
      ),
    ).rejects.toThrow("PAYMENT_REFUND_REVIEW_REQUIRED");
  });

  it("rejects a mismatched provider refund response for manual reconciliation", async () => {
    const payment = { ...refund, paymentProviderId: "pi_synthetic12345678" };
    const fetcher = fetchMock({
      id: "re_synthetic_01",
      payment_intent: payment.paymentProviderId,
      amount: payment.amountMinor + 1,
      currency: "php",
      status: "pending",
    });
    await expect(
      refundStripePayment(
        payment,
        {
          ...allowed,
          STRIPE_SANDBOX_ENABLED: "true",
          STRIPE_SECRET_KEY: "sk_test_synthetic",
          STRIPE_RETURN_ORIGIN: origin,
          STRIPE_CURRENCIES: "PHP",
        },
        fetcher,
      ),
    ).rejects.toThrow("PAYMENT_REFUND_REVIEW_REQUIRED");
  });
});
