import { z } from "zod";
import type { ProviderRefundInput } from "./payment-types";

export type SandboxProviderConfig = {
  secret: string;
  origin: string;
  currencies: ReadonlySet<string>;
  country: string | null;
};

/** Sandbox transports are unavailable in production and when live processing is requested. */
export function sandboxExecutionAllowed(env: Record<string, string | undefined>): boolean {
  return env["URBAN_ENV"] !== "production" && env["PAYMENT_LIVE_PROCESSING_ENABLED"] !== "true";
}

export const currencyExponent: Readonly<Record<string, number>> = {
  AED: 2,
  AUD: 2,
  BHD: 3,
  CAD: 2,
  EUR: 2,
  GBP: 2,
  GHS: 2,
  JPY: 0,
  KES: 2,
  KWD: 3,
  NGN: 2,
  PHP: 2,
  SGD: 2,
  USD: 2,
  ZAR: 2,
};

export function minorToDecimal(amountMinor: number, currency: string): string {
  const exponent = currencyExponent[currency.toUpperCase()];
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || exponent === undefined)
    throw new Error("PAYMENT_AMOUNT_INVALID");
  const amount = BigInt(amountMinor);
  if (exponent === 0) return amount.toString();
  const scale = 10n ** BigInt(exponent);
  return `${amount / scale}.${(amount % scale).toString().padStart(exponent, "0")}`;
}

export function minorToProviderNumber(amountMinor: number, currency: string): number {
  const decimal = minorToDecimal(amountMinor, currency);
  const value = Number(decimal);
  if (!Number.isFinite(value) || decimalToMinor(value, currency) !== amountMinor)
    throw new Error("PAYMENT_AMOUNT_PRECISION_UNSUPPORTED");
  return value;
}

export function decimalToMinor(amount: unknown, currency: string): number | null {
  const exponent = currencyExponent[currency.toUpperCase()];
  if (exponent === undefined || (typeof amount !== "string" && typeof amount !== "number"))
    return null;
  const text = String(amount);
  const match = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(text);
  if (!match || (match[2]?.length ?? 0) > exponent) return null;
  const fraction = (match[2] ?? "").padEnd(exponent, "0");
  const minor = BigInt(match[1]!) * 10n ** BigInt(exponent) + BigInt(fraction || "0");
  return minor > 0n && minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}

export function sandboxConfig(
  env: Record<string, string | undefined>,
  input: {
    prefix: string;
    secretName: string;
    secretPrefix: string;
    requireCountry?: boolean;
  },
): SandboxProviderConfig | null {
  const secret = env[input.secretName];
  const origin = env[`${input.prefix}_RETURN_ORIGIN`];
  const currencyValues = (env[`${input.prefix}_CURRENCIES`] ?? "")
    .split(",")
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean);
  const country = env[`${input.prefix}_COUNTRY`]?.trim().toUpperCase() ?? "";
  if (
    !sandboxExecutionAllowed(env) ||
    env[`${input.prefix}_SANDBOX_ENABLED`] !== "true" ||
    !secret?.startsWith(input.secretPrefix) ||
    !origin ||
    !URL.canParse(origin) ||
    currencyValues.length === 0 ||
    currencyValues.some((code) => !/^[A-Z]{3}$/.test(code)) ||
    (input.requireCountry && !/^[A-Z]{2}$/.test(country))
  )
    return null;
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
  )
    return null;
  return {
    secret,
    origin,
    currencies: new Set(currencyValues),
    country: /^[A-Z]{2}$/.test(country) ? country : null,
  };
}

export function validateHostedInput(input: {
  reference: string;
  bookingReference: string;
  amountMinor: number;
  currency: string;
  description: string;
  customerEmail: string;
}): boolean {
  return (
    /^[A-Za-z0-9._-]{1,100}$/.test(input.reference) &&
    /^[A-Za-z0-9._-]{1,100}$/.test(input.bookingReference) &&
    Number.isSafeInteger(input.amountMinor) &&
    input.amountMinor > 0 &&
    /^[A-Z]{3}$/.test(input.currency) &&
    currencyExponent[input.currency] !== undefined &&
    input.description.trim().length > 0 &&
    input.description.length <= 120 &&
    z.email().safeParse(input.customerEmail).success
  );
}

/**
 * Refund mutation guard. It stays false until the managed database workflow
 * reserves refundable funds, writes an audit/outbox event, and accepts the
 * provider result atomically. Provider functions must never be called directly
 * from a browser or an unapproved admin action.
 */
export function validateSandboxRefund(
  input: ProviderRefundInput,
  env: Record<string, string | undefined>,
) {
  return (
    sandboxExecutionAllowed(env) &&
    env["PAYMENT_REFUNDS_SANDBOX_ENABLED"] === "true" &&
    env["PAYMENT_REFUND_MANAGED_WORKFLOW_READY"] === "true" &&
    /^[A-Za-z0-9._-]{12,100}$/.test(input.reference) &&
    Number.isSafeInteger(input.amountMinor) &&
    input.amountMinor > 0 &&
    /^[A-Z]{3}$/.test(input.currency) &&
    currencyExponent[input.currency] !== undefined &&
    ["duplicate", "fraudulent", "requested_by_customer"].includes(input.reason) &&
    /^[A-Za-z0-9._=-]{1,150}$/.test(input.paymentProviderId) &&
    input.paymentProviderId.length <= 150
  );
}

export function normalizeRefundStatus(
  value: string,
): "pending" | "processing" | "completed" | "failed" | "review" {
  switch (value.toLowerCase()) {
    case "pending":
    case "queued":
      return "pending";
    case "processing":
    case "in_progress":
      return "processing";
    case "succeeded":
    case "success":
    case "processed":
    case "completed":
    case "completed-mpgs":
    case "completed-bank-transfer":
    case "completed-momo":
    case "completed-offline":
    case "completed-preauth":
      return "completed";
    case "failed":
    case "cancelled":
    case "canceled":
      return "failed";
    default:
      return "review";
  }
}

export function returnUrls(origin: string, bookingReference: string) {
  const base = `${origin}/booking/${encodeURIComponent(bookingReference)}`;
  return { success: `${base}?payment_return=1`, cancel: `${base}?payment_cancelled=1` };
}

export function isAllowedCurrency(config: SandboxProviderConfig, currency: string) {
  return config.currencies.has(currency.toUpperCase());
}

export async function requestJson(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<unknown> {
  const response = await fetcher(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("PAYMENT_PROVIDER_ERROR");
  try {
    return await response.json();
  } catch {
    throw new Error("PAYMENT_PROVIDER_ERROR");
  }
}

export function safeProviderUrl(value: unknown, host: string): value is string {
  if (typeof value !== "string" || !URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    url.hostname === host &&
    !url.username &&
    !url.password &&
    !url.port
  );
}

export async function hmacHex(secret: string, message: string, hash: "SHA-256" | "SHA-512") {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++)
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

export const providerErrorSchema = z
  .object({ message: z.string().max(500).optional() })
  .passthrough();
