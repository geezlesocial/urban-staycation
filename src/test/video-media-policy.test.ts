import { describe, expect, it } from "vitest";
import {
  isVideoUploadMimeType,
  videoContainerSignatureMatches,
  videoUploadMaxBytes,
  videoUploadMetadataError,
} from "@/lib/video-media-policy";

const mp4 = Uint8Array.from([
  0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0,
]);
const quicktime = Uint8Array.from([
  0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20, 0, 0, 0, 0,
]);
const webm = Uint8Array.from([
  0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d,
]);

describe("private video intake policy", () => {
  it("narrows upload MIME types to the explicitly supported formats", () => {
    expect(isVideoUploadMimeType("video/mp4")).toBe(true);
    expect(isVideoUploadMimeType("video/quicktime")).toBe(true);
    expect(isVideoUploadMimeType("video/webm")).toBe(true);
    expect(isVideoUploadMimeType("application/octet-stream")).toBe(false);
  });

  it("accepts supported metadata only within the bounded one-shot size", () => {
    expect(
      videoUploadMetadataError({ name: "walkthrough.mp4", type: "video/mp4", size: 128 }),
    ).toBeNull();
    expect(
      videoUploadMetadataError({ name: "walkthrough.webm", type: "video/webm", size: 128 }),
    ).toBeNull();
    expect(
      videoUploadMetadataError({ name: "walkthrough.exe", type: "video/mp4", size: 128 }),
    ).toMatch(/extension/i);
    expect(
      videoUploadMetadataError({
        name: "walkthrough.mp4",
        type: "video/mp4",
        size: videoUploadMaxBytes + 1,
      }),
    ).toMatch(/25 MiB/i);
    expect(
      videoUploadMetadataError({
        name: "walkthrough.mp4",
        type: "application/octet-stream",
        size: 128,
      }),
    ).toMatch(/MP4/i);
  });

  it("recognizes MP4, QuickTime and WebM container headers without treating them as decoded media", () => {
    expect(videoContainerSignatureMatches(mp4, "video/mp4")).toBe(true);
    expect(videoContainerSignatureMatches(quicktime, "video/quicktime")).toBe(true);
    expect(videoContainerSignatureMatches(webm, "video/webm")).toBe(true);
    expect(videoContainerSignatureMatches(mp4, "video/webm")).toBe(false);
    expect(videoContainerSignatureMatches(new Uint8Array(64).fill(0x4d), "video/mp4")).toBe(false);
    expect(videoContainerSignatureMatches(webm.subarray(0, 8), "video/webm")).toBe(false);
  });
});
