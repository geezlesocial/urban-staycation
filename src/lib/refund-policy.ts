export type CancellationPolicy = "flexible" | "moderate" | "strict";

export type RefundEligibilityInput = {
  policy: CancellationPolicy;
  bookingTotalMinor: number;
  capturedMinor: number;
  completedRefundMinor: number;
  reservedRefundMinor: number;
  arrivalAt: string;
  effectiveAt: string;
};

/** A deterministic estimate from the booked policy, terminal booking-event time, and ledger snapshot. */
export function cancellationRefundEligibility(input: RefundEligibilityInput) {
  const amounts = [
    input.bookingTotalMinor,
    input.capturedMinor,
    input.completedRefundMinor,
    input.reservedRefundMinor,
  ];
  if (
    amounts.some((amount) => !Number.isSafeInteger(amount) || amount < 0) ||
    input.capturedMinor > input.bookingTotalMinor ||
    !Number.isFinite(Date.parse(input.arrivalAt)) ||
    !Number.isFinite(Date.parse(input.effectiveAt))
  ) {
    return {
      eligible: false,
      policyCapMinor: null,
      maximumMinor: null,
      reason: "invalid_ledger",
    } as const;
  }

  const arrival = Date.parse(input.arrivalAt);
  const effectiveAt = Date.parse(input.effectiveAt);
  const hoursBeforeArrival = (arrival - effectiveAt) / 3_600_000;
  const rateBps =
    input.policy === "flexible"
      ? hoursBeforeArrival >= 24
        ? 10_000
        : 0
      : input.policy === "moderate"
        ? hoursBeforeArrival >= 5 * 24
          ? 10_000
          : 5_000
        : input.policy === "strict"
          ? hoursBeforeArrival >= 14 * 24
            ? 5_000
            : 0
          : null;

  if (rateBps === null) {
    return {
      eligible: false,
      policyCapMinor: null,
      maximumMinor: null,
      reason: "unknown_policy",
    } as const;
  }
  const policyCapMinor = Number((BigInt(input.bookingTotalMinor) * BigInt(rateBps)) / 10_000n);
  const availableMinor =
    Math.min(policyCapMinor, input.capturedMinor) -
    input.completedRefundMinor -
    input.reservedRefundMinor;
  if (input.completedRefundMinor + input.reservedRefundMinor > input.capturedMinor) {
    return {
      eligible: false,
      policyCapMinor,
      maximumMinor: null,
      reason: "ledger_over_refunded",
    } as const;
  }
  const maximumMinor = Math.max(0, availableMinor);
  return {
    eligible: maximumMinor > 0,
    policyCapMinor,
    maximumMinor,
    reason: maximumMinor > 0 ? "eligible" : "no_refundable_balance",
  } as const;
}
