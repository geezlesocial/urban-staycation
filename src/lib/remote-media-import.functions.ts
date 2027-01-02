import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  cancelRemoteMediaImport,
  getRemoteMediaImportControlState,
  listRemoteMediaImports,
  requestRemoteMediaImport,
  retryRemoteMediaImport,
} from "./remote-media-import-control.server";

const jobId = z.object({ id: z.uuid() });

export const getRemoteMediaImportControlStateFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => getRemoteMediaImportControlState(context));

export const listRemoteMediaImportsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => listRemoteMediaImports(context));

export const requestRemoteMediaImportFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      idempotencyKey: z.uuid(),
      targetKind: z.enum(["property", "unit", "cms"]),
      propertyId: z.uuid().nullable().optional(),
      unitId: z.uuid().nullable().optional(),
      cmsKey: z.string().trim().max(180).nullable().optional(),
      sourceUrl: z.string().min(8).max(4096),
      permissionConfirmed: z.literal(true),
      title: z.string().trim().min(1).max(180),
      altText: z.string().trim().min(1).max(120),
      caption: z.string().trim().max(2000).default(""),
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
      tags: z.array(z.string().trim().min(1).max(32)).max(20).default([]),
    }),
  )
  .handler(({ context, data }) => requestRemoteMediaImport(context, data));

export const cancelRemoteMediaImportFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(jobId)
  .handler(({ context, data }) => cancelRemoteMediaImport(context, data.id));

export const retryRemoteMediaImportFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(jobId)
  .handler(({ context, data }) => retryRemoteMediaImport(context, data.id));
