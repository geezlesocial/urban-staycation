import { z } from "zod";
import {
  decimalToMinor,
  minorToDecimal,
  normalizeRefundStatus,
  requestJson,
  returnUrls,
  sandboxExecutionAllowed,
  validateSandboxRefund,
  validateHostedInput,
} from "./provider-common.server";
import type {
  HostedCheckoutInput,
  ProviderRefundInput,
  ProviderRefundResult,
  VerifiedPayment,
} from "./payment-types";

const API = "https://api-m.sandbox.paypal.com";
const paypalConfig = (env: Record<string, string | undefined>) => {
  const clientId = env["PAYPAL_CLIENT_ID"];
  const secret = env["PAYPAL_CLIENT_SECRET"];
  const origin = env["PAYPAL_RETURN_ORIGIN"];
  const currencies = (env["PAYPAL_CURRENCIES"] ?? "")
    .split(",")
    .map((currency) => currency.trim().toUpperCase())
    .filter(Boolean);
  if (
    !sandboxExecutionAllowed(env) ||
    env["PAYPAL_SANDBOX_ENABLED"] !== "true" ||
    env["PAYPAL_ENVIRONMENT"] !== "sandbox" ||
    !clientId ||
    !secret ||
    !origin ||
    !URL.canParse(origin) ||
    currencies.length === 0 ||
    currencies.some((currency) => !/^[A-Z]{3}$/.test(currency))
  )
    return null;
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
  )
    return null;
  return { clientId, secret, origin, currencies: new Set(currencies) };
};
export const paypalSandboxConfigured = (env = process.env) => paypalConfig(env) !== null;

