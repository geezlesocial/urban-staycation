import { createHash, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { checked, requireStaff, type Caller } from "./access.server";
import { includeDemoData } from "./env.server";
import { publicClient } from "./supabase-public.server";
import { imageType } from "./messages";
import { propertyImageMetadataError } from "./property-upload-policy";
import { createLimiter, limitActions, securityEvent } from "./policy.server";
import { isServiceRoleSupabaseKey } from "./supabase-key";
import {
  issueMediaUploadTicket,
  mediaUploadSigningConfigured,
  mediaUploadMaxBytes,
  verifyMediaUploadTicket,
} from "./media-upload-session.server";
import {
  videoContainerSignatureMatches,
  videoExtension,
  videoUploadMaxBytes,
  videoUploadMimeTypes,
  videoUploadMetadataError,
  type VideoUploadMimeType,
} from "./video-media-policy";
import { maximumWebVttBytes, validateWebVtt } from "./video-captions";
import { validateVideoEmbedOrigins } from "./video-embed-policy";

const maxImagePixels = 25_000_000;
const maxImageDimension = 8192;
const externalEmbedDocumentLimiter = createLimiter(8192);
const externalEmbedMediaLimiter = createLimiter(8192);
const allowedPropertyBucketMimeTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
  ...videoUploadMimeTypes,
];

function propertyImageBucketConfigurationMatches(bucket: {
  public: boolean;
  file_size_limit?: number | null;
  allowed_mime_types?: string[] | null;
}) {
  const types = bucket.allowed_mime_types ?? [];
  return (
    !bucket.public &&
    typeof bucket.file_size_limit === "number" &&
    bucket.file_size_limit >= mediaUploadMaxBytes &&
    bucket.file_size_limit <= videoUploadMaxBytes &&
    types.every((type) => allowedPropertyBucketMimeTypes.includes(type)) &&
    ["image/jpeg", "image/png", "image/webp"].every((type) => types.includes(type))
  );
}

function propertyMediaStorageClient() {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["PROPERTY_MEDIA_SERVICE_ROLE_KEY"];
  if (
    !url ||
    !key ||
    !isServiceRoleSupabaseKey(key) ||
    process.env["PROPERTY_MEDIA_CREDENTIAL_APPROVED"] !== "true" ||
    (key === process.env["SUPABASE_SERVICE_ROLE_KEY"] &&
      !(
        process.env["URBAN_ENV"] === "test" &&
        process.env["PROPERTY_MEDIA_ALLOW_SYNTHETIC_KEY_REUSE"] === "true"
      ))
  )
    throw new Error("A separately approved property-media server credential is not configured.");
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function propertyMediaServerReady() {
  return (
    Boolean(process.env["SUPABASE_URL"]) &&
    Boolean(process.env["PROPERTY_MEDIA_SERVICE_ROLE_KEY"]) &&
    isServiceRoleSupabaseKey(process.env["PROPERTY_MEDIA_SERVICE_ROLE_KEY"]) &&
    process.env["PROPERTY_MEDIA_CREDENTIAL_APPROVED"] === "true" &&
    (process.env["PROPERTY_MEDIA_SERVICE_ROLE_KEY"] !== process.env["SUPABASE_SERVICE_ROLE_KEY"] ||
      (process.env["URBAN_ENV"] === "test" &&
        process.env["PROPERTY_MEDIA_ALLOW_SYNTHETIC_KEY_REUSE"] === "true"))
  );
}

type GalleryRpcError = { message?: string; code?: string };
type GalleryRpcClient = {
  rpc: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: GalleryRpcError | null }>;
};

type PropertyMediaAsset = {
  id: string;
  property_id: string | null;
  bucket: string;
  object_path: string;
  processing_status: string;
  publication_status: string;
  visibility: string;
};
type PropertyMediaAssetReader = {
  from: (table: "media_assets") => {
    select: (columns: string) => {
      in: (
        column: "id",
        values: string[],
      ) => PromiseLike<{ data: PropertyMediaAsset[] | null; error: { message?: string } | null }>;
      eq: (
        column: "id",
        value: string,
      ) => {
        maybeSingle: () => PromiseLike<{
          data: PropertyMediaAsset | null;
          error: { message?: string } | null;
        }>;
      };
    };
  };
};

async function galleryRpc(caller: Caller, name: string, args: Record<string, unknown>) {
  const client = caller.supabase as unknown as GalleryRpcClient;
  const result = await client.rpc(name, args);
  if (result.error) {
    reportMediaRpcFailure(name, result.error.code);
    if (result.error.message?.includes("PROPERTY_GALLERY_STALE_VERSION"))
      throw new Error(
        "This gallery changed in another session. Refresh and apply your edit again.",
      );
    if (result.error.message?.includes("FORBIDDEN"))
      throw new Error("You no longer have permission to manage this property gallery.");
    throw new Error("The property gallery was not changed. Refresh and check its current state.");
  }
  return result.data;
}

async function trustedGalleryRpc(name: string, args: Record<string, unknown>) {
  const client = propertyMediaStorageClient() as unknown as GalleryRpcClient;
  const result = await client.rpc(name, args);
  if (result.error) {
    reportMediaRpcFailure(name, result.error.code);
    if (result.error.message?.includes("PROPERTY_GALLERY_STALE_VERSION"))
      throw new Error(
        "This gallery changed in another session. Refresh and apply your edit again.",
      );
    if (result.error.message?.includes("FORBIDDEN"))
      throw new Error("You no longer have permission to manage this property gallery.");
    throw new Error("The property gallery was not changed. Refresh and check its current state.");
  }
  return result.data;
}

function reportMediaRpcFailure(name: string, code: string | undefined) {
  const safeName = /^[a-z][a-z0-9_]{1,79}$/i.test(name) ? name : "unknown_rpc";
  const safeCode = code && /^[A-Z0-9_]{1,32}$/i.test(code) ? code.toUpperCase() : "UNKNOWN";
  console.error(`media_rpc_failure name=${safeName} code=${safeCode}`);
}

const galleryResultSchema = z.object({
  updated_at: z.iso.datetime({ offset: true }),
  image_id: z.uuid().nullable().optional(),
  purge_job_id: z.uuid().nullable().optional(),
  purge_job_ids: z.array(z.uuid()).optional(),
});

async function decodeAndSanitizeImage(input: Buffer, expectedType: string) {
  const decoder = sharp(input, { failOn: "warning", limitInputPixels: maxImagePixels });
  const metadata = await decoder.metadata();
  const expectedFormat =
    expectedType === "image/jpeg" ? "jpeg" : expectedType.slice("image/".length);
  if (metadata.format !== expectedFormat)
    throw new Error("The uploaded file type does not match its decoded image format.");
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (
    width < 1 ||
    height < 1 ||
    width > maxImageDimension ||
    height > maxImageDimension ||
    width * height > maxImagePixels ||
    (metadata.pages ?? 1) > 1
  )
    throw new Error("Choose a single-frame image up to 8192 pixels per side and 25 megapixels.");
  let processed: { data: Buffer; info: { width: number; height: number } };
  if (expectedType === "image/jpeg")
    processed = await sharp(input, { failOn: "warning", limitInputPixels: maxImagePixels })
      .rotate()
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
  else if (expectedType === "image/png")
    processed = await sharp(input, { failOn: "warning", limitInputPixels: maxImagePixels })
      .rotate()
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true });
  else
    processed = await sharp(input, { failOn: "warning", limitInputPixels: maxImagePixels })
      .rotate()
      .webp({ quality: 88, effort: 4 })
      .toBuffer({ resolveWithObject: true });
  const { data: output, info } = processed;
  if (!output.length || output.length > mediaUploadMaxBytes)
    throw new Error("The safely processed image exceeds the 5 MB storage limit.");
  if (info.width < 1 || info.height < 1 || info.width * info.height > maxImagePixels)
    throw new Error("The processed image dimensions are invalid.");
  return { output, width: info.width, height: info.height };
}

