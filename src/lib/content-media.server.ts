import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { checked, requireStaff, type Caller } from "./access.server";
import { imageType } from "./messages";
import { securityEvent, limitActions } from "./policy.server";
import { propertyImageMetadataError } from "./property-upload-policy";
import { contentMediaObjectPath, contentMediaPublicUrl } from "./content-media-policy";
import { publishedContentUsesMedia } from "./content.server";
import type { Json } from "@/integrations/supabase/types";

const maxImageSize = 5 * 1024 * 1024;
const recordKey = (id: string) => `media:v1:${id}`;
const recordKeyPattern = /^media:v1:([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i;

export const contentMediaRecordSchema = z.object({
  id: z.uuid(),
  objectPath: z.string().min(1).max(150),
  name: z.string().trim().min(1).max(180),
  type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  size: z.number().int().positive().max(maxImageSize),
  alt: z.string().trim().min(1).max(120),
  createdBy: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type ContentMediaRecord = z.infer<typeof contentMediaRecordSchema>;

export type ContentMediaItem = Omit<ContentMediaRecord, "objectPath" | "createdBy"> & {
  previewUrl: string;
  inUse: boolean;
};

function mediaEnabled() {
  return (
    process.env["CMS_MEDIA_UPLOADS_ENABLED"] === "true" &&
    Boolean(process.env["SUPABASE_SERVICE_ROLE_KEY"])
  );
}

let bucketStatus: { checkedAt: number; ready: boolean } | null = null;
async function privateBucketReady() {
  if (!mediaEnabled()) return false;
  if (bucketStatus && Date.now() - bucketStatus.checkedAt < 30_000) return bucketStatus.ready;
  try {
    const { data, error } = await supabaseAdmin.storage.getBucket("cms-media");
    const requiredTypes = ["image/jpeg", "image/png", "image/webp"];
    const allowedTypes = data?.allowed_mime_types ?? [];
    const ready =
      !error &&
      data?.public === false &&
      data.file_size_limit === maxImageSize &&
      allowedTypes.length === requiredTypes.length &&
      requiredTypes.every((type) => allowedTypes.includes(type));
    bucketStatus = { checkedAt: Date.now(), ready };
    return ready;
  } catch {
    bucketStatus = { checkedAt: Date.now(), ready: false };
    return false;
  }
}

const uploadRequest = z.object({
  name: z.string().trim().min(1).max(255),
  size: z.number().int().positive().max(maxImageSize),
  type: z.string().trim().min(1).max(100),
});

export async function requestContentMediaUpload(caller: Caller, input: unknown) {
  await requireStaff(caller, "content");
  limitActions("mutation", caller.userId, 30);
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
  const objectName = `${crypto.randomUUID()}.${ext}`;
  const objectPath = contentMediaObjectPath(caller.userId, objectName);
  const { data, error } = await supabaseAdmin.storage
    .from("cms-media")
    .createSignedUploadUrl(objectPath, { upsert: false });
  if (error || !data) throw new Error("CMS media storage is unavailable. Try again later.");
  return { id, objectPath, name: request.name.split(/[\\/]/).pop() ?? "image", token: data.token };
}

const confirmRequest = z.object({
  id: z.uuid(),
  objectPath: z.string().min(1).max(150),
  name: z.string().trim().min(1).max(180),
  type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  size: z.number().int().positive().max(maxImageSize),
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
  limitActions("mutation", caller.userId, 30);
  if (!(await privateBucketReady()))
    throw new Error("CMS media uploads need a verified private storage bucket on this server.");
  const request = confirmRequest.parse(input);
  const pathName = request.objectPath.split("/").at(-1) ?? "";
  const expectedPath = contentMediaObjectPath(caller.userId, pathName);
  if (expectedPath !== request.objectPath)
    throw new Error("This upload is not authorized for the current account.");
  const extension = pathName.split(".").pop();
  const expectedType = extension === "jpg" ? "image/jpeg" : `image/${extension}`;
  if (expectedType !== request.type) throw new Error("The image type does not match its name.");
  const { data: object, error: downloadError } = await supabaseAdmin.storage
    .from("cms-media")
    .download(request.objectPath);
  if (downloadError || !object) throw new Error("The uploaded media could not be verified.");
  let actualType: string;
  try {
    const actualExtension = imageType(new Uint8Array(await object.slice(0, 12).arrayBuffer()));
    actualType = `image/${actualExtension === "jpg" ? "jpeg" : actualExtension}`;
  } catch {
    await supabaseAdmin.storage.from("cms-media").remove([request.objectPath]);
    throw new Error("The uploaded file is not a supported image.");
  }
  if (actualType !== request.type || object.size !== request.size || object.size > maxImageSize) {
    await supabaseAdmin.storage.from("cms-media").remove([request.objectPath]);
    throw new Error("The uploaded media failed size or file-signature verification.");
  }
  const record: ContentMediaRecord = {
    id: request.id,
    objectPath: request.objectPath,
    name: request.name.split(/[\\/]/).pop() ?? "image",
    type: request.type,
    size: request.size,
    alt: request.alt,
    createdBy: caller.userId,
    createdAt: new Date().toISOString(),
  };
  let previewUrl: string;
  try {
    previewUrl = await signedPreview(record);
  } catch (error) {
    await supabaseAdmin.storage.from("cms-media").remove([request.objectPath]);
    throw error;
  }
  const inserted = await supabaseAdmin.from("site_settings").insert({
    key: recordKey(record.id),
    value: record as unknown as NonNullable<Json>,
  });
  if (inserted.error) {
    await supabaseAdmin.storage.from("cms-media").remove([request.objectPath]);
    if (inserted.error.code === "23505") throw new Error("That media upload already exists.");
    throw new Error("The media record could not be saved. Retry the upload.");
  }
  securityEvent("staff_write", "cms_media_upload");
  return {
    id: record.id,
    url: contentMediaPublicUrl(record.id),
    previewUrl,
  };
}

export async function listContentMedia(caller: Caller): Promise<{
  enabled: boolean;
  available: boolean;
  items: ContentMediaItem[];
}> {
  await requireStaff(caller, "content");
  if (!mediaEnabled()) return { enabled: false, available: true, items: [] };
  if (!(await privateBucketReady())) return { enabled: true, available: false, items: [] };
  const result = await supabaseAdmin
    .from("site_settings")
    .select("key,value")
    .like("key", "media:v1:%")
    .order("updated_at", { ascending: false })
    .range(0, 199);
  if (result.error) return { enabled: true, available: false, items: [] };
  const records = result.data.flatMap((row) => {
    const match = recordKeyPattern.exec(row.key);
    const parsed = contentMediaRecordSchema.safeParse(row.value);
    return match && parsed.success && parsed.data.id === match[1] ? [parsed.data] : [];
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
      return { enabled: true, available: false, items: [] };
    const json = [...pages.data, ...posts.data, ...categories.data];
    const recordsInUse = new Set<string>();
    for (const row of json) {
      if (typeof row.value !== "object" || row.value === null || Array.isArray(row.value)) continue;
      const value = row.value as Record<string, Json>;
      const imageUrl = value["imageUrl"];
      if (typeof imageUrl === "string" && mediaPathId(imageUrl))
        recordsInUse.add(mediaPathId(imageUrl)!);
      const gallery = value["gallery"];
      if (Array.isArray(gallery))
        for (const item of gallery)
          if (typeof item === "object" && item !== null && !Array.isArray(item)) {
            const url = (item as Record<string, Json>)["url"];
            if (typeof url === "string" && mediaPathId(url)) recordsInUse.add(mediaPathId(url)!);
          }
      const blocks = value["blocks"];
      if (Array.isArray(blocks))
        for (const block of blocks)
          if (typeof block === "object" && block !== null && !Array.isArray(block)) {
            const data = block as Record<string, Json>;
            const url = data["url"];
            if (data["type"] === "image" && typeof url === "string" && mediaPathId(url))
              recordsInUse.add(mediaPathId(url)!);
          }
    }
    const items = await Promise.all(
      records.map(async (record) => ({
        id: record.id,
        name: record.name,
        type: record.type,
        size: record.size,
        alt: record.alt,
        createdAt: record.createdAt,
        previewUrl: await signedPreview(record),
        inUse: recordsInUse.has(record.id),
      })),
    );
    return { enabled: true, available: true, items };
  } catch {
    return { enabled: true, available: false, items: [] };
  }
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
