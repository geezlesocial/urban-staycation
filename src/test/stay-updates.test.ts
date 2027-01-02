import { describe, expect, it } from "vitest";
import { customerStayUpdates } from "@/lib/stay-updates";

describe("customerStayUpdates", () => {
  it("returns safe booking activity in reverse chronological order", () => {
    const updates = customerStayUpdates([
      {
        reference: "MUS-ABCD1234",
        arrival: "2026-12-30",
        departure: "2027-01-02",
        booking_events: [
          { id: 1, to_status: "pending_request", created_at: "2026-12-20T10:00:00Z" },
          { id: 2, to_status: "confirmed", created_at: "2026-12-21T10:00:00Z" },
          { id: 3, to_status: "unknown-internal-state", created_at: "2026-12-22T10:00:00Z" },
        ],
      },
    ]);

    expect(updates.map(({ title }) => title)).toEqual([
      "Reservation updated",
      "Stay confirmed",
      "Booking request sent",
    ]);
    expect(updates[0]).toMatchObject({
      id: "MUS-ABCD1234:3",
      reference: "MUS-ABCD1234",
      arrival: "2026-12-30",
      departure: "2027-01-02",
    });
    expect(JSON.stringify(updates)).not.toContain("unknown-internal-state");
  });

  it("handles bookings without events and uses stable ordering for equal timestamps", () => {
    const result = customerStayUpdates([
      {
        reference: "MUS-ZZZZ9999",
        arrival: "2026-12-30",
        departure: "2027-01-02",
        booking_events: [{ id: 2, to_status: "confirmed", created_at: "2026-12-21T10:00:00Z" }],
      },
      {
        reference: "MUS-AAAA1111",
        arrival: "2026-12-30",
        departure: "2027-01-02",
        booking_events: [{ id: 1, to_status: "cancelled", created_at: "2026-12-21T10:00:00Z" }],
      },
      {
        reference: "MUS-NONE0000",
        arrival: "2026-12-30",
        departure: "2027-01-02",
        booking_events: [],
      },
    ]);

    expect(result.map(({ id }) => id)).toEqual(["MUS-AAAA1111:1", "MUS-ZZZZ9999:2"]);
  });
});
