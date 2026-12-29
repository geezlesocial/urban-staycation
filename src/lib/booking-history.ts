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
  propertyDateFilter?: string;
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

/** Return a property's calendar date for an instant, with UTC as the safe fallback. */
export function propertyLocalDate(value: Date, timeZone: string | null | undefined) {
  const fallback = () => value.toISOString().slice(0, 10);
  if (!Number.isFinite(value.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(value);
    const part = (type: "year" | "month" | "day") =>
      parts.find((item) => item.type === type)?.value;
    const year = part("year");
    const month = part("month");
    const day = part("day");
    return year && month && day ? `${year}-${month}-${day}` : fallback();
  } catch {
    return fallback();
  }
}

export function latestBookingHistoryEvent(events: BookingHistoryEvent[]) {
  return (
    [...events].sort((left, right) => right.created_at.localeCompare(left.created_at))[0] ?? null
  );
}

/**
 * Build property-specific PostgREST date predicates so account filters use each
 * stay's local calendar day. IDs and dates are validated before interpolation.
 */
export function bookingHistoryCriteria(
  filter: BookingHistoryFilter,
  propertyDates: ReadonlyMap<string, string>,
): BookingHistoryCriteria {
  const propertyDateFilter = [...propertyDates]
    .filter(
      ([propertyId, today]) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          propertyId,
        ) && /^\d{4}-\d{2}-\d{2}$/.test(today),
    )
    .flatMap(([propertyId, today]) => {
      if (filter === "upcoming")
        return [
          `and(property_id.eq.${propertyId},status.neq.confirmed)`,
          `and(property_id.eq.${propertyId},status.eq.confirmed,arrival.gt.${today})`,
        ];
      if (filter === "active")
        return [
          `and(property_id.eq.${propertyId},status.eq.checked_in)`,
          `and(property_id.eq.${propertyId},status.eq.confirmed,arrival.lte.${today},departure.gt.${today})`,
        ];
      return [];
    })
    .join(",");

  switch (filter) {
    case "upcoming":
      return {
        statuses: ["hold", "pending_request", "awaiting_payment", "confirmed"],
        propertyDateFilter,
      };
    case "active":
      return {
        statuses: ["confirmed", "checked_in"],
        propertyDateFilter,
      };
    case "completed":
      return { statuses: ["completed"] };
    case "cancelled":
      return { statuses: ["cancelled"] };
    case "all":
      return {};
  }
}
