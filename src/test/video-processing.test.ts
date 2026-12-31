import { describe, expect, it } from "vitest";
import { parseVideoFrameRate } from "@/lib/video-processing";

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
