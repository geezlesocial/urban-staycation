export const PROPERTY_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const PROPERTY_IMAGE_MAX_BATCH = 10;
export const PROPERTY_IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

export type PropertyImageMetadata = Pick<File, "name" | "size" | "type">;

export function propertyImageMetadataError(file: PropertyImageMetadata): string | null {
  if (!Number.isFinite(file.size) || file.size <= 0)
    return "The selected file is empty or unavailable.";
  if (file.size > PROPERTY_IMAGE_MAX_BYTES) return "Choose an image up to 5 MB.";

  const extension = file.name.toLowerCase().split(".").pop();
  const mime = file.type.toLowerCase();
  const supported =
    ((extension === "jpg" || extension === "jpeg") && mime === "image/jpeg") ||
    (extension === "png" && mime === "image/png") ||
    (extension === "webp" && mime === "image/webp");
  return supported ? null : "Choose a JPEG, PNG or WebP image with a matching file type.";
}
