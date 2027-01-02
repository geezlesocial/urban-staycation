import { afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import {
  detectPrivateAttachmentMime,
  privateAttachmentDownloadHeaders,
  privateAttachmentAbsoluteMaxBytes,
  safePrivateAttachmentFilename,
} from "@/lib/private-attachment-policy";
import {
  processPrivateAttachmentUploadCleanup,
  type PrivateAttachmentAdminClient,
  preparePrivateAttachmentBytes,
  processPrivateAttachmentInspection,
} from "@/lib/private-attachments.server";

afterEach(() => vi.unstubAllEnvs());

function cleanupWorkerFixture(bytes: Uint8Array, expectedSize = bytes.length) {
  const key =
    "conversation/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002";
  let stored: Uint8Array | null = Uint8Array.from(bytes);
  let removedPath: string | null = null;
  let failure: Record<string, unknown> | null = null;
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "claim_private_attachment_upload_cleanup")
        return {
          error: null,
          data: [
            {
              job_id: "00000000-0000-4000-8000-000000000003",
              attachment_id: "00000000-0000-4000-8000-000000000002",
              context_id: "00000000-0000-4000-8000-000000000001",
              worker_id: args["p_worker_id"],
              lease_token: args["p_lease_token"],
              bucket_id: "private-attachments",
              object_key: key,
              expected_mime_type: "image/jpeg",
              expected_size_bytes: expectedSize,
              attempt: 1,
            },
          ],
        };
      if (name === "complete_private_attachment_upload_cleanup") {
        expect(stored).toBeNull();
        return { data: true, error: null };
      }
      if (name === "fail_private_attachment_upload_cleanup") {
        failure = args;
        return { data: "failed", error: null };
      }
      throw new Error(`unexpected cleanup RPC ${name}`);
    },
    storage: {
      getBucket: async () => ({ data: null, error: null }),
      from: () => ({
        upload: async () => ({ error: null }),
        download: async () =>
          stored
            ? { data: new Blob([Buffer.from(stored)]), error: null }
            : { data: null, error: { status: 404, code: "object_not_found" } },
        remove: async (paths: string[]) => {
          removedPath = paths[0] ?? null;
          stored = null;
          return { error: null };
        },
      }),
    },
  } as unknown as PrivateAttachmentAdminClient;
  return {
    client,
    get removedPath() {
      return removedPath;
    },
    get failure() {
      return failure;
    },
  };
}

