import { describe, expect, it } from "vitest";
import {
  calculateEarnedPoints,
  evaluateReferralQualification,
  membershipTier,
  previewPointRedemption,
  refundedPointsToReverse,
  RewardsRuleError,
  validateReferralCampaign,
  validateRewardProgram,
  type ReferralCampaign,
  type RewardProgram,
} from "@/lib/rewards";

const program: RewardProgram = {
  id: "urban-rewards",
  version: 2,
  currency: "PHP",
  pointsPerCurrencyUnit: 1,
  baseMultiplierBps: 10_000,
  pointValueMinorNumerator: 100,
  pointValueMinorDenominator: 100,
  minRedemptionPoints: 100,
  maxRedemptionPoints: 10_000,
  maxRedemptionBps: 2_500,
  expirationDays: 365,
  eligiblePropertyIds: ["property-a"],
  eligibleCategories: ["accommodation"],
  tiers: [
    { id: "member", name: "Member", minCompletedStays: 0, minLifetimeSpendMinor: 0 },
    { id: "silver", name: "Silver", minCompletedStays: 3, minLifetimeSpendMinor: 5_000_000 },
    { id: "gold", name: "Gold", minCompletedStays: 8, minLifetimeSpendMinor: 12_000_000 },
  ],
};

const campaign: ReferralCampaign = {
  id: "launch-2027",
  version: 1,
  currency: "PHP",
  startsOn: "2027-01-01",
  endsOn: "2027-12-31",
  minimumEligibleSpendMinor: 500_000,
  referrerRewardMinor: 20_000,
  referredRewardMinor: 20_000,
  maxReferralsPerCustomer: 5,
  totalBudgetMinor: 1_000_000,
  eligiblePropertyIds: ["property-a"],
};

const referralInput = {
  referrerUserId: "customer-a",
  referredUserId: "customer-b",
  bookingUserId: "customer-b",
  bookingId: "booking-b1",
  sourceEventId: "event-b1-completed",
  eventKind: "booking_completed",
  bookingStatus: "completed",
  isDemo: false,
  isFirstCompletedStay: true,
  hasPriorClaim: false,
  qualifiedOn: "2027-03-01",
  currency: "PHP",
  eligibleSpendMinor: 600_000,
  propertyId: "property-a",
  qualifiedReferralCount: 0,
  committedBudgetMinor: 0,
};

