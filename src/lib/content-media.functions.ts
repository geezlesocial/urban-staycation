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
      ticket: z.string().min(1).max(4096),
      alt: z.string().trim().min(1).max(120),
    }),
  )
  .handler(({ context, data }) => confirmContentMediaUpload(context, data));

export const listContentMediaFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      offset: z.number().int().min(0).max(100_000).default(0),
      search: z.string().trim().max(100).default(""),
    }),
  )
  .handler(({ context, data }) => listContentMedia(context, data));
