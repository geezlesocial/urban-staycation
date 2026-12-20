import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { cancelByGuest, confirmHold, createHold, viewBooking } from "./booking.server";
import { quoteRequestSchema } from "./catalog.functions";

const access = z.object({
  reference: z.string().regex(/^MUS-[A-Z0-9]{8}$/),
  token: z
    .string()
    .regex(/^[a-f0-9]{48}$/)
    .optional(),
});

export const startHold = createServerFn({ method: "POST" })
  .validator((d) =>
    quoteRequestSchema
      .extend({
        guestName: z.string().trim().min(2).max(120),
        guestEmail: z.string().trim().email().max(254),
        guestPhone: z.string().trim().max(40).optional(),
        specialRequests: z.string().trim().max(1000).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => createHold(data));

export const getBooking = createServerFn({ method: "POST" })
  .validator((d) => access.parse(d))
  .handler(async ({ data }) => viewBooking(data.reference, data.token));

export const confirmBooking = createServerFn({ method: "POST" })
  .validator((d) => access.parse(d))
  .handler(async ({ data }) => confirmHold(data.reference, data.token));

export const cancelBooking = createServerFn({ method: "POST" })
  .validator((d) => access.parse(d))
  .handler(async ({ data }) => cancelByGuest(data.reference, data.token));

export const decideBooking = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) =>
    z
      .object({
        bookingId: z.string().uuid(),
        next: z.enum(["confirmed", "declined", "cancelled", "completed"]),
        note: z.string().trim().max(500).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { data: staff } = await context.supabase.rpc("is_staff", { _user_id: context.userId });
    if (staff !== true) throw new Error("Forbidden");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.rpc("staff_decide_booking", {
      p_booking: data.bookingId,
      p_next: data.next,
      p_actor: context.userId,
      p_note: data.note ?? "",
    });
    if (error)
      return {
        ok: false as const,
        message: error.message.includes("INVALID_TRANSITION")
          ? "That change is not allowed from the booking's current status."
          : "The booking could not be updated.",
      };
    return { ok: true as const };
  });
