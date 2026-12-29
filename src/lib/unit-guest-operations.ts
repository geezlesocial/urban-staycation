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
  from(name: "unit_service_requests"): {
    select(columns: string): {
      in(
        column: "booking_id",
        values: string[],
      ): {
        order(
          column: "created_at",
          options: { ascending: boolean },
        ): Promise<{ data: unknown; error: RpcError | null }>;
      };
    };
  };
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
  const readinessRows = await Promise.all(
    eligibleBookings.map(async (booking) => {
      const result = await clientDb.rpc("read_my_booking_unit_readiness", {
        p_booking: booking.id,
      });
      if (result.error) throw new Error("Stay readiness could not be loaded.");
      const value = Array.isArray(result.data) ? result.data[0] : result.data;
      if (!isReadiness(value)) throw new Error("Stay readiness response was invalid.");
      return [booking.id, value] as const;
    }),
  );
  const readinessByBooking = Object.fromEntries(readinessRows) as Record<
    string,
    GuestUnitReadiness
  >;
  const bookingIds = eligibleBookings.map((booking) => booking.id);
  if (!bookingIds.length) return { readinessByBooking, requests: [] };
  const result = await clientDb
    .from("unit_service_requests")
    .select("id,booking_id,unit_id,request_type,description,status,created_at")
    .in("booking_id", bookingIds)
    .order("created_at", { ascending: false });
  if (result.error || !Array.isArray(result.data) || !result.data.every(isRequest))
    throw new Error("Stay service requests could not be loaded.");
  return { readinessByBooking, requests: result.data };
}