export async function storeImage(
  bucket: "chat-attachments" | "property-images",
  prefix: string,
  file: File,
) {
  if (!(file instanceof File)) throw new Error("Choose an image file.");
  const metadataError = propertyImageMetadataError(file);
  if (metadataError) throw new Error(metadataError);
  const ext = imageType(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  const mime = `image/${ext === "jpg" ? "jpeg" : ext}`;
  if (file.type.toLowerCase() !== mime) throw new Error("The file type does not match the image.");
  const name = `${crypto.randomUUID()}.${ext}`;
  const storage = supabaseAdmin.storage.from(bucket);
  const { error } = await storage.upload(`${prefix}/${name}`, file, {
    contentType: mime,
    upsert: false,
  });
  if (error) throw new Error("Image storage is unavailable. Try again later.");
  return name;
}

export function uploadsEnabled() {
  return (
    process.env["PROPERTY_UPLOADS_ENABLED"] === "true" &&
    process.env["PROPERTY_GALLERY_MANAGED_RPC_READY"] === "true" &&
    process.env["PROPERTY_MEDIA_CREDENTIAL_APPROVED"] === "true" &&
    propertyMediaServerReady() &&
    mediaUploadSigningConfigured()
  );
}

function videoUploadsEnabled() {
  return (
    uploadsEnabled() &&
    process.env["PROPERTY_VIDEO_UPLOADS_ENABLED"] === "true" &&
    process.env["PROPERTY_VIDEO_MANAGED_RPC_READY"] === "true"
  );
}

function videoProcessingWorkerAvailable() {
  return (
    process.env["VIDEO_WORKER_ENABLED"] === "true" &&
    process.env["VIDEO_WORKER_PROFILE"] === "v2-watermarked-favicon" &&
    process.env["VIDEO_WORKER_FFMPEG_BUILD"] === "n9.1-69-g8cae55430e"
  );
}

function videoPublicationEnabled() {
  return propertyMediaServerReady() && process.env["VIDEO_PUBLICATION_ENABLED"] === "true";
}

function externalVideoEmbeddingEnabled() {
  const trustedProxyConfigured = ["cf-connecting-ip", "x-real-ip"].includes(
    process.env["VIDEO_EMBED_TRUSTED_CLIENT_IP_HEADER"]?.toLowerCase() ?? "",
  );
  return (
    videoPublicationEnabled() &&
    process.env["VIDEO_EXTERNAL_EMBED_ENABLED"] === "true" &&
    (process.env["URBAN_ENV"] === "test" || trustedProxyConfigured)
  );
}

function externalEmbedClientKey(request: Request) {
  if (process.env["URBAN_ENV"] === "test") return "isolated-browser-test";
  const header = process.env["VIDEO_EMBED_TRUSTED_CLIENT_IP_HEADER"]?.toLowerCase();
  if (header !== "cf-connecting-ip" && header !== "x-real-ip") return null;
  const address = request.headers.get(header)?.trim();
  return address && isIP(address) ? address : null;
}

function enforceExternalEmbedRateLimit(
  request: Request,
  limiter: (key: string, limit: number) => boolean,
  limit: number,
) {
  const clientKey = externalEmbedClientKey(request);
  if (!clientKey)
    return new Response(null, {
      status: 503,
      headers: { "Cache-Control": "private, no-store", "Retry-After": "60" },
    });
  if (!limiter(clientKey, limit)) {
    securityEvent("rate_limit", "video_external_embed");
    return new Response(null, {
      status: 429,
      headers: { "Cache-Control": "private, no-store", "Retry-After": "60" },
    });
  }
  return null;
}

async function videoBucketReady() {
  if (!propertyMediaServerReady()) return false;
  try {
    const { data, error } = await propertyMediaStorageClient().storage.getBucket("property-images");
    const expected = ["image/jpeg", "image/png", "image/webp", ...videoUploadMimeTypes].sort();
    const allowed = [...(data?.allowed_mime_types ?? [])].sort();
    const fileSizeLimit = data?.file_size_limit;
    return Boolean(
      !error &&
      data?.public === false &&
      fileSizeLimit === videoUploadMaxBytes &&
      allowed.join(",") === expected.join(","),
    );
  } catch {
    return false;
  }
}

export async function propertyVideoUploadStatus(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  const request = z.object({ propertyId: z.uuid() }).parse(input);
  const storageReady = videoUploadsEnabled() && (await videoBucketReady());
  const enabled = storageReady && videoProcessingWorkerAvailable();
  return {
    enabled,
    publicationEnabled: enabled && videoPublicationEnabled(),
    maxBytes: videoUploadMaxBytes,
    formats: [...videoUploadMimeTypes],
    message: enabled
      ? "Private video intake is available. Uploaded originals remain unpublished while inspection is pending."
      : storageReady
        ? "Video uploads are paused because the approved isolated processing worker is unavailable."
        : "Private video intake is gated until its approved server and storage contracts are available.",
    propertyId: request.propertyId,
  };
}

const videoUploadRequestSchema = z.object({
  propertyId: z.uuid(),
  unitId: z.uuid().optional(),
  name: z.string().trim().min(1).max(255),
  size: z.number().int().positive().max(videoUploadMaxBytes),
  type: z.enum(videoUploadMimeTypes),
});

const videoFinalizeSchema = z.object({
  asset_id: z.uuid(),
  job_id: z.uuid(),
  status: z.enum(["pending", "processing", "failed"]),
});

export async function createPropertyVideoUpload(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  if (!videoUploadsEnabled() || !(await videoBucketReady()) || !videoProcessingWorkerAvailable())
    throw new Error(
      "Private video uploads are paused until the approved processing worker is available.",
    );
  limitActions("mutation", caller.userId, 10, "property-video-media");
  const request = videoUploadRequestSchema.parse(input);
  const metadataError = videoUploadMetadataError(request);
  if (metadataError) throw new Error(metadataError);
  const extension = videoExtension(request.type as VideoUploadMimeType);
  if (!request.name.toLowerCase().endsWith(`.${extension}`))
    throw new Error("The selected video format and filename extension do not match.");
  const id = crypto.randomUUID();
  const purpose = request.unitId ? "unit-video" : "property-video";
  const name = `${id}.${extension}`;
  const objectPath = request.unitId
    ? `${request.propertyId}/units/${request.unitId}/${name}`
    : `${request.propertyId}/${name}`;
  const now = Date.now();
  const originalName = (request.name.split(/[\\/]/).at(-1) ?? "video").slice(0, 180);
  const ticket = issueMediaUploadTicket({
    version: 1,
    id,
    purpose,
    actorId: caller.userId,
    bucket: "property-images",
    objectPath,
    originalName,
    contentType: request.type,
    size: request.size,
    issuedAt: now,
    expiresAt: now + 30 * 60 * 1000,
    ...(request.unitId
      ? { resourceId: request.unitId, propertyId: request.propertyId }
      : { propertyId: request.propertyId }),
  });
  await trustedGalleryRpc("property_video_begin_upload", {
    p_actor: caller.userId,
    p_session: id,
    p_property: request.propertyId,
    p_unit: request.unitId ?? null,
    p_object_path: objectPath,
    p_name: originalName,
    p_mime: request.type,
    p_size: request.size,
    p_ticket_hash: createHash("sha256").update(ticket).digest("hex"),
    p_expires_at: new Date(now + 30 * 60 * 1000).toISOString(),
  });
  const { data, error } = await propertyMediaStorageClient()
    .storage.from("property-images")
    .createSignedUploadUrl(objectPath, { upsert: false });
  if (error || !data) throw new Error("Private video storage is unavailable. Try again later.");
  return { name, token: data.token, ticket };
}

async function hashAndValidateStoredVideo(
  signedUrl: string,
  expectedSize: number,
  contentType: VideoUploadMimeType,
) {
  const configuredOrigin = new URL(process.env["SUPABASE_URL"] ?? "");
  const fileUrl = new URL(signedUrl);
  if (
    fileUrl.origin !== configuredOrigin.origin ||
    (fileUrl.protocol !== "https:" &&
      !(
        fileUrl.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(fileUrl.hostname)
      ))
  )
    throw new Error("The private video storage endpoint could not be verified.");
  const response = await fetch(fileUrl, {
    redirect: "error",
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok || !response.body) throw new Error("The uploaded video could not be verified.");
  const hash = createHash("sha256");
  const prefixParts: Buffer[] = [];
  let prefixLength = 0;
  let total = 0;
  const reader = response.body.getReader();
  let complete = false;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) {
        complete = true;
        break;
      }
      const bytes = Buffer.from(chunk.value);
      total += bytes.length;
      if (total > videoUploadMaxBytes || total > expectedSize)
        throw new Error("The uploaded video exceeds its authorized size.");
      hash.update(bytes);
      if (prefixLength < 64 * 1024) {
        const prefix = bytes.subarray(0, 64 * 1024 - prefixLength);
        prefixParts.push(prefix);
        prefixLength += prefix.length;
      }
    }
  } finally {
    if (!complete) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (total !== expectedSize)
    throw new Error("The uploaded video size does not match its authorization.");
  const prefix = Buffer.concat(prefixParts, prefixLength);
  if (!videoContainerSignatureMatches(prefix, contentType))
    throw new Error("The video container signature does not match the selected format.");
  return { size: total, sha256: hash.digest("hex") };
}

const confirmPropertyVideoSchema = z.object({
  propertyId: z.uuid(),
  unitId: z.uuid().optional(),
  ticket: z.string().min(1).max(4096),
  title: z.string().trim().min(1).max(180),
  caption: z.string().trim().max(2000).default(""),
});

export async function confirmPropertyVideoUpload(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  if (!videoUploadsEnabled() || !(await videoBucketReady()) || !videoProcessingWorkerAvailable())
    throw new Error(
      "Private video uploads are paused until the approved processing worker is available.",
    );
  limitActions("mutation", caller.userId, 10, "property-video-media");
  const request = confirmPropertyVideoSchema.parse(input);
  const purpose = request.unitId ? "unit-video" : "property-video";
  const session = verifyMediaUploadTicket(request.ticket, { actorId: caller.userId, purpose });
  if (
    session.bucket !== "property-images" ||
    session.propertyId !== request.propertyId ||
    session.resourceId !== request.unitId ||
    !videoUploadMimeTypes.includes(session.contentType as VideoUploadMimeType)
  )
    throw new Error("This upload is not authorized for the selected property or unit.");
  const ticketHash = createHash("sha256").update(request.ticket).digest("hex");
  const storage = propertyMediaStorageClient().storage.from("property-images");
  const signed = await storage.createSignedUrl(session.objectPath, 120);
  if (signed.error || !signed.data?.signedUrl)
    throw new Error("The private video object could not be verified.");
  const inspected = await hashAndValidateStoredVideo(
    signed.data.signedUrl,
    session.size,
    session.contentType as VideoUploadMimeType,
  );
  const result = await trustedGalleryRpc("property_video_finalize_upload", {
    p_actor: caller.userId,
    p_session: session.id,
    p_ticket_hash: ticketHash,
    p_actual_size: inspected.size,
    p_sha256: inspected.sha256,
    p_title: request.title,
    p_caption: request.caption,
  });
  return videoFinalizeSchema.parse(result);
}

const propertyVideoItemSchema = z.object({
  asset_id: z.uuid(),
  title: z.string(),
  description: z.string(),
  mime_type: z.enum(videoUploadMimeTypes),
  file_size_bytes: z.number(),
  processing_status: z.string(),
  publication_status: z.string(),
  job_status: z.string().nullable(),
  safe_error_code: z
    .string()
    .regex(/^[a-z0-9_-]{1,80}$/)
    .nullable(),
  attempts: z.number().int().min(0).max(20),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  duration_ms: z.number().int().nonnegative().nullable(),
  updated_at: z.iso.datetime({ offset: true }),
  muted_autoplay: z.boolean(),
  watermark_verified: z.boolean(),
  cleanup_status: z.enum(["queued", "running", "complete", "failed"]).nullable(),
  cleanup_error_code: z
    .string()
    .regex(/^[a-z0-9_-]{1,80}$/)
    .nullable(),
  retry_available: z.boolean(),
  created_at: z.iso.datetime({ offset: true }),
  usage_references: z
    .array(
      z.object({
        target_kind: z.enum(["property", "unit"]),
        unit_id: z.uuid().nullable(),
        slot_key: z.string().min(1).max(80),
        position: z.number().int().nonnegative(),
      }),
    )
    .max(32),
});

