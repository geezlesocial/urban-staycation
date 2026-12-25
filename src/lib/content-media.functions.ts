import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  confirmContentMediaUpload,
  listContentMedia,
  requestContentMediaUpload,
} from "./content-media.server";

const uploadRequest = z.object({
  name: z.string().trim().min(1).max(255),
  size: z
    .number()
    .int()
    .positive()
    .max(5 * 1024 * 1024),
  type: z.enum(["image/jpeg", "image/png", "image/webp"]),
});

export const requestContentMediaUploadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(uploadRequest)
  .handler(({ context, data }) => requestContentMediaUpload(context, data));

export const confirmContentMediaUploadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      id: z.uuid(),
      objectPath: z.string().min(1).max(150),
      name: z.string().trim().min(1).max(180),
      type: z.enum(["image/jpeg", "image/png", "image/webp"]),
      size: z
        .number()
        .int()
        .positive()
        .max(5 * 1024 * 1024),
      alt: z.string().trim().min(1).max(120),
    }),
  )
  .handler(({ context, data }) => confirmContentMediaUpload(context, data));

export const listContentMediaFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({}))
  .handler(({ context }) => listContentMedia(context));
