import { afterEach, describe, expect, it, vi } from "vitest";
import { PublishedContentUnavailableError, publishedContent } from "@/lib/content.server";
import { normalizeUnavailableContentResponse } from "@/lib/content-response";

describe("published content read failures", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("rejects instead of reporting an empty site when server storage is unconfigured", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    await expect(publishedContent("post")).rejects.toMatchObject({
      name: "PublishedContentUnavailableError",
      statusCode: 503,
    } satisfies Partial<PublishedContentUnavailableError>);
    await expect(publishedContent("page", "about-us")).rejects.toMatchObject({
      name: "PublishedContentUnavailableError",
      statusCode: 503,
    } satisfies Partial<PublishedContentUnavailableError>);
  });

  it("marks unavailable public CMS HTML as a non-cacheable 503", async () => {
    const response = new Response(
      '<main role="alert" data-cms-unavailable="true">Published content is temporarily unavailable.</main>',
      { headers: { "content-type": "text/html; charset=utf-8" } },
    );
    const request = new Request("https://example.test/blog");
    const normalized = await normalizeUnavailableContentResponse(response, request);
    expect(normalized.status).toBe(503);
    expect(normalized.headers.get("cache-control")).toBe("no-store");
    await expect(normalized.text()).resolves.toContain('data-cms-unavailable="true"');
  });

  it("leaves empty content and unrelated routes at their normal status", async () => {
    const emptyBlog = new Response("<main>No stories match this search.</main>", {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
    const home = new Response('<main data-cms-unavailable="true"></main>', {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
    const blogRequest = new Request("https://example.test/blog");
    const homeRequest = new Request("https://example.test/");
    expect((await normalizeUnavailableContentResponse(emptyBlog, blogRequest)).status).toBe(200);
    expect((await normalizeUnavailableContentResponse(home, homeRequest)).status).toBe(200);
  });
});
