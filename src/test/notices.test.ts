import { describe, expect, it } from "vitest";
import { bookingUpdates, noticeTemplates } from "@/lib/notices";
describe("In-app updates", () => {
  const stay = {
    status: "confirmed",
    arrival: "2027-01-01",
    departure: "2027-01-02",
    property: { timezone: "Asia/Manila" },
    serverNow: "2026-12-31T18:00:00Z",
    events: [],
    payments: [],
  };
  it("uses local dates and suppresses reminders on cancellation or check-in", () => {
    expect(bookingUpdates(stay)).toEqual([noticeTemplates.instructions, noticeTemplates.departure]);
    expect(bookingUpdates({ ...stay, events: [{ status: "checked_in" }] })).toEqual([
      noticeTemplates.departure,
    ]);
    expect(bookingUpdates({ ...stay, status: "cancelled" })).toEqual([noticeTemplates.cancelled]);
  });
  it("deduplicates updates, labels sandbox events and distinguishes pending refunds", () => {
    const payment = { provider: "paymongo", kind: "deposit", status: "paid" };
    expect(
      bookingUpdates({
        ...stay,
        status: "hold",
        payments: [payment, payment, { provider: "manual", kind: "refund", status: "pending" }],
      }),
    ).toEqual(["Sandbox only · " + noticeTemplates.payment_paid, noticeTemplates.refund_pending]);
  });
});
