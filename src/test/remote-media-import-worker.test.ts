import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  checkedRemoteImportClaim,
  processRemoteImportCleanupCandidates,
  processRemoteImportClaim,
  remoteImportObjectPath,
  type RemoteImportWorkerClient,
} from "../../scripts/remote-media-import-worker";
import type { RemoteMediaResult } from "@/lib/remote-media-import.server";

const workerId = "remote-media-test_123";

function claim(overrides: Record<string, unknown> = {}) {
  return {
    job_id: randomUUID(),
    actor_user_id: randomUUID(),
    target_kind: "property",
    property_id: randomUUID(),
    unit_id: null,
    cms_key: null,
    bucket: "property-images",
    source_host: "assets.example.test",
    source_ciphertext_hex: "ab".repeat(48),
    source_iv_hex: "cd".repeat(12),
    source_auth_tag_hex: "ef".repeat(16),
    source_key_id: "test-key",
    title: "Synthetic image",
    alt_text: "Synthetic image description",
    caption: "",
    category: "property",
    tags: ["synthetic"],
    worker_id: workerId,
    lease_token: randomUUID(),
    attempt: 1,
    staged_object_path: null,
    cancel_requested: false,
    ...overrides,
  };
}

function png(): RemoteMediaResult {
  const bytes = Buffer.from("synthetic-sanitized-png");
  return {
    kind: "image",
    mimeType: "image/png",
    bytes,
    byteLength: bytes.length,
    width: 2,
    height: 2,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    sourceHost: "assets.example.test",
  };
}

function fakeClient({
  uploadError = false,
  storedBytes,
}: { uploadError?: boolean; storedBytes?: Buffer } = {}) {
  type RpcResult = { data: unknown | null; error: { code?: string; message?: string } | null };
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const upload = vi.fn(async () => ({
    error: uploadError ? { message: "ambiguous response" } : null,
  }));
  const download = vi.fn(async () => ({
    data: new Blob([new Uint8Array(storedBytes ?? png().bytes)]),
    error: null,
  }));
  const remove = vi.fn(async () => ({ error: null }));
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>): Promise<RpcResult> => {
    calls.push({ name, args });
    if (name === "media_remote_import_set_stage") return { data: true, error: null };
    if (name === "media_remote_import_register_asset")
      return { data: [{ asset_id: randomUUID() }], error: null };
    if (name === "media_remote_import_finish") return { data: "failed", error: null };
    if (name === "media_remote_import_clear_staged_object") return { data: true, error: null };
    return { data: null, error: null };
  });
  const client = {
    rpc,
    storage: { from: () => ({ upload, download, remove }) },
  } as unknown as RemoteImportWorkerClient;
  return { client, calls, rpc, upload, download, remove };
}

