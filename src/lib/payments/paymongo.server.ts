import { z } from "zod";
import {
  normalizeRefundStatus,
  requestJson,
  sandboxExecutionAllowed,
  validateSandboxRefund,
} from "./provider-common.server";
import type { ProviderRefundInput, ProviderRefundResult } from "./payment-types";

const API = "https://api.paymongo.com/v1";

export function checkoutSettings(env: Record<string, string | undefined> = process.env) {
  const key = env["PAYMONGO_SECRET_KEY"];
  const webhook = env["PAYMONGO_WEBHOOK_SECRET"];
  const origin = env["PAYMONGO_RETURN_ORIGIN"];
  const organizationId = env["PAYMONGO_ORGANIZATION_ID"];
  if (
    !sandboxExecutionAllowed(env) ||
    env["PAYMONGO_SANDBOX_ENABLED"] !== "true" ||
    env["PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY"] !== "true" ||
    !key?.startsWith("sk_test_") ||
    !webhook ||
    !organizationId ||
    !origin ||
    !URL.canParse(origin)
  )
    return null;
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
  )
    return null;
  const methods = [
    ...new Set((env["PAYMONGO_METHODS"] ?? "").split(",").map((method) => method.trim())),
  ];
  if (!methods.every((method) => ["card", "gcash", "paymaya"].includes(method))) return null;
  return { key, webhook, origin, organizationId, methods };
}

export function paymongoConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return checkoutSettings(env) !== null;
}

const paymentAttempt = z.object({
  id: z.string().min(1).max(150),
  attributes: z.object({
    status: z.string().min(1).max(40),
    livemode: z.literal(false),
    amount: z.int().positive().max(2147483647),
    currency: z.string().regex(/^[A-Z]{3}$/),
  }),
});
const providerSession = z.object({
  id: z.string().regex(/^cs_[A-Za-z0-9_-]+$/),
  attributes: z.object({
    livemode: z.literal(false),
    reference_number: z.string().regex(/^MUS-[A-Z0-9]{8}$/),
    payments: z.array(paymentAttempt).min(1).max(50),
  }),
});
const paidSession = providerSession.extend({
  attributes: providerSession.shape.attributes.extend({
    payments: z
      .array(paymentAttempt)
      .min(1)
      .max(50)
      .refine(
        (payments) =>
          payments.filter((payment) => payment.attributes.status === "paid").length === 1,
      ),
  }),
});
export const paidEvent = z.object({
  data: z.object({
    id: z.string().min(1).max(150),
    attributes: z.object({
      livemode: z.literal(false),
      type: z.literal("checkout_session.payment.paid"),
      organization_id: z.string().min(1).max(150).optional(),
      data: paidSession,
    }),
  }),
});

async function fetchPaidCheckout(id: string) {
  const config = checkoutSettings();
  if (!config || !paidSession.shape.id.safeParse(id).success) throw new Error("PAYMENT_DISABLED");
  const response = await fetch(`${API}/checkout_sessions/${id}`, {
    headers: { Authorization: `Basic ${btoa(`${config.key}:`)}` },
    redirect: "error",
    signal: AbortSignal.timeout(4500),
  });
  if (!response.ok) throw new Error("PAYMENT_PROVIDER_ERROR");
  return z.object({ data: providerSession }).parse(await response.json()).data;
}

function paidPayment(payments: z.infer<typeof paidSession>["attributes"]["payments"]) {
  return payments.find((payment) => payment.attributes.status === "paid");
}

export async function comparePayment(payment: {
  id: string;
  reference: string;
  amount: number;
  currency: string;
  status: string;
}) {
  const result = await fetchPaidCheckout(payment.id);
  const paidAttempt = paidPayment(result.attributes.payments);
  if (!paidAttempt) return "The sandbox does not currently report a paid payment.";
  const paid = paidAttempt.attributes;
  if (
    result.id !== payment.id ||
    result.attributes.reference_number !== payment.reference ||
    paid.amount !== payment.amount ||
    paid.currency !== payment.currency
  )
    return "Provider details differ. Review the amount, currency and booking reference.";
  return payment.status === "paid"
    ? "Paid amount, currency and reference match the sandbox."
    : "The sandbox shows payment but the ledger is not paid. Check the webhook before taking action.";
}

export async function verifyCheckout(input: unknown) {
  const session = paidSession.parse(input);
  const record = await fetchPaidCheckout(session.id);
  const actual = paidPayment(record.attributes.payments);
  const expected = paidPayment(session.attributes.payments);
  return (
    actual !== undefined &&
    expected !== undefined &&
    record.id === session.id &&
    record.attributes.reference_number === session.attributes.reference_number &&
    actual.id === expected.id &&
    actual.attributes.amount === expected.attributes.amount &&
    actual.attributes.currency === expected.attributes.currency &&
    actual.attributes.status === "paid"
  );
}

