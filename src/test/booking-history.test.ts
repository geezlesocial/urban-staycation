import { describe, expect, it } from "vitest";
import {
  BOOKING_HISTORY_FILTERS,
  bookingHistoryCriteria,
  formatBookingHistoryTime,
  guestBookingHistory,
  latestBookingHistoryEvent,
  propertyLocalDate,
} from "@/lib/booking-history";

const manilaProperty = "9c3b2f3d-55e9-4b02-9c3b-49e7498fba02";
const londonProperty = "7d2bdc83-d667-41ab-8644-f8ea0a0f2f52";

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

  it("filters upcoming stays using each property's local calendar date", () => {
    expect(
      bookingHistoryCriteria(
        "upcoming",
        new Map([
          [manilaProperty, "2026-12-28"],
          [londonProperty, "2026-12-27"],
        ]),
      ),
    ).toEqual({
      statuses: ["hold", "pending_request", "awaiting_payment", "confirmed"],
      propertyDateFilter: [
        `and(property_id.eq.${manilaProperty},status.neq.confirmed)`,
        `and(property_id.eq.${manilaProperty},status.eq.confirmed,arrival.gt.2026-12-28)`,
        `and(property_id.eq.${londonProperty},status.neq.confirmed)`,
        `and(property_id.eq.${londonProperty},status.eq.confirmed,arrival.gt.2026-12-27)`,
      ].join(","),
    });
  });

  it("keeps overdue checked-in stays active and bounds confirmed stays by local dates", () => {
    expect(bookingHistoryCriteria("active", new Map([[manilaProperty, "2026-12-28"]]))).toEqual({
      statuses: ["confirmed", "checked_in"],
      propertyDateFilter: [
        `and(property_id.eq.${manilaProperty},status.eq.checked_in)`,
        `and(property_id.eq.${manilaProperty},status.eq.confirmed,arrival.lte.2026-12-28,departure.gt.2026-12-28)`,
      ].join(","),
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

  it("returns an allowlisted status timeline and never projects private event notes", () => {
    const events = [
      {
        to_status: "confirmed",
        created_at: "2026-12-20T10:00:00Z",
        note: "Internal staff-only note",
        actor_id: "private-actor-id",
      },
    ];
    const projected = guestBookingHistory(events);
    expect(projected).toEqual([{ status: "confirmed", at: "2026-12-20T10:00:00Z" }]);
    expect(JSON.stringify(projected)).not.toContain("staff-only");
    expect(JSON.stringify(projected)).not.toContain("private-actor-id");
  });

  it("formats booking history in the property's local timezone with a safe UTC fallback", () => {
    expect(formatBookingHistoryTime("2026-12-28T10:00:00.000Z", "Asia/Manila")).toBe(
      "28 Dec 2026, 18:00 (Asia/Manila)",
    );
    expect(formatBookingHistoryTime("2026-12-28T10:00:00.000Z", "Invalid/Zone")).toBe(
      "28 Dec 2026, 10:00 (UTC)",
    );
    expect(formatBookingHistoryTime("not-a-time", "UTC")).toBe("Time unavailable");
  });

  it("keeps completed and cancelled views tied to persisted terminal states", () => {
    expect(bookingHistoryCriteria("completed", new Map())).toEqual({
      statuses: ["completed"],
    });
    expect(bookingHistoryCriteria("cancelled", new Map())).toEqual({
      statuses: ["cancelled"],
    });
  });

  it("leaves the all-bookings query unfiltered", () => {
    expect(bookingHistoryCriteria("all", new Map())).toEqual({});
  });

  it("ignores malformed property IDs and calendar dates in filter construction", () => {
    expect(
      bookingHistoryCriteria(
        "active",
        new Map([
          ["not-a-uuid", "2026-12-28"],
          [manilaProperty, "not-a-date"],
        ]),
      ),
    ).toEqual({ statuses: ["confirmed", "checked_in"], propertyDateFilter: "" });
  });

  it("computes the property's local date and falls back to UTC for unknown zones", () => {
    const now = new Date("2026-12-29T16:30:00.000Z");
    expect(propertyLocalDate(now, "Asia/Manila")).toBe("2026-12-30");
    expect(propertyLocalDate(now, "Invalid/Zone")).toBe("2026-12-29");
  });
});
