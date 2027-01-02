import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  listPrivateReviewModerationEvents,
  moderatePrivateReview,
  reviewModerationReason,
} from "./review-moderation.server";

export const moderatePrivateReviewFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      reviewId: z.uuid(),
      decision: z.enum(["published", "rejected"]),
      reasonCode: reviewModerationReason.nullable().optional(),
    }),
  )
  .handler(({ context, data }) =>
    moderatePrivateReview(context, {
      reviewId: data.reviewId,
      decision: data.decision,
      ...(data.reasonCode ? { reasonCode: data.reasonCode } : {}),
    }),
  );

export const listPrivateReviewModerationEventsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ reviewId: z.uuid() }))
  .handler(({ context, data }) => listPrivateReviewModerationEvents(context, data.reviewId));
