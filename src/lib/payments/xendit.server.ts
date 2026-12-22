import { z } from "zod";
import {
  constantTimeEqual,
  decimalToMinor,
  isAllowedCurrency,
  minorToProviderNumber,
  normalizeRefundStatus,
  requestJson,
  returnUrls,
  sandboxConfig,
  validateSandboxRefund,
  validateHostedInput,
} from "./provider-common.server";
import type {
  HostedCheckoutInput,
  ProviderRefundInput,
  ProviderRefundResult,
  VerifiedPayment,
} from "./payment-types";

const API = "https://api.xendit.co";
const configuration = (env: Record<string, string | undefined>) =>
  sandboxConfig(env, {
    prefix: "XENDIT",
    secretName: "XENDIT_SECRET_KEY",
    secretPrefix: "xnd_development_",
    requireCountry: true,
  });
const TEST_COUNTRIES = new Set(["ID", "PH", "VN", "TH", "SG", "MY"]);
const TEST_CURRENCIES = new Set(["IDR", "PHP", "VND", "THB", "SGD", "MYR", "USD"]);
export const xenditSandboxConfigured = (env = process.env) => configuration(env) !== null;
const basic = (secret: string) => `Basic ${btoa(`${secret}:`)}`;

export async function createXenditSession(
  input: HostedCheckoutInput,
  env = process.env,
  fetcher: typeof fetch = fetch,
) {
  const config = configuration(env);
  if (
    !config ||
    !validateHostedInput(input) ||
    !isAllowedCurrency(config, input.currency) ||
    !TEST_CURRENCIES.has(input.currency) ||
    !input.country ||
    input.country.toUpperCase() !== config.country ||
    !TEST_COUNTRIES.has(config.country)
  )
    throw new Error("XENDIT_DISABLED_OR_INPUT_INVALID");
  const urls = returnUrls(config.origin, input.bookingReference);
  const session = z
    .object({
      payment_session_id: z.string().length(27),
      payment_link_url: z.url(),
      status: z.string().optional(),
    })
    .parse(
      await requestJson(fetcher, `${API}/sessions`, {
        method: "POST",
        headers: {
          Authorization: basic(config.secret),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          reference_id: input.reference,
          session_type: "PAY",
          mode: "PAYMENT_LINK",
          amount: minorToProviderNumber(input.amountMinor, input.currency),
          currency: input.currency,
          country: config.country,
          customer: { type: "INDIVIDUAL", email: input.customerEmail },
          description: input.description,
          success_return_url: urls.success,
          cancel_return_url: urls.cancel,
          metadata: { booking_reference: input.bookingReference },
        }),
      }),
    );
  const checkoutUrl = new URL(session.payment_link_url);
  if (
    checkoutUrl.protocol !== "https:" ||
    !["checkout-staging.xendit.co", "dev.xen.to"].includes(checkoutUrl.hostname) ||
    checkoutUrl.username ||
    checkoutUrl.password ||
    checkoutUrl.port
  )
    throw new Error("PAYMENT_PROVIDER_ERROR");
  return {
    provider: "xendit" as const,
    id: session.payment_session_id,
    reference: input.reference,
    url: session.payment_link_url,
  };
}

