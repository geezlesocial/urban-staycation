import { describe, expect, it } from "vitest";
import { stayCalendar } from "@/lib/calendar";
describe("Private calendar export", () => {
  const booking = {
    reference: "MUS-12345678",
    arrival: "2027-10-31",
    departure: "2027-11-02",
    guestName: "Test Visitor",
  };
  it("uses local all-day dates with exclusive departure and omits guest data", () => {
    const content = stayCalendar(booking, new Date("2026-10-31T23:00:00Z"));
    expect(content).toContain(
      "DTSTAMP:20261031T230000Z\r\nDTSTART;VALUE=DATE:20271031\r\nDTEND;VALUE=DATE:20271102\r\n",
    );
    expect(content).not.toContain(booking.guestName);
  });
  it("prevents injected calendar fields and reversed stays", () => {
    expect(() =>
      stayCalendar({ ...booking, reference: booking.reference + "\r\nATTENDEE:invalid" }),
    ).toThrow();
    expect(() => stayCalendar({ ...booking, arrival: booking.departure })).toThrow();
  });
});
