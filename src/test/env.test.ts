import { describe, expect, it, vi } from "vitest";
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => new Request("http://localhost/"),
}));
import { isPreviewHost } from "@/lib/env.server";

describe("demo data is limited to development and preview hosts", () => {
  it("treats local and preview hosts as non-production", () => {
    for (const h of [
      "localhost",
      "id-preview--3af33c23-a32c-499f-81bc-28adc13c4535.lovable.app",
      "id-preview-6--abc.lovable.app",
      "preview--my-urban.lovable.app",
      "project--3af33c23-a32c-499f-81bc-28adc13c4535-dev.lovable.app",
    ]) {
      expect(isPreviewHost(h), h).toBe(true);
    }
  });
  it("treats published and custom hosts as production", () => {
    for (const h of [
      "my-urban.lovable.app",
      "project--3af33c23-a32c-499f-81bc-28adc13c4535.lovable.app",
      "myurbanstaycation.com",
      "id-preview--x.evil.com",
      "preview.lovable.app",
    ]) {
      expect(isPreviewHost(h), h).toBe(false);
    }
  });
});
