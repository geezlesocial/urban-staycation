import { z } from "zod";
import {
  constantTimeEqual,
  decimalToMinor,
  hmacHex,
  isAllowedCurrency,
  requestJson,
  returnUrls,
  safeProviderUrl,
  sandboxConfig,
  validateHostedInput,
} from "./provider-common.server";
import type { HostedCheckoutInput, VerifiedPayment } from "./payment-types";

const API = "https://api.paystack.co";
const SUPPORTED_CURRENCIES = new Set(["GHS", "KES", "NGN", "USD", "ZAR"]);
const configuration = (env: Record<string, string | undefined>) =>
  sandboxConfig(env, {
    prefix: "PAYSTACK",
    secretName: "PAYSTACK_SECRET_KEY",
    secretPrefix: "sk_test_",
  });
export const paystackSandboxConfigured = (env = process.env) => configuration(env) !== null;

export async function createPaystackCheckout(
  input: HostedCheckoutInput,
  env = process.env,
  fetcher: typeof fetch = fetch,
) {
  const config = configuration(env);
  if (
    !config ||
    !validateHostedInput(input) ||
    !SUPPORTED_CURRENCIES.has(input.currency) ||
    !isAllowedCurrency(config, input.currency)
  )
    throw new Error("PAYSTACK_DISABLED_OR_INPUT_INVALID");
  const urls = returnUrls(config.origin, input.bookingReference);
  const result = z
    .object({
      status: z.literal(true),
      data: z.object({ authorization_url: z.url(), reference: z.string().min(1).max(100) }),
    })
    .parse(
      await requestJson(fetcher, `${API}/transaction/initialize`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.secret}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: input.customerEmail,
          amount: input.amountMinor,
          currency: input.currency,
          reference: input.reference,
          callback_url: urls.success,
          metadata: {
            booking_reference: input.bookingReference,
            description: input.description,
          },
        }),
      }),
    );
  if (!safeProviderUrl(result.data.authorization_url, "checkout.paystack.com"))
    throw new Error("PAYMENT_PROVIDER_ERROR");
  if (result.data.reference !== input.reference) throw new Error("PAYMENT_PROVIDER_ERROR");
  return {
    provider: "paystack" as const,
    id: result.data.reference,
    reference: input.reference,
    url: result.data.authorization_url,
  };
}

export async function verifyPaystackTransaction(
  input: { reference: string; amountMinor: number; currency: string },
  env = process.env,
  fetcher: typeof fetch = fetch,
): Promise<VerifiedPayment> {
  const config = configuration(env);
  if (
    !config ||
    !config.currencies.has(input.currency) ||
    !SUPPORTED_CURRENCIES.has(input.currency)
  )
    throw new Error("PAYSTACK_DISABLED");
  if (!/^[A-Za-z0-9._=-]{1,100}$/.test(input.reference)) throw new Error("PAYMENT_INPUT_INVALID");
  const response = z
    .object({
      status: z.boolean(),
      data: z.object({
        reference: z.string(),
        amount: z.number().int().nonnegative(),
        currency: z.string(),
        status: z.string(),
        id: z.number().int().positive().optional(),
      }),
    })
    .parse(
      await requestJson(
        fetcher,
        `${API}/transaction/verify/${encodeURIComponent(input.reference)}`,
        { method: "GET", headers: { Authorization: `Bearer ${config.secret}` } },
      ),
    );
  const transaction = response.data;
  const matches =
    response.status &&
    transaction.reference === input.reference &&
    transaction.amount === input.amountMinor &&
    transaction.currency === input.currency;
  const status: VerifiedPayment["status"] = !matches
    ? "review"
    : transaction.status === "success"
      ? "paid"
      : transaction.status === "abandoned"
        ? "cancelled"
        : transaction.status === "failed"
          ? "failed"
          : transaction.status === "reversed"
            ? "review"
            : "pending";
  return {
    provider: "paystack",
    id: transaction.id ? String(transaction.id) : transaction.reference,
    reference: input.reference,
    amountMinor: transaction.amount,
    currency: transaction.currency,
    status,
  };
}

export async function verifyPaystackWebhook(
  rawBody: string,
  headers: { current?: string | null; legacy?: string | null },
  env = process.env,
  nowMs = Date.now(),
  toleranceSeconds = 300,
) {
  if (env["PAYSTACK_SANDBOX_ENABLED"] !== "true") return false;
  if (headers.current) {
    const secret = env["PAYSTACK_WEBHOOK_SECRET"];
    if (!secret || !headers.current.startsWith("t=") || headers.current.length > 2048) return false;
    const entries = headers.current.split(",").map((part) => part.trim().split("=", 2));
    const timestamps = entries.filter(([key]) => key === "t").map(([, value]) => value);
    const signatures = entries.filter(([key]) => key === "v1").map(([, value]) => value);
    if (timestamps.length !== 1 || !/^\d{1,12}$/.test(timestamps[0] ?? "") || !signatures.length)
      return false;
    const timestamp = Number(timestamps[0]);
    if (Math.abs(nowMs / 1000 - timestamp) > toleranceSeconds) return false;
    const expected = await hmacHex(secret, `${timestamp}.${rawBody}`, "SHA-512");
    return signatures.some((entry) => {
      const signature = entry?.split(":").at(-1);
      return !!signature && constantTimeEqual(signature, expected);
    });
  }
  const legacySecret = env["PAYSTACK_SECRET_KEY"];
  if (!legacySecret || !headers.legacy || !/^[a-f0-9]{128}$/.test(headers.legacy)) return false;
  return constantTimeEqual(await hmacHex(legacySecret, rawBody, "SHA-512"), headers.legacy);
}
