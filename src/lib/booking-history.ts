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
