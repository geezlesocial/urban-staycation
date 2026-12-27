export type StayUpdateSource = {
  reference: string;
  arrival: string;
  departure: string;
  booking_events: readonly {
    id: number;
    to_status: string;
    created_at: string;
  }[];
};

export type StayUpdate = {
  id: string;
  reference: string;
  arrival: string;
  departure: string;
  createdAt: string;
  title: string;
};

const TITLES: Readonly<Record<string, string>> = {
  hold: "Dates temporarily held",
  pending_request: "Booking request sent",
  awaiting_payment: "Payment confirmation pending",
  confirmed: "Stay confirmed",
  declined: "Booking request declined",
  cancelled: "Reservation cancelled",
  expired: "Booking hold expired",
  completed: "Stay completed",
  check_in_requested: "Check-in request sent",
  checked_in: "Check-in confirmed",
};

/** Builds a customer-safe activity list from events attached to the caller's own bookings. */
export function customerStayUpdates(bookings: readonly StayUpdateSource[]): StayUpdate[] {
  return bookings
    .flatMap((booking) =>
      booking.booking_events.map((event) => ({
        id: `${booking.reference}:${event.id}`,
        reference: booking.reference,
        arrival: booking.arrival,
        departure: booking.departure,
        createdAt: event.created_at,
        title: TITLES[event.to_status] ?? "Reservation updated",
      })),
    )
    .sort(
      (left, right) =>
        right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id),
    );
}
