import { describe, expect, it } from "vitest";
import {
  BOOKING_HISTORY_FILTERS,
  bookingHistoryCriteria,
  latestBookingHistoryEvent,
} from "@/lib/booking-history";

describe("booking history filters", () => {
  it("exposes all renter booking categories", () => {
    expect(BOOKING_HISTORY_FILTERS.map(({ id }) => id)).toEqual([
      "all",
      "upcoming",
      "active",
      "completed",
      "cancelled",
    ]);
  });

  it("filters upcoming stays by an open booking state and excludes today's confirmed stays", () => {
    expect(bookingHistoryCriteria("upcoming", "2026-12-27")).toEqual({
      statuses: ["hold", "pending_request", "awaiting_payment", "confirmed"],
      confirmedArrivalAfter: "2026-12-27",
    });
  });

  it("filters active stays to confirmed and checked-in reservations spanning today", () => {
    expect(bookingHistoryCriteria("active", "2026-12-27")).toEqual({
      statuses: ["confirmed", "checked_in"],
      arrivalOnOrBefore: "2026-12-27",
      departureAfter: "2026-12-27",
    });
  });

  it("returns only the latest status event without changing the source array", () => {
    const events = [
      { to_status: "confirmed", created_at: "2026-12-20T10:00:00Z" },
      { to_status: "checked_in", created_at: "2026-12-27T15:00:00Z" },
    ];
    expect(latestBookingHistoryEvent(events)).toEqual(events[1]);
    expect(events[0]?.to_status).toBe("confirmed");
    expect(latestBookingHistoryEvent([])).toBeNull();
  });

  it("keeps completed and cancelled views tied to persisted terminal states", () => {
    expect(bookingHistoryCriteria("completed", "2026-12-27")).toEqual({
      statuses: ["completed"],
    });
    expect(bookingHistoryCriteria("cancelled", "2026-12-27")).toEqual({
      statuses: ["cancelled"],
    });
  });

  it("leaves the all-bookings query unfiltered", () => {
    expect(bookingHistoryCriteria("all", "2026-12-27")).toEqual({});
  });
});