export async function listPropertyVideos(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  const request = z.object({ propertyId: z.uuid(), unitId: z.uuid().optional() }).parse(input);
  if (!videoUploadsEnabled() || !(await videoBucketReady()) || !videoProcessingWorkerAvailable())
    return { enabled: false, items: [] as z.infer<typeof propertyVideoItemSchema>[] };
  const args = {
    p_actor: caller.userId,
    p_property: request.propertyId,
    p_unit: request.unitId ?? null,
  };
  const client = propertyMediaStorageClient() as unknown as GalleryRpcClient;
  const current = await client.rpc("media_video_staff_list", args);
  if (!current.error)
    return { enabled: true, items: z.array(propertyVideoItemSchema).parse(current.data) };
  if (current.error.code !== "PGRST202")
    throw new Error("Saved video status could not be loaded. Refresh and try again.");
  const legacy = z
    .array(
      z.object({
        asset_id: z.uuid(),
        title: z.string(),
        mime_type: z.enum(videoUploadMimeTypes),
        file_size_bytes: z.number(),
        processing_status: z.string(),
        publication_status: z.string(),
        job_status: z.string().nullable(),
        created_at: z.iso.datetime({ offset: true }),
      }),
    )
    .parse(await trustedGalleryRpc("property_video_list", args));
  return {
    enabled: true,
    items: legacy.map((item) => ({
      ...item,
      description: "",
      safe_error_code: null,
      attempts: 0,
      width: null,
      height: null,
      duration_ms: null,
      updated_at: item.created_at,
      muted_autoplay: false,
      watermark_verified: false,
      cleanup_status: null,
      cleanup_error_code: null,
      retry_available: false,
      usage_references: [],
    })),
  };
}

function requireFreshAal2(caller: Caller) {
  if (caller.claims?.aal !== "aal2")
    throw new Error("Fresh authenticator verification is required.");
}

function videoRpcError(result: { error: GalleryRpcError | null }) {
  const message = result.error?.message ?? "";
  const code = /VIDEO_[A-Z0-9_]+/.exec(message)?.[0] ?? "UNAVAILABLE";
  const safe = new Error(`Video operation failed (${code}).`);
  safe.name = `VideoRpcError_${code}`;
  return safe;
}

async function trustedVideoRpc(name: string, args: Record<string, unknown>) {
  const client = propertyMediaStorageClient() as unknown as GalleryRpcClient;
  const result = await client.rpc(name, args);
  if (result.error) throw videoRpcError(result);
  return result.data;
}

const videoCaptionTrackSchema = z.object({
  track_id: z.uuid(),
  language_tag: z.string().regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/),
  label: z.string().min(1).max(80),
  is_default: z.boolean(),
  cue_count: z.number().int().min(1).max(2000),
  version: z.number().int().positive(),
});

export async function listVideoCaptions(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  requireFreshAal2(caller);
  if (!videoPublicationEnabled()) throw new Error("Video publication controls are not enabled.");
  const request = z.object({ assetId: z.uuid() }).parse(input);
  const rows = await trustedVideoRpc("media_video_caption_list", {
    p_actor: caller.userId,
    p_asset: request.assetId,
  });
  return z.array(videoCaptionTrackSchema).max(16).parse(rows);
}

export async function saveVideoCaption(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  requireFreshAal2(caller);
  if (!videoPublicationEnabled()) throw new Error("Video publication controls are not enabled.");
  const request = z
    .object({
      propertyId: z.uuid(),
      unitId: z.uuid().optional(),
      assetId: z.uuid(),
      trackId: z.uuid().optional(),
      expectedVersion: z.number().int().nonnegative().default(0),
      languageTag: z.string().min(2).max(35),
      label: z.string().min(1).max(80),
      isDefault: z.boolean(),
      content: z.string().min(1).max(maximumWebVttBytes),
    })
    .parse(input);
  const listed = z.array(propertyVideoItemSchema).parse(
    await trustedVideoRpc("media_video_staff_list", {
      p_actor: caller.userId,
      p_property: request.propertyId,
      p_unit: request.unitId ?? null,
    }),
  );
  const asset = listed.find((item) => item.asset_id === request.assetId);
  if (
    !asset ||
    asset.processing_status !== "ready" ||
    asset.publication_status !== "draft" ||
    !asset.duration_ms
  )
    throw new Error("The selected video is not available for caption editing.");
  const validated = await validateWebVtt(
    new TextEncoder().encode(request.content),
    { languageTag: request.languageTag, label: request.label, isDefault: request.isDefault },
    asset.duration_ms,
  );
  limitActions("mutation", caller.userId, 20, "video-captions");
  const result = await trustedVideoRpc("media_video_save_caption", {
    p_actor: caller.userId,
    p_asset: request.assetId,
    p_track: request.trackId ?? null,
    p_expected_version: request.expectedVersion,
    p_language_tag: validated.languageTag,
    p_label: validated.label,
    p_is_default: validated.isDefault,
    p_webvtt_content: validated.content,
    p_sha256_hex: validated.sha256Hex,
    p_cue_count: validated.cueCount,
  });
  const saved = z
    .array(z.object({ track_id: z.uuid(), version: z.number().int().positive() }))
    .length(1)
    .parse(result)[0]!;
  securityEvent("staff_write", "video_caption_saved");
  return { trackId: saved.track_id, version: saved.version, cueCount: validated.cueCount };
}

export async function removeVideoCaption(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  requireFreshAal2(caller);
  if (!videoPublicationEnabled()) throw new Error("Video publication controls are not enabled.");
  const request = z
    .object({ assetId: z.uuid(), trackId: z.uuid(), expectedVersion: z.number().int().positive() })
    .parse(input);
  const removed = await trustedVideoRpc("media_video_remove_caption", {
    p_actor: caller.userId,
    p_asset: request.assetId,
    p_track: request.trackId,
    p_expected_version: request.expectedVersion,
  });
  if (removed !== true) throw new Error("The caption track was not removed.");
  securityEvent("staff_write", "video_caption_removed");
  return { removed: true as const };
}

export async function publishPropertyVideo(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  requireFreshAal2(caller);
  if (!videoPublicationEnabled()) throw new Error("Video publication controls are not enabled.");
  const request = z
    .object({
      assetId: z.uuid(),
      expectedUpdatedAt: z.iso.datetime({ offset: true }),
      mutedAutoplay: z.boolean().default(false),
    })
    .parse(input);
  const result = await trustedVideoRpc("media_video_publish", {
    p_actor: caller.userId,
    p_asset: request.assetId,
    p_expected_updated_at: request.expectedUpdatedAt,
    p_muted_autoplay: request.mutedAutoplay,
  });
  const rows = z
    .array(z.object({ media_video_publish: z.iso.datetime({ offset: true }) }))
    .max(1)
    .parse(result);
  securityEvent("staff_write", "video_published");
  return { updatedAt: rows[0]?.media_video_publish ?? new Date().toISOString() };
}

export async function unpublishPropertyVideo(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  requireFreshAal2(caller);
  if (!videoPublicationEnabled()) throw new Error("Video publication controls are not enabled.");
  const request = z
    .object({
      assetId: z.uuid(),
      expectedUpdatedAt: z.iso.datetime({ offset: true }),
      archive: z.boolean().default(false),
    })
    .parse(input);
  const result = await trustedVideoRpc("media_video_unpublish", {
    p_actor: caller.userId,
    p_asset: request.assetId,
    p_expected_updated_at: request.expectedUpdatedAt,
    p_archive: request.archive,
  });
  const rows = z
    .array(z.object({ media_video_unpublish: z.iso.datetime({ offset: true }) }))
    .max(1)
    .parse(result);
  securityEvent("staff_write", request.archive ? "video_archived" : "video_unpublished");
  return { updatedAt: rows[0]?.media_video_unpublish ?? new Date().toISOString() };
}

export async function replacePropertyVideo(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  requireFreshAal2(caller);
  if (!videoPublicationEnabled()) throw new Error("Video publication controls are not enabled.");
  const request = z
    .object({
      propertyId: z.uuid(),
      unitId: z.uuid().optional(),
      oldAssetId: z.uuid(),
      newAssetId: z.uuid(),
      expectedOldUpdatedAt: z.iso.datetime({ offset: true }),
      expectedNewUpdatedAt: z.iso.datetime({ offset: true }),
      mutedAutoplay: z.boolean().default(false),
    })
    .parse(input);
  if (request.oldAssetId === request.newAssetId)
    throw new Error("Choose a different ready draft video for replacement.");
  const scopedItems = z.array(propertyVideoItemSchema).parse(
    await trustedVideoRpc("media_video_staff_list", {
      p_actor: caller.userId,
      p_property: request.propertyId,
      p_unit: request.unitId ?? null,
    }),
  );
  const oldItem = scopedItems.find((item) => item.asset_id === request.oldAssetId);
  const newItem = scopedItems.find((item) => item.asset_id === request.newAssetId);
  if (
    oldItem?.publication_status !== "published" ||
    newItem?.publication_status !== "draft" ||
    newItem.processing_status !== "ready" ||
    !newItem.watermark_verified
  )
    throw new Error(
      "Replacement requires a published source and a ready, watermarked draft in the same property or unit.",
    );
  limitActions("mutation", caller.userId, 20, "property-video-publication");
  const result = await trustedVideoRpc("media_video_replace", {
    p_actor: caller.userId,
    p_old_asset: request.oldAssetId,
    p_old_expected_updated_at: request.expectedOldUpdatedAt,
    p_new_asset: request.newAssetId,
    p_new_expected_updated_at: request.expectedNewUpdatedAt,
    p_muted_autoplay: request.mutedAutoplay,
  });
  const rows = z
    .array(
      z.object({
        old_updated_at: z.iso.datetime({ offset: true }),
        new_updated_at: z.iso.datetime({ offset: true }),
      }),
    )
    .length(1)
    .parse(result);
  securityEvent("staff_write", "video_replaced");
  return { oldUpdatedAt: rows[0]!.old_updated_at, newUpdatedAt: rows[0]!.new_updated_at };
}

const videoDeliverySchema = z.object({
  bucket: z.literal("property-images"),
  object_path: z.string().max(512),
  mime_type: z.enum(["video/webm", "image/jpeg"]),
  file_size_bytes: z.number().int().positive().max(videoUploadMaxBytes),
  sha256_hex: z.string().regex(/^[0-9a-f]{64}$/),
});

function safeVideoDerivativePath(
  value: string,
  assetId: string,
  variant: "video-stream" | "video-poster" | "thumbnail",
) {
  const file =
    variant === "video-stream"
      ? "video.webm"
      : variant === "video-poster"
        ? "poster.jpg"
        : "thumbnail.jpg";
  return new RegExp(
    `^[0-9a-f-]{36}/(?:units/[0-9a-f-]{36}/)?video-derivatives/v2/${assetId}/[0-9a-f]{64}/${file}$`,
    "i",
  ).test(value);
}

