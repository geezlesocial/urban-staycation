import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  confirmContentMediaUpload,
  getCanonicalMediaSummary,
  listCanonicalMediaLibrary,
  listContentMedia,
  requestCanonicalCmsMediaCleanup,
  requestContentMediaUpload,
  setContentMediaArchived,
  updateContentMediaMetadata,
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
      includeArchived: z.boolean().default(false),
      mimeType: z.enum(["all", "image/jpeg", "image/png", "image/webp"]).default("all"),
      category: z
        .enum([
          "all",
          "general",
          "property",
          "interior",
          "amenity",
          "brand",
          "destination",
          "offer",
          "editorial",
        ])
        .default("all"),
    }),
  )
  .handler(({ context, data }) => listContentMedia(context, data));

export const listCanonicalMediaLibraryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      offset: z.number().int().min(0).max(100_000).default(0),
      search: z.string().trim().max(100).default(""),
      includeArchived: z.boolean().default(false),
      mimeType: z.enum(["all", "image/jpeg", "image/png", "image/webp"]).default("all"),
      category: z
        .enum([
          "all",
          "general",
          "property",
          "interior",
          "amenity",
          "brand",
          "destination",
          "offer",
          "editorial",
        ])
        .default("all"),
    }),
  )
  .handler(({ context, data }) => listCanonicalMediaLibrary(context, data));

export const getCanonicalMediaSummaryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => getCanonicalMediaSummary(context));

export const requestCanonicalCmsMediaCleanupFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ id: z.uuid(), expectedVersion: z.number().int().positive() }))
  .handler(({ context, data }) => requestCanonicalCmsMediaCleanup(context, data));

export const updateContentMediaMetadataFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      id: z.uuid(),
      expectedUpdatedAt: z.iso.datetime({ offset: true }),
      title: z.string().trim().max(180),
      alt: z.string().trim().min(1).max(120),
      caption: z.string().trim().max(240),
      category: z.enum([
        "general",
        "property",
        "interior",
        "amenity",
        "brand",
        "destination",
        "offer",
        "editorial",
      ]),
      tags: z.array(z.string().trim().min(1).max(32)).max(20),
    }),
  )
  .handler(({ context, data }) => updateContentMediaMetadata(context, data));

export const setContentMediaArchivedFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      id: z.uuid(),
      expectedUpdatedAt: z.iso.datetime({ offset: true }),
      archived: z.boolean(),
    }),
  )
  .handler(({ context, data }) => setContentMediaArchived(context, data));
