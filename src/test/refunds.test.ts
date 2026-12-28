import { describe, expect, it } from "vitest";
import {
  decimalAmountToMinor,
  refundDashboardEnabled,
  refundRequestInput,
  refundReviewInput,
} from "@/lib/refunds";

const requestId = "00000000-0000-4000-8000-000000000001";
const paymentId = "00000000-0000-4000-8000-000000000002";

describe("refund dashboard input contracts", () => {
  it("fails closed until both the managed RPC and application policy are ready", () => {
    expect(refundDashboardEnabled(false, false)).toBe(false);
    expect(refundDashboardEnabled(true, false)).toBe(false);
    expect(refundDashboardEnabled(false, true)).toBe(false);
    expect(refundDashboardEnabled(true, true)).toBe(true);
  });

  it("converts currency amounts to minor units without rounding excess precision", () => {
    expect(decimalAmountToMinor("125.50", "USD")).toBe(12_550);
    expect(decimalAmountToMinor("125", "JPY")).toBe(125);
    expect(decimalAmountToMinor("1.234", "KWD")).toBe(1_234);
    expect(decimalAmountToMinor("1.234", "USD")).toBeNull();
    expect(decimalAmountToMinor("-1.00", "USD")).toBeNull();
    expect(decimalAmountToMinor("1e3", "USD")).toBeNull();
  });

  it("requires a bounded positive refund request and a reason", () => {
    const valid = {
      bookingId: requestId,
      idempotencyKey: paymentId,
      requestedAmountMinor: 12_500,
      reason: "The trip was cancelled and I am requesting a policy review.",
    };
    expect(refundRequestInput.parse(valid)).toEqual(valid);
    expect(refundRequestInput.safeParse({ ...valid, requestedAmountMinor: 0 }).success).toBe(false);
    expect(refundRequestInput.safeParse({ ...valid, reason: "short" }).success).toBe(false);
  });

  it("requires payment and amount for approval, and a written reason for decline", () => {
    const common = { requestId, expectedVersion: 1 };
    expect(
      refundReviewInput.safeParse({
        ...common,
        decision: "approve",
        paymentId,
        amountMinor: 1_250,
      }).success,
    ).toBe(true);
    expect(refundReviewInput.safeParse({ ...common, decision: "approve" }).success).toBe(false);
    expect(refundReviewInput.safeParse({ ...common, decision: "decline" }).success).toBe(false);
    expect(
      refundReviewInput.safeParse({
        ...common,
        decision: "decline",
        message: "The payment ledger does not meet the cancellation terms.",
      }).success,
    ).toBe(true);
  });
});
