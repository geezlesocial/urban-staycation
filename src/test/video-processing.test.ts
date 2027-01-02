import { describe, expect, it } from "vitest";
import { classifyVideoToolDiagnostic, parseVideoFrameRate } from "@/lib/video-processing";

describe("video frame-rate parsing", () => {
  it("parses valid rational frame rates", () => {
    expect(parseVideoFrameRate("30000/1001")).toBeCloseTo(29.97003, 5);
    expect(parseVideoFrameRate("24/1")).toBe(24);
  });

  it.each([undefined, "", "30", "30/1/2", "/1", "30/", "NaN/1", "30/0"])(
    "rejects malformed rational frame rate %s",
    (value) => {
      expect(Number.isNaN(parseVideoFrameRate(value))).toBe(true);
    },
  );
});

describe("video tool diagnostic redaction", () => {
  it.each([
    ["pthread_create failed: Resource temporarily unavailable", "thread_limit"],
    ["Cannot allocate memory while initializing decoder", "memory_limit"],
    ["Error while decoding stream #0:0: Invalid data found", "decoder_failure"],
    ["Unknown encoder 'libvpx-vp9'", "encoder_failure"],
    ["No space left on device: /private/job/source.upload", "filesystem_failure"],
    ["unrecognized output from tool /private/job/source.upload", "other_tool_failure"],
  ] as const)(
    "classifies bounded tool diagnostics without returning content",
    (input, expected) => {
      expect(classifyVideoToolDiagnostic(input)).toBe(expected);
    },
  );

  it("returns no category when a tool failure has no diagnostic", () => {
    expect(classifyVideoToolDiagnostic(undefined)).toBeNull();
  });
});
