import { z } from "zod";
import type { Tables } from "@/integrations/supabase/types";

const reference = z.string().regex(/^MUS-[A-Z0-9]{8}$/);
export const guestCommand = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("arrival"), reference }),
  z.object({
    kind: z.literal("review"),
    reference,
    rating: z.int().min(1).max(5),
    body: z.string().trim().min(10).max(2000),
  }),
]);

export function guestOptions(
  booking: Pick<Tables<"bookings">, "user_id" | "status" | "arrival" | "departure">,
  accountId: string | undefined,
  today: string,
  events: string[],
  reviewed: boolean,
) {
  const owner = Boolean(accountId && accountId === booking.user_id);
  return {
    owner,
    arrival:
      owner &&
      booking.status === "confirmed" &&
      today >= booking.arrival &&
      today < booking.departure &&
      !events.includes("checked_in") &&
      !events.includes("check_in_requested"),
    review: owner && booking.status === "completed" && !reviewed,
  };
}

export function outstanding(
  total: number,
  currency: string,
  payments: { kind: string; status: string; currency: string; amountMinor: number }[],
) {
  let balance = total;
  for (const payment of payments) {
    if (
      payment.currency !== currency ||
      payment.status === "review" ||
      payment.status === "refunded" ||
      payment.kind === "refund"
    )
      return null;
    if (payment.status === "paid") balance -= payment.amountMinor;
  }
  return balance >= 0 ? balance : null;
}
