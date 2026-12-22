import { describe, expect, it } from "vitest";
import { availableAmendmentUnitIds } from "@/lib/amendment-availability";
import {
  acceptedBookingAmendmentSchema,
  bookingAmendmentInputSchema,
} from "@/lib/booking-amendment-input";

const ownUnit = "00000000-0000-4000-8000-000000000001";
const openUnit = "00000000-0000-4000-8000-000000000002";
const occupiedUnit = "00000000-0000-4000-8000-000000000003";
const reference = "MUS-12345678";
const request = {
  reference,
  arrival: "2030-05-10",
  departure: "2030-05-13",
  adults: 2,
  children: 1,
  infants: 0,
  unitIds: [ownUnit],
};

describe("transactional reservation amendment input", () => {
  it("accepts bounded valid customer changes and rejects invalid or duplicate selections", () => {
    expect(bookingAmendmentInputSchema.parse(request)).toEqual(request);
    expect(
      bookingAmendmentInputSchema.safeParse({ ...request, unitIds: [ownUnit, ownUnit] }).success,
    ).toBe(false);
    expect(bookingAmendmentInputSchema.safeParse({ ...request, adults: 0 }).success).toBe(false);
    expect(
      bookingAmendmentInputSchema.safeParse({ ...request, departure: "2030-02-30" }).success,
    ).toBe(false);
    expect(
      bookingAmendmentInputSchema.safeParse({ ...request, reference: "untrusted" }).success,
    ).toBe(false);
  });

  it("requires a revision and explicit, valid currency and amount acceptance", () => {
    const accepted = {
      ...request,
      expectedUpdatedAt: "2030-05-01T10:00:00.000Z",
      acceptedTotalMinor: 123456,
      acceptedCurrency: "PHP",
    };
    expect(acceptedBookingAmendmentSchema.parse(accepted)).toEqual(accepted);
    expect(
      acceptedBookingAmendmentSchema.safeParse({ ...accepted, acceptedTotalMinor: -1 }).success,
    ).toBe(false);
    expect(
      acceptedBookingAmendmentSchema.safeParse({ ...accepted, acceptedCurrency: "php" }).success,
    ).toBe(false);
    expect(
      acceptedBookingAmendmentSchema.safeParse({ ...accepted, expectedUpdatedAt: "stale" }).success,
    ).toBe(false);
  });
});

describe("amendment quote availability", () => {
  it("ignores only the current booking and expired holds, while honoring maintenance and live bookings", () => {
    const now = Date.parse("2030-05-01T10:00:00.000Z");
    const available = availableAmendmentUnitIds(
      [ownUnit, openUnit, occupiedUnit],
      [
        { unit_id: ownUnit, booking_id: "current-booking", expires_at: null },
        { unit_id: occupiedUnit, booking_id: "another-booking", expires_at: null },
        {
          unit_id: openUnit,
          booking_id: "expired-hold",
          expires_at: "2030-05-01T09:59:59.000Z",
        },
        { unit_id: openUnit, booking_id: null, expires_at: null },
      ],
      "current-booking",
      now,
    );
    expect(available).toEqual([ownUnit]);
  });

  it("treats malformed expiration values as occupied and ignores unrelated units", () => {
    expect(
      availableAmendmentUnitIds(
        [openUnit],
        [
          { unit_id: openUnit, booking_id: "unknown-hold", expires_at: "not-a-time" },
          { unit_id: "unrelated", booking_id: null, expires_at: null },
        ],
        "current-booking",
        Date.parse("2030-05-01T10:00:00.000Z"),
      ),
    ).toEqual([]);
  });
});
