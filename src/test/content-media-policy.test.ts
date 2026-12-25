import { describe, expect, it } from "vitest";
import {
  contentMediaObjectPath,
  contentMediaPublicUrl,
  isContentMediaUrl,
} from "@/lib/content-media-policy";

const owner = "11111111-1111-4111-8111-111111111111";
const asset = "22222222-2222-4222-8222-222222222222";

describe("CMS private media references", () => {
  it("accepts only a valid same-origin media route or credential-free HTTPS URL", () => {
    expect(isContentMediaUrl(`/api/public/cms-media/${asset}`)).toBe(true);
    expect(isContentMediaUrl("https://cdn.example.test/image.webp")).toBe(true);
    expect(isContentMediaUrl("http://cdn.example.test/image.webp")).toBe(false);
    expect(isContentMediaUrl("/api/public/cms-media/../private")).toBe(false);
    expect(isContentMediaUrl("https://user:pass@example.test/image.png")).toBe(false);
    expect(isContentMediaUrl("javascript:alert(1)")).toBe(false);
  });

  it("constructs private object keys only from UUID-owned JPEG, PNG or WebP names", () => {
    expect(contentMediaObjectPath(owner, `${asset}.webp`)).toBe(`${owner}/${asset}.webp`);
    expect(() => contentMediaObjectPath(owner, "../private.png")).toThrow(
      /invalid media upload path/i,
    );
    expect(contentMediaPublicUrl(asset)).toBe(`/api/public/cms-media/${asset}`);
    expect(() => contentMediaPublicUrl("not-a-uuid")).toThrow(/invalid media identifier/i);
  });
});
