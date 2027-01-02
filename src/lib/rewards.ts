import { currencyMinorDigits } from "./currency";

const MAX_AMOUNT = 2_147_483_647;
const BASIS_POINTS = 10_000n;

export type RewardTier = {
  id: string;
  name: string;
  minCompletedStays: number;
  minLifetimeSpendMinor: number;
};

export type RewardProgram = {
  id: string;
  version: number;
  currency: string;
  pointsPerCurrencyUnit: number;
  baseMultiplierBps: number;
  pointValueMinorNumerator: number;
  pointValueMinorDenominator: number;
  minRedemptionPoints: number;
  maxRedemptionPoints: number;
  maxRedemptionBps: number;
  expirationDays: number | null;
  eligiblePropertyIds: readonly string[];
  eligibleCategories: readonly string[];
  tiers: readonly RewardTier[];
};

export class RewardsRuleError extends Error {
  constructor(
    public readonly code: "INVALID_PROGRAM" | "INVALID_INPUT" | "CURRENCY_MISMATCH",
    message: string,
  ) {
    super(message);
    this.name = "RewardsRuleError";
  }
}

function integer(value: number, label: string, maximum = MAX_AMOUNT): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum)
    throw new RewardsRuleError("INVALID_INPUT", `${label} must be a nonnegative integer in range.`);
}

function programInteger(value: number, label: string, minimum = 0, maximum = MAX_AMOUNT): void {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum)
    throw new RewardsRuleError("INVALID_PROGRAM", `${label} is outside the supported range.`);
}

function assertCurrency(currency: string, programCurrency: string): number {
  if (currency !== programCurrency)
    throw new RewardsRuleError("CURRENCY_MISMATCH", "Rewards cannot combine currencies.");
  try {
    return currencyMinorDigits(currency);
  } catch {
    throw new RewardsRuleError("INVALID_INPUT", "The currency code is unsupported.");
  }
}

function uniqueNonempty(values: readonly string[], label: string): void {
  if (values.some((value) => !value.trim()) || new Set(values).size !== values.length)
    throw new RewardsRuleError("INVALID_PROGRAM", `${label} must contain unique nonempty values.`);
}

/** Validates a versioned synthetic or approved rewards configuration. */
export function validateRewardProgram(program: RewardProgram): void {
  if (!program.id.trim()) throw new RewardsRuleError("INVALID_PROGRAM", "Program ID is required.");
  programInteger(program.version, "Program version", 1);
  try {
    currencyMinorDigits(program.currency);
  } catch {
    throw new RewardsRuleError("INVALID_PROGRAM", "Program currency is unsupported.");
  }
  programInteger(program.pointsPerCurrencyUnit, "Points per currency unit", 1);
  programInteger(program.baseMultiplierBps, "Base multiplier", 1, 100_000);
  programInteger(program.pointValueMinorNumerator, "Point value numerator", 1);
  programInteger(program.pointValueMinorDenominator, "Point value denominator", 1);
  programInteger(program.minRedemptionPoints, "Minimum redemption", 1);
  programInteger(program.maxRedemptionPoints, "Maximum redemption", program.minRedemptionPoints);
  programInteger(program.maxRedemptionBps, "Redemption cap", 1, 10_000);
  if (
    program.expirationDays !== null &&
    (!Number.isSafeInteger(program.expirationDays) ||
      program.expirationDays < 1 ||
      program.expirationDays > 36_500)
  )
    throw new RewardsRuleError(
      "INVALID_PROGRAM",
      "Points expiration must be between 1 and 36,500 days.",
    );
  uniqueNonempty(program.eligiblePropertyIds, "Eligible properties");
  uniqueNonempty(program.eligibleCategories, "Eligible categories");
  if (program.tiers.length === 0)
    throw new RewardsRuleError("INVALID_PROGRAM", "At least one membership tier is required.");
  uniqueNonempty(
    program.tiers.map((tier) => tier.id),
    "Tier IDs",
  );
  uniqueNonempty(
    program.tiers.map((tier) => tier.name.trim().toLowerCase()),
    "Tier names",
  );
  let previousStays = -1;
  let previousSpend = -1;
  for (const tier of program.tiers) {
    if (!tier.name.trim()) throw new RewardsRuleError("INVALID_PROGRAM", "Tier name is required.");
    programInteger(tier.minCompletedStays, "Tier completed-stay threshold");
    programInteger(tier.minLifetimeSpendMinor, "Tier spend threshold");
    if (tier.minCompletedStays < previousStays || tier.minLifetimeSpendMinor < previousSpend)
      throw new RewardsRuleError(
        "INVALID_PROGRAM",
        "Tier qualification thresholds must be ordered.",
      );
    previousStays = tier.minCompletedStays;
    previousSpend = tier.minLifetimeSpendMinor;
  }
}

