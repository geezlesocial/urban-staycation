import { afterEach, describe, expect, it, vi } from "vitest";
import type { Caller } from "@/lib/access.server";

vi.mock("@/lib/policy.server", () => ({
  currentPolicy: () => ({ allowed: true }),
  limitActions: vi.fn(),
  securityEvent: vi.fn(),
}));

import { readGuestStayRequests } from "@/lib/stay-requests.server";

afterEach(() => vi.unstubAllEnvs());

describe("guest stay request history projection", () => {
  it("scopes event reads to the booking request IDs and omits actor identifiers", async () => {
    vi.stubEnv("MANAGED_GUEST_STAY_REQUEST_RPC_READY", "true");
    const requestId = "9c3b2f3d-55e9-4b02-9c3b-49e7498fba02";
    const requestRows = [
      {
        id: requestId,
        request_type: "early_check_in" as const,
        details: { requested_time: "14:00" },
        applicant_response: null,
        review_message: null,
        status: "submitted" as const,
        version: 1,
        created_at: "2026-12-28T09:00:00.000Z",
        updated_at: "2026-12-28T09:00:00.000Z",
      },
    ];
    const requestOrder = vi.fn().mockResolvedValue({ data: requestRows, error: null });
    const requestEq = vi.fn().mockReturnValue({ order: requestOrder });
    const requestSelect = vi.fn().mockReturnValue({ eq: requestEq });
    const eventRows = [
      {
        request_id: requestId,
        from_status: null,
        to_status: "submitted" as const,
        message: null,
        request_version: 1,
        created_at: "2026-12-28T09:00:00.000Z",
        actor_user_id: "internal-staff-identity",
      },
    ];
    const eventOrder = vi.fn().mockResolvedValue({ data: eventRows, error: null });
    const eventIn = vi.fn().mockReturnValue({ order: eventOrder });
    const eventSelect = vi.fn().mockReturnValue({ in: eventIn });
    const bookingMaybeSingle = vi
      .fn()
      .mockResolvedValue({ data: { user_id: "verified-owner" }, error: null });
    const bookingEq = vi.fn().mockReturnValue({ maybeSingle: bookingMaybeSingle });
    const bookingSelect = vi.fn().mockReturnValue({ eq: bookingEq });
    const from = vi.fn((table: string) => {
      if (table === "bookings") return { select: bookingSelect };
      if (table === "guest_stay_requests") return { select: requestSelect };
      if (table === "guest_stay_request_events") return { select: eventSelect };
      throw new Error("Unexpected table access");
    });
    const caller = { supabase: { from } as never, userId: "verified-owner" } as Caller;

    const result = await readGuestStayRequests(caller, "booking-owned-by-caller");

    expect(requestEq).toHaveBeenCalledWith("booking_id", "booking-owned-by-caller");
    expect(bookingEq).toHaveBeenCalledWith("id", "booking-owned-by-caller");
    expect(eventSelect).toHaveBeenCalledWith(
      "request_id,from_status,to_status,message,request_version,created_at",
    );
    expect(eventIn).toHaveBeenCalledWith("request_id", [requestId]);
    expect(result[0]?.history).toEqual([
      {
        from_status: null,
        to_status: "submitted",
        message: null,
        request_version: 1,
        created_at: "2026-12-28T09:00:00.000Z",
      },
    ]);
    expect(JSON.stringify(result)).not.toContain("internal-staff-identity");
  });

  it("does not query events when the booking has no requests", async () => {
    vi.stubEnv("MANAGED_GUEST_STAY_REQUEST_RPC_READY", "true");
    const requestOrder = vi.fn().mockResolvedValue({ data: [], error: null });
    const bookingMaybeSingle = vi
      .fn()
      .mockResolvedValue({ data: { user_id: "verified-owner" }, error: null });
    const from = vi.fn((table: string) =>
      table === "bookings"
        ? { select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: bookingMaybeSingle })) })) }
        : { select: vi.fn(() => ({ eq: vi.fn(() => ({ order: requestOrder })) })) },
    );
    const caller = { supabase: { from } as never, userId: "verified-owner" } as Caller;

    await expect(readGuestStayRequests(caller, "booking-owned-by-caller")).resolves.toEqual([]);
    expect(from).toHaveBeenCalledTimes(2);
  });

  it("rejects service-role history projection when the caller does not own the booking", async () => {
    vi.stubEnv("MANAGED_GUEST_STAY_REQUEST_RPC_READY", "true");
    const requestSelect = vi.fn();
    const bookingMaybeSingle = vi
      .fn()
      .mockResolvedValue({ data: { user_id: "other-owner" }, error: null });
    const from = vi.fn((table: string) =>
      table === "bookings"
        ? { select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: bookingMaybeSingle })) })) }
        : { select: requestSelect },
    );
    const caller = { supabase: { from } as never, userId: "verified-owner" } as Caller;

    await expect(readGuestStayRequests(caller, "booking-not-owned-by-caller")).rejects.toThrow(
      "Stay request history is unavailable.",
    );
    expect(requestSelect).not.toHaveBeenCalled();
    expect(from).toHaveBeenCalledTimes(1);
  });
});
