import { describe, expect, it } from "vitest";
import { isPublicContent } from "@/lib/content.policy";

describe("scheduled content visibility", () => {
  const now = Date.parse("2030-04-10T12:00:00.000Z");

  it("shows published content and hides draft or archived content", () => {
    expect(isPublicContent("published", null, now)).toBe(true);
    expect(isPublicContent("draft", null, now)).toBe(false);
    expect(isPublicContent("archived", null, now)).toBe(false);
  });

  it("keeps scheduled content private until its time, then exposes it", () => {
    expect(isPublicContent("scheduled", "2030-04-10T12:00:01.000Z", now)).toBe(false);
    expect(isPublicContent("scheduled", "2030-04-10T12:00:00.000Z", now)).toBe(true);
    expect(isPublicContent("scheduled", "not-a-time", now)).toBe(false);
    expect(isPublicContent("scheduled", null, now)).toBe(false);
  });
});
