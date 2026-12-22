import { z } from "zod";
import {
  constantTimeEqual,
  decimalToMinor,
  isAllowedCurrency,
  minorToDecimal,
  requestJson,
  returnUrls,
  safeProviderUrl,
  sandboxConfig,
  validateHostedInput,
} from "./provider-common.server";
import type { HostedCheckoutInput, VerifiedPayment } from "./payment-types";

const API = "https://api.flutterwave.com/v3";
const configuration = (env: Record<string, string | undefined>) =>
  sandboxConfig(env, {
    prefix: "FLUTTERWAVE",
    secretName: "FLUTTERWAVE_SECRET_KEY",
    secretPrefix: "FLWSECK_TEST-",
  });
export const flutterwaveSandboxConfigured = (env = process.env) => configuration(env) !== null;

export async function createFlutterwaveCheckout(
  input: HostedCheckoutInput,
  env = process.env,
  fetcher: typeof fetch = fetch,
) {
  const config = configuration(env);
  if (!config || !validateHostedInput(input) || !isAllowedCurrency(config, input.currency))
    throw new Error("FLUTTERWAVE_DISABLED_OR_INPUT_INVALID");
  const urls = returnUrls(config.origin, input.bookingReference);
  const result = z
    .object({ status: z.literal("success"), data: z.object({ link: z.url() }) })
    .parse(
      await requestJson(fetcher, `${API}/payments`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.secret}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          tx_ref: input.reference,
          amount: minorToDecimal(input.amountMinor, input.currency),
          currency: input.currency,
          redirect_url: urls.success,
          customer: { email: input.customerEmail, name: input.customerName ?? "Guest" },
          customizations: { title: "My Urban Staycation", description: input.description },
          meta: { booking_reference: input.bookingReference },
        }),
      }),
    );
  if (!safeProviderUrl(result.data.link, "checkout.flutterwave.com"))
    throw new Error("PAYMENT_PROVIDER_ERROR");
  return {
    provider: "flutterwave" as const,
    id: input.reference,
    reference: input.reference,
    url: result.data.link,
  };
}

export async function verifyFlutterwaveTransaction(
  input: { id: string; reference: string; amountMinor: number; currency: string },
  env = process.env,
  fetcher: typeof fetch = fetch,
): Promise<VerifiedPayment> {
  const config = configuration(env);
  if (!config || !config.currencies.has(input.currency)) throw new Error("FLUTTERWAVE_DISABLED");
  if (!/^\d{1,24}$/.test(input.id)) throw new Error("PAYMENT_INPUT_INVALID");
  const response = z
    .object({
      status: z.string(),
      data: z.object({
        id: z.union([z.string(), z.number()]),
        tx_ref: z.string(),
        status: z.string(),
        amount: z.union([z.string(), z.number()]),
        currency: z.string(),
      }),
    })
    .parse(
      await requestJson(fetcher, `${API}/transactions/${encodeURIComponent(input.id)}/verify`, {
        method: "GET",
        headers: { Authorization: `Bearer ${config.secret}` },
      }),
    );
  const amountMinor = decimalToMinor(response.data.amount, response.data.currency) ?? 0;
  const matches =
    response.status === "success" &&
    String(response.data.id) === input.id &&
    response.data.tx_ref === input.reference &&
    response.data.currency === input.currency &&
    amountMinor === input.amountMinor;
  const status: VerifiedPayment["status"] = !matches
    ? "review"
    : response.data.status === "successful"
      ? "paid"
      : response.data.status === "cancelled"
        ? "cancelled"
        : ["failed", "error"].includes(response.data.status.toLowerCase())
          ? "failed"
          : "pending";
  return {
    provider: "flutterwave",
    id: String(response.data.id),
    reference: input.reference,
    amountMinor,
    currency: response.data.currency,
    status,
  };
}

export function verifyFlutterwaveWebhook(header: string | null, env = process.env) {
  const secret = env["FLUTTERWAVE_WEBHOOK_SECRET"];
  return (
    env["FLUTTERWAVE_SANDBOX_ENABLED"] === "true" &&
    !!secret &&
    !!header &&
    header.length <= 1024 &&
    constantTimeEqual(header, secret)
  );
}