export type EarnPointsInput = {
  sourceEventId: string;
  eventKind: string;
  bookingStatus: string;
  isDemo: boolean;
  currency: string;
  eligibleSpendMinor: number;
  propertyId: string;
  category: string;
  promotionMultiplierBps?: number;
};

export type EarnPointsResult =
  | { awarded: false; reason: "not_completed" | "demo_booking" | "ineligible" | "below_one_point" }
  | {
      awarded: true;
      points: number;
      currency: string;
      sourceEventId: string;
      idempotencyKey: string;
    };

/** Plans points from a trusted completion event and immutable eligible-spend snapshot. */
export function calculateEarnedPoints(
  program: RewardProgram,
  input: EarnPointsInput,
): EarnPointsResult {
  validateRewardProgram(program);
  integer(input.eligibleSpendMinor, "Eligible spend");
  if (!input.sourceEventId.trim())
    throw new RewardsRuleError("INVALID_INPUT", "A trusted source event ID is required.");
  if (input.eventKind !== "booking_completed" || input.bookingStatus !== "completed")
    return { awarded: false, reason: "not_completed" };
  if (input.isDemo) return { awarded: false, reason: "demo_booking" };
  const digits = assertCurrency(input.currency, program.currency);
  if (
    input.eligibleSpendMinor === 0 ||
    (program.eligiblePropertyIds.length > 0 &&
      !program.eligiblePropertyIds.includes(input.propertyId)) ||
    (program.eligibleCategories.length > 0 && !program.eligibleCategories.includes(input.category))
  )
    return { awarded: false, reason: "ineligible" };

  const promotionMultiplierBps = input.promotionMultiplierBps ?? 10_000;
  integer(promotionMultiplierBps, "Promotion multiplier", 100_000);
  const numerator =
    BigInt(input.eligibleSpendMinor) *
    BigInt(program.pointsPerCurrencyUnit) *
    BigInt(program.baseMultiplierBps) *
    BigInt(promotionMultiplierBps);
  const denominator = 10n ** BigInt(digits) * BASIS_POINTS * BASIS_POINTS;
  const points = numerator / denominator;
  if (points === 0n) return { awarded: false, reason: "below_one_point" };
  if (points > BigInt(MAX_AMOUNT))
    throw new RewardsRuleError("INVALID_INPUT", "Earned points exceed the supported balance.");
  return {
    awarded: true,
    points: Number(points),
    currency: program.currency,
    sourceEventId: input.sourceEventId,
    idempotencyKey: `rewards:earn:${program.id}:v${program.version}:${input.sourceEventId}`,
  };
}

/** Tier thresholds are currency-specific; lifetime spend from another currency is rejected. */
export function membershipTier(
  program: RewardProgram,
  input: { completedStays: number; lifetimeSpendMinor: number; currency: string },
): RewardTier | null {
  validateRewardProgram(program);
  integer(input.completedStays, "Completed stays");
  integer(input.lifetimeSpendMinor, "Lifetime spend");
  assertCurrency(input.currency, program.currency);
  let selected: RewardTier | null = null;
  for (const tier of program.tiers) {
    if (
      input.completedStays >= tier.minCompletedStays &&
      input.lifetimeSpendMinor >= tier.minLifetimeSpendMinor
    )
      selected = tier;
  }
  return selected;
}

export type RedemptionResult =
  | {
      allowed: false;
      reason:
        | "currency_mismatch"
        | "invalid_points"
        | "insufficient_points"
        | "outside_limits"
        | "zero_value";
    }
  | { allowed: true; points: number; discountMinor: number; currency: string };