describe("private attachment byte and response policy", () => {
  it("detects supported container signatures without trusting MIME labels", () => {
    expect(detectPrivateAttachmentMime(Uint8Array.from([0xff, 0xd8, 0xff, 0x00, 0x00]))).toBe(
      "image/jpeg",
    );
    expect(detectPrivateAttachmentMime(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(
      "image/png",
    );
    expect(detectPrivateAttachmentMime(new TextEncoder().encode("RIFF0000WEBPsynthetic"))).toBe(
      "image/webp",
    );
    expect(detectPrivateAttachmentMime(new TextEncoder().encode("%PDF-1.7\nsynthetic"))).toBe(
      "application/pdf",
    );
    expect(detectPrivateAttachmentMime(new TextEncoder().encode("<svg>unsafe</svg>"))).toBeNull();
    expect(detectPrivateAttachmentMime(new TextEncoder().encode("MZ executable"))).toBeNull();
  });

  it("accepts only safe filenames with an extension matching the detected bytes", () => {
    expect(safePrivateAttachmentFilename("room.jpg", "image/jpeg")).toBe("room.jpg");
    expect(safePrivateAttachmentFilename("room.JPEG", "image/jpeg")).toBe("room.JPEG");
    expect(safePrivateAttachmentFilename("room.pdf", "image/jpeg")).toBeNull();
    expect(safePrivateAttachmentFilename("../room.jpg", "image/jpeg")).toBeNull();
    expect(safePrivateAttachmentFilename("room\r\n.pdf", "application/pdf")).toBeNull();
    expect(safePrivateAttachmentFilename("no-extension", "image/png")).toBeNull();
  });

  it("uses non-cacheable, nosniff responses and attachment disposition for PDFs", () => {
    const pdfHeaders = privateAttachmentDownloadHeaders("evidence.pdf", "application/pdf");
    expect(pdfHeaders.get("content-type")).toBe("application/octet-stream");
    expect(pdfHeaders.get("content-disposition")).toBe('attachment; filename="evidence.pdf"');
    expect(pdfHeaders.get("cache-control")).toContain("no-store");
    expect(pdfHeaders.get("x-content-type-options")).toBe("nosniff");
    const imageHeaders = privateAttachmentDownloadHeaders("clean.jpg", "image/jpeg");
    expect(imageHeaders.get("content-type")).toBe("image/jpeg");
    expect(imageHeaders.get("content-disposition")).toBe('inline; filename="clean.jpg"');
  });

  it("keeps bounded server upload ceilings", () => {
    expect(privateAttachmentAbsoluteMaxBytes).toBe(15 * 1024 * 1024);
  });

  it("decodes and sanitizes supported image bytes and rejects MIME or decode mismatches", async () => {
    const pixel = await sharp(Buffer.from([20, 110, 190, 255]), {
      raw: { width: 1, height: 1, channels: 4 },
    })
      .png()
      .toBuffer();
    const prepared = await preparePrivateAttachmentBytes(
      new File([pixel], "synthetic.png", { type: "image/png" }),
    );
    expect(prepared.mimeType).toBe("image/png");
    expect(prepared.bytes.byteLength).toBeGreaterThan(0);
    expect(detectPrivateAttachmentMime(prepared.bytes)).toBe("image/png");
    await expect(
      preparePrivateAttachmentBytes(new File([pixel], "synthetic.png", { type: "image/jpeg" })),
    ).rejects.toThrow(/contents do not match/);
    const malformed = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    await expect(
      preparePrivateAttachmentBytes(new File([malformed], "broken.png", { type: "image/png" })),
    ).rejects.toThrow();
  });

  it("fails closed when no accepted malware scanner is configured", async () => {
    await expect(processPrivateAttachmentInspection()).resolves.toEqual({
      status: "scanner_unavailable",
    });
  });

  it("deletes only verified, generated failed-upload objects and fences cleanup failures", async () => {
    vi.stubEnv("URBAN_ENV", "test");
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic-global-test-key");
    vi.stubEnv("PRIVATE_ATTACHMENTS_SERVICE_ROLE_KEY", `sb_secret_${"A".repeat(40)}`);
    vi.stubEnv("PRIVATE_ATTACHMENTS_ALLOW_SYNTHETIC_KEY_REUSE", "false");
    vi.stubEnv("PRIVATE_ATTACHMENTS_ENABLED", "true");
    vi.stubEnv("PRIVATE_ATTACHMENTS_MANAGED_RPC_READY", "true");
    vi.stubEnv("PRIVATE_ATTACHMENTS_CREDENTIAL_APPROVED", "true");
    vi.stubEnv("PRIVATE_ATTACHMENTS_CLEANUP_READY", "true");

    const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0x00]);
    const fixture = cleanupWorkerFixture(bytes);
    await expect(processPrivateAttachmentUploadCleanup(fixture.client)).resolves.toEqual({
      status: "complete",
    });
    expect(fixture.removedPath).toBe(
      "conversation/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002",
    );

    const conflict = cleanupWorkerFixture(bytes, bytes.length + 1);
    await expect(processPrivateAttachmentUploadCleanup(conflict.client)).resolves.toEqual({
      status: "failed",
    });
    expect(conflict.removedPath).toBeNull();
    expect(conflict.failure).toMatchObject({
      p_safe_error_code: "cleanup_object_integrity_conflict",
      p_retryable: false,
    });
  });
});
