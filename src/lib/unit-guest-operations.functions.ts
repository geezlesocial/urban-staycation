import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { submitGuestUnitServiceRequest } from "./unit-operations.server";
import { z } from "zod";

const submission = z.object({
  bookingId: z.uuid(),
  unitId: z.uuid(),
  type: z.enum(["maintenance", "housekeeping", "amenity", "other"]),
  description: z.string().trim().min(1).max(1200),
  idempotencyKey: z.uuid(),
});

export type UnitServiceRequestSubmission = z.infer<typeof submission>;

export const sendUnitServiceRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(submission)
  .handler(({ data, context }) => submitGuestUnitServiceRequest(context, data));
