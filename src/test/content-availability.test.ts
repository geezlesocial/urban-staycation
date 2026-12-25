import { afterEach, describe, expect, it, vi } from "vitest";
import { publishedContent } from "@/lib/content.server";

describe("published content read failures", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("rejects instead of reporting an empty site when server storage is unconfigured", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    await expect(publishedContent("post")).rejects.toThrow(
      "Published content is temporarily unavailable.",
    );
    await expect(publishedContent("page", "about-us")).rejects.toThrow(
      "Published content is temporarily unavailable.",
    );
  });
});