async function readVideoDelivery(
  assetId: string,
  variant: "video-stream" | "video-poster" | "thumbnail",
  adminActor?: string,
) {
  const functionName = adminActor ? "media_video_admin_delivery" : "media_video_public_delivery";
  const args = adminActor
    ? { p_actor: adminActor, p_asset: assetId }
    : { p_asset: assetId, p_variant: variant };
  const rows = z
    .array(videoDeliverySchema)
    .max(1)
    .parse(await trustedVideoRpc(functionName, args));
  const row = rows[0];
  if (!row || !safeVideoDerivativePath(row.object_path, assetId, variant)) return null;
  if ((variant === "video-stream") !== (row.mime_type === "video/webm")) return null;
  return row;
}

async function streamPrivateVideoDerivative(
  row: z.infer<typeof videoDeliverySchema>,
  request: Request,
) {
  const range = request.headers.get("range");
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range))
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${row.file_size_bytes}` },
    });
  const base = process.env["SUPABASE_URL"];
  const key = process.env["PROPERTY_MEDIA_SERVICE_ROLE_KEY"];
  if (!base || !key || !propertyMediaServerReady()) return new Response(null, { status: 404 });
  const baseUrl = new URL(base);
  if (
    baseUrl.protocol !== "https:" &&
    !(
      baseUrl.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(baseUrl.hostname)
    )
  )
    return new Response(null, { status: 404 });
  const objectPath = row.object_path.split("/").map(encodeURIComponent).join("/");
  const endpoint = `${baseUrl.origin}/storage/v1/object/authenticated/${encodeURIComponent(row.bucket)}/${objectPath}`;
  const headers = new Headers({ apikey: key, Authorization: `Bearer ${key}` });
  if (range) headers.set("Range", range);
  let upstream: Response;
  try {
    upstream = await fetch(endpoint, {
      method: "GET",
      headers,
      redirect: "error",
      cache: "no-store",
      signal: request.signal,
    });
  } catch {
    return new Response(null, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
  if (upstream.status === 416) {
    const contentRange = upstream.headers.get("content-range");
    return new Response(null, {
      status: 416,
      headers: {
        ...(contentRange && /^bytes \*\/\d+$/.test(contentRange)
          ? { "Content-Range": contentRange }
          : {}),
        "Cache-Control": "private, no-store",
      },
    });
  }
  if ((upstream.status !== 200 && upstream.status !== 206) || !upstream.body)
    return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  const responseHeaders = new Headers({
    "Content-Type": row.mime_type,
    "Cache-Control": "private, no-store, max-age=0",
    Pragma: "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
    "Content-Security-Policy": "default-src 'none'",
  });
  const length = upstream.headers.get("content-length");
  if (length && /^\d{1,9}$/.test(length) && Number(length) <= row.file_size_bytes)
    responseHeaders.set("Content-Length", length);
  const contentRange = upstream.headers.get("content-range");
  if (contentRange && /^bytes \d+-\d+\/\d+$/.test(contentRange))
    responseHeaders.set("Content-Range", contentRange);
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}

export async function publicVideoDerivative(
  params: unknown,
  request: Request,
  forcedVariant?: "video-poster" | "thumbnail",
) {
  const parsed = z
    .object({ assetId: z.uuid(), variant: z.enum(["poster", "thumbnail"]).optional() })
    .safeParse(params);
  if (!parsed.success || !videoPublicationEnabled()) return new Response(null, { status: 404 });
  if (externalVideoEmbeddingEnabled()) {
    const rateLimitResponse = enforceExternalEmbedRateLimit(
      request,
      externalEmbedMediaLimiter,
      process.env["URBAN_ENV"] === "test" ? 600 : 300,
    );
    if (rateLimitResponse) return rateLimitResponse;
  }
  const variant =
    forcedVariant ??
    (parsed.data.variant === "poster"
      ? "video-poster"
      : parsed.data.variant === "thumbnail"
        ? "thumbnail"
        : "video-stream");
  try {
    const delivery = await readVideoDelivery(parsed.data.assetId, variant);
    return delivery
      ? await streamPrivateVideoDerivative(delivery, request)
      : new Response(null, { status: 404 });
  } catch {
    return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
}

export async function publicVideoCaption(params: unknown, request: Request) {
  const parsed = z.object({ assetId: z.uuid(), trackId: z.uuid() }).safeParse(params);
  if (!parsed.success || !videoPublicationEnabled()) return new Response(null, { status: 404 });
  if (externalVideoEmbeddingEnabled()) {
    const rateLimitResponse = enforceExternalEmbedRateLimit(
      request,
      externalEmbedMediaLimiter,
      process.env["URBAN_ENV"] === "test" ? 600 : 300,
    );
    if (rateLimitResponse) return rateLimitResponse;
  }
  try {
    const rows = z
      .array(
        z.object({
          language_tag: z.string().regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/),
          label: z.string().min(1).max(80),
          is_default: z.boolean(),
          webvtt_content: z.string().max(maximumWebVttBytes),
        }),
      )
      .max(1)
      .parse(
        await trustedVideoRpc("media_video_public_caption_content", {
          p_asset: parsed.data.assetId,
          p_track: parsed.data.trackId,
        }),
      );
    const row = rows[0];
    if (!row) return new Response(null, { status: 404 });
    return new Response(row.webvtt_content, {
      headers: {
        "Content-Type": "text/vtt; charset=utf-8",
        "Cache-Control": "private, no-store, max-age=0",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'",
      },
    });
  } catch {
    return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
}

const videoEmbedAdminConfigSchema = z.object({
  asset_id: z.uuid(),
  property_id: z.uuid(),
  unit_id: z.uuid().nullable(),
  title: z.string().min(1).max(180),
  publication_status: z.string(),
  processing_status: z.string(),
  watermark_verified: z.boolean(),
  external_embed_enabled: z.boolean(),
  frame_origins: z.array(z.string().max(320)).max(50),
  updated_at: z.iso.datetime({ offset: true }),
});

export async function getVideoExternalEmbedConfig(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  requireFreshAal2(caller);
  if (!externalVideoEmbeddingEnabled()) return { available: false as const };
  const request = z.object({ assetId: z.uuid() }).parse(input);
  const rows = z
    .array(videoEmbedAdminConfigSchema)
    .max(1)
    .parse(
      await trustedVideoRpc("media_video_embedding_staff_config", {
        p_actor: caller.userId,
        p_asset: request.assetId,
      }),
    );
  const row = rows[0];
  if (!row) throw new Error("The selected video is not available for embedding settings.");
  return {
    available: true as const,
    assetId: row.asset_id,
    propertyId: row.property_id,
    unitId: row.unit_id,
    title: row.title,
    publicationStatus: row.publication_status,
    processingStatus: row.processing_status,
    watermarkVerified: row.watermark_verified,
    enabled: row.external_embed_enabled,
    origins: row.frame_origins,
    updatedAt: row.updated_at,
  };
}

export async function updateVideoExternalEmbedConfig(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  requireFreshAal2(caller);
  if (!externalVideoEmbeddingEnabled()) throw new Error("External video embedding is not enabled.");
  const request = z
    .object({
      assetId: z.uuid(),
      expectedUpdatedAt: z.iso.datetime({ offset: true }),
      enabled: z.boolean(),
      origins: z.array(z.string()).max(50),
    })
    .parse(input);
  const origins = validateVideoEmbedOrigins(request.origins);
  limitActions("mutation", caller.userId, 12, "video-external-embedding");
  const rows = z
    .array(
      z.object({
        updated_at: z.iso.datetime({ offset: true }),
        external_embed_enabled: z.boolean(),
        frame_origins: z.array(z.string()).max(50),
      }),
    )
    .length(1)
    .parse(
      await trustedVideoRpc("media_video_embedding_update", {
        p_actor: caller.userId,
        p_asset: request.assetId,
        p_expected_updated_at: request.expectedUpdatedAt,
        p_enabled: request.enabled,
        p_frame_origins: origins,
      }),
    );
  securityEvent("staff_write", "video_external_embedding_updated");
  return {
    updatedAt: rows[0]!.updated_at,
    enabled: rows[0]!.external_embed_enabled,
    origins: rows[0]!.frame_origins,
  };
}

const publicVideoEmbedConfigSchema = z.object({
  asset_id: z.uuid(),
  title: z.string().min(1).max(180),
  description: z.string().max(2000),
  property_slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  muted_autoplay: z.boolean(),
  frame_origins: z.array(z.string().max(320)).min(1).max(50),
  poster_ready: z.boolean(),
  caption_tracks: z
    .array(
      z.object({
        track_id: z.uuid(),
        language_tag: z.string().regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/),
        label: z.string().min(1).max(80),
        is_default: z.boolean(),
      }),
    )
    .max(16),
});

function escapeEmbedHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

export async function publicVideoEmbed(params: unknown, request: Request) {
  const parsed = z.object({ assetId: z.uuid() }).safeParse(params);
  if (!parsed.success || !externalVideoEmbeddingEnabled())
    return new Response(null, { status: 404 });
  const rateLimitResponse = enforceExternalEmbedRateLimit(
    request,
    externalEmbedDocumentLimiter,
    process.env["URBAN_ENV"] === "test" ? 600 : 60,
  );
  if (rateLimitResponse) return rateLimitResponse;
  try {
    const rows = z
      .array(publicVideoEmbedConfigSchema)
      .max(1)
      .parse(
        await trustedVideoRpc("media_video_public_embed_config", { p_asset: parsed.data.assetId }),
      );
    const row = rows[0];
    if (!row) return new Response(null, { status: 404 });
    const origins = validateVideoEmbedOrigins(row.frame_origins);
    const assetId = row.asset_id;
    const title = escapeEmbedHtml(row.title);
    const description = escapeEmbedHtml(row.description);
    const captionTracks = row.caption_tracks
      .map(
        (track) =>
          `<track kind="captions" src="/api/public/videos/${assetId}/captions/${track.track_id}" srclang="${escapeEmbedHtml(track.language_tag)}" label="${escapeEmbedHtml(track.label)}"${track.is_default ? " default" : ""}>`,
      )
      .join("");
    const nonce = randomBytes(18).toString("base64");
    const autoplay = row.muted_autoplay
      ? `<script nonce="${nonce}">(()=>{const v=document.querySelector('video');if(v&&!matchMedia('(prefers-reduced-motion: reduce)').matches){void v.play().catch(()=>{})}})()</script>`
      : "";
    const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · My Urban Staycation</title><style nonce="${nonce}">html,body{margin:0;background:#0d2942;color:#f8f6f1;font:16px system-ui,sans-serif}main{padding:8px}.frame{position:relative;aspect-ratio:16/9;background:#0d2942;min-width:200px;min-height:200px}video{width:100%;height:100%;object-fit:contain;background:#071b2d}.brand{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 2px}.brand a{color:#edc779;text-decoration:underline}.description{font-size:.875rem;color:#e8e5df;margin:4px 2px}</style></head><body><main><div class="frame"><video controls playsinline preload="metadata"${row.muted_autoplay ? " muted" : ""}${row.poster_ready ? ` poster="/api/public/videos/${assetId}/poster"` : ""} aria-label="${title}"><source src="/api/public/videos/${assetId}" type="video/webm">${captionTracks}Your browser does not support HTML video.</video></div><div class="brand"><strong>My Urban Staycation</strong><a href="/stays/${row.property_slug}" target="_blank" rel="noopener noreferrer">View this stay</a></div>${description ? `<p class="description">${description}</p>` : ""}</main>${autoplay}</body></html>`;
    return new Response(body, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store, max-age=0",
        Pragma: "no-cache",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": `default-src 'none'; media-src 'self'; img-src 'self'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; frame-ancestors 'self' ${origins.join(" ")}; base-uri 'none'; form-action 'none'; object-src 'none'`,
      },
    });
  } catch {
    return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
}

