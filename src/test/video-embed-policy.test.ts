import { describe, expect, it } from "vitest";
import { validateVideoEmbedOrigins } from "@/lib/video-embed-policy";

describe("first-party external video embed origins", () => {
  it("normalizes and sorts exact secure public origins", () => {
    expect(
      validateVideoEmbedOrigins([
        "https://media.partner.example.com",
        "https://embed.partner.example.com:8443",
      ]),
    ).toEqual(["https://embed.partner.example.com:8443", "https://media.partner.example.com"]);
  });

  it("rejects paths, credentials, queries, fragments, wildcards, IPs and local names", () => {
    for (const origin of [
      "http://embed.partner.example.com",
      "https://embed.partner.example.com/path",
      "https://operator:secret@embed.partner.example.com",
      "https://embed.partner.example.com?token=discard",
      "https://embed.partner.example.com#player",
      "https://*.partner.example.com",
      "https://127.0.0.1",
      "https://[::1]",
      "https://embed.partner.example.com:443",
      "https://localhost",
      "https://player.internal",
      "https://preview.example.test",
    ]) {
      expect(() => validateVideoEmbedOrigins([origin]), origin).toThrow();
    }
  });

  it("rejects duplicate and over-limit origin lists", () => {
    expect(() =>
      validateVideoEmbedOrigins([
        "https://embed.partner.example.com",
        "https://embed.partner.example.com",
      ]),
    ).toThrow(/unique/);
    expect(() =>
      validateVideoEmbedOrigins(
        Array.from({ length: 51 }, (_, index) => `https://embed${index}.partner.example.com`),
      ),
    ).toThrow();
  });
});