export async function verifyXenditSession(
  input: { id: string; reference: string; amountMinor: number; currency: string },
  env = process.env,
  fetcher: typeof fetch = fetch,
): Promise<VerifiedPayment> {
  const config = configuration(env);
  if (!config || !config.currencies.has(input.currency) || !TEST_CURRENCIES.has(input.currency))
    throw new Error("XENDIT_DISABLED");
  if (!/^ps-[A-Za-z0-9]{24}$/.test(input.id)) throw new Error("PAYMENT_INPUT_INVALID");
  const session = z
    .object({
      payment_session_id: z.string().length(27),
      reference_id: z.string(),
      status: z.string(),
      amount: z.union([z.string(), z.number()]),
      currency: z.string(),
      payment_request_id: z.string().nullable().optional(),
    })
    .parse(
      await requestJson(fetcher, `${API}/sessions/${encodeURIComponent(input.id)}`, {
        method: "GET",
        headers: { Authorization: basic(config.secret) },
      }),
    );
  const amountMinor = decimalToMinor(session.amount, session.currency) ?? 0;
  const matches =
    session.payment_session_id === input.id &&
    session.reference_id === input.reference &&
    session.currency === input.currency &&
    amountMinor === input.amountMinor;
  let status: VerifiedPayment["status"] = !matches
    ? "review"
    : session.status === "EXPIRED"
      ? "expired"
      : session.status === "CANCELED"
        ? "cancelled"
        : "pending";
  if (matches && session.status === "COMPLETED") {
    if (!session.payment_request_id) status = "review";
    else {
      const payment = z
        .object({
          payment_request_id: z.string(),
          reference_id: z.string(),
          request_amount: z.union([z.string(), z.number()]),
          currency: z.string(),
          status: z.string(),
        })
        .parse(
          await requestJson(
            fetcher,
            `${API}/v3/payment_requests/${encodeURIComponent(session.payment_request_id)}`,
            {
              method: "GET",
              headers: { Authorization: basic(config.secret), "api-version": "2024-11-11" },
            },
          ),
        );
      const paymentMatches =
        payment.payment_request_id === session.payment_request_id &&
        payment.reference_id === input.reference &&
        payment.currency === input.currency &&
        decimalToMinor(payment.request_amount, payment.currency) === input.amountMinor;
      status = !paymentMatches ? "review" : payment.status === "SUCCEEDED" ? "paid" : "review";
    }
  }
  return {
    provider: "xendit",
    id: session.payment_session_id,
    reference: input.reference,
    amountMinor,
    currency: session.currency,
    status,
  };
}

export function verifyXenditWebhook(header: string | null, env = process.env) {
  const token = env["XENDIT_WEBHOOK_TOKEN"];
  return (
    env["XENDIT_SANDBOX_ENABLED"] === "true" &&
    !!token &&
    !!header &&
    header.length <= 512 &&
    constantTimeEqual(header, token)
  );
}

/** Uses Xendit's v3 Unified Refunds API; paymentProviderId must be the verified payment ID. */
export async function refundXenditPayment(
  input: ProviderRefundInput,
  env = process.env,
  fetcher: typeof fetch = fetch,
): Promise<ProviderRefundResult> {
  const config = configuration(env);
  if (
    !config ||
    !validateSandboxRefund(input, env) ||
    !/^[A-Za-z0-9_-]{1,150}$/.test(input.paymentProviderId) ||
    !TEST_CURRENCIES.has(input.currency) ||
    !config.currencies.has(input.currency)
  )
    throw new Error("PAYMENT_REFUND_UNAVAILABLE");
  let response: unknown;
  try {
    response = await requestJson(fetcher, `${API}/v3/refunds`, {
      method: "POST",
      headers: {
        Authorization: basic(config.secret),
        "Content-Type": "application/json",
        "api-version": "2024-11-11",
      },
      body: JSON.stringify({
        reference_id: input.reference,
        payment_id: input.paymentProviderId,
        amount: minorToProviderNumber(input.amountMinor, input.currency),
        reason:
          input.reason === "requested_by_customer"
            ? "REQUESTED_BY_CUSTOMER"
            : input.reason.toUpperCase(),
      }),
    });
  } catch {
    // The v3 refund contract documents unique references but no request idempotency header.
    throw new Error("PAYMENT_REFUND_OUTCOME_UNKNOWN");
  }
  const result = z
    .object({
      refund_id: z.string().min(1).max(150),
      reference_id: z.string(),
      payment_id: z.string(),
      amount: z.union([z.number(), z.string()]),
      currency: z.string().regex(/^[A-Z]{3}$/),
      status: z.string().min(1).max(40),
    })
    .parse(response);
  const amountMinor = decimalToMinor(result.amount, result.currency);
  if (
    result.reference_id !== input.reference ||
    result.payment_id !== input.paymentProviderId ||
    result.currency !== input.currency ||
    amountMinor !== input.amountMinor
  )
    throw new Error("PAYMENT_REFUND_REVIEW_REQUIRED");
  return {
    provider: "xendit",
    paymentProviderId: input.paymentProviderId,
    refundProviderId: result.refund_id,
    reference: input.reference,
    amountMinor,
    currency: result.currency,
    status: normalizeRefundStatus(result.status),
  };
}