/** Calculates a redemption preview. A database transaction must recheck balance and limits. */
export function previewPointRedemption(
  program: RewardProgram,
  input: {
    requestedPoints: number;
    availablePoints: number;
    eligibleSubtotalMinor: number;
    currency: string;
  },
): RedemptionResult {
  validateRewardProgram(program);
  for (const [value, label] of [
    [input.requestedPoints, "Requested points"],
    [input.availablePoints, "Available points"],
    [input.eligibleSubtotalMinor, "Eligible subtotal"],
  ] as const)
    integer(value, label);
  if (input.currency !== program.currency) return { allowed: false, reason: "currency_mismatch" };
  if (input.requestedPoints === 0 || input.eligibleSubtotalMinor === 0)
    return { allowed: false, reason: "invalid_points" };
  if (input.requestedPoints > input.availablePoints)
    return { allowed: false, reason: "insufficient_points" };
  if (input.requestedPoints < program.minRedemptionPoints)
    return { allowed: false, reason: "outside_limits" };

  const capMinor =
    (BigInt(input.eligibleSubtotalMinor) * BigInt(program.maxRedemptionBps)) / BASIS_POINTS;
  const pointsAllowedByValue =
    (capMinor * BigInt(program.pointValueMinorDenominator)) /
    BigInt(program.pointValueMinorNumerator);
  const pointsLimit = Math.min(
    program.maxRedemptionPoints,
    Number(pointsAllowedByValue > BigInt(MAX_AMOUNT) ? BigInt(MAX_AMOUNT) : pointsAllowedByValue),
  );
  if (input.requestedPoints > pointsLimit) return { allowed: false, reason: "outside_limits" };
  const discount =
    (BigInt(input.requestedPoints) * BigInt(program.pointValueMinorNumerator)) /
    BigInt(program.pointValueMinorDenominator);
  if (discount < 1n) return { allowed: false, reason: "zero_value" };
  return {
    allowed: true,
    points: input.requestedPoints,
    discountMinor: Number(discount),
    currency: program.currency,
  };
}

/** Cumulative refund reversal avoids rounding each partial refund independently. */
export function refundedPointsToReverse(input: {
  originalEarnedPoints: number;
  originalEligibleSpendMinor: number;
  cumulativeRefundedMinor: number;
}): number {
  integer(input.originalEarnedPoints, "Original earned points");
  integer(input.originalEligibleSpendMinor, "Original eligible spend");
  integer(input.cumulativeRefundedMinor, "Cumulative refunded amount");
  if (
    input.originalEarnedPoints === 0 ||
    input.originalEligibleSpendMinor === 0 ||
    input.cumulativeRefundedMinor > input.originalEligibleSpendMinor
  )
    throw new RewardsRuleError("INVALID_INPUT", "Refund reversal inputs are inconsistent.");
  if (input.cumulativeRefundedMinor === input.originalEligibleSpendMinor)
    return input.originalEarnedPoints;
  return Number(
    (BigInt(input.originalEarnedPoints) * BigInt(input.cumulativeRefundedMinor)) /
      BigInt(input.originalEligibleSpendMinor),
  );
}

export type ReferralCampaign = {
  id: string;
  version: number;
  currency: string;
  startsOn: string;
  endsOn: string;
  minimumEligibleSpendMinor: number;
  referrerRewardMinor: number;
  referredRewardMinor: number;
  maxReferralsPerCustomer: number;
  totalBudgetMinor: number;
  eligiblePropertyIds: readonly string[];
};

export type ReferralEligibilityReason =
  | "self_referral"
  | "wrong_booking_customer"
  | "not_completed"
  | "demo_booking"
  | "not_first_completed_stay"
  | "prior_claim"
  | "currency_mismatch"
  | "outside_campaign"
  | "ineligible_property"
  | "below_minimum_spend"
  | "referral_limit"
  | "budget_exceeded";

export type ReferralQualificationResult =
  | { eligible: false; reason: ReferralEligibilityReason }
  | {
      eligible: true;
      currency: string;
      referrerRewardMinor: number;
      referredRewardMinor: number;
      idempotencyKeyReferrer: string;
      idempotencyKeyReferred: string;
    };

