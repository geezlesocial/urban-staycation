import type { PaymentProviderId } from "./payments/payment-types";

export type RefundWorkerClaim = {
  refundId: string;
  provider: PaymentProviderId;
  providerPaymentReference: string;
  amountMinor: number;
  currency: string;
  idempotencyKey: string;
};

export type RefundProviderObservation = {
  provider: PaymentProviderId;
  paymentProviderReference: string;
  refundProviderReference: string;
  providerEventId: string;
  amountMinor: number;
  currency: string;
  status: "processing" | "completed" | "failed" | "review";
  payloadSha256: string;
};

export type RefundQuarantineCode =
  "provider_outcome_unknown" | "invalid_provider_response" | "amount_or_currency_mismatch";

const providerIds = new Set<PaymentProviderId>([
  "paymongo",
  "paypal",
  "xendit",
  "stripe",
  "paystack",
  "flutterwave",
]);

export interface RefundWorkerStore {
  claim(refundId: string): Promise<RefundWorkerClaim | null>;
  recordProviderObservation(
    refundId: string,
    observation: RefundProviderObservation,
  ): Promise<"processing" | "completed" | "failed" | "review" | "duplicate">;
  quarantine(refundId: string, code: RefundQuarantineCode): Promise<void>;
}

export interface RefundProviderPort {
  submit(input: {
    provider: PaymentProviderId;
    paymentProviderReference: string;
    refundReference: string;
    amountMinor: number;
    currency: string;
  }): Promise<RefundProviderObservation>;
}

export type RefundWorkerResult =
  | { outcome: "not_claimable" }
  | { outcome: "quarantined"; code: RefundQuarantineCode }
  | {
      outcome: "recorded";
      status: "processing" | "completed" | "failed" | "review" | "duplicate";
    };

function validClaim(claim: RefundWorkerClaim): boolean {
  return (
    /^[0-9a-f-]{36}$/i.test(claim.refundId) &&
    providerIds.has(claim.provider) &&
    /^[A-Za-z0-9._:=-]{12,150}$/.test(claim.idempotencyKey) &&
    /^[A-Za-z0-9._=-]{1,150}$/.test(claim.providerPaymentReference) &&
    Number.isSafeInteger(claim.amountMinor) &&
    claim.amountMinor > 0 &&
    /^[A-Z]{3}$/.test(claim.currency)
  );
}

function observationCode(
  claim: RefundWorkerClaim,
  observation: RefundProviderObservation,
): RefundQuarantineCode | null {
  if (
    !observation ||
    typeof observation !== "object" ||
    observation.provider !== claim.provider ||
    observation.paymentProviderReference !== claim.providerPaymentReference ||
    !/^[A-Za-z0-9._=-]{1,150}$/.test(observation.refundProviderReference) ||
    !/^[A-Za-z0-9._=-]{1,150}$/.test(observation.providerEventId) ||
    !/^[0-9a-f]{64}$/.test(observation.payloadSha256) ||
    !["processing", "completed", "failed", "review"].includes(observation.status)
  )
    return "invalid_provider_response";
  if (observation.amountMinor !== claim.amountMinor || observation.currency !== claim.currency)
    return "amount_or_currency_mismatch";
  return null;
}

/**
 * Executes exactly one already-approved refund claim. It has no retry loop and
 * accepts a provider only through an injected port. Unknown provider outcomes
 * are quarantined for manual reconciliation. A process interruption after the
 * provider response intentionally leaves the database claim non-claimable.
 */
export async function runRefundReconciliationOnce(
  refundId: string,
  dependencies: {
    store: RefundWorkerStore;
    provider: RefundProviderPort;
    /** Test seam modeling a process crash after remote acceptance, before DB ack. */
    afterProviderAccepted?: (observation: RefundProviderObservation) => void | Promise<void>;
  },
): Promise<RefundWorkerResult> {
  const claim = await dependencies.store.claim(refundId);
  if (!claim) return { outcome: "not_claimable" };
  if (!validClaim(claim)) {
    await dependencies.store.quarantine(refundId, "invalid_provider_response");
    return { outcome: "quarantined", code: "invalid_provider_response" };
  }

  let observation: RefundProviderObservation;
  try {
    observation = await dependencies.provider.submit({
      provider: claim.provider,
      paymentProviderReference: claim.providerPaymentReference,
      refundReference: claim.idempotencyKey,
      amountMinor: claim.amountMinor,
      currency: claim.currency,
    });
  } catch {
    await dependencies.store.quarantine(refundId, "provider_outcome_unknown");
    return { outcome: "quarantined", code: "provider_outcome_unknown" };
  }

  const invalid = observationCode(claim, observation);
  if (invalid) {
    await dependencies.store.quarantine(refundId, invalid);
    return { outcome: "quarantined", code: invalid };
  }

  // Keep this outside the provider catch. A simulated/actual process crash here
  // must not be translated into a fabricated provider result or automatic retry.
  await dependencies.afterProviderAccepted?.(observation);
  const status = await dependencies.store.recordProviderObservation(refundId, observation);
  return { outcome: "recorded", status };
}
