import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { validateCaptionMetadata, validateWebVtt } from "@/lib/video-captions";

const metadata = { languageTag: "en-US", label: "English", isDefault: true };
const valid = "WEBVTT\r\n\r\n00:00:00.000 --> 00:00:01.500\r\nA quiet synthetic room tour.\r\n";

async function validate(value: string, durationMs = 2000) {
  return validateWebVtt(new TextEncoder().encode(value), metadata, durationMs);
}

describe("video caption validation", () => {
  it("normalizes valid UTF-8 WebVTT and returns a stable digest and cue metadata", async () => {
    const result = await validate(valid);
    expect(result.languageTag).toBe("en-us");
    expect(result.content).toBe(
      "WEBVTT\n\n00:00:00.000 --> 00:00:01.500\nA quiet synthetic room tour.\n",
    );
    expect(result.cueCount).toBe(1);
    expect(result.sha256Hex).toMatch(/^[a-f0-9]{64}$/);
    expect(await validate(result.content)).toEqual(result);
  });

  it("accepts hour-format timestamps and cue identifiers", async () => {
    const value = "WEBVTT\n\nintro\n00:00:00.000 --> 00:00:01.000 align:start\nWelcome.\n";
    expect((await validate(value)).cueCount).toBe(1);
  });

  it("accepts UTF-8 bytes created in another JavaScript realm", async () => {
    const bytes = runInNewContext("new Uint8Array(bytes)", {
      bytes: new TextEncoder().encode(valid),
    }) as Uint8Array;
    expect((await validateWebVtt(bytes, metadata, 2000)).cueCount).toBe(1);
  });

  it("rejects malformed UTF-8, non-WebVTT files, and unsupported document blocks", async () => {
    await expect(
      validateWebVtt(
        new Uint8Array([0x57, 0x45, 0x42, 0x56, 0x54, 0x54, 0x0a, 0xff, 0xfe, 0xfd]),
        metadata,
        2000,
      ),
    ).rejects.toThrow(/UTF-8/);
    await expect(validate("not captions\n".repeat(2))).rejects.toThrow(/WebVTT/);
    await expect(
      validate("WEBVTT\n\nSTYLE\n::cue { color: red }\n\n00:00:00.000 --> 00:00:01.000\nCaption\n"),
    ).rejects.toThrow(/markup|notes|styles|regions/i);
  });

  it("rejects markup and active or external URLs", async () => {
    for (const unsafe of [
      "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n<script>alert(1)</script>\n",
      "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nhttps://example.invalid/caption\n",
      "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\njavascript:alert(1)\n",
    ])
      await expect(validate(unsafe)).rejects.toThrow(/markup and links/);
  });

  it("rejects invalid, reversed, empty, and out-of-duration cues", async () => {
    for (const unsafe of [
      "WEBVTT\n\n00:00:02.000 --> 00:00:01.000\nReversed.\n",
      "WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nToo late.\n",
      "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n\n",
      "WEBVTT\n\n00:00:00 --> 00:00:01\nMissing milliseconds.\n",
    ])
      await expect(validate(unsafe)).rejects.toThrow(/cue|timing/i);
  });

  it("enforces metadata and duration bounds", async () => {
    expect(() => validateCaptionMetadata({ ...metadata, languageTag: "en_US" })).toThrow(/BCP 47/);
    expect(() => validateCaptionMetadata({ ...metadata, label: "<img>" })).toThrow(/plain-text/);
    expect(() => validateCaptionMetadata({ ...metadata, label: "English\u0001" })).toThrow(
      /plain-text/,
    );
    expect(() => validateCaptionMetadata({ ...metadata, label: "English\u007f" })).toThrow(
      /plain-text/,
    );
    await expect(validate(valid, 200)).rejects.toThrow(/duration/);
  });
});
