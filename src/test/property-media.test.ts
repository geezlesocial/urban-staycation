import { describe, expect, it } from "vitest";
import { isImageMedia, propertyMedia } from "@/lib/property-media";

describe("property media URL classification", () => {
  it("keeps scoped same-origin gallery routes as images", () => {
    expect(propertyMedia("/api/public/photos/property-id/asset.webp")).toEqual({
      kind: "image",
      src: "/api/public/photos/property-id/asset.webp",
    });
  });

  it("recognizes supported HTTPS image, video and video-provider references", () => {
    expect(propertyMedia("https://cdn.example.com/stay.webp").kind).toBe("image");
    expect(propertyMedia("https://cdn.example.com/walkthrough.mp4?version=2").kind).toBe("video");
    expect(propertyMedia("https://youtu.be/abcDEF12345")).toEqual({
      kind: "embed",
      src: "https://www.youtube-nocookie.com/embed/abcDEF12345",
    });
    expect(propertyMedia("https://vimeo.com/12345678")).toEqual({
      kind: "embed",
      src: "https://player.vimeo.com/video/12345678",
    });
  });

  it("fails closed for insecure, credential-bearing, loopback and nonstandard-port URLs", () => {
    for (const value of [
      "http://cdn.example.com/image.jpg",
      "https://user:secret@cdn.example.com/image.jpg",
      "https://localhost/image.jpg",
      "https://localhost./image.jpg",
      "https://127.0.0.1/image.jpg",
      "https://private.example.local/image.jpg",
      "https://cdn.example.com:8443/image.jpg",
      "//cdn.example.com/image.jpg",
      "javascript:alert(1)",
    ]) {
      expect(propertyMedia(value), value).toEqual({ kind: "unavailable", src: "" });
      expect(isImageMedia(value), value).toBe(false);
    }
  });
});