function sameIdentity(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function validDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00.000Z`)) &&
    new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  );
}

export function validateReferralCampaign(campaign: ReferralCampaign): void {
  if (!campaign.id.trim())
    throw new RewardsRuleError("INVALID_PROGRAM", "Campaign ID is required.");
  programInteger(campaign.version, "Campaign version", 1);
  try {
    currencyMinorDigits(campaign.currency);
  } catch {
    throw new RewardsRuleError("INVALID_PROGRAM", "Campaign currency is unsupported.");
  }
  if (
    !validDate(campaign.startsOn) ||
    !validDate(campaign.endsOn) ||
    campaign.startsOn > campaign.endsOn
  )
    throw new RewardsRuleError("INVALID_PROGRAM", "Campaign dates are invalid.");
  programInteger(campaign.minimumEligibleSpendMinor, "Campaign minimum spend");
  programInteger(campaign.referrerRewardMinor, "Referrer reward");
  programInteger(campaign.referredRewardMinor, "Referred customer reward");
  programInteger(campaign.maxReferralsPerCustomer, "Referral limit", 1);
  programInteger(campaign.totalBudgetMinor, "Campaign budget", 1);
  if (campaign.referrerRewardMinor + campaign.referredRewardMinor > campaign.totalBudgetMinor)
    throw new RewardsRuleError("INVALID_PROGRAM", "Campaign budget cannot fund one qualification.");
  uniqueNonempty(campaign.eligiblePropertyIds, "Referral properties");
}

/** Evaluates one synthetic or server-sourced qualification snapshot without side effects. */
export function evaluateReferralQualification(
  campaign: ReferralCampaign,
  input: {
    referrerUserId: string;
    referredUserId: string;
    bookingUserId: string;
    bookingId: string;
    sourceEventId: string;
    eventKind: string;
    bookingStatus: string;
    isDemo: boolean;
    isFirstCompletedStay: boolean;
    hasPriorClaim: boolean;
    qualifiedOn: string;
    currency: string;
    eligibleSpendMinor: number;
    propertyId: string;
    qualifiedReferralCount: number;
    committedBudgetMinor: number;
  },
): ReferralQualificationResult {
  validateReferralCampaign(campaign);
  for (const [value, label] of [
    [input.eligibleSpendMinor, "Eligible spend"],
    [input.qualifiedReferralCount, "Qualified referral count"],
    [input.committedBudgetMinor, "Committed campaign budget"],
  ] as const)
    integer(value, label);
  if (
    !input.referrerUserId.trim() ||
    !input.referredUserId.trim() ||
    !input.bookingId.trim() ||
    !input.sourceEventId.trim()
  )
    throw new RewardsRuleError("INVALID_INPUT", "Referral identity and source IDs are required.");
  if (sameIdentity(input.referrerUserId, input.referredUserId))
    return { eligible: false, reason: "self_referral" };
  if (!sameIdentity(input.bookingUserId, input.referredUserId))
    return { eligible: false, reason: "wrong_booking_customer" };
  if (input.eventKind !== "booking_completed" || input.bookingStatus !== "completed")
    return { eligible: false, reason: "not_completed" };
  if (input.isDemo) return { eligible: false, reason: "demo_booking" };
  if (!input.isFirstCompletedStay) return { eligible: false, reason: "not_first_completed_stay" };
  if (input.hasPriorClaim) return { eligible: false, reason: "prior_claim" };
  if (input.currency !== campaign.currency) return { eligible: false, reason: "currency_mismatch" };
  if (
    !validDate(input.qualifiedOn) ||
    input.qualifiedOn < campaign.startsOn ||
    input.qualifiedOn > campaign.endsOn
  )
    return { eligible: false, reason: "outside_campaign" };
  if (
    campaign.eligiblePropertyIds.length > 0 &&
    !campaign.eligiblePropertyIds.includes(input.propertyId)
  )
    return { eligible: false, reason: "ineligible_property" };
  if (input.eligibleSpendMinor < campaign.minimumEligibleSpendMinor)
    return { eligible: false, reason: "below_minimum_spend" };
  if (input.qualifiedReferralCount >= campaign.maxReferralsPerCustomer)
    return { eligible: false, reason: "referral_limit" };
  const totalReward = campaign.referrerRewardMinor + campaign.referredRewardMinor;
  if (input.committedBudgetMinor + totalReward > campaign.totalBudgetMinor)
    return { eligible: false, reason: "budget_exceeded" };
  const keyBase = `referral:${campaign.id}:v${campaign.version}:${input.bookingId}:${input.sourceEventId}`;
  return {
    eligible: true,
    currency: campaign.currency,
    referrerRewardMinor: campaign.referrerRewardMinor,
    referredRewardMinor: campaign.referredRewardMinor,
    idempotencyKeyReferrer: `${keyBase}:${input.referrerUserId}`,
    idempotencyKeyReferred: `${keyBase}:${input.referredUserId}`,
  };
}
