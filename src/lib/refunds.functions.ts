import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { refundRequestInput, refundReviewInput, refundWithdrawalInput } from "./refunds";
import {
  readRefundActivity,
  readRefundQueue,
  reviewRefundRequest,
  submitRefundRequest,
  withdrawRefundRequest,
} from "./refunds.server";

export const getRefundActivity = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ bookingId: z.uuid() }))
  .handler(({ context, data }) => readRefundActivity(context, data.bookingId));

export const submitRefundRequestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(refundRequestInput)
  .handler(({ context, data }) => submitRefundRequest(context, data));

export const withdrawRefundRequestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(refundWithdrawalInput)
  .handler(({ context, data }) => withdrawRefundRequest(context, data));

export const getRefundReviewQueue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => readRefundQueue(context));

export const reviewRefundRequestFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(refundReviewInput)
  .handler(({ context, data }) => reviewRefundRequest(context, data));
