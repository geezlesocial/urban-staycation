import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { checked, requireStaff, type Caller } from "./access.server";
import { includeDemoData } from "./env.server";
import { publicClient } from "./supabase-public.server";
import { imageType } from "./messages";
import { propertyImageMetadataError } from "./property-upload-policy";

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
    Boolean(process.env["SUPABASE_SERVICE_ROLE_KEY"])
  );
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

export async function createPhotoUpload(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  if (!uploadsEnabled()) throw new Error("Property uploads disabled");
  const request = photoUploadRequestSchema.parse(input);
  const metadataError = propertyImageMetadataError({
    name: request.name,
    size: request.size,
    type: request.type,
  });
  if (metadataError) throw new Error(metadataError);
  const db = caller.supabase;
  checked(await db.from("properties").select("id").eq("id", request.propertyId).single());
  const extension = request.name.toLowerCase().split(".").pop();
  const ext = extension === "jpeg" ? "jpg" : extension;
  if (ext !== "jpg" && ext !== "png" && ext !== "webp")
    throw new Error("Choose a JPEG, PNG or WebP image.");
  const name = `${crypto.randomUUID()}.${ext}`;
  const { data, error } = await supabaseAdmin.storage
    .from("property-images")
    .createSignedUploadUrl(`${request.propertyId}/${name}`, { upsert: false });
  if (error || !data) throw new Error("Image storage is unavailable. Try again later.");
  return { name, token: data.token };
}

const photoUploadConfirmationSchema = z.object({
  propertyId: z.uuid(),
  name: z.string().regex(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(jpg|png|webp)$/),
  size: z
    .number()
    .int()
    .positive()
    .max(5 * 1024 * 1024),
  type: z.enum(["image/jpeg", "image/png", "image/webp"]),
  alt: z.string().trim().min(1).max(120),
  position: z.number().int().min(0).max(9999),
});

export async function confirmPhotoUpload(caller: Caller, input: unknown) {
  await requireStaff(caller, "properties");
  if (!uploadsEnabled()) throw new Error("Property uploads disabled");
  const request = photoUploadConfirmationSchema.parse(input);
  const extension = request.name.split(".").pop();
  const expectedType = extension === "jpg" ? "image/jpeg" : `image/${extension}`;
  if (request.type !== expectedType) throw new Error("The file type does not match the image.");
  const db = caller.supabase;
  checked(await db.from("properties").select("id").eq("id", request.propertyId).single());
  const objectPath = `${request.propertyId}/${request.name}`;
  const { data: object, error } = await supabaseAdmin.storage
    .from("property-images")
    .download(objectPath);
  if (error || !object)
    throw new Error("The uploaded image could not be verified. Retry the upload.");
  let actualType: string;
  try {
    const actualExtension = imageType(new Uint8Array(await object.slice(0, 12).arrayBuffer()));
    actualType = `image/${actualExtension === "jpg" ? "jpeg" : actualExtension}`;
  } catch {
    await supabaseAdmin.storage.from("property-images").remove([objectPath]);
    throw new Error("The uploaded file is not a supported image.");
  }
  if (
    object.size !== request.size ||
    object.size > 5 * 1024 * 1024 ||
    actualType !== request.type
  ) {
    await supabaseAdmin.storage.from("property-images").remove([objectPath]);
    throw new Error("The uploaded image failed size or file-signature verification.");
  }
  const url = `/api/public/photos/${request.propertyId}/${request.name}`;
  const existing = await db
    .from("property_images")
    .select("id")
    .eq("property_id", request.propertyId)
    .eq("url", url)
    .maybeSingle();
  if (existing.error) checked(existing);
  if (existing.data) return existing.data.id;
  const result = await db
    .from("property_images")
    .insert({
      property_id: request.propertyId,
      url,
      alt: request.alt,
      sort_order: request.position,
    })
    .select("id")
    .single();
  if (result.error && result.status >= 400 && result.status < 500)
    await supabaseAdmin.storage.from("property-images").remove([objectPath]);
  return checked(result).id;
}

export async function draftPreviews(
  rows: { id: string; status: string; property_images: { url: string }[] }[],
) {
  const previews: Record<string, string> = {};
  const paths: string[] = [];
  for (const row of rows) {
    if (row.status === "published") continue;
    for (const photo of row.property_images) {
      const prefix = `/api/public/photos/${row.id}/`;
      if (!photo.url.startsWith(prefix)) continue;
      const name = photo.url.slice(prefix.length);
      if (photoPath.safeParse({ propertyId: row.id, name }).success)
        paths.push(`${row.id}/${name}`);
    }
  }
  if (!paths.length || !process.env["SUPABASE_SERVICE_ROLE_KEY"]) return previews;
  const { data } = await supabaseAdmin.storage.from("property-images").createSignedUrls(paths, 600);
  for (const item of data ?? [])
    if (item.path && item.signedUrl) previews[`/api/public/photos/${item.path}`] = item.signedUrl;
  return previews;
}

export async function publicPhoto(params: unknown) {
  const invalid = () => new Response(null, { status: 404 });
  const parsed = photoPath.safeParse(params);
  if (!parsed.success || !process.env["SUPABASE_SERVICE_ROLE_KEY"]) return invalid();
  const { propertyId, name } = parsed.data;
  const { data } = await publicClient()
    .from("property_images")
    .select("properties!inner(status,is_demo)")
    .eq("property_id", propertyId)
    .eq("url", `/api/public/photos/${propertyId}/${name}`)
    .maybeSingle();
  if (
    !data ||
    data.properties.status !== "published" ||
    (data.properties.is_demo && !includeDemoData())
  )
    return invalid();
  const { data: file } = await supabaseAdmin.storage
    .from("property-images")
    .download(`${propertyId}/${name}`);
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
