export const videoUploadMaxBytes = 25 * 1024 * 1024;
export const videoUploadMimeTypes = ["video/mp4", "video/quicktime", "video/webm"] as const;
export type VideoUploadMimeType = (typeof videoUploadMimeTypes)[number];

export function isVideoUploadMimeType(value: string): value is VideoUploadMimeType {
  return videoUploadMimeTypes.includes(value as VideoUploadMimeType);
}

const extensionByType: Record<VideoUploadMimeType, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

export function videoUploadMetadataError(file: { name: string; size: number; type: string }) {
  const type = file.type.toLowerCase();
  if (!isVideoUploadMimeType(type)) return "Choose an MP4, QuickTime MOV or WebM video.";
  const expectedExtension = extensionByType[type];
  const safeName = file.name.split(/[\\/]/).at(-1) ?? "";
  if (
    !safeName ||
    safeName.length > 180 ||
    !safeName.toLowerCase().endsWith(`.${expectedExtension}`)
  )
    return "The video filename extension does not match its selected format.";
  if (!Number.isSafeInteger(file.size) || file.size < 16 || file.size > videoUploadMaxBytes)
    return "Choose a video between 16 bytes and 25 MiB.";
  return null;
}

function readEbmlVint(bytes: Uint8Array, offset: number, keepMarker: boolean) {
  const first = bytes[offset];
  if (first === undefined || first === 0) return null;
  let mask = 0x80;
  let length = 1;
  while ((first & mask) === 0 && length <= 8) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > bytes.length) return null;
  let value = keepMarker ? first : first & (mask - 1);
  for (let index = 1; index < length; index += 1)
    value = value * 256 + (bytes[offset + index] ?? 0);
  return { length, value };
}

function isWebm(bytes: Uint8Array) {
  if (
    bytes.length < 12 ||
    bytes[0] !== 0x1a ||
    bytes[1] !== 0x45 ||
    bytes[2] !== 0xdf ||
    bytes[3] !== 0xa3
  )
    return false;
  const headerSize = readEbmlVint(bytes, 4, false);
  if (!headerSize || headerSize.value > 16 * 1024) return false;
  const headerEnd = Math.min(bytes.length, 4 + headerSize.length + headerSize.value);
  let offset = 4 + headerSize.length;
  while (offset < headerEnd) {
    const id = readEbmlVint(bytes, offset, true);
    if (!id) return false;
    offset += id.length;
    const size = readEbmlVint(bytes, offset, false);
    if (!size || size.value > headerEnd - offset - size.length) return false;
    offset += size.length;
    if (id.value === 0x4282) {
      return (
        size.value === 4 &&
        bytes[offset] === 0x77 &&
        bytes[offset + 1] === 0x65 &&
        bytes[offset + 2] === 0x62 &&
        bytes[offset + 3] === 0x6d
      );
    }
    offset += size.value;
  }
  return false;
}

export function videoContainerSignatureMatches(bytes: Uint8Array, type: VideoUploadMimeType) {
  if (type === "video/webm") return isWebm(bytes);
  if (
    bytes.length < 16 ||
    bytes[4] !== 0x66 ||
    bytes[5] !== 0x74 ||
    bytes[6] !== 0x79 ||
    bytes[7] !== 0x70
  )
    return false;
  const boxSize = bytes[0]! * 0x1000000 + (bytes[1]! << 16) + (bytes[2]! << 8) + bytes[3]!;
  if (boxSize < 16 || boxSize > bytes.length) return false;
  const majorBrand = String.fromCharCode(...bytes.subarray(8, 12));
  if (type === "video/quicktime") return majorBrand === "qt  ";
  return ["isom", "iso2", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V "].includes(majorBrand);
}

export function videoExtension(type: VideoUploadMimeType) {
  return extensionByType[type];
}