describe("rewards rules", () => {
  it("validates versioned rules and requires a tier", () => {
    expect(() => validateRewardProgram(program)).not.toThrow();
    expect(() => validateRewardProgram({ ...program, tiers: [] })).toThrow(RewardsRuleError);
    expect(() =>
      validateRewardProgram({
        ...program,
        tiers: [...program.tiers].reverse(),
      }),
    ).toThrow(/ordered/);
  });

  it("awards points only from a qualifying completed, non-demo booking event", () => {
    const input = {
      sourceEventId: "event-1",
      eventKind: "booking_completed",
      bookingStatus: "completed",
      isDemo: false,
      currency: "PHP",
      eligibleSpendMinor: 1_250_000,
      propertyId: "property-a",
      category: "accommodation",
    };
    expect(calculateEarnedPoints(program, input)).toMatchObject({
      awarded: true,
      points: 12_500,
      idempotencyKey: "rewards:earn:urban-rewards:v2:event-1",
    });
    expect(calculateEarnedPoints(program, { ...input, bookingStatus: "pending" })).toMatchObject({
      awarded: false,
      reason: "not_completed",
    });
    expect(calculateEarnedPoints(program, { ...input, isDemo: true })).toMatchObject({
      awarded: false,
      reason: "demo_booking",
    });
    expect(
      calculateEarnedPoints(program, {
        ...input,
        propertyId: "property-b",
      }),
    ).toMatchObject({ awarded: false, reason: "ineligible" });
    expect(() =>
      calculateEarnedPoints(program, {
        ...input,
        currency: "USD",
      }),
    ).toThrow(RewardsRuleError);
  });

  it("uses integer arithmetic for promotion multipliers and fractional currencies", () => {
    expect(
      calculateEarnedPoints(
        { ...program, currency: "JPY" },
        {
          sourceEventId: "jpy-event",
          eventKind: "booking_completed",
          bookingStatus: "completed",
          isDemo: false,
          currency: "JPY",
          eligibleSpendMinor: 250,
          propertyId: "property-a",
          category: "accommodation",
          promotionMultiplierBps: 15_000,
        },
      ),
    ).toMatchObject({ awarded: true, points: 375, currency: "JPY" });
  });

  it("selects the highest tier supported by stays and same-currency spend", () => {
    expect(
      membershipTier(program, {
        completedStays: 4,
        lifetimeSpendMinor: 5_000_000,
        currency: "PHP",
      })?.id,
    ).toBe("silver");
    expect(
      membershipTier(program, {
        completedStays: 20,
        lifetimeSpendMinor: 20_000_000,
        currency: "PHP",
      })?.id,
    ).toBe("gold");
    expect(() =>
      membershipTier(program, {
        completedStays: 20,
        lifetimeSpendMinor: 20_000_000,
        currency: "USD",
      }),
    ).toThrow(RewardsRuleError);
  });

  it("previews capped redemption without mutating a balance", () => {
    expect(
      previewPointRedemption(program, {
        requestedPoints: 200,
        availablePoints: 500,
        eligibleSubtotalMinor: 5_000,
        currency: "PHP",
      }),
    ).toEqual({ allowed: true, points: 200, discountMinor: 200, currency: "PHP" });
    expect(
      previewPointRedemption(program, {
        requestedPoints: 300,
        availablePoints: 500,
        eligibleSubtotalMinor: 1_000,
        currency: "PHP",
      }),
    ).toMatchObject({ allowed: false, reason: "outside_limits" });
    expect(
      previewPointRedemption(program, {
        requestedPoints: 200,
        availablePoints: 100,
        eligibleSubtotalMinor: 5_000,
        currency: "PHP",
      }),
    ).toMatchObject({ allowed: false, reason: "insufficient_points" });
  });

  it("reverses cumulative partial refunds with an exact full-refund reversal", () => {
    const original = { originalEarnedPoints: 1_000, originalEligibleSpendMinor: 10_000 };
    expect(refundedPointsToReverse({ ...original, cumulativeRefundedMinor: 3_333 })).toBe(333);
    expect(refundedPointsToReverse({ ...original, cumulativeRefundedMinor: 6_667 })).toBe(666);
    expect(refundedPointsToReverse({ ...original, cumulativeRefundedMinor: 10_000 })).toBe(1_000);
    expect(() => refundedPointsToReverse({ ...original, cumulativeRefundedMinor: 10_001 })).toThrow(
      RewardsRuleError,
    );
  });
});

describe("referral qualification rules", () => {
  it("validates the synthetic campaign and qualifies a first completed stay", () => {
    expect(() => validateReferralCampaign(campaign)).not.toThrow();
    expect(evaluateReferralQualification(campaign, referralInput)).toMatchObject({
      eligible: true,
      referrerRewardMinor: 20_000,
      referredRewardMinor: 20_000,
      idempotencyKeyReferrer: expect.stringContaining("customer-a"),
      idempotencyKeyReferred: expect.stringContaining("customer-b"),
    });
  });

  it.each([
    ["self referral", { referrerUserId: "customer-b" }, "self_referral"],
    [
      "self referral with normalized identity casing",
      { referredUserId: "CUSTOMER-A", bookingUserId: "CUSTOMER-A" },
      "self_referral",
    ],
    ["not a completion event", { eventKind: "booking_approved" }, "not_completed"],
    ["demo booking", { isDemo: true }, "demo_booking"],
    ["repeat guest", { isFirstCompletedStay: false }, "not_first_completed_stay"],
    ["prior claim", { hasPriorClaim: true }, "prior_claim"],
    ["outside date range", { qualifiedOn: "2028-01-01" }, "outside_campaign"],
    ["wrong property", { propertyId: "property-b" }, "ineligible_property"],
    ["minimum spend", { eligibleSpendMinor: 499_999 }, "below_minimum_spend"],
    ["customer cap", { qualifiedReferralCount: 5 }, "referral_limit"],
    ["campaign budget", { committedBudgetMinor: 980_001 }, "budget_exceeded"],
  ] as const)("rejects %s", (_label, changes, reason) => {
    expect(evaluateReferralQualification(campaign, { ...referralInput, ...changes })).toEqual({
      eligible: false,
      reason,
    });
  });

  it("requires the booking customer and trusted IDs to match", () => {
    expect(
      evaluateReferralQualification(campaign, {
        ...referralInput,
        bookingUserId: "customer-a",
      }),
    ).toMatchObject({ eligible: false, reason: "wrong_booking_customer" });
    expect(() =>
      evaluateReferralQualification(campaign, { ...referralInput, sourceEventId: "  " }),
    ).toThrow(RewardsRuleError);
  });
});
