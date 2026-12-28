import { describe, expect, it } from "vitest";
import { bookingBalance, ledgerAmounts, refundEligibility } from "@/lib/ledger";
import { outstanding } from "@/lib/guest-actions";
describe("Provider ledger arithmetic", () => {
  const captured = { kind: "deposit", status: "paid", currency: "PHP", amountMinor: 10000 };
  const refund = { kind: "refund", status: "refunded", currency: "PHP", amountMinor: 3000 };
  it("separates captured, pending and completed money", () => {
    const result = ledgerAmounts("PHP", [
      captured,
      refund,
      { ...refund, status: "pending", amountMinor: 2000 },
    ]);
    expect(result).toMatchObject({
      collected: 10000,
      refunded: 3000,
      net: 7000,
      pendingRefund: 2000,
      maximumRefund: 5000,
      exceptions: 0,
    });
    expect(outstanding(15000, "PHP", [captured, refund])).toBe(8000);
    expect(refundEligibility("PHP", [captured, refund], 5000).allowed).toBe(true);
    expect(refundEligibility("PHP", [captured, refund], 7001).allowed).toBe(false);
  });
  it("refuses currency mix, repeated reversal and negative balances", () => {
    expect(ledgerAmounts("PHP", [captured, { ...refund, currency: "USD" }]).exceptions).toBe(1);
    expect(
      ledgerAmounts("PHP", [
        captured,
        refund,
        { ...captured, status: "refunded", amountMinor: 5000 },
      ]).maximumRefund,
    ).toBeNull();
    expect(outstanding(1000, "PHP", [captured])).toBeNull();
    expect(refundEligibility("PHP", [captured], 0).allowed).toBe(false);
    expect(ledgerAmounts("PHP", [{ ...captured, status: "unknown" }]).maximumRefund).toBeNull();
    expect(
      ledgerAmounts("PHP", [{ ...captured, amountMinor: Number.MAX_SAFE_INTEGER }, captured])
        .maximumRefund,
    ).toBeNull();
  });

  it("projects booking balances from recorded payments without posting a transaction", () => {
    expect(
      bookingBalance(15000, "PHP", [
        captured,
        refund,
        { kind: "balance", status: "pending", currency: "PHP", amountMinor: 3000 },
      ]),
    ).toEqual({
      status: "reconciled",
      totalMinor: 15000,
      capturedMinor: 10000,
      pendingCollectionMinor: 3000,
      refundedMinor: 3000,
      pendingRefundMinor: 0,
      netCollectedMinor: 7000,
      outstandingMinor: 8000,
      overCollectedMinor: 0,
      maximumAdditionalRefundMinor: 7000,
    });
  });

  it("flags over-collection and invalid or mixed-currency ledgers for review", () => {
    expect(bookingBalance(5000, "PHP", [captured])).toMatchObject({
      status: "over_collected",
      outstandingMinor: 0,
      overCollectedMinor: 5000,
    });
    expect(bookingBalance(10000, "PHP", [{ ...captured, currency: "USD" }])).toMatchObject({
      status: "review",
      exceptionCount: 1,
    });
    expect(bookingBalance(-1, "PHP", [])).toMatchObject({ status: "review" });
  });
});
