import { describe, expect, it } from "vitest";
import {
  PROPERTY_IMAGE_MAX_BATCH,
  PROPERTY_IMAGE_MAX_BYTES,
  propertyImageMetadataError,
} from "@/lib/property-upload-policy";

describe("property image upload metadata policy", () => {
  it("accepts matching supported image names, MIME types and sizes", () => {
    expect(propertyImageMetadataError({ name: "room.jpg", type: "image/jpeg", size: 1024 })).toBe(
      null,
    );
    expect(propertyImageMetadataError({ name: "room.jpeg", type: "image/jpeg", size: 1024 })).toBe(
      null,
    );
    expect(propertyImageMetadataError({ name: "room.png", type: "image/png", size: 1024 })).toBe(
      null,
    );
    expect(propertyImageMetadataError({ name: "room.webp", type: "image/webp", size: 1024 })).toBe(
      null,
    );
  });

  it("rejects empty, oversized, unsupported and mismatched files", () => {
    expect(propertyImageMetadataError({ name: "empty.png", type: "image/png", size: 0 })).toMatch(
      /empty/i,
    );
    expect(
      propertyImageMetadataError({
        name: "large.png",
        type: "image/png",
        size: PROPERTY_IMAGE_MAX_BYTES + 1,
      }),
    ).toMatch(/5 MB/);
    expect(
      propertyImageMetadataError({ name: "script.svg", type: "image/svg+xml", size: 200 }),
    ).toMatch(/JPEG, PNG or WebP/);
    expect(
      propertyImageMetadataError({ name: "spoofed.png", type: "image/jpeg", size: 200 }),
    ).toMatch(/matching file type/);
  });

  it("keeps device selection batches bounded", () => {
    expect(PROPERTY_IMAGE_MAX_BATCH).toBe(10);
  });
});
