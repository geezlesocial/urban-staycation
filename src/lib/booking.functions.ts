import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { decisionSchema } from "./admin";
import { decide } from "./admin.server";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { cancelByGuest, confirmHold, createHold, viewBooking, guestAction } from "./booking.server";
import { guestCommand } from "./guest-actions";
import {
  guestStayRequestCommand,
  stayRequestResponse,
  stayRequestWithdrawal,
} from "./stay-requests";
import {
  submitGuestStayRequest,
  respondGuestStayRequest,
  withdrawGuestStayRequest,
} from "./stay-requests.server";
import { quoteRequestSchema } from "./catalog.functions";
import { applyBookingAmendment, previewBookingAmendment } from "./booking-amendments.server";
import {
  acceptedBookingAmendmentSchema,
  bookingAmendmentInputSchema,
} from "./booking-amendment-input";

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

export const submitGuestAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(guestCommand)
  .handler(({ data, context }) => guestAction(context, data));

export const submitStayRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => guestStayRequestCommand.parse(data))
  .handler(({ data, context }) => submitGuestStayRequest(context, data));

export const respondToStayRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => stayRequestResponse.parse(data))
  .handler(({ data, context }) => respondGuestStayRequest(context, data));

export const withdrawStayRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => stayRequestWithdrawal.parse(data))
  .handler(({ data, context }) => withdrawGuestStayRequest(context, data));

export const confirmBooking = createServerFn({ method: "POST" })
  .validator((d) => access.parse(d))
  .handler(async ({ data }) => confirmHold(data.reference, data.token));

export const cancelBooking = createServerFn({ method: "POST" })
  .validator((d) => access.parse(d))
  .handler(async ({ data }) => cancelByGuest(data.reference, data.token));

export const previewBookingChange = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => bookingAmendmentInputSchema.parse(d))
  .handler(({ data, context }) => previewBookingAmendment(context, data));

export const acceptBookingChange = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d) => acceptedBookingAmendmentSchema.parse(d))
  .handler(({ data, context }) => applyBookingAmendment(context, data));

export const decideBooking = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(decisionSchema)
  .handler(async ({ data, context }) => {
    await decide(context, data);
    return true;
  });
