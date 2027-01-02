import { intervalsOverlap } from "./availability";
import { isValidInterval } from "./time";
import type { TimeInterval } from "./types";

export type CancellationPolicySnapshot = Readonly<{
  currency: string;
  freeCancellationCutoffMinutes: number;
  feeBeforeCutoffMinor: number;
  feeAtOrAfterCutoffMinor: number;
}>;

export type CancellationAssessment =
  | Readonly<{
      ok: true;
      policyVersion: string;
      fee: Readonly<{ currency: string; amountMinor: number }>;
    }>
  | Readonly<{
      ok: false;
      reason:
        | "invalid_policy"
        | "invalid_time"
        | "missing_policy_version"
        | "service_already_started";
    }>;

/** Produces a reviewable estimate from the accepted snapshot. It never initiates a charge. */
export function assessCancellation(
  input: Readonly<{
    policyVersion: string;
    policy: CancellationPolicySnapshot;
    pickupAtMs: number;
    requestedAtMs: number;
  }>,
): CancellationAssessment {
  const policy = input.policy;
  if (!input.policyVersion.trim()) return { ok: false, reason: "missing_policy_version" };
  if (
    !Number.isSafeInteger(policy.freeCancellationCutoffMinutes) ||
    policy.freeCancellationCutoffMinutes < 0 ||
    !Number.isSafeInteger(policy.feeBeforeCutoffMinor) ||
    policy.feeBeforeCutoffMinor < 0 ||
    !Number.isSafeInteger(policy.feeAtOrAfterCutoffMinor) ||
    policy.feeAtOrAfterCutoffMinor < 0 ||
    !/^[A-Z]{3}$/.test(policy.currency)
  )
    return { ok: false, reason: "invalid_policy" };
  if (!Number.isSafeInteger(input.pickupAtMs) || !Number.isSafeInteger(input.requestedAtMs)) {
    return { ok: false, reason: "invalid_time" };
  }
  if (input.requestedAtMs >= input.pickupAtMs)
    return { ok: false, reason: "service_already_started" };
  const remainingMs = BigInt(input.pickupAtMs) - BigInt(input.requestedAtMs);
  const amountMinor =
    remainingMs > BigInt(policy.freeCancellationCutoffMinutes) * 60_000n
      ? policy.feeBeforeCutoffMinor
      : policy.feeAtOrAfterCutoffMinor;
  return {
    ok: true,
    policyVersion: input.policyVersion,
    fee: { currency: policy.currency, amountMinor },
  };
}

export type RescheduleAssessment =
  | Readonly<{
      ok: true;
      readyToCommit: boolean;
      requiresCustomerAcceptance: boolean;
      requiresProviderAcceptance: boolean;
      conflicts: readonly string[];
    }>
  | Readonly<{
      ok: false;
      reason:
        | "invalid_time"
        | "cutoff_passed"
        | "invalid_cutoff"
        | "resource_conflict"
        | "missing_quote";
      conflicts?: readonly string[];
    }>;

/** Validates a proposal only. Committing a capacity swap requires a database transaction. */
export function assessReschedule(
  input: Readonly<{
    nowMs: number;
    currentPickupAtMs: number;
    proposedInterval: TimeInterval;
    rescheduleCutoffMinutes: number;
    quoteReference: string | null;
    materialChange: boolean;
    customerAccepted: boolean;
    providerAccepted: boolean;
    resourceConflicts: readonly string[];
  }>,
): RescheduleAssessment {
  if (
    !Number.isSafeInteger(input.nowMs) ||
    !Number.isSafeInteger(input.currentPickupAtMs) ||
    !isValidInterval(input.proposedInterval)
  ) {
    return { ok: false, reason: "invalid_time" };
  }
  if (!Number.isSafeInteger(input.rescheduleCutoffMinutes) || input.rescheduleCutoffMinutes < 0) {
    return { ok: false, reason: "invalid_cutoff" };
  }
  if (input.proposedInterval.startMs <= input.nowMs) return { ok: false, reason: "invalid_time" };
  if (
    BigInt(input.currentPickupAtMs) - BigInt(input.nowMs) <=
    BigInt(input.rescheduleCutoffMinutes) * 60_000n
  ) {
    return { ok: false, reason: "cutoff_passed" };
  }
  if (!input.quoteReference?.trim()) return { ok: false, reason: "missing_quote" };
  if (input.resourceConflicts.length)
    return { ok: false, reason: "resource_conflict", conflicts: input.resourceConflicts };
  const requiresCustomerAcceptance = !input.customerAccepted;
  const requiresProviderAcceptance = input.materialChange && !input.providerAccepted;
  return {
    ok: true,
    readyToCommit: !requiresCustomerAcceptance && !requiresProviderAcceptance,
    requiresCustomerAcceptance,
    requiresProviderAcceptance,
    conflicts: [],
  };
}

