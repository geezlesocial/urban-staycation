import { describe, expect, it } from "vitest";
import { paymentActivityDocument } from "@/lib/payment-activity";
import { formatMinorAmount } from "@/lib/currency";

describe("payment activity records", () => {
  it("exports the persisted ledger state without claiming a tax invoice or settlement proof", () => {
    const document = paymentActivityDocument({
      reference: "MUS-ABCD1234",
      kind: "deposit",
      status: "paid",
      amountMinor: 12500,
      currency: "PHP",
      provider: "paymongo",
      createdAt: "2026-12-27T10:00:00.000Z",
    });

    expect(document).toContain("Booking reference: MUS-ABCD1234");
    expect(document).toContain("Ledger status: paid");
    expect(document).toContain(`Amount: ${formatMinorAmount(12500, "PHP")}`);
    expect(document).toContain("not a tax invoice");
    expect(document).toContain("proof of funds transfer");
  });
});
