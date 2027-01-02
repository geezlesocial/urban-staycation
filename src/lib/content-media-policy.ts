import { z } from "zod";

const mediaPath = /^\/api\/public\/cms-media\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function isContentMediaUrl(value: string) {
  if (mediaPath.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export const contentMediaUrl = z
  .string()
  .max(2048)
  .refine(isContentMediaUrl, "Use an HTTPS image or a selected library image.");

export function contentMediaPublicUrl(id: string) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))
    throw new Error("Invalid media identifier.");
  return `/api/public/cms-media/${id}`;
}

export function contentMediaObjectPath(userId: string, objectName: string) {
  if (
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(userId) ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(?:jpg|png|webp)$/i.test(objectName)
  )
    throw new Error("Invalid media upload path.");
  return `${userId}/${objectName}`;
}
