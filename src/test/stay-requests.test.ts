import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  formatStayRequestDetails,
  formatStayRequestTimestamp,
  guestStayRequestCommand,
  stayRequestDecision,
  stayRequestEventLabel,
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

  it("renders request options by name and never exposes raw unit or service IDs", () => {
    const unitId = randomUUID();
    const serviceId = randomUUID();
    const formatted = formatStayRequestDetails(
      {
        unit_ids: [unitId],
        service_ids: [serviceId],
        requested_time: "14:30",
      },
      {
        units: [{ id: unitId, name: "Harbour Suite" }],
        services: [{ id: serviceId, name: "Airport pickup" }],
      },
    );

    expect(formatted).toEqual([
      { label: "Requested local time", value: "14:30" },
      { label: "Requested units", value: "Harbour Suite" },
      { label: "Requested services", value: "Airport pickup" },
    ]);
    expect(JSON.stringify(formatted)).not.toContain(unitId);
    expect(JSON.stringify(formatted)).not.toContain(serviceId);
  });

  it("describes request history without leaking actor identities", () => {
    expect(
      stayRequestEventLabel({
        from_status: "submitted",
        to_status: "information_requested",
        message: "Please confirm the arrival time.",
        request_version: 2,
        created_at: "2026-12-28T10:00:00.000Z",
      }),
    ).toBe("Submitted for review → More information requested");
    expect(
      stayRequestEventLabel({
        from_status: null,
        to_status: "submitted",
        message: null,
        request_version: 1,
        created_at: "2026-12-28T09:00:00.000Z",
      }),
    ).toBe("Request submitted");
  });

  it("formats activity in the property timezone and handles invalid timestamps", () => {
    expect(formatStayRequestTimestamp("2026-12-28T10:00:00.000Z", "Asia/Manila")).toContain(
      "28 Dec 2026, 18:00",
    );
    expect(formatStayRequestTimestamp("invalid", "Asia/Manila")).toBe("Time unavailable");
  });
});
