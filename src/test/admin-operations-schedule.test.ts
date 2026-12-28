import { describe, expect, it } from "vitest";
import {
  buildOperationsSchedule,
  type OperationsScheduleSource,
} from "@/lib/admin-operations-schedule";

const booking = (overrides: Partial<OperationsScheduleSource> = {}): OperationsScheduleSource => ({
  id: crypto.randomUUID(),
  reference: "STAY-100",
  status: "confirmed",
  arrival: "2026-12-29",
  departure: "2027-01-02",
  guest_name: "Synthetic Guest",
  properties: { name: "City Home", timezone: "Asia/Singapore" },
  booking_units: [{ unit_name: "Suite 1" }],
  booking_events: [],
  ...overrides,
});

describe("administrator operations schedule", () => {
  it("uses each property’s local date and includes the 14-day window", () => {
    const rows = [
      booking({ reference: "STAY-101", arrival: "2026-12-29" }),
      booking({ reference: "STAY-102", arrival: "2027-01-11" }),
      booking({ reference: "STAY-103", arrival: "2027-01-12" }),
      booking({ reference: "STAY-104", arrival: "2026-12-28" }),
    ];
    const result = buildOperationsSchedule(rows, new Date("2026-12-28T16:00:00.000Z"));
    expect(result.arrivals.map((entry) => entry.reference)).toEqual(["STAY-101", "STAY-102"]);
  });

  it("shows checked-in departures and excludes pending, checked-out and already checked-in arrivals", () => {
    const rows = [
      booking({ reference: "ARRIVAL", arrival: "2026-12-29" }),
      booking({
        reference: "ALREADY-IN",
        booking_events: [{ to_status: "checked_in" }],
      }),
      booking({ reference: "PENDING", status: "pending_request" }),
      booking({ reference: "DEPARTURE", status: "checked_in", departure: "2026-12-30" }),
      booking({ reference: "PAST-DEPARTURE", status: "checked_in", departure: "2026-12-28" }),
      booking({ reference: "DONE", status: "checked_out", departure: "2026-12-30" }),
    ];
    const result = buildOperationsSchedule(rows, new Date("2026-12-28T16:00:00.000Z"));
    expect(result.arrivals.map((entry) => entry.reference)).toEqual(["ARRIVAL"]);
    expect(result.departures.map((entry) => entry.reference)).toEqual(["DEPARTURE"]);
  });

  it("sorts deterministically by local date, property and booking reference", () => {
    const rows = [
      booking({ reference: "B", properties: { name: "B Home", timezone: "Asia/Singapore" } }),
      booking({ reference: "A", properties: { name: "A Home", timezone: "Asia/Singapore" } }),
      booking({ reference: "EARLY", arrival: "2026-12-30" }),
    ];
    const result = buildOperationsSchedule(rows, new Date("2026-12-28T16:00:00.000Z"));
    expect(result.arrivals.map((entry) => entry.reference)).toEqual(["A", "B", "EARLY"]);
  });
});