export async function publishedPropertyVideos(propertyId: string) {
  if (!videoPublicationEnabled()) return [];
  const property = z.uuid().safeParse(propertyId);
  if (!property.success) return [];
  const rows = z
    .array(
      z.object({
        asset_id: z.uuid(),
        property_id: z.uuid(),
        unit_id: z.uuid().nullable(),
        title: z.string().max(180),
        description: z.string().max(2000),
        position: z.number().int().nonnegative(),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        duration_ms: z.number().int().positive(),
        muted_autoplay: z.boolean(),
        poster_ready: z.boolean(),
        caption_tracks: z
          .array(
            z.object({
              track_id: z.uuid(),
              language_tag: z.string(),
              label: z.string(),
              is_default: z.boolean(),
            }),
          )
          .max(16),
      }),
    )
    .max(250)
    .parse(
      await trustedVideoRpc("media_video_public_gallery_all", {
        p_property: propertyId,
      }),
    );
  return rows.map((row) => ({
    assetId: row.asset_id,
    propertyId: row.property_id,
    unitId: row.unit_id,
    title: row.title,
    description: row.description,
    position: row.position,
    width: row.width,
    height: row.height,
    durationMs: row.duration_ms,
    mutedAutoplay: row.muted_autoplay,
    src: `/api/public/videos/${row.asset_id}`,
    poster: row.poster_ready ? `/api/public/videos/${row.asset_id}/poster` : undefined,
    captions: row.caption_tracks.map((track) => ({
      id: track.track_id,
      languageTag: track.language_tag,
      label: track.label,
      isDefault: track.is_default,
      src: `/api/public/videos/${row.asset_id}/captions/${track.track_id}`,
    })),
  }));
}

export async function adminVideoPlaybackUrl(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  requireFreshAal2(caller);
  if (!videoPublicationEnabled()) throw new Error("Video playback is not enabled.");
  const request = z.object({ assetId: z.uuid() }).parse(input);
  const row = await readVideoDelivery(request.assetId, "video-stream", caller.userId);
  if (!row) throw new Error("The private processed video is not available.");
  const signed = await propertyMediaStorageClient()
    .storage.from(row.bucket)
    .createSignedUrl(row.object_path, 60);
  if (signed.error || !signed.data?.signedUrl)
    throw new Error("The private video preview is unavailable.");
  const url = new URL(signed.data.signedUrl);
  const configured = new URL(process.env["SUPABASE_URL"] ?? "");
  if (url.origin !== configured.origin)
    throw new Error("The private video preview endpoint could not be verified.");
  return { url: signed.data.signedUrl, expiresInSeconds: 60 };
}

export async function retryPropertyVideoProcessing(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  if (!videoUploadsEnabled() || !(await videoBucketReady()) || !videoProcessingWorkerAvailable())
    throw new Error("Video processing is not available for retry.");
  limitActions("mutation", caller.userId, 10, "property-video-media");
  const request = z.object({ assetId: z.uuid() }).parse(input);
  const retried = await trustedGalleryRpc("media_retry_video_job", {
    p_actor: caller.userId,
    p_asset_id: request.assetId,
  });
  if (retried !== true) throw new Error("The video processing job could not be retried.");
  return { accepted: true as const };
}

export const photoPath = z.object({
  propertyId: z.uuid(),
  name: z.string().regex(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(jpg|png|webp)$/),
});

const photoUploadRequestSchema = z.object({
  propertyId: z.uuid(),
  name: z.string().trim().min(1).max(255),
  size: z.number().int().positive(),
  type: z.string().trim().min(1).max(100),
});

const unitPhotoUploadRequestSchema = z.object({
  unitId: z.uuid(),
  propertyId: z.uuid(),
  name: z.string().trim().min(1).max(255),
  size: z.number().int().positive(),
  type: z.string().trim().min(1).max(100),
});

const unitPhotoName = z
  .string()
  .regex(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(jpg|png|webp)$/i);
const unitObjectPath = z
  .string()
  .regex(/^[a-f0-9-]{36}\/units\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.(jpg|png|webp)$/i);
const unitGalleryRowSchema = z.object({
  unit_id: z.uuid(),
  asset_id: z.uuid(),
  object_path: unitObjectPath.or(
    z.string().regex(/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.(jpg|png|webp)$/i),
  ),
  title: z.string().max(180),
  category: z.string().max(40),
  alt_text: z.string().max(120),
  caption: z.string().max(2000),
  position: z.number().int().nonnegative(),
  is_cover: z.boolean(),
  public_url: z.string().nullable(),
});
const unitGalleryResultSchema = z.object({
  media_gallery_version: z.number().int().positive(),
  already_attached: z.boolean().optional(),
  asset_id: z.uuid().optional(),
});

function unitScopedObjectPath(propertyId: string, unitId: string, name: string) {
  return unitPhotoName.safeParse(name).success &&
    /^[a-f0-9-]{36}$/i.test(propertyId) &&
    /^[a-f0-9-]{36}$/i.test(unitId)
    ? `${propertyId}/units/${unitId}/${name}`
    : null;
}

function unitUploadStoragePath(unitId: string, objectPath: string) {
  if (!unitObjectPath.safeParse(objectPath).success) return false;
  const parts = objectPath.split("/");
  return parts[2]?.toLowerCase() === unitId.toLowerCase();
}

async function unitGalleryRpc(caller: Caller, name: string, args: Record<string, unknown>) {
  const result = await (caller.supabase as unknown as GalleryRpcClient).rpc(name, args);
  if (result.error) {
    if (result.error.message?.includes("UNIT_GALLERY_STALE_VERSION"))
      throw new Error("This unit gallery changed in another session. Refresh and try again.");
    if (result.error.message?.includes("FORBIDDEN"))
      throw new Error("You no longer have permission to manage this unit gallery.");
    const code = /^[A-Z0-9]+$/.test(result.error.code ?? "") ? result.error.code : "UNKNOWN";
    const error = new Error(
      "The unit gallery was not changed. Refresh and check its current state.",
    );
    error.name = `UnitGalleryRpcError_${code}`;
    throw error;
  }
  return result.data;
}

async function unitGalleryRead<T>(operation: "items" | "version", read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    let reason = "UNAVAILABLE";
    if (error instanceof Error && error.message.startsWith("You no longer have permission")) {
      reason = "AUTHORIZATION";
    } else if (error instanceof Error && /^UnitGalleryRpcError_[A-Z0-9]+$/.test(error.name)) {
      reason = `RPC_${error.name.slice("UnitGalleryRpcError_".length)}`;
    } else if (error instanceof z.ZodError) {
      const fields = error.issues
        .slice(0, 4)
        .map((issue) => {
          const path = issue.path.map((part) => String(part)).join("_") || "root";
          return `${path}_${issue.code}`.replace(/[^A-Za-z0-9_]/g, "_").toUpperCase();
        })
        .join("_");
      reason = `INVALID_RESPONSE_${fields || "UNKNOWN"}`;
    }
    throw new Error(`UNIT_GALLERY_${operation.toUpperCase()}_READ_FAILED:${reason}`);
  }
}

export async function createUnitPhotoUpload(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  if (!uploadsEnabled())
    throw new Error("Unit uploads are disabled until private storage is approved.");
  limitActions("mutation", caller.userId, 30, "unit-media");
  const request = unitPhotoUploadRequestSchema.parse(input);
  const metadataError = propertyImageMetadataError({
    name: request.name,
    size: request.size,
    type: request.type,
  });
  if (metadataError) throw new Error(metadataError);
  const storage = propertyMediaStorageClient();
  const bucket = await storage.storage.getBucket("property-images");
  if (bucket.error || !bucket.data || !propertyImageBucketConfigurationMatches(bucket.data))
    throw new Error("Unit uploads need the verified private property-images bucket.");
  const ext = request.name.toLowerCase().split(".").pop();
  if (ext !== "jpg" && ext !== "jpeg" && ext !== "png" && ext !== "webp")
    throw new Error("Choose a JPEG, PNG or WebP image.");
  const extension = ext === "jpeg" ? "jpg" : ext;
  const id = crypto.randomUUID();
  const name = `${id}.${extension}`;
  const objectPath = unitScopedObjectPath(request.propertyId, request.unitId, name);
  if (!objectPath) throw new Error("The unit upload path is invalid.");
  const now = Date.now();
  const originalName = (request.name.split(/[\\/]/).pop() ?? "image").slice(0, 180);
  const ticket = issueMediaUploadTicket({
    version: 1,
    id,
    purpose: "unit-image",
    actorId: caller.userId,
    bucket: "property-images",
    objectPath,
    originalName,
    contentType: request.type as "image/jpeg" | "image/png" | "image/webp",
    size: request.size,
    issuedAt: now,
    expiresAt: now + 30 * 60 * 1000,
    resourceId: request.unitId,
    propertyId: request.propertyId,
  });
  await unitGalleryRpc(caller, "unit_gallery_begin_upload", {
    p_session: id,
    p_unit: request.unitId,
    p_object_path: objectPath,
    p_name: originalName,
    p_mime: request.type,
    p_size: request.size,
    p_ticket_hash: createHash("sha256").update(ticket).digest("hex"),
    p_expires_at: new Date(now + 30 * 60 * 1000).toISOString(),
  });
  const { data, error } = await storage.storage
    .from("property-images")
    .createSignedUploadUrl(objectPath, { upsert: false });
  if (error || !data) throw new Error("Private image storage is unavailable. Try again later.");
  return { name, token: data.token, ticket };
}

