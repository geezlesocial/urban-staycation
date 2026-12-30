import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { checked, requireStaff, type Caller } from "./access.server";
import { imageType } from "./messages";
import { securityEvent, limitActions } from "./policy.server";
import { propertyImageMetadataError } from "./property-upload-policy";
import { contentMediaObjectPath, contentMediaPublicUrl } from "./content-media-policy";
import { publishedContentUsesMedia } from "./content.server";
import { isServiceRoleSupabaseKey } from "./supabase-key";
import {
  mediaUploadMaxBytes,
  privateImageBucketReady,
  issueMediaUploadTicket,
  verifyMediaUploadTicket,
} from "./media-upload-session.server";
import type { Json } from "@/integrations/supabase/types";

const maxImageSize = mediaUploadMaxBytes;
const recordKey = (id: string) => `media:v1:${id}`;
const recordKeyPattern = /^media:v1:([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i;

export const contentMediaRecordSchema = z.object({
  id: z.uuid(),
  objectPath: z.string().min(1).max(150),
  name: z.string().trim().min(1).max(180),
  title: z.string().trim().max(180).optional(),
  type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  size: z.number().int().positive().max(maxImageSize),
  alt: z.string().trim().min(1).max(120),
  caption: z.string().trim().max(240).optional(),
  category: z
    .enum([
      "general",
      "property",
      "interior",
      "amenity",
      "brand",
      "destination",
      "offer",
      "editorial",
    ])
    .optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
  archivedAt: z.iso.datetime({ offset: true }).nullable().optional(),
  createdBy: z.uuid(),
  updatedBy: z.uuid().optional(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type ContentMediaRecord = z.infer<typeof contentMediaRecordSchema>;

export type ContentMediaItem = Omit<ContentMediaRecord, "objectPath"> & {
  title: string;
  caption: string;
  category: NonNullable<ContentMediaRecord["category"]>;
  tags: string[];
  archivedAt: string | null;
  updatedAt: string;
  previewUrl: string;
  inUse: boolean;
  usageCount: number;
  usageKnown: boolean;
};

type CatalogAssetRow = {
  id: string;
  bucket: "cms-media" | "property-images";
  property_id: string | null;
  unit_id: string | null;
  original_filename: string;
  mime_type: "image/jpeg" | "image/png" | "image/webp";
  file_size_bytes: number | string;
  sha256_hex: string | null;
  width: number | null;
  height: number | null;
  alt_text: string;
  caption: string;
  title: string;
  category: ContentMediaItem["category"];
  tags: string[];
  processing_status: "pending" | "processing" | "ready" | "failed" | "quarantined";
  publication_status: "draft" | "published" | "archived";
  visibility: "private" | "published";
  catalog_archived_at: string | null;
  created_at: string;
  updated_at: string;
};

type CatalogReferenceRow = {
  asset_id: string;
  target_kind: "cms" | "property" | "unit";
};

type CatalogQueryResult<Row> = {
  data: Row[] | null;
  error: { code?: string } | null;
};

type CatalogQuery<Row> = PromiseLike<CatalogQueryResult<Row>> & {
  select(columns: string): CatalogQuery<Row>;
  in(column: string, values: readonly string[]): CatalogQuery<Row>;
  eq(column: string, value: string): CatalogQuery<Row>;
  is(column: string, value: null): CatalogQuery<Row>;
  ilike(column: string, pattern: string): CatalogQuery<Row>;
  order(column: string, options: { ascending: boolean }): CatalogQuery<Row>;
  range(from: number, to: number): CatalogQuery<Row>;
};

type CatalogAdminClient = {
  from<Row>(table: string): CatalogQuery<Row>;
};

export type CanonicalMediaLibraryItem = {
  id: string;
  context: "cms" | "property";
  propertyScoped: boolean;
  title: string;
  name: string;
  mimeType: CatalogAssetRow["mime_type"];
  size: number;
  checksum: string | null;
  width: number | null;
  height: number | null;
  alt: string;
  caption: string;
  category: ContentMediaItem["category"];
  tags: string[];
  processingStatus: CatalogAssetRow["processing_status"];
  publicationStatus: CatalogAssetRow["publication_status"];
  visibility: CatalogAssetRow["visibility"];
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  previewUrl: string | null;
  referenceCount: number;
  referenceCounts: { cms: number; property: number; unit: number };
  referencesKnown: boolean;
};

function mediaEnabled() {
  return (
    process.env["CMS_MEDIA_UPLOADS_ENABLED"] === "true" &&
    isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"])
  );
}

let bucketStatus: { checkedAt: number; ready: boolean } | null = null;
async function privateBucketReady() {
  if (!mediaEnabled()) return false;
  if (bucketStatus && Date.now() - bucketStatus.checkedAt < 30_000) return bucketStatus.ready;
  const ready = await privateImageBucketReady("cms-media");
  bucketStatus = { checkedAt: Date.now(), ready };
  return ready;
}

const uploadRequest = z.object({
  name: z.string().trim().min(1).max(255),
  size: z.number().int().positive().max(maxImageSize),
  type: z.string().trim().min(1).max(100),
});

export async function requestContentMediaUpload(caller: Caller, input: unknown) {
  await requireStaff(caller, "content");
  limitActions("mutation", caller.userId, 30, "cms-media");
  if (!(await privateBucketReady()))
    throw new Error("CMS media uploads need a verified private storage bucket on this server.");
  const request = uploadRequest.parse(input);
  const metadataError = propertyImageMetadataError(request);
  if (metadataError) throw new Error(metadataError);
  const extension = request.name.toLowerCase().split(".").pop();
  const ext = extension === "jpeg" ? "jpg" : extension;
  if (ext !== "jpg" && ext !== "png" && ext !== "webp")
    throw new Error("Choose a JPEG, PNG or WebP image.");
  const id = crypto.randomUUID();
  const objectName = `${id}.${ext}`;
  const objectPath = contentMediaObjectPath(caller.userId, objectName);
  const now = Date.now();
  const originalName = (request.name.split(/[\\/]/).pop() ?? "image").slice(0, 180);
  const ticket = issueMediaUploadTicket({
    version: 1,
    id,
    purpose: "cms-image",
    actorId: caller.userId,
    bucket: "cms-media",
    objectPath,
    originalName,
    contentType: request.type as "image/jpeg" | "image/png" | "image/webp",
    size: request.size,
    issuedAt: now,
    expiresAt: now + 30 * 60 * 1000,
  });
  const { data, error } = await supabaseAdmin.storage
    .from("cms-media")
    .createSignedUploadUrl(objectPath, { upsert: false });
  if (error || !data) throw new Error("CMS media storage is unavailable. Try again later.");
  return { id, objectPath, name: originalName, token: data.token, ticket };
}

const confirmRequest = z.object({
  ticket: z.string().min(1).max(4096),
  alt: z.string().trim().min(1).max(120),
});

async function signedPreview(record: ContentMediaRecord) {
  const { data, error } = await supabaseAdmin.storage
    .from("cms-media")
    .createSignedUrl(record.objectPath, 600);
  if (error || !data?.signedUrl) throw new Error("The media preview is unavailable.");
  return data.signedUrl;
}

export async function confirmContentMediaUpload(caller: Caller, input: unknown) {
  await requireStaff(caller, "content");
  limitActions("mutation", caller.userId, 30, "cms-media");
  if (!(await privateBucketReady()))
    throw new Error("CMS media uploads need a verified private storage bucket on this server.");
  const request = confirmRequest.parse(input);
  const session = verifyMediaUploadTicket(request.ticket, {
    actorId: caller.userId,
    purpose: "cms-image",
  });
  if (session.bucket !== "cms-media") throw new Error("This upload is not authorized.");
  const pathName = session.objectPath.split("/").at(-1) ?? "";
  if (contentMediaObjectPath(caller.userId, pathName) !== session.objectPath)
    throw new Error("This upload is not authorized for the current account.");
  const extension = pathName.split(".").pop();
  const expectedType = extension === "jpg" ? "image/jpeg" : `image/${extension}`;
  if (expectedType !== session.contentType)
    throw new Error("The image type does not match its name.");
  const { data: object, error: downloadError } = await supabaseAdmin.storage
    .from("cms-media")
    .download(session.objectPath);
  if (downloadError || !object) throw new Error("The uploaded media could not be verified.");
  let actualType: string;
  try {
    const actualExtension = imageType(new Uint8Array(await object.slice(0, 12).arrayBuffer()));
    actualType = `image/${actualExtension === "jpg" ? "jpeg" : actualExtension}`;
  } catch {
    await supabaseAdmin.storage.from("cms-media").remove([session.objectPath]);
    throw new Error("The uploaded file is not a supported image.");
  }
  if (
    actualType !== session.contentType ||
    object.size !== session.size ||
    object.size > maxImageSize
  ) {
    await supabaseAdmin.storage.from("cms-media").remove([session.objectPath]);
    throw new Error("The uploaded media failed size or file-signature verification.");
  }
  const record: ContentMediaRecord = {
    id: session.id,
    objectPath: session.objectPath,
    name: session.originalName,
    type: session.contentType,
    size: session.size,
    alt: request.alt,
    caption: "",
    archivedAt: null,
    createdBy: caller.userId,
    updatedBy: caller.userId,
    createdAt: new Date(session.issuedAt).toISOString(),
  };
  let previewUrl: string;
  try {
    previewUrl = await signedPreview(record);
  } catch (error) {
    await supabaseAdmin.storage.from("cms-media").remove([session.objectPath]);
    throw error;
  }
  const inserted = await supabaseAdmin.from("site_settings").insert({
    key: recordKey(record.id),
    value: record as unknown as NonNullable<Json>,
  });
  if (inserted.error) {
    if (inserted.error.code === "23505") {
      const existing = await supabaseAdmin
        .from("site_settings")
        .select("value")
        .eq("key", recordKey(record.id))
        .maybeSingle();
      const parsed = contentMediaRecordSchema.safeParse(existing.data?.value);
      if (
        !existing.error &&
        parsed.success &&
        parsed.data.createdBy === caller.userId &&
        parsed.data.objectPath === session.objectPath
      )
        return {
          id: record.id,
          url: contentMediaPublicUrl(record.id),
          previewUrl,
        };
      throw new Error("That upload was already finalized or is not available to this account.");
    }
    await supabaseAdmin.storage.from("cms-media").remove([session.objectPath]);
    throw new Error("The media record could not be saved. Retry the upload.");
  }
  securityEvent("staff_write", "cms_media_upload");
  return {
    id: record.id,
    url: contentMediaPublicUrl(record.id),
    previewUrl,
  };
}

const listRequest = z.object({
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
});
const mediaPageSize = 50;

export const updateContentMediaMetadataSchema = z.object({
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
});

export const setContentMediaArchivedSchema = z.object({
  id: z.uuid(),
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
  archived: z.boolean(),
});

async function readMediaRecord(id: string) {
  const result = await supabaseAdmin
    .from("site_settings")
    .select("value,updated_at")
    .eq("key", recordKey(id))
    .maybeSingle();
  if (result.error) throw new Error("The media record could not be loaded. Refresh and retry.");
  if (!result.data) throw new Error("This media record is no longer available.");
  const parsed = contentMediaRecordSchema.safeParse(result.data.value);
  if (!parsed.success || parsed.data.id !== id)
    throw new Error("The media record is invalid or no longer available.");
  return { record: parsed.data, updatedAt: result.data.updated_at };
}

async function saveMediaRecord(id: string, expectedUpdatedAt: string, record: ContentMediaRecord) {
  const nextUpdatedAt = new Date(
    Math.max(Date.now(), Date.parse(expectedUpdatedAt) + 1),
  ).toISOString();
  const result = await supabaseAdmin
    .from("site_settings")
    .update({ value: record as unknown as NonNullable<Json>, updated_at: nextUpdatedAt })
    .eq("key", recordKey(id))
    .eq("updated_at", expectedUpdatedAt)
    .select("updated_at")
    .maybeSingle();
  if (result.error) throw new Error("Media details could not be saved. Refresh and retry.");
  if (!result.data) throw new Error("This media record changed. Refresh and retry your edit.");
  return result.data.updated_at;
}

export async function updateContentMediaMetadata(caller: Caller, input: unknown) {
  await requireStaff(caller, "content");
  limitActions("mutation", caller.userId, 30, "cms-media");
  if (!(await privateBucketReady()))
    throw new Error("CMS media management needs a verified private storage bucket on this server.");
  const request = updateContentMediaMetadataSchema.parse(input);
  const current = await readMediaRecord(request.id);
  if (current.updatedAt !== request.expectedUpdatedAt)
    throw new Error("This media record changed. Refresh and retry your edit.");
  const record: ContentMediaRecord = {
    ...current.record,
    title: request.title,
    alt: request.alt,
    caption: request.caption,
    category: request.category,
    tags: [...new Set(request.tags.map((tag) => tag.trim()).filter(Boolean))],
    updatedBy: caller.userId,
  };
  await saveMediaRecord(request.id, request.expectedUpdatedAt, record);
  securityEvent("staff_write", "cms_media_metadata");
  return { saved: true };
}

export async function setContentMediaArchived(caller: Caller, input: unknown) {
  await requireStaff(caller, "content");
  limitActions("mutation", caller.userId, 30, "cms-media");
  if (!(await privateBucketReady()))
    throw new Error("CMS media management needs a verified private storage bucket on this server.");
  const request = setContentMediaArchivedSchema.parse(input);
  const current = await readMediaRecord(request.id);
  if (current.updatedAt !== request.expectedUpdatedAt)
    throw new Error("This media record changed. Refresh and retry.");
  const record: ContentMediaRecord = {
    ...current.record,
    archivedAt: request.archived ? new Date().toISOString() : null,
    updatedBy: caller.userId,
  };
  await saveMediaRecord(request.id, request.expectedUpdatedAt, record);
  securityEvent("staff_write", request.archived ? "cms_media_archive" : "cms_media_restore");
  return { archived: request.archived };
}

export async function listContentMedia(
  caller: Caller,
  input: unknown = {},
): Promise<{
  enabled: boolean;
  available: boolean;
  items: ContentMediaItem[];
  hasMore: boolean;
  nextOffset: number;
}> {
  await requireStaff(caller, "content");
  const request = listRequest.parse(input);
  if (!mediaEnabled())
    return { enabled: false, available: true, items: [], hasMore: false, nextOffset: 0 };
  if (!(await privateBucketReady()))
    return { enabled: true, available: false, items: [], hasMore: false, nextOffset: 0 };
  let mediaQuery = supabaseAdmin
    .from("site_settings")
    .select("key,value,updated_at")
    .like("key", "media:v1:%")
    .order("updated_at", { ascending: false });
  if (!request.includeArchived) mediaQuery = mediaQuery.filter("value->>archivedAt", "is", "null");
  const search = request.search.replace(/[%*(),\\]/g, " ").trim();
  if (search) mediaQuery = mediaQuery.filter("value->>name", "ilike", `%${search}%`);
  if (request.mimeType !== "all")
    mediaQuery = mediaQuery.filter("value->>type", "eq", request.mimeType);
  if (request.category === "general") {
    // Older CMS records predate category metadata and render as "general".
    mediaQuery = mediaQuery.or("value->>category.eq.general,value->>category.is.null");
  } else if (request.category !== "all") {
    mediaQuery = mediaQuery.filter("value->>category", "eq", request.category);
  }
  const result = await mediaQuery.range(request.offset, request.offset + mediaPageSize - 1);
  if (result.error)
    return { enabled: true, available: false, items: [], hasMore: false, nextOffset: 0 };
  const records = result.data.flatMap((row) => {
    const match = recordKeyPattern.exec(row.key);
    const parsed = contentMediaRecordSchema.safeParse(row.value);
    return match && parsed.success && parsed.data.id === match[1]
      ? [{ record: parsed.data, updatedAt: row.updated_at }]
      : [];
  });
  try {
    const [pages, posts, categories] = await Promise.all([
      supabaseAdmin.from("site_settings").select("value").like("key", "cms:v1:page:%").limit(500),
      supabaseAdmin.from("site_settings").select("value").like("key", "cms:v1:post:%").limit(500),
      supabaseAdmin
        .from("site_settings")
        .select("value")
        .like("key", "cms:v1:category:%")
        .limit(500),
    ]);
    if (pages.error || posts.error || categories.error)
      return { enabled: true, available: false, items: [], hasMore: false, nextOffset: 0 };
    const json = [...pages.data, ...posts.data, ...categories.data];
    const usageKnown =
      pages.data.length < 500 && posts.data.length < 500 && categories.data.length < 500;
    const recordsInUse = new Map<string, number>();
    const addReference = (id: string | null) => {
      if (id) recordsInUse.set(id, (recordsInUse.get(id) ?? 0) + 1);
    };
    for (const row of json) {
      if (typeof row.value !== "object" || row.value === null || Array.isArray(row.value)) continue;
      const value = row.value as Record<string, Json>;
      const imageUrl = value["imageUrl"];
      if (typeof imageUrl === "string") addReference(mediaPathId(imageUrl));
      const gallery = value["gallery"];
      if (Array.isArray(gallery))
        for (const item of gallery)
          if (typeof item === "object" && item !== null && !Array.isArray(item)) {
            const url = (item as Record<string, Json>)["url"];
            if (typeof url === "string") addReference(mediaPathId(url));
          }
      const blocks = value["blocks"];
      if (Array.isArray(blocks))
        for (const block of blocks)
          if (typeof block === "object" && block !== null && !Array.isArray(block)) {
            const data = block as Record<string, Json>;
            const url = data["url"];
            if (data["type"] === "image" && typeof url === "string" && mediaPathId(url))
              addReference(mediaPathId(url));
          }
    }
    const items = await Promise.all(
      records.map(async ({ record, updatedAt }) => ({
        id: record.id,
        name: record.name,
        title: record.title ?? record.name,
        type: record.type,
        size: record.size,
        alt: record.alt,
        caption: record.caption ?? "",
        category: record.category ?? "general",
        tags: record.tags ?? [],
        archivedAt: record.archivedAt ?? null,
        createdBy: record.createdBy,
        createdAt: record.createdAt,
        updatedAt,
        previewUrl: await signedPreview(record),
        inUse: (recordsInUse.get(record.id) ?? 0) > 0,
        usageCount: recordsInUse.get(record.id) ?? 0,
        usageKnown,
      })),
    );
    return {
      enabled: true,
      available: true,
      items,
      hasMore: result.data.length === mediaPageSize,
      nextOffset: request.offset + result.data.length,
    };
  } catch {
    return { enabled: true, available: false, items: [], hasMore: false, nextOffset: 0 };
  }
}

const canonicalListRequest = z.object({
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
});

export async function listCanonicalMediaLibrary(
  caller: Caller,
  input: unknown = {},
): Promise<{
  enabled: boolean;
  available: boolean;
  reason:
    | "feature_disabled"
    | "storage_unavailable"
    | "managed_schema_pending"
    | "catalog_unavailable"
    | null;
  items: CanonicalMediaLibraryItem[];
  hasMore: boolean;
  nextOffset: number;
}> {
  await requireStaff(caller, "media");
  const request = canonicalListRequest.parse(input);
  if (!mediaEnabled())
    return {
      enabled: false,
      available: true,
      reason: "feature_disabled",
      items: [],
      hasMore: false,
      nextOffset: 0,
    };

  const [cmsReady, propertyReady] = await Promise.all([
    privateBucketReady(),
    privateImageBucketReady("property-images"),
  ]);
  const availableBuckets = [
    ...(cmsReady ? (["cms-media"] as const) : []),
    ...(propertyReady ? (["property-images"] as const) : []),
  ];
  if (!availableBuckets.length)
    return {
      enabled: true,
      available: false,
      reason: "storage_unavailable",
      items: [],
      hasMore: false,
      nextOffset: 0,
    };

  const catalog = supabaseAdmin as unknown as CatalogAdminClient;
  const selectedColumns = [
    "id,bucket,property_id,unit_id,object_path,original_filename,mime_type,file_size_bytes",
    "sha256_hex,width,height,alt_text,caption,title,category,tags,processing_status",
    "publication_status,visibility,catalog_archived_at,created_at,updated_at",
  ].join(",");
  let assetQuery = catalog
    .from<CatalogAssetRow & { object_path: string }>("media_assets")
    .select(selectedColumns)
    .in("bucket", availableBuckets)
    .in("mime_type", ["image/jpeg", "image/png", "image/webp"])
    .order("created_at", { ascending: false });
  if (!request.includeArchived) assetQuery = assetQuery.is("catalog_archived_at", null);
  const search = request.search.replace(/[%*(),\\]/g, " ").trim();
  if (search) assetQuery = assetQuery.ilike("original_filename", `%${search}%`);
  if (request.mimeType !== "all") assetQuery = assetQuery.eq("mime_type", request.mimeType);
  if (request.category !== "all") assetQuery = assetQuery.eq("category", request.category);
  const result = await assetQuery.range(request.offset, request.offset + mediaPageSize - 1);
  if (result.error) {
    return {
      enabled: true,
      available: false,
      reason:
        result.error.code === "42P01" || result.error.code === "PGRST205"
          ? "managed_schema_pending"
          : "catalog_unavailable",
      items: [],
      hasMore: false,
      nextOffset: 0,
    };
  }
  const assets = result.data ?? [];
  const assetIds = assets.map((asset) => asset.id);
  const counts = new Map<string, { cms: number; property: number; unit: number }>();
  let referencesKnown = true;
  const referencePageSize = 500;
  const referenceScanLimit = 10_000;
  if (assetIds.length) {
    for (let offset = 0; offset < referenceScanLimit; offset += referencePageSize) {
      const refs = await catalog
        .from<CatalogReferenceRow>("media_usage_references")
        .select("asset_id,target_kind")
        .in("asset_id", assetIds)
        .range(offset, offset + referencePageSize - 1);
      if (refs.error) {
        return {
          enabled: true,
          available: false,
          reason:
            refs.error.code === "42P01" || refs.error.code === "PGRST205"
              ? "managed_schema_pending"
              : "catalog_unavailable",
          items: [],
          hasMore: false,
          nextOffset: 0,
        };
      }
      const rows = refs.data ?? [];
      for (const ref of rows) {
        const count = counts.get(ref.asset_id) ?? { cms: 0, property: 0, unit: 0 };
        count[ref.target_kind] += 1;
        counts.set(ref.asset_id, count);
      }
      if (rows.length < referencePageSize) break;
      if (offset + referencePageSize >= referenceScanLimit) referencesKnown = false;
    }
  }

  const items = await Promise.all(
    assets.map(async (asset): Promise<CanonicalMediaLibraryItem> => {
      const preview = await supabaseAdmin.storage
        .from(asset.bucket)
        .createSignedUrl(asset.object_path, 600);
      const referenceCounts = counts.get(asset.id) ?? { cms: 0, property: 0, unit: 0 };
      return {
        id: asset.id,
        context: asset.bucket === "cms-media" ? "cms" : "property",
        propertyScoped: asset.property_id !== null,
        title: asset.title || asset.original_filename,
        name: asset.original_filename,
        mimeType: asset.mime_type,
        size: Number(asset.file_size_bytes),
        checksum: asset.sha256_hex,
        width: asset.width,
        height: asset.height,
        alt: asset.alt_text,
        caption: asset.caption,
        category: asset.category,
        tags: asset.tags,
        processingStatus: asset.processing_status,
        publicationStatus: asset.publication_status,
        visibility: asset.visibility,
        archivedAt: asset.catalog_archived_at,
        createdAt: asset.created_at,
        updatedAt: asset.updated_at,
        previewUrl: preview.error ? null : (preview.data?.signedUrl ?? null),
        referenceCount: referenceCounts.cms + referenceCounts.property + referenceCounts.unit,
        referenceCounts,
        referencesKnown,
      };
    }),
  );
  return {
    enabled: true,
    available: true,
    reason: null,
    items,
    hasMore: assets.length === mediaPageSize,
    nextOffset: request.offset + assets.length,
  };
}

function mediaPathId(value: string) {
  const match = /^\/api\/public\/cms-media\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.exec(
    value,
  );
  return match?.[1] ?? null;
}

export async function publicContentMedia(params: unknown) {
  const id = z.uuid().safeParse((params as { id?: unknown } | null)?.id);
  if (!id.success) return new Response(null, { status: 404 });
  if (!(await privateBucketReady()))
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  const found = await supabaseAdmin
    .from("site_settings")
    .select("value")
    .eq("key", recordKey(id.data))
    .maybeSingle();
  if (found.error || !found.data) return new Response(null, { status: 404 });
  const parsed = contentMediaRecordSchema.safeParse(found.data.value);
  if (!parsed.success) return new Response(null, { status: 404 });
  try {
    if (!(await publishedContentUsesMedia(id.data))) return new Response(null, { status: 404 });
  } catch {
    console.error("[CMS media] Published-content authorization lookup failed.");
    return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const { data, error } = await supabaseAdmin.storage
    .from("cms-media")
    .download(parsed.data.objectPath);
  if (error) return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
  if (!data) return new Response(null, { status: 404 });
  return new Response(data, {
    headers: {
      "Content-Type": parsed.data.type,
      "Cache-Control": "private, no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      "Content-Disposition": "inline",
    },
  });
}
