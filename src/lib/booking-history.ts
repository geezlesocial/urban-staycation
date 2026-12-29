export const BOOKING_HISTORY_FILTERS = [
  { id: "all", label: "All bookings" },
  { id: "upcoming", label: "Upcoming" },
  { id: "active", label: "Active" },
  { id: "completed", label: "Completed" },
  { id: "cancelled", label: "Cancelled" },
] as const;

export type BookingHistoryFilter = (typeof BOOKING_HISTORY_FILTERS)[number]["id"];

export type BookingHistoryCriteria = {
  statuses?: readonly string[];
  confirmedArrivalAfter?: string;
  arrivalOnOrBefore?: string;
  departureAfter?: string;
};

export type BookingHistoryEvent = { to_status: string; created_at: string };

export type GuestBookingHistoryEvent = { status: string; at: string };

/** Allowlist the two fields a renter needs; staff notes and actor identities stay server-side. */
export function guestBookingHistory(
  events: readonly { to_status: string; created_at: string }[],
): GuestBookingHistoryEvent[] {
  return events.map(({ to_status, created_at }) => ({ status: to_status, at: created_at }));
}

export function formatBookingHistoryTime(value: string, timeZone: string | null | undefined) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Time unavailable";
  const zone = timeZone || "UTC";
  try {
    return `${date.toLocaleString("en-GB", {
      timeZone: zone,
      dateStyle: "medium",
      timeStyle: "short",
    })} (${zone})`;
  } catch {
    return `${date.toLocaleString("en-GB", {
      timeZone: "UTC",
      dateStyle: "medium",
      timeStyle: "short",
    })} (UTC)`;
  }
}

export function latestBookingHistoryEvent(events: BookingHistoryEvent[]) {
  return (
    [...events].sort((left, right) => right.created_at.localeCompare(left.created_at))[0] ?? null
  );
}

/**
 * Booking history filters use persisted booking states and date-only stay boundaries.
 * `today` must be supplied by the caller so the query and its tests share one boundary.
 */
export function bookingHistoryCriteria(
  filter: BookingHistoryFilter,
  today: string,
): BookingHistoryCriteria {
  switch (filter) {
    case "upcoming":
      return {
        statuses: ["hold", "pending_request", "awaiting_payment", "confirmed"],
        confirmedArrivalAfter: today,
      };
    case "active":
      return {
        statuses: ["confirmed", "checked_in"],
        arrivalOnOrBefore: today,
        departureAfter: today,
      };
    case "completed":
      return { statuses: ["completed"] };
    case "cancelled":
      return { statuses: ["cancelled"] };
    case "all":
      return {};
  }
}