export type NoShowAssessment =
  | Readonly<{ eligible: true; assessedAtMs: number }>
  | Readonly<{
      eligible: false;
      reason:
        | "invalid_window"
        | "invalid_time"
        | "arrival_unverified"
        | "arrival_outside_window"
        | "grace_period_not_elapsed";
    }>;

function graceDeadline(baseMs: number, gracePeriodMinutes: number): number | undefined {
  if (
    !Number.isSafeInteger(baseMs) ||
    !Number.isSafeInteger(gracePeriodMinutes) ||
    gracePeriodMinutes < 0
  )
    return undefined;
  const deadline = BigInt(baseMs) + BigInt(gracePeriodMinutes) * 60_000n;
  return deadline < BigInt(Number.MIN_SAFE_INTEGER) || deadline > BigInt(Number.MAX_SAFE_INTEGER)
    ? undefined
    : Number(deadline);
}

/** Waiting/no-show clocks are tied to the agreed window and a verified, in-window arrival. */
export function assessCustomerNoShow(
  input: Readonly<{
    pickupWindow: TimeInterval;
    verifiedDriverPresenceAtMs: number | null;
    nowMs: number;
    gracePeriodMinutes: number;
  }>,
): NoShowAssessment {
  if (!isValidInterval(input.pickupWindow)) return { eligible: false, reason: "invalid_window" };
  if (
    !Number.isSafeInteger(input.nowMs) ||
    !Number.isSafeInteger(input.gracePeriodMinutes) ||
    input.gracePeriodMinutes < 0
  ) {
    return { eligible: false, reason: "invalid_time" };
  }
  if (input.verifiedDriverPresenceAtMs === null)
    return { eligible: false, reason: "arrival_unverified" };
  if (
    !Number.isSafeInteger(input.verifiedDriverPresenceAtMs) ||
    input.verifiedDriverPresenceAtMs < input.pickupWindow.startMs ||
    input.verifiedDriverPresenceAtMs > input.pickupWindow.endMs
  ) {
    return { eligible: false, reason: "arrival_outside_window" };
  }
  const eligibleAt = graceDeadline(
    Math.max(input.pickupWindow.endMs, input.verifiedDriverPresenceAtMs),
    input.gracePeriodMinutes,
  );
  if (eligibleAt === undefined) return { eligible: false, reason: "invalid_time" };
  if (input.nowMs < eligibleAt) return { eligible: false, reason: "grace_period_not_elapsed" };
  return { eligible: true, assessedAtMs: eligibleAt };
}

export function assessDriverNoShow(
  input: Readonly<{
    pickupWindow: TimeInterval;
    verifiedDriverPresenceAtMs: number | null;
    nowMs: number;
    gracePeriodMinutes: number;
  }>,
): NoShowAssessment {
  if (!isValidInterval(input.pickupWindow)) return { eligible: false, reason: "invalid_window" };
  if (
    !Number.isSafeInteger(input.nowMs) ||
    !Number.isSafeInteger(input.gracePeriodMinutes) ||
    input.gracePeriodMinutes < 0
  ) {
    return { eligible: false, reason: "invalid_time" };
  }
  if (input.verifiedDriverPresenceAtMs !== null)
    return { eligible: false, reason: "arrival_unverified" };
  const eligibleAt = graceDeadline(input.pickupWindow.endMs, input.gracePeriodMinutes);
  if (eligibleAt === undefined) return { eligible: false, reason: "invalid_time" };
  if (input.nowMs < eligibleAt) return { eligible: false, reason: "grace_period_not_elapsed" };
  return { eligible: true, assessedAtMs: eligibleAt };
}

export function canStartWaiting(
  input: Readonly<{
    pickupWindow: TimeInterval;
    verifiedDriverArrivalAtMs: number | null;
    verifiedDriverPresenceAtMs: number | null;
    nowMs: number;
  }>,
): boolean {
  if (
    !isValidInterval(input.pickupWindow) ||
    !Number.isSafeInteger(input.nowMs) ||
    input.verifiedDriverArrivalAtMs === null ||
    input.verifiedDriverPresenceAtMs === null
  )
    return false;
  return (
    Number.isSafeInteger(input.verifiedDriverArrivalAtMs) &&
    Number.isSafeInteger(input.verifiedDriverPresenceAtMs) &&
    input.nowMs >= input.pickupWindow.startMs &&
    input.verifiedDriverArrivalAtMs <= input.pickupWindow.endMs &&
    input.verifiedDriverPresenceAtMs >= input.pickupWindow.startMs &&
    input.verifiedDriverPresenceAtMs <= input.pickupWindow.endMs &&
    input.nowMs >= input.verifiedDriverPresenceAtMs
  );
}

export function hasRescheduleIntervalConflict(
  proposed: TimeInterval,
  occupied: readonly TimeInterval[],
): boolean {
  return (
    !isValidInterval(proposed) ||
    occupied.some((interval) => !isValidInterval(interval) || intervalsOverlap(proposed, interval))
  );
}
