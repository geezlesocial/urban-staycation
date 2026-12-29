import { supabase } from "@/integrations/supabase/client";

export type GuestUnitReadiness = {
  readiness: "ready" | "occupied" | "preparing" | "post_stay" | "unavailable";
  updated_at: string | null;
};

export type GuestUnitServiceRequest = {
  id: string;
  booking_id: string;
  unit_id: string;
  request_type: "maintenance" | "housekeeping" | "amenity" | "other";
  description: string;
  status: "open" | "acknowledged" | "in_progress" | "resolved" | "closed";
  created_at: string;
  updated_at: string;
  history: GuestUnitServiceRequestEvent[];
};

export type GuestUnitServiceRequestEvent = {
  action:
    "submitted" | "acknowledged" | "in_progress" | "resolved" | "closed" | "reopened" | "updated";
  status: "open" | "acknowledged" | "in_progress" | "resolved" | "closed";
  created_at: string;
};

export type GuestUnitBooking = {
  id: string;
  status: string;
};

export type GuestUnitOperations = {
  readinessByBooking: Record<string, GuestUnitReadiness>;
  requests: GuestUnitServiceRequest[];
};

type RpcError = { message?: string };
type GuestUnitOperationsClient = {
  rpc(
    name: "read_my_booking_unit_readiness",
    args: { p_booking: string },
  ): Promise<{ data: unknown; error: RpcError | null }>;
  rpc(
    name: "read_my_unit_service_request_history",
    args: { p_booking: string },
  ): Promise<{ data: unknown; error: RpcError | null }>;
};

function client() {
  return supabase as unknown as GuestUnitOperationsClient;
}

export function guestUnitOperationsReady() {
  return import.meta.env["VITE_MANAGED_UNIT_GUEST_OPERATIONS_RPC_READY"] === "true";
}

function isReadiness(value: unknown): value is GuestUnitReadiness {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row["readiness"] === "string" &&
    ["ready", "occupied", "preparing", "post_stay", "unavailable"].includes(
      row["readiness"] as string,
    ) &&
    (row["updated_at"] === null || typeof row["updated_at"] === "string")
  );
}

function isRequest(value: unknown): value is GuestUnitServiceRequest {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row["id"] === "string" &&
    typeof row["booking_id"] === "string" &&
    typeof row["unit_id"] === "string" &&
    ["maintenance", "housekeeping", "amenity", "other"].includes(String(row["request_type"])) &&
    typeof row["description"] === "string" &&
    ["open", "acknowledged", "in_progress", "resolved", "closed"].includes(String(row["status"])) &&
    typeof row["created_at"] === "string" &&
    typeof row["updated_at"] === "string" &&
    Array.isArray(row["history"]) &&
    row["history"].every(isRequestEvent)
  );
}

function isRequestEvent(value: unknown): value is GuestUnitServiceRequestEvent {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    [
      "submitted",
      "acknowledged",
      "in_progress",
      "resolved",
      "closed",
      "reopened",
      "updated",
    ].includes(String(row["action"])) &&
    ["open", "acknowledged", "in_progress", "resolved", "closed"].includes(String(row["status"])) &&
    typeof row["created_at"] === "string"
  );
}

export async function readGuestUnitOperations(
  bookings: GuestUnitBooking[],
): Promise<GuestUnitOperations> {
  if (!guestUnitOperationsReady()) return { readinessByBooking: {}, requests: [] };
  const eligibleBookings = bookings.filter((booking) =>
    ["confirmed", "checked_in", "checked_out", "completed"].includes(booking.status),
  );
  const clientDb = client();
  const [readinessResults, requestResults] = await Promise.all([
    Promise.all(
      eligibleBookings.map(async (booking) => {
        const result = await clientDb.rpc("read_my_booking_unit_readiness", {
          p_booking: booking.id,
        });
        if (result.error) throw new Error("Stay readiness could not be loaded.");
        const value = Array.isArray(result.data) ? result.data[0] : result.data;
        if (!isReadiness(value)) throw new Error("Stay readiness response was invalid.");
        return [booking.id, value] as const;
      }),
    ),
    Promise.all(
      eligibleBookings.map(async (booking) => {
        const result = await clientDb.rpc("read_my_unit_service_request_history", {
          p_booking: booking.id,
        });
        if (result.error || !Array.isArray(result.data) || !result.data.every(isRequest))
          throw new Error("Stay service requests could not be loaded.");
        return result.data;
      }),
    ),
  ]);
  const readinessByBooking = Object.fromEntries(readinessResults) as Record<
    string,
    GuestUnitReadiness
  >;
  return { readinessByBooking, requests: requestResults.flat() };
}
