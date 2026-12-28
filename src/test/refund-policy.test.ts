import { describe, expect, it } from "vitest";
import { cancellationRefundEligibility } from "@/lib/refund-policy";

const arrival = "2027-01-20T15:00:00.000Z";
const base = {
  bookingTotalMinor: 10_001,
  capturedMinor: 8_000,
  completedRefundMinor: 1_000,
  reservedRefundMinor: 500,
  arrivalAt: arrival,
};

describe("cancellation refund eligibility", () => {
  it("uses booked-policy boundaries and rounds down in minor units", () => {
    expect(
      cancellationRefundEligibility({
        ...base,
        policy: "flexible",
        effectiveAt: "2027-01-19T15:00:00.000Z",
      }).policyCapMinor,
    ).toBe(10_001);
    expect(
      cancellationRefundEligibility({
        ...base,
        policy: "flexible",
        effectiveAt: "2027-01-19T15:00:00.001Z",
      }).maximumMinor,
    ).toBe(0);
    expect(
      cancellationRefundEligibility({
        ...base,
        policy: "moderate",
        effectiveAt: "2027-01-15T15:00:00.000Z",
      }).policyCapMinor,
    ).toBe(10_001);
    expect(
      cancellationRefundEligibility({
        ...base,
        policy: "moderate",
        effectiveAt: "2027-01-15T15:00:00.001Z",
      }).policyCapMinor,
    ).toBe(5_000);
    expect(
      cancellationRefundEligibility({
        ...base,
        policy: "strict",
        effectiveAt: "2027-01-06T15:00:00.000Z",
      }).policyCapMinor,
    ).toBe(5_000);
  });

  it("caps a policy entitlement by captured money and existing reservations", () => {
    expect(
      cancellationRefundEligibility({
        ...base,
        policy: "moderate",
        effectiveAt: "2027-01-15T15:00:00.001Z",
      }),
    ).toMatchObject({ eligible: true, policyCapMinor: 5_000, maximumMinor: 3_500 });
  });

  it("fails closed for malformed, unknown, and over-refunded ledgers", () => {
    expect(
      cancellationRefundEligibility({
        ...base,
        policy: "moderate",
        effectiveAt: "bad",
      }).reason,
    ).toBe("invalid_ledger");
    expect(
      cancellationRefundEligibility({
        ...base,
        policy: "unknown" as "moderate",
        effectiveAt: "2027-01-15T15:00:00.001Z",
      }).reason,
    ).toBe("unknown_policy");
    expect(
      cancellationRefundEligibility({
        ...base,
        completedRefundMinor: 8_000,
        reservedRefundMinor: 1,
        policy: "moderate",
        effectiveAt: "2027-01-15T15:00:00.001Z",
      }).reason,
    ).toBe("ledger_over_refunded");
  });
});
