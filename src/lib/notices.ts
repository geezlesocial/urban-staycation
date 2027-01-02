import { localDate } from "./stay-date";
import { STATUS_LABELS, label } from "./format";

export const noticeTemplates = {
  pending_request: "Your request was sent to the host.",
  confirmed: "Your booking is confirmed.",
  declined: "The host declined your request.",
  modified: "Your booking was updated. Check the revised dates and charges.",
  cancelled: "Your booking was cancelled. Check any payment and refund updates separately.",
  expired: "The hold expired. Check availability before reserving again.",
  completed: "Your stay is complete. You can now review your visit.",
  awaiting_payment: "Your booking is waiting for payment verification.",
  check_in_requested: "The host received your arrival request.",
  checked_in: "The host checked you in.",
  arrival: "Your stay starts tomorrow. Contact the host for arrival instructions.",
  instructions:
    "Your arrival day is here. Check the guest handbook and confirm access with the host.",
  departure: "Your stay ends tomorrow. Check the departure time in your handbook.",
  payment_paid: "Payment confirmation recorded.",
  payment_failed: "Payment failed. Contact the host before trying again.",
  payment_review: "Your payment needs review. Contact the host before paying again.",
  refund_pending: "A refund is pending.",
  refund_paid: "A refund was recorded. Check with the provider for settlement timing.",
  refund_failed: "A refund failed. Contact the host for assistance.",
  message: "There is a new message in your inbox.",
  ticket: "Your support request has an update.",
  security: "Review a recent account security change.",
};
export function bookingText(status: string) {
  return Object.hasOwn(noticeTemplates, status)
    ? noticeTemplates[status as keyof typeof noticeTemplates]
    : label(STATUS_LABELS, status);
}
export function bookingUpdates(booking: {
  status: string;
  arrival: string;
  departure: string;
  property: { timezone: string };
  serverNow: string;
  events: { status: string }[];
  payments: { kind: string; status: string; provider: string }[];
}) {
  const notices = new Set<string>();
  if (booking.status === "confirmed") {
    const today = localDate(new Date(booking.serverNow), booking.property.timezone);
    const next = new Date(Date.parse(today + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
    const arrived = booking.events.some((event) => event.status === "checked_in");
    if (!arrived && booking.arrival === next) notices.add(noticeTemplates.arrival);
    if (!arrived && booking.arrival === today) notices.add(noticeTemplates.instructions);
    if (booking.departure === next) notices.add(noticeTemplates.departure);
  }
  if (["cancelled", "declined", "completed"].includes(booking.status))
    notices.add(bookingText(booking.status));
  for (const payment of booking.payments) {
    const key =
      payment.status === "refunded"
        ? "refund_paid"
        : (payment.kind === "refund" ? "refund_" : "payment_") + payment.status;
    if (!Object.hasOwn(noticeTemplates, key)) continue;
    const prefix = /^(paymongo|sandbox|demo|test)$/i.test(payment.provider)
      ? "Sandbox only · "
      : "";
    notices.add(prefix + bookingText(key));
  }
  return [...notices];
}
