import { describe, expect, it } from "vitest";

import { normalizeGuestUnitServiceRequest } from "@/lib/unit-guest-operations";

const rpcRequest = {
  request_id: "f6bc9b80-280c-49fb-885a-f9719591c2d2",
  booking_id: "a8c93000-23f5-47a5-bf44-c1cac984da75",
  unit_id: "9c3b2f3d-55e9-4b02-9c3b-49e7498fba02",
  request_type: "maintenance",
  description: "Synthetic maintenance evidence acceptance fixture",
  status: "open",
  created_at: "2027-01-02T08:00:00.000Z",
  updated_at: "2027-01-02T08:00:00.000Z",
  history: [
    {
      action: "submitted",
      status: "open",
      created_at: "2027-01-02T08:00:00.000Z",
      message: "private staff note must not be forwarded",
      actor_id: "synthetic-staff-id",
    },
  ],
  staff_assignment: "private staff assignment must not be forwarded",
};

describe("normalizeGuestUnitServiceRequest", () => {
  it("maps the managed RPC request_id to the client id contract", () => {
    expect(normalizeGuestUnitServiceRequest(rpcRequest)).toMatchObject({
      id: rpcRequest.request_id,
      booking_id: rpcRequest.booking_id,
      status: "open",
    });
  });

  it("strips private request and event fields from the guest response", () => {
    const normalized = normalizeGuestUnitServiceRequest(rpcRequest);

    expect(normalized).not.toBeNull();
    expect(normalized).not.toHaveProperty("request_id");
    expect(normalized).not.toHaveProperty("staff_assignment");
    expect(normalized?.history[0]).toEqual({
      action: "submitted",
      status: "open",
      created_at: "2027-01-02T08:00:00.000Z",
    });
  });

  it("rejects conflicting identifiers and malformed events", () => {
    expect(
      normalizeGuestUnitServiceRequest({ ...rpcRequest, id: "different-request-id" }),
    ).toBeNull();
    expect(
      normalizeGuestUnitServiceRequest({ ...rpcRequest, history: [{ action: "unknown" }] }),
    ).toBeNull();
  });

  it("continues to accept the existing client id shape", () => {
    const { request_id: _requestId, ...clientRequest } = rpcRequest;
    expect(
      normalizeGuestUnitServiceRequest({ ...clientRequest, id: rpcRequest.request_id }),
    ).toMatchObject({
      id: rpcRequest.request_id,
    });
  });
});
