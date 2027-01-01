import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { staffAccessStatus, staffRole } from "./access.server";
import { adminSearchTerm, deskFilter, editSchema, sections } from "./admin";
import { loadAdmin, edit, compareSandbox, searchAdminRecords } from "./admin.server";
import {
  cleanupPropertyGallery,
  confirmPhotoUpload,
  createPhotoUpload,
  managePropertyGallery,
  propertyGalleryMutationSchema,
  createUnitPhotoUpload,
  confirmUnitPhotoUpload,
  getUnitGallery,
  manageUnitGallery,
  unitGalleryMutationSchema,
  listUnitAttachableAssets,
  propertyVideoUploadStatus,
  createPropertyVideoUpload,
  confirmPropertyVideoUpload,
  listPropertyVideos,
  retryPropertyVideoProcessing,
  listVideoCaptions,
  saveVideoCaption,
  removeVideoCaption,
  publishPropertyVideo,
  unpublishPropertyVideo,
  replacePropertyVideo,
  adminVideoPlaybackUrl,
  getVideoExternalEmbedConfig,
  updateVideoExternalEmbedConfig,
} from "./media.server";
import { reportFilter } from "./reports";
import { report } from "./reports.server";
import { stayRequestDecision } from "./stay-requests";
import { reviewGuestStayRequest } from "./stay-requests.server";

export const getReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(reportFilter)
  .handler(({ data, context }) => report(context, data));

export const requestPhotoUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      propertyId: z.uuid(),
      name: z.string().trim().min(1).max(255),
      size: z.number().int().positive(),
      type: z.string().trim().min(1).max(100),
    }),
  )
  .handler(({ context, data }) => createPhotoUpload(context, data));
export const confirmPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      ticket: z.string().min(1).max(4096),
      alt: z.string().trim().min(1).max(120),
      title: z.string().trim().max(180).default(""),
      caption: z.string().trim().max(2000).default(""),
      category: z.enum([
        "general",
        "exterior",
        "interior",
        "bedroom",
        "bathroom",
        "amenity",
        "view",
      ]),
      position: z.number().int().min(0).max(9999),
      expectedUpdatedAt: z.iso.datetime({ offset: true }),
      replaceImageId: z.uuid().optional(),
    }),
  )
  .handler(({ context, data }) => confirmPhotoUpload(context, data));
export const mutatePropertyGallery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(propertyGalleryMutationSchema)
  .handler(({ context, data }) => managePropertyGallery(context, data));
export const cleanupPropertyGalleryMedia = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ propertyId: z.uuid() }))
  .handler(({ context, data }) => cleanupPropertyGallery(context, data.propertyId));
export const requestUnitPhotoUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      unitId: z.uuid(),
      propertyId: z.uuid(),
      name: z.string().trim().min(1).max(255),
      size: z.number().int().positive(),
      type: z.string().trim().min(1).max(100),
    }),
  )
  .handler(({ context, data }) => createUnitPhotoUpload(context, data));
export const confirmUnitPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      ticket: z.string().min(1).max(4096),
      alt: z.string().trim().min(1).max(120),
      title: z.string().trim().max(180).default(""),
      caption: z.string().trim().max(2000).default(""),
      category: z.enum([
        "general",
        "exterior",
        "interior",
        "bedroom",
        "bathroom",
        "amenity",
        "view",
      ]),
      expectedVersion: z.number().int().positive(),
      replaceAssetId: z.uuid().optional(),
    }),
  )
  .handler(({ context, data }) => confirmUnitPhotoUpload(context, data));
export const mutateUnitGallery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(unitGalleryMutationSchema)
  .handler(({ context, data }) => manageUnitGallery(context, data));
export const getUnitGalleryFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ unitId: z.uuid() }))
  .handler(({ context, data }) => getUnitGallery(context, data.unitId));
export const getUnitAttachableAssetsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ unitId: z.uuid(), search: z.string().trim().max(100).default("") }))
  .handler(({ context, data }) => listUnitAttachableAssets(context, data));

export const getPropertyVideoUploadStatusFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ propertyId: z.uuid() }))
  .handler(({ context, data }) => propertyVideoUploadStatus(context, data));
export const requestPropertyVideoUploadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      propertyId: z.uuid(),
      unitId: z.uuid().optional(),
      name: z.string().trim().min(1).max(255),
      size: z
        .number()
        .int()
        .positive()
        .max(25 * 1024 * 1024),
      type: z.enum(["video/mp4", "video/quicktime", "video/webm"]),
    }),
  )
  .handler(({ context, data }) => createPropertyVideoUpload(context, data));
export const confirmPropertyVideoUploadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      propertyId: z.uuid(),
      unitId: z.uuid().optional(),
      ticket: z.string().min(1).max(4096),
      title: z.string().trim().min(1).max(180),
      caption: z.string().trim().max(2000).default(""),
    }),
  )
  .handler(({ context, data }) => confirmPropertyVideoUpload(context, data));
export const getPropertyVideosFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ propertyId: z.uuid(), unitId: z.uuid().optional() }))
  .handler(({ context, data }) => listPropertyVideos(context, data));
export const retryPropertyVideoProcessingFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ assetId: z.uuid() }))
  .handler(({ context, data }) => retryPropertyVideoProcessing(context, data));

export const getVideoCaptionTracksFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ assetId: z.uuid() }))
  .handler(({ context, data }) => listVideoCaptions(context, data));
export const saveVideoCaptionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      propertyId: z.uuid(),
      unitId: z.uuid().optional(),
      assetId: z.uuid(),
      trackId: z.uuid().optional(),
      expectedVersion: z.number().int().nonnegative().default(0),
      languageTag: z.string().min(2).max(35),
      label: z.string().min(1).max(80),
      isDefault: z.boolean(),
      content: z
        .string()
        .min(1)
        .max(128 * 1024),
    }),
  )
  .handler(({ context, data }) => saveVideoCaption(context, data));
export const removeVideoCaptionFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      assetId: z.uuid(),
      trackId: z.uuid(),
      expectedVersion: z.number().int().positive(),
    }),
  )
  .handler(({ context, data }) => removeVideoCaption(context, data));
export const publishPropertyVideoFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      assetId: z.uuid(),
      expectedUpdatedAt: z.iso.datetime({ offset: true }),
      mutedAutoplay: z.boolean().default(false),
    }),
  )
  .handler(({ context, data }) => publishPropertyVideo(context, data));
export const unpublishPropertyVideoFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      assetId: z.uuid(),
      expectedUpdatedAt: z.iso.datetime({ offset: true }),
      archive: z.boolean().default(false),
    }),
  )
  .handler(({ context, data }) => unpublishPropertyVideo(context, data));
export const replacePropertyVideoFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      propertyId: z.uuid(),
      unitId: z.uuid().optional(),
      oldAssetId: z.uuid(),
      newAssetId: z.uuid(),
      expectedOldUpdatedAt: z.iso.datetime({ offset: true }),
      expectedNewUpdatedAt: z.iso.datetime({ offset: true }),
      mutedAutoplay: z.boolean().optional(),
    }),
  )
  .handler(({ context, data }) => replacePropertyVideo(context, data));
export const getAdminVideoPlaybackUrlFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ assetId: z.uuid() }))
  .handler(({ context, data }) => adminVideoPlaybackUrl(context, data));
export const getVideoExternalEmbedConfigFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ assetId: z.uuid() }))
  .handler(({ context, data }) => getVideoExternalEmbedConfig(context, data));
export const updateVideoExternalEmbedConfigFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      assetId: z.uuid(),
      expectedUpdatedAt: z.iso.datetime({ offset: true }),
      enabled: z.boolean(),
      origins: z.array(z.string().trim().min(1).max(320)).max(50),
    }),
  )
  .handler(({ context, data }) => updateVideoExternalEmbedConfig(context, data));

export const getStaff = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(({ context }) => staffRole(context));
export const getStaffAccessStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => (await staffAccessStatus(context)).status);
export const reconcilePayment = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ id: z.uuid() }))
  .handler(({ context, data }) => compareSandbox(context, data.id));
export const getAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      section: z.enum(sections),
      offset: z.int().nonnegative(),
      filter: deskFilter.optional(),
    }),
  )
  .handler(({ data, context }) => loadAdmin(context, data.section, data.offset, data.filter));
export const searchAdminRecordsFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ term: adminSearchTerm }))
  .handler(({ data, context }) => searchAdminRecords(context, data.term));
export const changeAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(editSchema)
  .handler(async ({ data, context }) => {
    await edit(context, data);
    return true;
  });

export const reviewStayRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(stayRequestDecision)
  .handler(({ data, context }) => reviewGuestStayRequest(context, data));
