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

export const sendUnitServiceRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((value) => submission.parse(value))
  .handler(({ data, context }) => submitGuestUnitServiceRequest(context, data));
