import { createFlutterwaveCheckout, flutterwaveSandboxConfigured } from "./flutterwave.server";
import { createPaymongoCheckout, paymongoConfigured } from "./paymongo.server";
import { createPaypalOrder, paypalSandboxConfigured } from "./paypal.server";
import { createPaystackCheckout, paystackSandboxConfigured } from "./paystack.server";
import { createStripeCheckout, stripeSandboxConfigured } from "./stripe.server";
import { createXenditSession, xenditSandboxConfigured } from "./xendit.server";
import { unsupportedPaymentOperation } from "./payment-errors";
import type {
  HostedCheckout,
  HostedCheckoutInput,
  PaymentOperation,
  PaymentProviderId,
} from "./payment-types";

export type GatewayReadiness = {
  provider: PaymentProviderId;
  sandboxConfigured: boolean;
  sandboxEnabled: boolean;
  hostedCheckoutImplemented: boolean;
  settlementReady: boolean;
  refundReady: boolean;
  configuredCurrencies: string[];
  configuredCountry: string | null;
  configuredMethods: string[];
  merchantCapabilitiesVerified: false;
};

export function paymentGatewayReadiness(env = process.env): GatewayReadiness[] {
  const list = (name: string) => [
    ...new Set(
      (env[name] ?? "")
        .split(",")
        .map((value) => value.trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
  const paymongoConfig = paymongoConfigured(env);
  return [
    {
      provider: "paymongo",
      sandboxConfigured: paymongoConfig,
      sandboxEnabled: env["PAYMONGO_SANDBOX_ENABLED"] === "true",
      hostedCheckoutImplemented: true,
      settlementReady: env["PAYMONGO_ATOMIC_SETTLEMENT_RPC_READY"] === "true",
      refundReady: false,
      configuredCurrencies: paymongoConfig ? ["PHP"] : [],
      configuredCountry: paymongoConfig ? "PH" : null,
      configuredMethods: list("PAYMONGO_METHODS"),
      merchantCapabilitiesVerified: false,
    },
    {
      provider: "paypal",
      sandboxConfigured: paypalSandboxConfigured(env),
      sandboxEnabled: env["PAYPAL_SANDBOX_ENABLED"] === "true",
      hostedCheckoutImplemented: true,
      settlementReady: false,
      refundReady: false,
      configuredCurrencies: list("PAYPAL_CURRENCIES"),
      configuredCountry: null,
      configuredMethods: [],
      merchantCapabilitiesVerified: false,
    },
    {
      provider: "xendit",
      sandboxConfigured: xenditSandboxConfigured(env),
      sandboxEnabled: env["XENDIT_SANDBOX_ENABLED"] === "true",
      hostedCheckoutImplemented: true,
      settlementReady: false,
      refundReady: false,
      configuredCurrencies: list("XENDIT_CURRENCIES"),
      configuredCountry: env["XENDIT_COUNTRY"]?.trim().toUpperCase() || null,
      configuredMethods: [],
      merchantCapabilitiesVerified: false,
    },
    {
      provider: "stripe",
      sandboxConfigured: stripeSandboxConfigured(env),
      sandboxEnabled: env["STRIPE_SANDBOX_ENABLED"] === "true",
      hostedCheckoutImplemented: true,
      settlementReady: false,
      refundReady: false,
      configuredCurrencies: list("STRIPE_CURRENCIES"),
      configuredCountry: null,
      configuredMethods: [],
      merchantCapabilitiesVerified: false,
    },
    {
      provider: "paystack",
      sandboxConfigured: paystackSandboxConfigured(env),
      sandboxEnabled: env["PAYSTACK_SANDBOX_ENABLED"] === "true",
      hostedCheckoutImplemented: true,
      settlementReady: false,
      refundReady: false,
      configuredCurrencies: list("PAYSTACK_CURRENCIES"),
      configuredCountry: null,
      configuredMethods: [],
      merchantCapabilitiesVerified: false,
    },
    {
      provider: "flutterwave",
      sandboxConfigured: flutterwaveSandboxConfigured(env),
      sandboxEnabled: env["FLUTTERWAVE_SANDBOX_ENABLED"] === "true",
      hostedCheckoutImplemented: true,
      settlementReady: false,
      refundReady: false,
      configuredCurrencies: list("FLUTTERWAVE_CURRENCIES"),
      configuredCountry: null,
      configuredMethods: [],
      merchantCapabilitiesVerified: false,
    },
  ];
}

/** Creates a provider-hosted sandbox session only. This is not wired to booking settlement. */
export async function createSandboxHostedCheckout(
  provider: PaymentProviderId,
  input: HostedCheckoutInput,
  env = process.env,
  fetcher: typeof fetch = fetch,
): Promise<HostedCheckout> {
  if (provider === "paymongo") {
    if (input.currency !== "PHP") throw new Error("PAYMENT_CURRENCY_UNSUPPORTED");
    const checkout = await createPaymongoCheckout({
      amountMinor: input.amountMinor,
      currency: input.currency,
      reference: input.bookingReference,
      description: input.description,
    });
    return { provider: "paymongo", id: checkout.id, url: checkout.url, reference: input.reference };
  }
  switch (provider) {
    case "paypal":
      return createPaypalOrder(input, env, fetcher);
    case "xendit":
      return createXenditSession(input, env, fetcher);
    case "stripe":
      return createStripeCheckout(input, env, fetcher);
    case "paystack":
      return createPaystackCheckout(input, env, fetcher);
    case "flutterwave":
      return createFlutterwaveCheckout(input, env, fetcher);
  }
}

/** Fail closed until the operation has provider contracts and an audited database workflow. */
export function requireUnsupportedGatewayOperation(
  provider: PaymentProviderId,
  operation: PaymentOperation,
): never {
  return unsupportedPaymentOperation(provider, operation);
}
