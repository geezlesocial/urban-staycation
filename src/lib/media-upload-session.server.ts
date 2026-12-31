import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { isServiceRoleSupabaseKey } from "./supabase-key";
import { videoUploadMaxBytes, videoUploadMimeTypes } from "./video-media-policy";

export const mediaUploadMaxBytes = 5 * 1024 * 1024;
export const mediaVideoUploadMaxBytes = videoUploadMaxBytes;
const sessionLifetimeMs = 30 * 60 * 1000;

export const mediaUploadSessionSchema = z
  .object({
    version: z.literal(1),
    id: z.uuid(),
    purpose: z.enum(["cms-image", "property-image", "unit-image", "property-video", "unit-video"]),
    actorId: z.uuid(),
    bucket: z.enum(["cms-media", "property-images"]),
    objectPath: z.string().min(1).max(200),
    originalName: z.string().trim().min(1).max(180),
    contentType: z.enum([
      "image/jpeg",
      "image/png",
      "image/webp",
      "video/mp4",
      "video/quicktime",
      "video/webm",
    ]),
    size: z.number().int().positive().max(mediaVideoUploadMaxBytes),
    issuedAt: z.number().int().positive(),
    expiresAt: z.number().int().positive(),
    resourceId: z.uuid().optional(),
    propertyId: z.uuid().optional(),
  })
  .refine(
    (session) =>
      (session.purpose === "cms-image" && session.bucket === "cms-media" && !session.resourceId) ||
      (session.purpose === "property-image" &&
        session.bucket === "property-images" &&
        Boolean(session.resourceId) &&
        !session.propertyId) ||
      (session.purpose === "unit-image" &&
        session.bucket === "property-images" &&
        Boolean(session.resourceId && session.propertyId)) ||
      (session.purpose === "property-video" &&
        session.bucket === "property-images" &&
        Boolean(session.propertyId) &&
        !session.resourceId) ||
      (session.purpose === "unit-video" &&
        session.bucket === "property-images" &&
        Boolean(session.resourceId && session.propertyId)),
    "Upload purpose does not match its storage scope.",
  )
  .refine((session) => {
    const extension =
      session.contentType === "image/jpeg"
        ? "jpg"
        : session.contentType === "image/png"
          ? "png"
          : session.contentType === "image/webp"
            ? "webp"
            : session.contentType === "video/quicktime"
              ? "mov"
              : session.contentType.slice("video/".length);
    if (session.purpose === "unit-image")
      return (
        session.objectPath ===
        `${session.propertyId}/units/${session.resourceId}/${session.id}.${extension}`
      );
    if (session.purpose === "property-video")
      return session.objectPath === `${session.propertyId}/${session.id}.${extension}`;
    if (session.purpose === "unit-video")
      return (
        session.objectPath ===
        `${session.propertyId}/units/${session.resourceId}/${session.id}.${extension}`
      );
    const prefix = session.purpose === "cms-image" ? session.actorId : session.resourceId;
    return session.objectPath === `${prefix}/${session.id}.${extension}`;
  }, "Upload object path does not match the signed identity and file type.")
  .refine((session) => {
    const videoPurpose = session.purpose.endsWith("-video");
    if (videoPurpose)
      return (
        videoUploadMimeTypes.includes(
          session.contentType as (typeof videoUploadMimeTypes)[number],
        ) && session.size <= mediaVideoUploadMaxBytes
      );
    return session.contentType.startsWith("image/") && session.size <= mediaUploadMaxBytes;
  }, "Upload file type or size does not match its purpose.")
  .refine((session) => session.expiresAt > session.issuedAt, "Upload ticket expiry is invalid.");

export type MediaUploadSession = z.infer<typeof mediaUploadSessionSchema>;
export type MediaUploadPurpose = MediaUploadSession["purpose"];

export function mediaUploadSigningConfigured() {
  const key = process.env["PROPERTY_MEDIA_UPLOAD_SIGNING_KEY"];
  return typeof key === "string" && Buffer.byteLength(key, "utf8") >= 32;
}

function signingKey() {
  const key = process.env["PROPERTY_MEDIA_UPLOAD_SIGNING_KEY"];
  if (!mediaUploadSigningConfigured() || typeof key !== "string")
    throw new Error("Media upload signing is not configured.");
  return key;
}

export function issueMediaUploadTicket(session: MediaUploadSession, key = signingKey()) {
  const claims = mediaUploadSessionSchema.parse(session);
  if (claims.expiresAt - claims.issuedAt > sessionLifetimeMs)
    throw new Error("Upload authorization lifetime is too long.");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = createHmac("sha256", key).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function verifyMediaUploadTicket(
  ticket: string,
  expected: { actorId: string; purpose: MediaUploadPurpose },
  key = signingKey(),
  now = Date.now(),
): MediaUploadSession {
  if (ticket.length > 4096) throw new Error("Upload authorization is invalid.");
  const [payload, suppliedSignature, ...rest] = ticket.split(".");
  if (!payload || !suppliedSignature || rest.length)
    throw new Error("Upload authorization is invalid.");
  const expectedSignature = createHmac("sha256", key).update(payload).digest();
  let actualSignature: Buffer;
  try {
    actualSignature = Buffer.from(suppliedSignature, "base64url");
  } catch {
    throw new Error("Upload authorization is invalid.");
  }
  if (
    actualSignature.length !== expectedSignature.length ||
    !timingSafeEqual(actualSignature, expectedSignature)
  )
    throw new Error("Upload authorization is invalid.");

  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    throw new Error("Upload authorization is invalid.");
  }
  const parsed = mediaUploadSessionSchema.safeParse(decoded);
  if (!parsed.success) throw new Error("Upload authorization is invalid.");
  const session = parsed.data;
  if (
    session.actorId !== expected.actorId ||
    session.purpose !== expected.purpose ||
    session.expiresAt - session.issuedAt > sessionLifetimeMs ||
    session.issuedAt > now + 60_000 ||
    session.expiresAt <= now
  )
    throw new Error("Upload authorization expired or does not match this request.");
  return session;
}

export async function privateImageBucketReady(bucket: "cms-media" | "property-images") {
  if (!isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"])) return false;
  try {
    const { data, error } = await supabaseAdmin.storage.getBucket(bucket);
    const requiredTypes = ["image/jpeg", "image/png", "image/webp"];
    const allowed = data?.allowed_mime_types ?? [];
    const fileSizeLimit = data?.file_size_limit;
    const allowedSet = [...requiredTypes, ...videoUploadMimeTypes];
    const typesValid =
      bucket === "cms-media"
        ? allowed.length === requiredTypes.length &&
          requiredTypes.every((type) => allowed.includes(type))
        : allowed.every((type) => allowedSet.includes(type)) &&
          requiredTypes.every((type) => allowed.includes(type));
    return Boolean(
      !error &&
      data?.public === false &&
      typeof fileSizeLimit === "number" &&
      (bucket === "property-images"
        ? fileSizeLimit >= mediaUploadMaxBytes && fileSizeLimit <= mediaVideoUploadMaxBytes
        : fileSizeLimit === mediaUploadMaxBytes) &&
      typesValid,
    );
  } catch {
    return false;
  }
}