const unitPhotoConfirmationSchema = z.object({
  ticket: z.string().min(1).max(4096),
  alt: z.string().trim().min(1).max(120),
  title: z.string().trim().max(180).default(""),
  caption: z.string().trim().max(2000).default(""),
  category: z.enum(["general", "exterior", "interior", "bedroom", "bathroom", "amenity", "view"]),
  expectedVersion: z.number().int().positive(),
  replaceAssetId: z.uuid().optional(),
});

export async function confirmUnitPhotoUpload(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  if (!uploadsEnabled())
    throw new Error("Unit uploads are disabled until private storage is approved.");
  limitActions("mutation", caller.userId, 30, "unit-media");
  const request = unitPhotoConfirmationSchema.parse(input);
  const session = verifyMediaUploadTicket(request.ticket, {
    actorId: caller.userId,
    purpose: "unit-image",
  });
  if (
    session.bucket !== "property-images" ||
    !session.resourceId ||
    !session.propertyId ||
    unitScopedObjectPath(
      session.propertyId,
      session.resourceId,
      session.objectPath.split("/").at(-1) ?? "",
    ) !== session.objectPath
  )
    throw new Error("This upload is not authorized for the selected accommodation unit.");
  const ticketHash = createHash("sha256").update(request.ticket).digest("hex");
  const existing = await unitGalleryRpc(caller, "unit_gallery_get_finalized_upload", {
    p_session: session.id,
    p_ticket_hash: ticketHash,
  });
  if (existing !== null) {
    const done = unitGalleryResultSchema.parse(existing);
    return { assetId: done.asset_id, version: done.media_gallery_version };
  }
  const storage = propertyMediaStorageClient();
  const { data: object, error } = await storage.storage
    .from("property-images")
    .download(session.objectPath);
  if (error || !object)
    throw new Error("The uploaded image could not be verified. Retry the upload.");
  let actualType: string;
  try {
    const actualExtension = imageType(new Uint8Array(await object.slice(0, 12).arrayBuffer()));
    actualType = `image/${actualExtension === "jpg" ? "jpeg" : actualExtension}`;
  } catch {
    await storage.storage.from("property-images").remove([session.objectPath]);
    throw new Error("The uploaded file is not a supported image.");
  }
  if (
    object.size !== session.size ||
    object.size > mediaUploadMaxBytes ||
    actualType !== session.contentType
  ) {
    await storage.storage.from("property-images").remove([session.objectPath]);
    throw new Error("The uploaded image failed size or file-signature verification.");
  }
  const imageBuffer = Buffer.from(await object.arrayBuffer());
  const sanitized = await decodeAndSanitizeImage(imageBuffer, session.contentType);
  const claimed = await trustedGalleryRpc("unit_gallery_claim_upload_finalization", {
    p_actor: caller.userId,
    p_session: session.id,
    p_ticket_hash: ticketHash,
  });
  if (claimed !== true)
    throw new Error("This image upload is already being verified. Refresh the unit gallery.");
  const replaced = await storage.storage
    .from("property-images")
    .upload(session.objectPath, sanitized.output, {
      contentType: session.contentType,
      upsert: true,
      cacheControl: "3600",
    });
  if (replaced.error) throw new Error("The sanitized image could not be saved to private storage.");
  const stored = await storage.storage.from("property-images").download(session.objectPath);
  const outputHash = createHash("sha256").update(sanitized.output).digest("hex");
  if (
    stored.error ||
    !stored.data ||
    stored.data.size !== sanitized.output.length ||
    createHash("sha256")
      .update(Buffer.from(await stored.data.arrayBuffer()))
      .digest("hex") !== outputHash
  )
    throw new Error("Private storage did not preserve the verified image bytes.");
  const result = unitGalleryResultSchema.parse(
    await trustedGalleryRpc("unit_gallery_finalize_upload", {
      p_actor: caller.userId,
      p_session: session.id,
      p_ticket_hash: ticketHash,
      p_input_size: session.size,
      p_output_size: sanitized.output.length,
      p_sha: outputHash,
      p_width: sanitized.width,
      p_height: sanitized.height,
      p_expected_version: request.expectedVersion,
      p_alt: request.alt,
      p_title: request.title,
      p_caption: request.caption,
      p_category: request.category,
      p_replace_asset: request.replaceAssetId ?? null,
    }),
  );
  securityEvent("staff_write", request.replaceAssetId ? "unit_image_replace" : "unit_image_upload");
  return { assetId: result.asset_id, version: result.media_gallery_version };
}

export const unitGalleryMutationSchema = z.object({
  unitId: z.uuid(),
  expectedVersion: z.number().int().positive(),
  action: z.enum(["attach", "update_metadata", "reorder", "select_cover", "remove"]),
  assetId: z.uuid().optional(),
  assetIds: z.array(z.uuid()).min(1).max(50).optional(),
  orderedAssetIds: z.array(z.uuid()).max(100).optional(),
  position: z.number().int().min(0).max(99).optional(),
  title: z.string().trim().max(180).optional(),
  alt: z.string().trim().min(1).max(120).optional(),
  caption: z.string().trim().max(2000).optional(),
  category: z
    .enum(["general", "exterior", "interior", "bedroom", "bathroom", "amenity", "view"])
    .optional(),
});

export async function manageUnitGallery(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  if (!uploadsEnabled()) throw new Error("Unit gallery management is not enabled on this server.");
  limitActions("mutation", caller.userId, 60, "unit-gallery");
  const request = unitGalleryMutationSchema.parse(input);
  const result = unitGalleryResultSchema.parse(
    await unitGalleryRpc(caller, "unit_gallery_manage", {
      p_unit: request.unitId,
      p_expected_version: request.expectedVersion,
      p_action: request.action,
      p_asset: request.assetId ?? null,
      p_asset_ids: request.assetIds ?? null,
      p_ordered_assets: request.orderedAssetIds ?? null,
      p_position: request.position ?? null,
      p_title: request.title ?? null,
      p_category: request.category ?? null,
      p_alt: request.alt ?? null,
      p_caption: request.caption ?? null,
    }),
  );
  securityEvent("staff_write", `unit_gallery_${request.action}`);
  return result;
}

export type UnitGalleryItem = {
  assetId: string;
  url: string | null;
  title: string;
  category: string;
  alt: string;
  caption: string;
  position: number;
  isCover: boolean;
};
export type UnitAttachableAsset = {
  assetId: string;
  url: string | null;
  title: string;
  category: string;
  alt: string;
  caption: string;
};

async function cleanupExpiredUnitUploads(caller: Caller, unitId: string) {
  if (!uploadsEnabled()) return;
  try {
    const sessions = expiredUploadSchema.parse(
      await unitGalleryRpc(caller, "unit_gallery_expired_uploads", { p_unit: unitId }),
    );
    const storage = propertyMediaStorageClient().storage.from("property-images");
    for (const session of sessions) {
      if (!unitUploadStoragePath(unitId, session.object_path)) continue;
      const removed = await storage.remove([session.object_path]);
      if (removed.error) continue;
      await unitGalleryRpc(caller, "unit_gallery_complete_expired_upload", {
        p_session: session.session_id,
      }).catch(() => false);
    }
  } catch {
    // An unavailable cleanup contract must not hide otherwise-readable gallery state.
  }
}

export async function getUnitGallery(caller: Caller, unitId: unknown) {
  await requireStaff(caller, "properties");
  const id = z.uuid().parse(unitId);
  await cleanupExpiredUnitUploads(caller, id);
  const rows = await unitGalleryRead("items", async () =>
    z
      .array(unitGalleryRowSchema)
      .parse(await unitGalleryRpc(caller, "unit_gallery_items", { p_unit: id })),
  );
  const version = await unitGalleryRead("version", async () =>
    z
      .number()
      .int()
      .positive()
      .parse(await unitGalleryRpc(caller, "unit_gallery_version", { p_unit: id })),
  );
  const privatePaths = rows.filter((row) => !row.public_url).map((row) => row.object_path);
  const signed = new Map<string, string>();
  if (privatePaths.length && uploadsEnabled()) {
    const client = propertyMediaStorageClient();
    const result = await client.storage.from("property-images").createSignedUrls(privatePaths, 600);
    for (const item of result.data ?? [])
      if (item.path && item.signedUrl) signed.set(item.path, item.signedUrl);
  }
  return {
    available:
      rows.length === 0 ||
      rows.every((row) => Boolean(row.public_url) || signed.has(row.object_path)),
    enabled: uploadsEnabled(),
    version,
    items: rows.map(
      (row) =>
        ({
          assetId: row.asset_id,
          url: row.public_url ?? signed.get(row.object_path) ?? null,
          title: row.title,
          category: row.category,
          alt: row.alt_text,
          caption: row.caption,
          position: row.position,
          isCover: row.is_cover,
        }) satisfies UnitGalleryItem,
    ),
  };
}

export async function listUnitAttachableAssets(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  const request = z
    .object({ unitId: z.uuid(), search: z.string().trim().max(100).default("") })
    .parse(input);
  if (!uploadsEnabled()) return { enabled: false, items: [] as Array<UnitAttachableAsset> };
  const rows = z
    .array(
      z.object({
        asset_id: z.uuid(),
        title: z.string().max(180),
        category: z.string().max(40),
        alt_text: z.string().max(120),
        caption: z.string().max(2000),
        object_path: z.string().min(1).max(512),
      }),
    )
    .parse(
      await unitGalleryRpc(caller, "unit_gallery_available_assets", {
        p_unit: request.unitId,
        p_search: request.search,
      }),
    );
  const storage = propertyMediaStorageClient().storage.from("property-images");
  const previews = await storage.createSignedUrls(
    rows.map((row) => row.object_path),
    600,
  );
  const signed = new Map(
    (previews.data ?? []).flatMap((item) =>
      item.path && item.signedUrl ? [[item.path, item.signedUrl] as const] : [],
    ),
  );
  return {
    enabled: true,
    items: rows.map((row): UnitAttachableAsset => ({
      assetId: row.asset_id,
      title: row.title,
      category: row.category,
      alt: row.alt_text,
      caption: row.caption,
      url: signed.get(row.object_path) ?? null,
    })),
  };
}

