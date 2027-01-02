import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  archivePrivateReviewEvidence,
  listPrivateReviewEvidence,
  uploadPrivateReviewEvidence,
} from "./private-attachments.server";

const reviewId = z.uuid();

export const listReviewEvidenceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ reviewId }))
  .handler(({ context, data }) => listPrivateReviewEvidence(context, data.reviewId));

export const uploadReviewEvidenceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((value: FormData) => z.instanceof(FormData).parse(value))
  .handler(({ context, data }) =>
    uploadPrivateReviewEvidence(context, {
      reviewId: reviewId.parse(data.get("reviewId")),
      idempotencyKey: z.uuid().parse(data.get("idempotencyKey")),
      file: z.instanceof(File).parse(data.get("file")),
      category: z
        .enum(["check_in", "cleanliness", "damage", "safety", "other"])
        .parse(data.get("category")),
      description: z.string().trim().min(5).max(500).parse(data.get("description")),
    }),
  );

export const archiveReviewEvidenceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      attachmentId: z.uuid(),
      expectedVersion: z.number().int().positive(),
      reason: z.enum(["customer_request", "business_request"]),
    }),
  )
  .handler(({ context, data }) => archivePrivateReviewEvidence(context, data));
