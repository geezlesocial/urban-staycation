export const privateAttachmentMimeTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;

export type PrivateAttachmentMimeType = (typeof privateAttachmentMimeTypes)[number];

export const privateAttachmentAbsoluteMaxBytes = 15 * 1024 * 1024;
export const privateAttachmentImageMaxBytes = 10 * 1024 * 1024;
export const privateAttachmentMaxFilenameChars = 180;

const signatures: ReadonlyArray<{
  mimeType: PrivateAttachmentMimeType;
  matches: (bytes: Uint8Array) => boolean;
}> = [
  {
    mimeType: "image/jpeg",
    matches: (bytes) =>
      bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  },
  {
    mimeType: "image/png",
    matches: (bytes) =>
      bytes.length >= 8 &&
      [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value),
  },
  {
    mimeType: "image/webp",
    matches: (bytes) =>
      bytes.length >= 12 &&
      new TextDecoder().decode(bytes.subarray(0, 4)) === "RIFF" &&
      new TextDecoder().decode(bytes.subarray(8, 12)) === "WEBP",
  },
  {
    mimeType: "application/pdf",
    matches: (bytes) =>
      bytes.length >= 8 && new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-",
  },
];

const extensions: Record<PrivateAttachmentMimeType, readonly string[]> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "application/pdf": [".pdf"],
};

export function detectPrivateAttachmentMime(bytes: Uint8Array): PrivateAttachmentMimeType | null {
  return signatures.find((signature) => signature.matches(bytes))?.mimeType ?? null;
}

export function safePrivateAttachmentFilename(
  originalName: string,
  actualMimeType: PrivateAttachmentMimeType,
): string | null {
  if (
    originalName.length < 1 ||
    originalName.length > privateAttachmentMaxFilenameChars ||
    originalName.includes("/") ||
    originalName.includes("\\") ||
    [...originalName].some((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code <= 0x1f || code === 0x7f;
    }) ||
    originalName === "." ||
    originalName === ".."
  )
    return null;
  const dot = originalName.lastIndexOf(".");
  if (dot <= 0) return null;
  const extension = originalName.slice(dot).toLowerCase();
  return extensions[actualMimeType].includes(extension) ? originalName : null;
}

export function privateAttachmentDownloadHeaders(
  filename: string,
  mimeType: PrivateAttachmentMimeType,
) {
  const safeName = filename.replace(/[\r\n"\\]/gu, "_");
  const isImage = mimeType.startsWith("image/");
  return new Headers({
    "Cache-Control": "private, no-store, max-age=0",
    "Content-Disposition": `${isImage ? "inline" : "attachment"}; filename="${safeName}"`,
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Type": isImage ? mimeType : "application/octet-stream",
  });
}