export async function publicUnitPhoto(params: unknown) {
  const invalid = () => new Response(null, { status: 404 });
  const value = z.object({ unitId: z.uuid(), name: unitPhotoName }).safeParse(params);
  if (!value.success || !propertyMediaServerReady()) return invalid();
  const result = await (publicClient() as unknown as GalleryRpcClient).rpc(
    "unit_gallery_public_asset",
    {
      p_unit: value.data.unitId,
      p_name: value.data.name,
    },
  );
  const rows = z
    .array(z.object({ object_path: z.string(), is_demo: z.boolean() }))
    .max(1)
    .safeParse(result.data);
  if (result.error || !rows.success || rows.data.length !== 1) return invalid();
  const row = rows.data[0]!;
  if (row.is_demo && !includeDemoData()) return invalid();
  const path = row.object_path.split("/");
  if (!(
    (path.length === 2 && path[1] === value.data.name && /^[a-f0-9-]{36}$/i.test(path[0] ?? "")) ||
    (path.length === 4 &&
      path[1] === "units" &&
      path[2] === value.data.unitId &&
      path[3] === value.data.name &&
      /^[a-f0-9-]{36}$/i.test(path[0] ?? ""))
  ))
    return invalid();
  const { data: file } = await propertyMediaStorageClient()
    .storage.from("property-images")
    .download(row.object_path);
  if (!file) return invalid();
  return new Response(file, {
    headers: {
      "Content-Type": value.data.name.endsWith(".jpg")
        ? "image/jpeg"
        : `image/${value.data.name.split(".").pop()}`,
      "Cache-Control": "private, no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}

export async function createPhotoUpload(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  if (!uploadsEnabled()) throw new Error("Property uploads disabled");
  limitActions("mutation", caller.userId, 30, "property-media");
  const storage = propertyMediaStorageClient();
  const bucket = await storage.storage.getBucket("property-images");
  if (bucket.error || !bucket.data || !propertyImageBucketConfigurationMatches(bucket.data))
    throw new Error("Property uploads need a verified private storage bucket on this server.");
  const request = photoUploadRequestSchema.parse(input);
  const metadataError = propertyImageMetadataError({
    name: request.name,
    size: request.size,
    type: request.type,
  });
  if (metadataError) throw new Error(metadataError);
  const extension = request.name.toLowerCase().split(".").pop();
  const ext = extension === "jpeg" ? "jpg" : extension;
  if (ext !== "jpg" && ext !== "png" && ext !== "webp")
    throw new Error("Choose a JPEG, PNG or WebP image.");
  const id = crypto.randomUUID();
  const name = `${id}.${ext}`;
  const objectPath = `${request.propertyId}/${name}`;
  const now = Date.now();
  const originalName = (request.name.split(/[\\/]/).pop() ?? "image").slice(0, 180);
  const ticket = issueMediaUploadTicket({
    version: 1,
    id,
    purpose: "property-image",
    actorId: caller.userId,
    bucket: "property-images",
    objectPath,
    originalName,
    contentType: request.type as "image/jpeg" | "image/png" | "image/webp",
    size: request.size,
    issuedAt: now,
    expiresAt: now + 30 * 60 * 1000,
    resourceId: request.propertyId,
  });
  await galleryRpc(caller, "property_gallery_begin_upload", {
    p_session_id: id,
    p_property: request.propertyId,
    p_object_path: objectPath,
    p_original_filename: originalName,
    p_content_type: request.type,
    p_size_bytes: request.size,
    p_ticket_sha256: createHash("sha256").update(ticket).digest("hex"),
    p_expires_at: new Date(now + 30 * 60 * 1000).toISOString(),
  });
  const { data, error } = await storage.storage
    .from("property-images")
    .createSignedUploadUrl(objectPath, { upsert: false });
  if (error || !data) throw new Error("Image storage is unavailable. Try again later.");
  return { name, token: data.token, ticket };
}

const photoUploadConfirmationSchema = z.object({
  ticket: z.string().min(1).max(4096),
  alt: z.string().trim().min(1).max(120),
  title: z.string().trim().max(180).default(""),
  caption: z.string().trim().max(2000).default(""),
  category: z.enum(["general", "exterior", "interior", "bedroom", "bathroom", "amenity", "view"]),
  position: z.number().int().min(0).max(9999),
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
  replaceImageId: z.uuid().optional(),
});

export async function confirmPhotoUpload(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  if (!uploadsEnabled()) throw new Error("Property uploads disabled");
  limitActions("mutation", caller.userId, 30, "property-media");
  const storage = propertyMediaStorageClient();
  const bucket = await storage.storage.getBucket("property-images");
  if (bucket.error || !bucket.data || !propertyImageBucketConfigurationMatches(bucket.data))
    throw new Error("Property uploads need a verified private storage bucket on this server.");
  const request = photoUploadConfirmationSchema.parse(input);
  const session = verifyMediaUploadTicket(request.ticket, {
    actorId: caller.userId,
    purpose: "property-image",
  });
  if (session.bucket !== "property-images" || !session.resourceId)
    throw new Error("This upload is not authorized for a property.");
  const propertyId = session.resourceId;
  const name = session.objectPath.split("/").at(-1) ?? "";
  const parsedPath = photoPath.safeParse({ propertyId, name });
  if (!parsedPath.success || session.objectPath !== `${propertyId}/${name}`)
    throw new Error("This upload is not authorized for the current property.");
  const ticketHash = createHash("sha256").update(request.ticket).digest("hex");
  const finalizedArgs = {
    p_session_id: session.id,
    p_ticket_sha256: ticketHash,
    p_alt: request.alt,
    p_title: request.title,
    p_caption: request.caption,
    p_category: request.category,
    p_sort_order: request.position,
    p_replace_image_id: request.replaceImageId ?? null,
  };
  const existingResult = await galleryRpc(
    caller,
    "property_gallery_get_finalized_upload",
    finalizedArgs,
  );
  if (existingResult !== null) {
    const existing = galleryResultSchema.parse(existingResult);
    if (!existing.image_id) throw new Error("The finalized image record could not be verified.");
    return { id: existing.image_id, updatedAt: existing.updated_at, purgePending: false };
  }
  const extension = name.split(".").pop();
  const expectedType = extension === "jpg" ? "image/jpeg" : `image/${extension}`;
  if (session.contentType !== expectedType)
    throw new Error("The file type does not match the image.");
  const objectPath = session.objectPath;
  const { data: object, error } = await storage.storage
    .from("property-images")
    .download(objectPath);
  if (error || !object)
    throw new Error("The uploaded image could not be verified. Retry the upload.");
  let actualType: string;
  try {
    const actualExtension = imageType(new Uint8Array(await object.slice(0, 12).arrayBuffer()));
    actualType = `image/${actualExtension === "jpg" ? "jpeg" : actualExtension}`;
  } catch {
    await storage.storage.from("property-images").remove([objectPath]);
    throw new Error("The uploaded file is not a supported image.");
  }
  if (
    object.size !== session.size ||
    object.size > mediaUploadMaxBytes ||
    actualType !== session.contentType
  ) {
    await storage.storage.from("property-images").remove([objectPath]);
    throw new Error("The uploaded image failed size or file-signature verification.");
  }
  const imageBuffer = Buffer.from(await object.arrayBuffer());
  let sanitized: { output: Buffer; width: number; height: number };
  try {
    sanitized = await decodeAndSanitizeImage(imageBuffer, session.contentType);
  } catch (error) {
    await storage.storage.from("property-images").remove([objectPath]);
    throw error instanceof Error
      ? error
      : new Error("The uploaded image could not be safely decoded.");
  }
  const claimed = await trustedGalleryRpc("property_gallery_claim_upload_finalization", {
    p_actor_user_id: caller.userId,
    p_session_id: session.id,
    p_ticket_sha256: ticketHash,
  });
  if (claimed !== true) {
    const racedResult = await galleryRpc(
      caller,
      "property_gallery_get_finalized_upload",
      finalizedArgs,
    );
    if (racedResult !== null) {
      const existing = galleryResultSchema.parse(racedResult);
      if (!existing.image_id) throw new Error("The finalized image record could not be verified.");
      return { id: existing.image_id, updatedAt: existing.updated_at, purgePending: false };
    }
    throw new Error(
      "This image upload is already being verified. Refresh the gallery before retrying.",
    );
  }
  const { error: replaceError } = await storage.storage
    .from("property-images")
    .upload(objectPath, sanitized.output, {
      contentType: session.contentType,
      upsert: true,
      cacheControl: "3600",
    });
  if (replaceError) {
    await storage.storage.from("property-images").remove([objectPath]);
    throw new Error("The sanitized image could not be saved to private storage.");
  }
  const stored = await storage.storage.from("property-images").download(objectPath);
  const outputHash = createHash("sha256").update(sanitized.output).digest("hex");
  if (
    stored.error ||
    !stored.data ||
    stored.data.size !== sanitized.output.length ||
    createHash("sha256")
      .update(Buffer.from(await stored.data.arrayBuffer()))
      .digest("hex") !== outputHash
  ) {
    await storage.storage.from("property-images").remove([objectPath]);
    throw new Error("Private storage did not preserve the verified image bytes.");
  }
  const result = galleryResultSchema.parse(
    await trustedGalleryRpc("property_gallery_finalize_upload", {
      p_actor_user_id: caller.userId,
      p_session_id: session.id,
      p_ticket_sha256: ticketHash,
      p_input_size_bytes: session.size,
      p_output_size_bytes: sanitized.output.length,
      p_output_sha256: outputHash,
      p_width: sanitized.width,
      p_height: sanitized.height,
      p_expected_updated_at: request.expectedUpdatedAt,
      p_alt: request.alt,
      p_title: request.title,
      p_caption: request.caption,
      p_category: request.category,
      p_sort_order: request.position,
      p_replace_image_id: request.replaceImageId ?? null,
    }),
  );
  if (result.purge_job_id)
    await tryCompletePropertyGalleryPurge(caller, propertyId, result.purge_job_id);
  securityEvent(
    "staff_write",
    request.replaceImageId ? "property_image_replace" : "property_image_upload",
  );
  return {
    id: result.image_id,
    updatedAt: result.updated_at,
    purgePending: Boolean(result.purge_job_id),
  };
}

export const propertyGalleryMutationSchema = z.object({
  propertyId: z.uuid(),
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
  action: z.enum(["add_external", "update_metadata", "reorder", "select_cover", "remove"]),
  imageId: z.uuid().optional(),
  imageIds: z.array(z.uuid()).min(1).max(50).optional(),
  orderedIds: z.array(z.uuid()).max(9999).optional(),
  url: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .refine((value) => {
      const parsed = new URL(value);
      const host = parsed.hostname.toLowerCase();
      return (
        !parsed.username &&
        !parsed.password &&
        host.includes(".") &&
        !/(^|\.)(localhost|local|internal)$/.test(host) &&
        !/^\d{1,3}(\.\d{1,3}){3}$/.test(host) &&
        (parsed.port === "" || parsed.port === "443")
      );
    }, "Use a public HTTPS host without credentials or a nonstandard port.")
    .optional(),
  alt: z.string().trim().min(1).max(120).optional(),
  title: z.string().trim().max(180).optional(),
  caption: z.string().trim().max(2000).optional(),
  category: z
    .enum(["general", "exterior", "interior", "bedroom", "bathroom", "amenity", "view"])
    .optional(),
});

const pendingPurgeSchema = z.array(
  z.object({ job_id: z.uuid(), object_path: z.string().min(1).max(512) }),
);
const expiredUploadSchema = z.array(
  z.object({ session_id: z.uuid(), object_path: z.string().min(1).max(512) }),
);
const expiredVideoUploadSchema = z.array(
  z.object({
    session_id: z.uuid(),
    unit_id: z.uuid().nullable(),
    object_path: z.string().min(1).max(512),
  }),
);

function scopedStoragePath(propertyId: string, objectPath: string) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(propertyId)) return false;
  return new RegExp(
    `^${propertyId}/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\\.(?:jpg|png|webp)$`,
    "i",
  ).test(objectPath);
}

async function tryCompletePropertyGalleryPurge(caller: Caller, propertyId: string, jobId: string) {
  if (!propertyMediaServerReady()) return false;
  const jobs = pendingPurgeSchema.parse(
    await galleryRpc(caller, "property_gallery_pending_purges", { p_property: propertyId }),
  );
  const job = jobs.find((item) => item.job_id === jobId);
  if (!job || !scopedStoragePath(propertyId, job.object_path)) return false;
  const storage = propertyMediaStorageClient().storage.from("property-images");
  const removed = await storage.remove([job.object_path]);
  if (removed.error) return false;
  const completed = await galleryRpc(caller, "property_gallery_complete_purge", { p_job: jobId });
  return completed === true;
}

export async function managePropertyGallery(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  if (!uploadsEnabled())
    throw new Error("Property gallery management is not enabled on this server.");
  limitActions("mutation", caller.userId, 60, "property-gallery");
  const request = propertyGalleryMutationSchema.parse(input);
  if (["update_metadata", "select_cover"].includes(request.action) && !request.imageId)
    throw new Error("Select a gallery image before saving this change.");
  if (request.action === "remove" && !request.imageIds?.length)
    throw new Error("Select at least one gallery image to remove.");
  if (request.action === "add_external" && (!request.url || !request.alt || !request.category))
    throw new Error("Add a secure media URL, accessible description and category.");
  if (request.action === "update_metadata" && (!request.alt || !request.category))
    throw new Error("Add an accessible description and category.");
  const result = galleryResultSchema.parse(
    await galleryRpc(caller, "manage_property_gallery", {
      p_property: request.propertyId,
      p_expected_updated_at: request.expectedUpdatedAt,
      p_action: request.action,
      p_image_id: request.imageId ?? null,
      p_image_ids: request.imageIds ?? null,
      p_ordered_ids: request.orderedIds ?? null,
      p_url: request.url ?? null,
      p_alt: request.alt ?? null,
      p_title: request.title ?? null,
      p_caption: request.caption ?? null,
      p_category: request.category ?? null,
    }),
  );
  let purgePending = false;
  for (const jobId of result.purge_job_ids ?? []) {
    if (!(await tryCompletePropertyGalleryPurge(caller, request.propertyId, jobId)))
      purgePending = true;
  }
  securityEvent("staff_write", `property_gallery_${request.action}`);
  return { ...result, purgePending };
}

export async function cleanupPropertyGallery(caller: Caller, propertyId: unknown) {
  await requireStaff(caller, "properties");
  if (!uploadsEnabled())
    throw new Error("Property gallery management is not enabled on this server.");
  const id = z.uuid().parse(propertyId);
  limitActions("mutation", caller.userId, 20, "property-gallery-cleanup");
  const pending = pendingPurgeSchema.parse(
    await galleryRpc(caller, "property_gallery_pending_purges", { p_property: id }),
  );
  const expired = expiredUploadSchema.parse(
    await galleryRpc(caller, "property_gallery_expired_uploads", { p_property: id }),
  );
  const storage = propertyMediaStorageClient().storage.from("property-images");
  let completed = 0;
  for (const job of pending) {
    if (!scopedStoragePath(id, job.object_path)) continue;
    const removed = await storage.remove([job.object_path]);
    if (removed.error) continue;
    if (
      (await galleryRpc(caller, "property_gallery_complete_purge", { p_job: job.job_id })) === true
    )
      completed += 1;
  }
  let expiredCount = 0;
  for (const session of expired) {
    if (!scopedStoragePath(id, session.object_path)) continue;
    const removed = await storage.remove([session.object_path]);
    if (removed.error) continue;
    if (
      (await galleryRpc(caller, "property_gallery_complete_expired_upload", {
        p_session: session.session_id,
      })) === true
    )
      expiredCount += 1;
  }
  let expiredVideoCount = 0;
  if (videoUploadsEnabled() && (await videoBucketReady())) {
    const videoSessions = expiredVideoUploadSchema.parse(
      await trustedGalleryRpc("property_video_expired_uploads", {
        p_actor: caller.userId,
        p_property: id,
      }),
    );
    for (const session of videoSessions) {
      const name = session.object_path.split("/").at(-1) ?? "";
      const validName = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(?:mp4|mov|webm)$/i.test(
        name,
      );
      const validUnitPath = session.unit_id
        ? session.object_path === `${id}/units/${session.unit_id}/${name}`
        : session.object_path === `${id}/${name}`;
      if (!validName || !validUnitPath) continue;
      const removed = await storage.remove([session.object_path]);
      if (removed.error) continue;
      if (
        (await trustedGalleryRpc("property_video_complete_expired_upload", {
          p_actor: caller.userId,
          p_session: session.session_id,
        })) === true
      )
        expiredVideoCount += 1;
    }
  }
  return { purged: completed, expiredUploads: expiredCount + expiredVideoCount };
}

export async function draftPreviews(
  rows: {
    id: string;
    status: string;
    property_images: { url: string; media_kind: string; media_asset_id: string | null }[];
  }[],
) {
  const previews: Record<string, string> = {};
  const requested = new Map<string, { propertyId: string; assetId: string | null }>();
  for (const row of rows) {
    if (row.status === "published") continue;
    for (const photo of row.property_images) {
      if (photo.media_kind !== "image" || !photo.media_asset_id) continue;
      const prefix = `/api/public/photos/${row.id}/`;
      if (!photo.url.startsWith(prefix)) continue;
      const name = photo.url.slice(prefix.length);
      if (photoPath.safeParse({ propertyId: row.id, name }).success)
        requested.set(`${row.id}/${name}`, {
          propertyId: row.id,
          assetId: photo.media_asset_id,
        });
    }
  }
  if (!requested.size || !propertyMediaServerReady()) return previews;
  const client = propertyMediaStorageClient();
  const mediaReader = client as unknown as PropertyMediaAssetReader;
  const assetIds = [...requested.values()].flatMap((item) => (item.assetId ? [item.assetId] : []));
  const { data: assets } = assetIds.length
    ? await mediaReader
        .from("media_assets")
        .select("id,property_id,bucket,object_path,processing_status,publication_status,visibility")
        .in("id", assetIds)
    : { data: [] as PropertyMediaAsset[] };
  const verifiedPaths = new Set(
    (assets ?? [])
      .filter((asset) => {
        const requestedAsset = requested.get(asset.object_path);
        return Boolean(
          requestedAsset?.assetId === asset.id &&
          asset.property_id === requestedAsset.propertyId &&
          asset.bucket === "property-images" &&
          asset.processing_status === "ready" &&
          asset.publication_status === "draft" &&
          asset.visibility === "private" &&
          scopedStoragePath(requestedAsset.propertyId, asset.object_path),
        );
      })
      .map((asset) => asset.object_path),
  );
  const paths = [...requested.entries()]
    .filter(([path, item]) => item.assetId === null || verifiedPaths.has(path))
    .map(([path]) => path);
  const { data } = await client.storage.from("property-images").createSignedUrls(paths, 600);
  for (const item of data ?? []) {
    if (
      item.path &&
      item.signedUrl &&
      /^[0-9a-f-]+\/[0-9a-f-]+\.(?:jpg|png|webp)$/i.test(item.path)
    )
      previews[`/api/public/photos/${item.path}`] = item.signedUrl;
  }
  return previews;
}

export async function publicPhoto(params: unknown) {
  const invalid = () => new Response(null, { status: 404 });
  const parsed = photoPath.safeParse(params);
  if (!parsed.success || !propertyMediaServerReady()) return invalid();
  const { propertyId, name } = parsed.data;
  const { data } = await publicClient()
    .from("property_images")
    .select("media_kind,media_asset_id,properties!inner(status,is_demo)")
    .eq("property_id", propertyId)
    .eq("url", `/api/public/photos/${propertyId}/${name}`)
    .maybeSingle();
  if (
    !data ||
    data.media_kind !== "image" ||
    !data.media_asset_id ||
    data.properties.status !== "published" ||
    (data.properties.is_demo && !includeDemoData())
  )
    return invalid();
  const storage = propertyMediaStorageClient();
  const expectedObjectPath = `${propertyId}/${name}`;
  if (data.media_asset_id) {
    const mediaReader = storage as unknown as PropertyMediaAssetReader;
    const { data: asset } = await mediaReader
      .from("media_assets")
      .select("property_id,bucket,object_path,processing_status,publication_status,visibility")
      .eq("id", data.media_asset_id)
      .maybeSingle();
    if (
      !asset ||
      asset.property_id !== propertyId ||
      asset.bucket !== "property-images" ||
      asset.object_path !== expectedObjectPath ||
      asset.processing_status !== "ready" ||
      asset.publication_status !== "published" ||
      asset.visibility !== "published"
    )
      return invalid();
  }
  const { data: file } = await storage.storage.from("property-images").download(expectedObjectPath);
  if (!file) return invalid();
  return new Response(file, {
    headers: {
      "Content-Type": name.endsWith(".jpg")
        ? "image/jpeg"
        : name.endsWith(".png")
          ? "image/png"
          : "image/webp",
      "Cache-Control": "private, no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}