async function accessToken(env = process.env, fetcher: typeof fetch = fetch) {
  const config = paypalConfig(env);
  if (!config) throw new Error("PAYPAL_DISABLED");
  const response = await fetcher(`${API}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${config.clientId}:${config.secret}`)}`,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: "grant_type=client_credentials",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("PAYMENT_PROVIDER_ERROR");
  const token = z
    .object({ access_token: z.string().min(1).max(8192) })
    .parse(await response.json());
  return { config, token: token.access_token };
}

export async function createPaypalOrder(
  input: HostedCheckoutInput,
  env = process.env,
  fetcher: typeof fetch = fetch,
) {
  const { config, token } = await accessToken(env, fetcher);
  if (!validateHostedInput(input) || !config.currencies.has(input.currency))
    throw new Error("PAYMENT_INPUT_INVALID");
  const urls = returnUrls(config.origin, input.bookingReference);
  const value = minorToDecimal(input.amountMinor, input.currency);
  const parsed = z
    .object({
      id: z.string().min(1).max(128),
      links: z.array(z.object({ rel: z.string(), href: z.url() })).max(64),
    })
    .parse(
      await requestJson(fetcher, `${API}/v2/checkout/orders`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "PayPal-Request-Id": input.reference,
          Prefer: "return=representation",
        },
        body: JSON.stringify({
          intent: "CAPTURE",
          purchase_units: [
            {
              reference_id: input.reference,
              custom_id: input.bookingReference,
              description: input.description,
              amount: { currency_code: input.currency, value },
            },
          ],
          payment_source: {
            paypal: {
              experience_context: {
                user_action: "PAY_NOW",
                shipping_preference: "NO_SHIPPING",
                return_url: urls.success,
                cancel_url: urls.cancel,
              },
            },
          },
        }),
      }),
    );
  const approval = parsed.links.find(
    (link) => link.rel === "approve" || link.rel === "payer-action",
  );
  const approvalUrl = approval && URL.canParse(approval.href) ? new URL(approval.href) : null;
  if (
    !approvalUrl ||
    approvalUrl.protocol !== "https:" ||
    approvalUrl.hostname !== "www.sandbox.paypal.com" ||
    approvalUrl.username ||
    approvalUrl.password ||
    approvalUrl.port
  )
    throw new Error("PAYMENT_PROVIDER_ERROR");
  return {
    provider: "paypal" as const,
    id: parsed.id,
    reference: input.reference,
    url: approvalUrl.href,
  };
}

export async function capturePaypalOrder(
  input: { orderId: string; requestId: string },
  env = process.env,
  fetcher: typeof fetch = fetch,
) {
  if (
    !/^[A-Za-z0-9_-]{1,128}$/.test(input.orderId) ||
    !/^[A-Za-z0-9._-]{1,100}$/.test(input.requestId)
  )
    throw new Error("PAYMENT_INPUT_INVALID");
  const { token } = await accessToken(env, fetcher);
  const result = z
    .object({
      id: z.string(),
      status: z.string(),
      purchase_units: z
        .array(
          z.object({
            payments: z
              .object({
                captures: z.array(z.object({ id: z.string(), status: z.string() })).optional(),
              })
              .optional(),
          }),
        )
        .max(20),
    })
    .parse(
      await requestJson(
        fetcher,
        `${API}/v2/checkout/orders/${encodeURIComponent(input.orderId)}/capture`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "PayPal-Request-Id": input.requestId,
            Prefer: "return=representation",
          },
          body: "{}",
        },
      ),
    );
  return {
    orderId: result.id,
    status: result.status,
    captures: (result.purchase_units ?? []).flatMap((unit) => unit.payments?.captures ?? []),
  };
}

export async function verifyPaypalOrder(
  input: { id: string; reference: string; amountMinor: number; currency: string },
  env = process.env,
  fetcher: typeof fetch = fetch,
): Promise<VerifiedPayment> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(input.id)) throw new Error("PAYMENT_INPUT_INVALID");
  const { token } = await accessToken(env, fetcher);
  const order = z
    .object({
      id: z.string(),
      status: z.string(),
      purchase_units: z
        .array(
          z.object({
            reference_id: z.string().optional(),
            custom_id: z.string().optional(),
            payments: z
              .object({
                captures: z
                  .array(
                    z.object({
                      id: z.string(),
                      status: z.string(),
                      amount: z.object({ currency_code: z.string(), value: z.string() }),
                    }),
                  )
                  .optional(),
              })
              .optional(),
          }),
        )
        .max(20),
    })
    .parse(
      await requestJson(fetcher, `${API}/v2/checkout/orders/${encodeURIComponent(input.id)}`, {
        headers: { Authorization: `Bearer ${token}` },
        method: "GET",
      }),
    );
  const unit = order.purchase_units[0];
  const capture = unit?.payments?.captures?.[0];
  const amountMinor = capture
    ? (decimalToMinor(capture.amount.value, capture.amount.currency_code) ?? 0)
    : 0;
  const identityMatches =
    unit?.reference_id === input.reference &&
    capture?.amount.currency_code === input.currency &&
    amountMinor === input.amountMinor;
  const status = !identityMatches
    ? "review"
    : capture?.status === "COMPLETED"
      ? "paid"
      : order.status === "VOIDED"
        ? "cancelled"
        : capture && ["DECLINED", "FAILED"].includes(capture.status)
          ? "failed"
          : capture?.status === "REFUNDED"
            ? "review"
            : "pending";
  return {
    provider: "paypal",
    id: capture?.id ?? order.id,
    reference: input.reference,
    amountMinor,
    currency: capture?.amount.currency_code ?? input.currency,
    status,
  };
}

export async function verifyPaypalWebhook(
  headers: Record<string, string | undefined>,
  event: unknown,
  env = process.env,
  fetcher: typeof fetch = fetch,
) {
  const webhookId = env["PAYPAL_WEBHOOK_ID"];
  if (env["PAYPAL_SANDBOX_ENABLED"] !== "true" || !webhookId) throw new Error("PAYPAL_DISABLED");
  const { token } = await accessToken(env, fetcher);
  const normalized = Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
  const required = [
    "paypal-transmission-id",
    "paypal-transmission-time",
    "paypal-cert-url",
    "paypal-auth-algo",
    "paypal-transmission-sig",
  ] as const;
  if (required.some((key) => !normalized[key])) return false;
  const result = z.object({ verification_status: z.enum(["SUCCESS", "FAILURE"]) }).parse(
    await requestJson(fetcher, `${API}/v1/notifications/verify-webhook-signature`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        auth_algo: normalized["paypal-auth-algo"],
        cert_url: normalized["paypal-cert-url"],
        transmission_id: normalized["paypal-transmission-id"],
        transmission_sig: normalized["paypal-transmission-sig"],
        transmission_time: normalized["paypal-transmission-time"],
        webhook_id: webhookId,
        webhook_event: event,
      }),
    }),
  );
  return result.verification_status === "SUCCESS";
}

/** The paymentProviderId must be a capture ID from a verified completed order. */
export async function refundPaypalCapture(
  input: ProviderRefundInput,
  env = process.env,
  fetcher: typeof fetch = fetch,
): Promise<ProviderRefundResult> {
  if (!validateSandboxRefund(input, env) || !/^[A-Za-z0-9_-]{1,128}$/.test(input.paymentProviderId))
    throw new Error("PAYMENT_REFUND_UNAVAILABLE");
  const { config, token } = await accessToken(env, fetcher);
  if (!config.currencies.has(input.currency)) throw new Error("PAYMENT_REFUND_UNAVAILABLE");
  const result = z
    .object({
      id: z.string().min(1).max(128),
      status: z.string().min(1).max(40),
      amount: z.object({ currency_code: z.string().regex(/^[A-Z]{3}$/), value: z.string() }),
    })
    .parse(
      await requestJson(
        fetcher,
        `${API}/v2/payments/captures/${encodeURIComponent(input.paymentProviderId)}/refund`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "PayPal-Request-Id": input.reference,
            Prefer: "return=representation",
          },
          body: JSON.stringify({
            amount: {
              currency_code: input.currency,
              value: minorToDecimal(input.amountMinor, input.currency),
            },
            custom_id: input.reference,
            note_to_payer: "Refund requested for your My Urban Staycation reservation.",
          }),
        },
      ),
    );
  const amountMinor = decimalToMinor(result.amount.value, result.amount.currency_code);
  if (result.amount.currency_code !== input.currency || amountMinor !== input.amountMinor)
    throw new Error("PAYMENT_REFUND_REVIEW_REQUIRED");
  return {
    provider: "paypal",
    paymentProviderId: input.paymentProviderId,
    refundProviderId: result.id,
    reference: input.reference,
    amountMinor,
    currency: result.amount.currency_code,
    status: normalizeRefundStatus(result.status),
  };
}
