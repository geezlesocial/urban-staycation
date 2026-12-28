import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  guestStayRequestCommand,
  stayRequestDecision,
  stayRequestStatusLabel,
} from "@/lib/stay-requests";

const bookingId = randomUUID();
const idempotencyKey = randomUUID();

describe("guest stay request contract", () => {
  it("normalizes a local-time early check-in request to the database shape", () => {
    expect(
      guestStayRequestCommand.parse({
        bookingId,
        idempotencyKey,
        requestType: "early_check_in",
        requestedTime: "13:30",
        note: "We arrive early.",
      }),
    ).toEqual({
      bookingId,
      idempotencyKey,
      requestType: "early_check_in",
      details: { requested_time: "13:30", note: "We arrive early." },
    });
  });

  it("rejects invalid times, reversed dates, empty unit requests and unbounded guest counts", () => {
    expect(() =>
      guestStayRequestCommand.parse({
        bookingId,
        idempotencyKey,
        requestType: "late_check_out",
        requestedTime: "27:80",
      }),
    ).toThrow();
    expect(() =>
      guestStayRequestCommand.parse({
        bookingId,
        idempotencyKey,
        requestType: "date_change",
        arrival: "2030-05-12",
        departure: "2030-05-11",
      }),
    ).toThrow();
    expect(() =>
      guestStayRequestCommand.parse({
        bookingId,
        idempotencyKey,
        requestType: "unit_change",
        unitIds: [],
      }),
    ).toThrow();
    expect(() =>
      guestStayRequestCommand.parse({
        bookingId,
        idempotencyKey,
        requestType: "guest_count",
        adults: 0,
        children: 0,
        infants: 0,
      }),
    ).toThrow();
  });

  it("requires a versioned administrator decision and labels non-final approval accurately", () => {
    expect(
      stayRequestDecision.parse({
        requestId: randomUUID(),
        expectedVersion: 2,
        decision: "approve_pending_reconciliation",
      }).decision,
    ).toBe("approve_pending_reconciliation");
    expect(() =>
      stayRequestDecision.parse({
        requestId: randomUUID(),
        expectedVersion: 0,
        decision: "approve_pending_reconciliation",
      }),
    ).toThrow();
    expect(stayRequestStatusLabel.approved_pending_reconciliation).toMatch(
      /pending.*reconciliation/i,
    );
  });
});