export async function createPaymongoCheckout(input: {
  amountMinor: number;
  currency: string;
  reference: string;
  description: string;
}): Promise<{ id: string; url: string }> {
  const config = checkoutSettings();
  if (
    !config ||
    input.currency !== "PHP" ||
    !Number.isSafeInteger(input.amountMinor) ||
    !paidSession.shape.attributes.shape.reference_number.safeParse(input.reference).success ||
    input.amountMinor > 2147483647 ||
    input.amountMinor <= 0
  )
    throw new Error("PAYMENT_DISABLED");
  const back = `${config.origin}/booking/${encodeURIComponent(input.reference)}`;
  const res = await fetch(`${API}/checkout_sessions`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${btoa(`${config.key}:`)}`,
    },
    body: JSON.stringify({
      data: {
        attributes: {
          line_items: [
            {
              name: input.description,
              amount: input.amountMinor,
              currency: input.currency,
              quantity: 1,
            },
          ],
          payment_method_types: config.methods,
          reference_number: input.reference,
          description: input.description,
          success_url: back,
          cancel_url: back,
          send_email_receipt: false,
        },
      },
    }),
  });
  if (!res.ok) {
    console.error("PayMongo checkout failed", res.status);
    throw new Error("PAYMENT_PROVIDER_ERROR");
  }
  const body = z
    .object({
      data: z.object({
        id: z.string().regex(/^cs_[A-Za-z0-9_-]+$/),
        attributes: z.object({ livemode: z.literal(false), checkout_url: z.url() }),
      }),
    })
    .parse(await res.json());
  const id = body.data.id;
  const url = body.data.attributes.checkout_url;
  const target = new URL(url);
  if (
    target.protocol !== "https:" ||
    !target.hostname.endsWith(".paymongo.com") ||
    target.username ||
    target.password ||
    target.port
  )
    throw new Error("PAYMENT_PROVIDER_ERROR");
  return { id, url };
}

/** Creates a sandbox refund only after the managed refund workflow explicitly enables it. */
export async function refundPaymongoPayment(
  input: ProviderRefundInput,
  env: Record<string, string | undefined> = process.env,
  fetcher: typeof fetch = fetch,
): Promise<ProviderRefundResult> {
  const config = checkoutSettings(env);
  if (
    !config ||
    input.currency !== "PHP" ||
    !/^pay_[A-Za-z0-9_-]{1,140}$/.test(input.paymentProviderId) ||
    !validateSandboxRefund(input, env)
  )
    throw new Error("PAYMENT_REFUND_UNAVAILABLE");
  const response = z
    .object({
      data: z.object({
        id: z.string().min(1).max(150),
        attributes: z.object({
          payment_id: z.string().min(1).max(150),
          amount: z.number().int().positive(),
          status: z.string().min(1).max(40),
          currency: z
            .string()
            .regex(/^[A-Z]{3}$/)
            .optional(),
        }),
      }),
    })
    .parse(
      await requestJson(fetcher, `${API}/refunds`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${btoa(`${config.key}:`)}`,
          "Content-Type": "application/json",
          "Idempotency-Key": input.reference,
        },
        body: JSON.stringify({
          data: {
            attributes: {
              payment_id: input.paymentProviderId,
              amount: input.amountMinor,
              reason: input.reason === "requested_by_customer" ? "others" : input.reason,
              notes: `Internal refund ${input.reference}`,
            },
          },
        }),
      }),
    );
  const refund = response.data;
  const currency = refund.attributes.currency ?? input.currency;
  if (
    refund.attributes.payment_id !== input.paymentProviderId ||
    refund.attributes.amount !== input.amountMinor ||
    currency !== input.currency
  )
    throw new Error("PAYMENT_REFUND_REVIEW_REQUIRED");
  return {
    provider: "paymongo",
    paymentProviderId: input.paymentProviderId,
    refundProviderId: refund.id,
    reference: input.reference,
    amountMinor: refund.attributes.amount,
    currency,
    status: normalizeRefundStatus(refund.attributes.status),
  };
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Verifies `Paymongo-Signature: t=<unix>,te=<test sig>,li=<live sig>` over `${t}.${rawBody}` and rejects stale timestamps. */
export async function verifyPaymongoSignature(
  header: string | null,
  rawBody: string,
  secret: string,
  nowMs: number,
  toleranceSec = 300,
): Promise<boolean> {
  if (!header || !secret || header.length > 1024) return false;
  const labels = header.split(",").map((part) => part.split("=")[0]?.trim());
  if (
    new Set(labels).size !== labels.length ||
    labels.some((label) => !label || !["te", "li", "t"].includes(label)) ||
    header.split(",").some((part) => !part.includes("="))
  )
    return false;
  const parts = Object.fromEntries(
    header.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const t = parts["t"];
  const given = parts["te"];
  if (parts["li"]) return false;
  if (!t || !given || !/^[a-f0-9]{64}$/.test(given) || !/^\d{1,12}$/.test(t)) return false;
  if (Math.abs(nowMs / 1000 - Number(t)) > toleranceSec) return false;
  return safeEqual(await hmacHex(secret, `${t}.${rawBody}`), given);
}
export const signPaymongoPayload = hmacHex;
