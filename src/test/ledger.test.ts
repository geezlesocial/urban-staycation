import { describe, expect, it } from "vitest";
import { ledgerAmounts, refundEligibility } from "@/lib/ledger";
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
});