describe("remote media import worker", () => {
  it("validates scope and derives only canonical private object paths", () => {
    const propertyJob = checkedRemoteImportClaim(claim(), workerId);
    expect(propertyJob).not.toBeNull();
    expect(remoteImportObjectPath(propertyJob!, png())).toBe(
      `${propertyJob!.property_id}/${propertyJob!.job_id}.png`,
    );
    const unit = checkedRemoteImportClaim(
      claim({ target_kind: "unit", unit_id: randomUUID() }),
      workerId,
    );
    expect(remoteImportObjectPath(unit!, png())).toBe(
      `${unit!.property_id}/units/${unit!.unit_id}/${unit!.job_id}.png`,
    );
    const cms = checkedRemoteImportClaim(
      claim({
        target_kind: "cms",
        property_id: null,
        unit_id: null,
        cms_key: "media-library",
        bucket: "cms-media",
      }),
      workerId,
    );
    expect(remoteImportObjectPath(cms!, png())).toBe(`${cms!.actor_user_id}/${cms!.job_id}.png`);
    expect(() =>
      checkedRemoteImportClaim(claim({ worker_id: "another-worker" }), workerId),
    ).toThrow(/remote_import_claim_invalid/);
    expect(() =>
      checkedRemoteImportClaim(claim({ target_kind: "unit", unit_id: null }), workerId),
    ).toThrow(/remote_import_claim_scope_invalid/);
    expect(() => checkedRemoteImportClaim(claim({ job_id: "../../private" }), workerId)).toThrow(
      /remote_import_claim_invalid/,
    );
    expect(() =>
      checkedRemoteImportClaim(
        claim({ staged_object_path: `${randomUUID()}/${randomUUID()}.png` }),
        workerId,
      ),
    ).toThrow(/remote_import_claim_stage_invalid/);
  });

  it("stores verified private bytes and hands videos to the existing inspection RPC", async () => {
    const job = claim();
    const fake = fakeClient({ uploadError: true });
    const downloaded = vi.fn(async () => png());
    const decrypt = vi.fn(() => "https://assets.example.test/signed?token=private");
    await expect(
      processRemoteImportClaim(fake.client, job, workerId, { decrypt, download: downloaded }),
    ).resolves.toBe(true);
    expect(downloaded).toHaveBeenCalledWith("https://assets.example.test/signed?token=private");
    expect(fake.upload).toHaveBeenCalledWith(`${job.property_id}/${job.job_id}.png`, png().bytes, {
      contentType: "image/png",
      upsert: false,
    });
    expect(fake.download).toHaveBeenCalledOnce();
    expect(fake.rpc.mock.calls.map(([name]) => name)).toEqual([
      "media_remote_import_set_stage",
      "media_remote_import_register_asset",
    ]);
    expect(JSON.stringify(fake.calls)).not.toContain("signed?token=private");

    const videoBytes = Buffer.from([
      0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0,
    ]);
    const video: RemoteMediaResult = {
      kind: "video",
      mimeType: "video/mp4",
      bytes: videoBytes,
      byteLength: videoBytes.length,
      sha256: createHash("sha256").update(videoBytes).digest("hex"),
      sourceHost: "assets.example.test",
      inspectionRequired: true,
    };
    const videoFake = fakeClient({ storedBytes: videoBytes });
    const videoJob = claim();
    await processRemoteImportClaim(videoFake.client, videoJob, workerId, {
      decrypt: () => "https://assets.example.test/walkthrough",
      download: async () => video,
    });
    expect(
      videoFake.rpc.mock.calls.find(([name]) => name === "media_remote_import_register_asset")?.[1],
    ).toMatchObject({
      p_mime: "video/mp4",
      p_width: null,
      p_height: null,
    });
    expect(remoteImportObjectPath(videoJob as never, video)).toMatch(/\.mp4$/);
  });

  it("rejects host substitution without downloading and cancels before network access", async () => {
    const job = claim();
    const fake = fakeClient();
    const download = vi.fn(async () => png());
    await processRemoteImportClaim(fake.client, job, workerId, {
      decrypt: () => "https://attacker.example.test/a.png",
      download,
    });
    expect(download).not.toHaveBeenCalled();
    expect(fake.calls.at(-1)?.name).toBe("media_remote_import_finish");
    expect(fake.calls.at(-1)?.args).toMatchObject({ p_outcome: "rejected", p_retryable: false });

    const cancelled = fakeClient();
    const cancelledJob = claim({ cancel_requested: true });
    const cancelledDecrypt = vi.fn(() => "https://assets.example.test/a.png");
    await processRemoteImportClaim(cancelled.client, cancelledJob, workerId, {
      decrypt: cancelledDecrypt,
      download,
    });
    expect(cancelledDecrypt).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
  });

  it("preserves ambiguous registration outcomes and rejects object hash conflicts", async () => {
    const ambiguous = fakeClient();
    ambiguous.rpc.mockImplementation(async (name) => {
      if (name === "media_remote_import_set_stage") return { data: true, error: null };
      if (name === "media_remote_import_register_asset")
        return { data: null, error: { message: "network disconnected" } };
      return { data: null, error: null };
    });
    // Stage and upload still work; the registration call's transport outcome is unknown.
    await expect(
      processRemoteImportClaim(ambiguous.client, claim(), workerId, {
        decrypt: () => "https://assets.example.test/a.png",
        download: async () => png(),
      }),
    ).rejects.toThrow(/registration_ambiguous/);
    expect(ambiguous.calls.some((entry) => entry.name === "media_remote_import_finish")).toBe(
      false,
    );

    const conflictBytes = Buffer.from("different stored object");
    const conflict = fakeClient({ storedBytes: conflictBytes });
    await processRemoteImportClaim(conflict.client, claim(), workerId, {
      decrypt: () => "https://assets.example.test/a.png",
      download: async () => png(),
    });
    expect(conflict.calls.at(-1)?.args).toMatchObject({
      p_outcome: "rejected",
      p_retryable: false,
    });
  });

  it("removes only terminal cleanup candidates at their exact scoped canonical path", async () => {
    const job = claim();
    const objectPath = `${job.property_id}/${job.job_id}.png`;
    const cleanup = fakeClient();
    cleanup.rpc.mockImplementation(async (name, args) => {
      cleanup.calls.push({ name, args });
      if (name === "media_remote_import_cleanup_candidates")
        return {
          data: [
            {
              job_id: job.job_id,
              actor_user_id: job.actor_user_id,
              target_kind: job.target_kind,
              property_id: job.property_id,
              unit_id: job.unit_id,
              bucket: job.bucket,
              object_path: objectPath,
            },
          ],
          error: null,
        };
      if (name === "media_remote_import_clear_staged_object") return { data: true, error: null };
      return { data: null, error: null };
    });
    await expect(processRemoteImportCleanupCandidates(cleanup.client)).resolves.toBe(1);
    expect(cleanup.remove).toHaveBeenCalledWith([objectPath]);
    expect(cleanup.calls.at(-1)).toMatchObject({
      name: "media_remote_import_clear_staged_object",
      args: { p_job: job.job_id, p_object_path: objectPath, p_lease: null },
    });

    const malformed = fakeClient();
    malformed.rpc.mockImplementation(async (name) =>
      name === "media_remote_import_cleanup_candidates"
        ? {
            data: [
              {
                job_id: job.job_id,
                actor_user_id: job.actor_user_id,
                target_kind: job.target_kind,
                property_id: randomUUID(),
                unit_id: null,
                bucket: job.bucket,
                object_path: objectPath,
              },
            ],
            error: null,
          }
        : { data: true, error: null },
    );
    await expect(processRemoteImportCleanupCandidates(malformed.client)).rejects.toThrow(
      /candidate_invalid/,
    );
    expect(malformed.remove).not.toHaveBeenCalled();
  });
});
