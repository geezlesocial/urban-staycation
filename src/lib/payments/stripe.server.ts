import { z } from "zod";
import {
  constantTimeEqual,
  hmacHex,
  isAllowedCurrency,
  requestJson,
  returnUrls,
  safeProviderUrl,
  sandboxConfig,
  validateHostedInput,
} from "./provider-common.server";
import type { HostedCheckoutInput, VerifiedPayment } from "./payment-types";

const API = "https://api.stripe.com/v1";
const configuration = (env: Record<string, string | undefined>) =>
  sandboxConfig(env, {
    prefix: "STRIPE",
    secretName: "STRIPE_SECRET_KEY",
    secretPrefix: "sk_test_",
  });
export const stripeSandboxConfigured = (env = process.env) => configuration(env) !== null;

function auth(config: NonNullable<ReturnType<typeof configuration>>) {
  return `Basic ${btoa(`${config.secret}:`)}`;
}

export async function createStripeCheckout(
  input: HostedCheckoutInput,
  env = process.env,
  fetcher: typeof fetch = fetch,
) {
  const config = configuration(env);
  if (!config || !validateHostedInput(input) || !isAllowedCurrency(config, input.currency))
    throw new Error("STRIPE_DISABLED_OR_INPUT_INVALID");
  const urls = returnUrls(config.origin, input.bookingReference);
  const form = new URLSearchParams({
    mode: "payment",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": input.currency.toLowerCase(),
    "line_items[0][price_data][unit_amount]": String(input.amountMinor),
    "line_items[0][price_data][product_data][name]": input.description,
    customer_email: input.customerEmail,
    client_reference_id: input.reference,
    "metadata[booking_reference]": input.bookingReference,
    "metadata[internal_reference]": input.reference,
    success_url: urls.success,
    cancel_url: urls.cancel,
  });
  const session = z.object({ id: z.string().min(1).max(255), url: z.url() }).parse(
    await requestJson(fetcher, `${API}/checkout/sessions`, {
      method: "POST",
      headers: {
        Authorization: auth(config),
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": input.reference,
      },
      body: form,
    }),
  );
  if (!safeProviderUrl(session.url, "checkout.stripe.com"))
    throw new Error("PAYMENT_PROVIDER_ERROR");
  return {
    provider: "stripe" as const,
    id: session.id,
    url: session.url,
    reference: input.reference,
  };
}

export async function verifyStripeCheckout(
  input: { id: string; reference: string; amountMinor: number; currency: string },
  env = process.env,
  fetcher: typeof fetch = fetch,
): Promise<VerifiedPayment> {
  const config = configuration(env);
  if (!config || !config.currencies.has(input.currency)) throw new Error("STRIPE_DISABLED");
  if (!/^cs_test_[A-Za-z0-9_]+$/.test(input.id)) throw new Error("PAYMENT_INPUT_INVALID");
  const session = z
    .object({
      id: z.string(),
      client_reference_id: z.string().nullable(),
      amount_total: z.number().int().nullable(),
      currency: z.string().nullable(),
      status: z.string().nullable(),
      payment_status: z.string(),
    })
    .parse(
      await requestJson(fetcher, `${API}/checkout/sessions/${encodeURIComponent(input.id)}`, {
        headers: { Authorization: auth(config) },
        method: "GET",
      }),
    );
  const matches =
    session.client_reference_id === input.reference &&
    session.amount_total === input.amountMinor &&
    session.currency?.toUpperCase() === input.currency;
  const status: VerifiedPayment["status"] = !matches
    ? "review"
    : session.payment_status === "paid"
      ? "paid"
      : session.status === "expired"
        ? "expired"
        : "pending";
  return {
    provider: "stripe",
    id: session.id,
    reference: input.reference,
    amountMinor: session.amount_total ?? 0,
    currency: session.currency?.toUpperCase() ?? input.currency,
    status,
  };
}

export async function verifyStripeWebhook(
  rawBody: string,
  signatureHeader: string | null,
  env = process.env,
  nowMs = Date.now(),
  toleranceSeconds = 300,
) {
  const secret = env["STRIPE_WEBHOOK_SECRET"];
  if (
    env["STRIPE_SANDBOX_ENABLED"] !== "true" ||
    !secret ||
    !signatureHeader ||
    signatureHeader.length > 2048
  )
    return false;
  const entries = signatureHeader.split(",").map((part) => part.trim().split("=", 2));
  const timestamps = entries.filter(([key]) => key === "t").map(([, value]) => value);
  const signatures = entries.filter(([key]) => key === "v1").map(([, value]) => value);
  if (timestamps.length !== 1 || signatures.length === 0 || !/^\d{1,12}$/.test(timestamps[0] ?? ""))
    return false;
  const timestamp = Number(timestamps[0]);
  if (Math.abs(nowMs / 1000 - timestamp) > toleranceSeconds) return false;
  const expected = await hmacHex(secret, `${timestamp}.${rawBody}`, "SHA-256");
  return signatures.some((signature) => !!signature && constantTimeEqual(signature, expected));
}
