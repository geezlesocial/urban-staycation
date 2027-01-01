import { createClient } from "@supabase/supabase-js";
import { randomUUID, createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  createVideoJobDirectory,
  classifyVideoToolDiagnostic,
  inspectAndGenerateVideo,
  sha256File,
  verifyVideoToolchain,
  videoWatermarkProfile,
  type VideoDerivative,
  type VideoInspection,
  VideoProcessingError,
} from "../src/lib/video-processing.ts";

export type ClaimedVideoJob = {
  job_id: string;
  asset_id: string;
  worker_id: string;
  lease_token: string;
  attempt: number;
  bucket: "property-images";
  object_path: string;
  property_id: string;
  unit_id: string | null;
  mime_type: "video/mp4" | "video/quicktime" | "video/webm";
  file_size_bytes: number;
  sha256_hex: string;
};

export type WorkerRpcClient = {
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
  storage: {
    from(bucket: string): {
      download(path: string): Promise<{
        data: Blob | null;
        error: { message?: string; code?: string; status?: number; statusCode?: string } | null;
      }>;
      upload(
        path: string,
        body: Buffer,
        options: { contentType: string; upsert: false },
      ): Promise<{ error: { message?: string } | null }>;
      remove(paths: string[]): Promise<{ error: { message?: string; code?: string } | null }>;
    };
  };
};

export type CleanupOutput = {
  bucket: "property-images";
  object_path: string;
  sha256_hex: string | null;
  file_size_bytes: number;
  variant: "video-stream" | "video-poster" | "thumbnail";
};
export type ClaimedCleanupJob = {
  cleanup_job_id: string;
  asset_id: string;
  worker_id: string;
  lease_token: string;
  attempt: number;
  property_id: string;
  unit_id: string | null;
  source_sha256_hex: string;
  outputs: CleanupOutput[];
};

function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`worker_configuration_missing_${name.toLowerCase()}`);
  return value;
}

function checkedClaim(value: unknown, workerId: string): ClaimedVideoJob | null {
  if (value === null) return null;
  if (Array.isArray(value)) {
    if (value.length !== 1) throw new Error("worker_claim_shape_invalid");
    value = value[0];
  }
  if (typeof value !== "object" || value === null) throw new Error("worker_claim_shape_invalid");
  const job = value as Partial<ClaimedVideoJob>;
  if (
    !job.job_id ||
    !job.asset_id ||
    job.worker_id !== workerId ||
    !job.lease_token ||
    !Number.isInteger(job.attempt) ||
    job.attempt! < 1 ||
    job.bucket !== "property-images" ||
    !job.object_path ||
    !job.property_id ||
    !(job.unit_id === null || typeof job.unit_id === "string") ||
    !["video/mp4", "video/quicktime", "video/webm"].includes(job.mime_type ?? "") ||
    !Number.isSafeInteger(job.file_size_bytes) ||
    job.file_size_bytes! < 16 ||
    job.file_size_bytes! > 25 * 1024 * 1024 ||
    !/^[0-9a-f]{64}$/.test(job.sha256_hex ?? "")
  )
    throw new Error("worker_claim_shape_invalid");
  const parts = job.object_path!.split("/");
  const objectName = parts.at(-1) ?? "";
  if (
    parts.length < 2 ||
    parts.length > 4 ||
    parts.some((part) => !/^[A-Za-z0-9._-]{1,180}$/.test(part)) ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(mp4|mov|webm)$/i.test(objectName) ||
    parts[0] !== job.property_id ||
    (job.unit_id ? parts[1] !== "units" || parts[2] !== job.unit_id : parts.length !== 2)
  )
    throw new Error("worker_claim_scope_invalid");
  return job as ClaimedVideoJob;
}

function derivativePath(job: ClaimedVideoJob, derivative: VideoDerivative) {
  const prefix = `${job.property_id}/${job.unit_id ? `units/${job.unit_id}/` : ""}video-derivatives/v2/${job.asset_id}/${job.sha256_hex}/`;
  return `${prefix}${derivative.filename}`;
}

function safeFailure(error: unknown) {
  if (error instanceof VideoProcessingError)
    return {
      code: error.code,
      retryable: error.retryable,
      rejected: error.rejected,
      diagnostic_category: classifyVideoToolDiagnostic(error.diagnostic),
    };
  if (error instanceof Error && error.message === "video_storage_download_failed")
    return {
      code: "storage_download_failed",
      retryable: true,
      rejected: false,
      diagnostic_category: null,
    };
  if (error instanceof Error && error.message === "video_storage_write_failed")
    return {
      code: "storage_write_failed",
      retryable: true,
      rejected: false,
      diagnostic_category: null,
    };
  if (error instanceof Error && error.message === "video_storage_write_verification_failed")
    return {
      code: "storage_write_verification_failed",
      retryable: true,
      rejected: false,
      diagnostic_category: null,
    };
  if (error instanceof Error && error.message === "video_storage_object_conflict")
    return {
      code: "storage_object_conflict",
      retryable: false,
      rejected: true,
      diagnostic_category: null,
    };
  return {
    code: "worker_processing_failed",
    retryable: true,
    rejected: false,
    diagnostic_category: null,
  };
}

async function verifiedDownload(client: WorkerRpcClient, job: ClaimedVideoJob, path: string) {
  const response = await client.storage.from(job.bucket).download(job.object_path);
  if (response.error || !response.data) throw new Error("video_storage_download_failed");
  if (response.data.size !== job.file_size_bytes || response.data.size > 25 * 1024 * 1024)
    throw new VideoProcessingError("source_size_mismatch", false, true);
  const bytes = Buffer.from(await response.data.arrayBuffer());
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== job.sha256_hex)
    throw new VideoProcessingError("source_hash_mismatch", false, true);
  await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
}

export async function uploadVerifiedDerivative(
  client: WorkerRpcClient,
  job: ClaimedVideoJob,
  derivative: VideoDerivative,
) {
  const path = derivativePath(job, derivative);
  const fileStat = await stat(derivative.localPath);
  if (
    fileStat.size !== derivative.fileSizeBytes ||
    (await sha256File(derivative.localPath)) !== derivative.sha256Hex
  )
    throw new VideoProcessingError("derivative_changed_before_upload", false, true);
  const bytes = await readFile(derivative.localPath);
  const bucket = client.storage.from(job.bucket);
  const result = await bucket.upload(path, bytes, {
    contentType: derivative.mimeType,
    upsert: false,
  });
  // Verify stored bytes after successful and ambiguous responses alike.
  const stored = await bucket.download(path);
  if (stored.error || !stored.data) {
    if (result.error) throw new Error("video_storage_write_failed");
    throw new Error("video_storage_write_verification_failed");
  }
  if (stored.data.size !== derivative.fileSizeBytes)
    throw new VideoProcessingError("video_storage_object_conflict", false, true);
  const storedHash = createHash("sha256")
    .update(Buffer.from(await stored.data.arrayBuffer()))
    .digest("hex");
  if (storedHash !== derivative.sha256Hex)
    throw new VideoProcessingError("video_storage_object_conflict", false, true);
  return path;
}

function checkedCleanupClaim(value: unknown, workerId: string): ClaimedCleanupJob | null {
  if (value === null) return null;
  if (Array.isArray(value)) {
    if (value.length !== 1) throw new Error("worker_cleanup_claim_shape_invalid");
    value = value[0];
  }
  if (typeof value !== "object" || value === null)
    throw new Error("worker_cleanup_claim_shape_invalid");
  const job = value as Partial<ClaimedCleanupJob>;
  if (
    !job.cleanup_job_id ||
    !job.asset_id ||
    job.worker_id !== workerId ||
    !job.lease_token ||
    !Number.isInteger(job.attempt) ||
    job.attempt! < 1 ||
    !job.property_id ||
    !(job.unit_id === null || typeof job.unit_id === "string") ||
    !/^[0-9a-f]{64}$/.test(job.source_sha256_hex ?? "") ||
    !Array.isArray(job.outputs) ||
    job.outputs.length > 3
  )
    throw new Error("worker_cleanup_claim_shape_invalid");
  const prefix = `${job.property_id}/${job.unit_id ? `units/${job.unit_id}/` : ""}video-derivatives/v2/${job.asset_id}/${job.source_sha256_hex}/`;
  const expected = new Set(["video-stream", "video-poster", "thumbnail"]);
  for (const output of job.outputs) {
    const name =
      output.variant === "video-stream"
        ? "video.webm"
        : output.variant === "video-poster"
          ? "poster.jpg"
          : output.variant === "thumbnail"
            ? "thumbnail.jpg"
            : "";
    if (
      output.bucket !== "property-images" ||
      !name ||
      !expected.delete(output.variant) ||
      output.object_path !== `${prefix}${name}` ||
      (output.sha256_hex !== null && !/^[0-9a-f]{64}$/.test(output.sha256_hex)) ||
      !Number.isSafeInteger(output.file_size_bytes) ||
      output.file_size_bytes < 1 ||
      output.file_size_bytes > 25 * 1024 * 1024
    )
      throw new Error("worker_cleanup_scope_invalid");
  }
  if (job.outputs.length !== 0 && expected.size !== 0)
    throw new Error("worker_cleanup_manifest_incomplete");
  return job as ClaimedCleanupJob;
}

function isStorageNotFound(error: { code?: string; status?: number; statusCode?: string } | null) {
  return Boolean(
    error &&
    (error.status === 404 ||
      error.statusCode === "404" ||
      ["not_found", "object_not_found"].includes(error.code ?? "")),
  );
}

export async function deleteVerifiedDerivative(client: WorkerRpcClient, output: CleanupOutput) {
  const bucket = client.storage.from(output.bucket);
  const current = await bucket.download(output.object_path);
  if (current.error && isStorageNotFound(current.error)) return;
  if (current.error || !current.data) throw new Error("video_cleanup_read_failed");
  if (!output.sha256_hex || current.data.size !== output.file_size_bytes)
    throw new VideoProcessingError("video_cleanup_object_conflict", false, true);
  const digest = createHash("sha256")
    .update(Buffer.from(await current.data.arrayBuffer()))
    .digest("hex");
  if (digest !== output.sha256_hex)
    throw new VideoProcessingError("video_cleanup_object_conflict", false, true);
  const removed = await bucket.remove([output.object_path]);
  if (removed.error) {
    const after = await bucket.download(output.object_path);
    if (after.error && isStorageNotFound(after.error)) return;
    throw new Error("video_cleanup_remove_failed");
  }
  const after = await bucket.download(output.object_path);
  if (!after.error || !isStorageNotFound(after.error))
    throw new Error("video_cleanup_verify_failed");
}

export async function processCleanupClaim(client: WorkerRpcClient, job: ClaimedCleanupJob) {
  try {
    for (const output of job.outputs) await deleteVerifiedDerivative(client, output);
    const { error } = await client.rpc("media_complete_video_cleanup_job", {
      p_job_id: job.cleanup_job_id,
      p_worker_id: job.worker_id,
      p_lease_token: job.lease_token,
      p_object_paths: job.outputs.map((output) => output.object_path),
    });
    if (error) throw new Error("video_cleanup_completion_failed");
    console.info(
      JSON.stringify({
        event: "video_cleanup_complete",
        cleanup_job_id: job.cleanup_job_id,
        asset_id: job.asset_id,
      }),
    );
  } catch (error) {
    const conflict =
      error instanceof VideoProcessingError && error.code === "video_cleanup_object_conflict";
    try {
      await client.rpc("media_fail_video_cleanup_job", {
        p_job_id: job.cleanup_job_id,
        p_worker_id: job.worker_id,
        p_lease_token: job.lease_token,
        p_safe_error_code: conflict ? "object_integrity_conflict" : "cleanup_storage_failed",
        p_retryable: !conflict,
      });
    } catch {
      console.warn(
        JSON.stringify({
          event: "video_cleanup_failure_report_deferred",
          cleanup_job_id: job.cleanup_job_id,
        }),
      );
    }
    console.warn(
      JSON.stringify({
        event: "video_cleanup_failed",
        cleanup_job_id: job.cleanup_job_id,
        code: conflict ? "object_integrity_conflict" : "cleanup_storage_failed",
      }),
    );
  }
}

export async function removeStaleVideoJobDirectories(tempRoot: string, now = Date.now()) {
  await mkdir(tempRoot, { recursive: true, mode: 0o700 });
  const rootInfo = await lstat(tempRoot);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink())
    throw new Error("worker_temp_root_invalid");
  await chmod(tempRoot, 0o700);
  const root = await realpath(tempRoot);
  const cutoff = now - 6 * 60 * 60 * 1000;
  let removed = 0;
  for (const name of await readdir(root)) {
    if (!/^video-job-[A-Za-z0-9_-]{6,}$/.test(name)) continue;
    const path = join(root, name);
    const info = await lstat(path).catch(() => null);
    if (!info?.isDirectory() || info.isSymbolicLink() || info.mtimeMs > cutoff) continue;
    const resolved = await realpath(path).catch(() => null);
    if (!resolved || dirname(resolved) !== root) continue;
    await rm(resolved, { recursive: true, force: false });
    removed += 1;
  }
  return removed;
}

async function processClaim(
  client: WorkerRpcClient,
  job: ClaimedVideoJob,
  options: {
    ffmpegPath: string;
    ffprobePath: string;
    tempRoot: string;
  },
) {
  const directory = await createVideoJobDirectory(options.tempRoot);
  let failureStage:
    | "source_download"
    | "inspect_and_generate"
    | "derivative_catalog_stage"
    | "derivative_storage_upload"
    | "job_completion" = "source_download";
  try {
    const inputPath = join(directory.path, "source.upload");
    await verifiedDownload(client, job, inputPath);
    failureStage = "inspect_and_generate";
    const processed = await inspectAndGenerateVideo(inputPath, directory.path, options);
    const watermark = processed.inspection.watermark;
    if (
      !watermark ||
      watermark.profile !== videoWatermarkProfile.version ||
      watermark.asset_sha256_hex !== videoWatermarkProfile.assetSha256Hex
    )
      throw new VideoProcessingError("watermark_attestation_missing", false, true);
    const expectedContainer =
      job.mime_type === "video/webm" ? "webm" : job.mime_type === "video/quicktime" ? "mov" : "mp4";
    if (processed.inspection.container !== expectedContainer)
      throw new VideoProcessingError("video_container_mime_mismatch", false, true);
    const outputRows = processed.artifacts.map((output) => ({
      variant: output.variant,
      bucket: job.bucket,
      object_path: derivativePath(job, output),
      mime_type: output.mimeType,
      file_size_bytes: output.fileSizeBytes,
      sha256_hex: output.sha256Hex,
      width: output.width,
      height: output.height,
      duration_ms: output.durationMs,
    }));
    failureStage = "derivative_catalog_stage";
    const staged = await client.rpc("media_stage_video_derivatives", {
      p_job_id: job.job_id,
      p_worker_id: job.worker_id,
      p_lease_token: job.lease_token,
      p_outputs: outputRows,
    });
    if (staged.error) {
      if (staged.error.message === "MEDIA_VIDEO_DERIVATIVE_STAGE_CONFLICT")
        throw new VideoProcessingError("derivative_manifest_conflict", false, true);
      if (staged.error.message === "MEDIA_VIDEO_JOB_LEASE_LOST")
        throw new VideoProcessingError("completion_fence_rejected", false, false);
      throw new Error("video_derivative_stage_failed");
    }
    failureStage = "derivative_storage_upload";
    for (const output of processed.artifacts) await uploadVerifiedDerivative(client, job, output);
    failureStage = "job_completion";
    const { error } = await client.rpc("media_complete_video_job", {
      p_job_id: job.job_id,
      p_worker_id: job.worker_id,
      p_lease_token: job.lease_token,
      p_inspection: processed.inspection satisfies VideoInspection,
      p_outputs: outputRows,
    });
    if (error) throw new VideoProcessingError("completion_fence_rejected", false, false);
    console.info(
      JSON.stringify({ event: "video_job_complete", job_id: job.job_id, asset_id: job.asset_id }),
    );
  } catch (error) {
    const failure = safeFailure(error);
    try {
      await client.rpc("media_fail_video_job", {
        p_job_id: job.job_id,
        p_worker_id: job.worker_id,
        p_lease_token: job.lease_token,
        p_safe_error_code: failure.code,
        p_retryable: failure.retryable,
        p_rejected: failure.rejected,
      });
    } catch {
      // The lease may have expired. The next claim reconciles it using the database fence.
      console.warn(JSON.stringify({ event: "video_failure_report_deferred", job_id: job.job_id }));
    }
    console.warn(
      JSON.stringify({
        event: "video_job_failed",
        job_id: job.job_id,
        code: failure.code,
        diagnostic_category: failure.diagnostic_category ?? null,
        stage: failureStage,
      }),
    );
  } finally {
    await rm(directory.path, { recursive: true, force: true });
  }
}

export async function runVideoWorker(env: NodeJS.ProcessEnv = process.env) {
  if (
    process.platform !== "linux" ||
    (typeof process.getuid === "function" && process.getuid() === 0)
  )
    throw new Error("video_worker_requires_non_root_linux");
  if (env["VIDEO_WORKER_ENABLED"] !== "true") throw new Error("video_worker_disabled");
  if (env["PROPERTY_MEDIA_CREDENTIAL_APPROVED"] !== "true")
    throw new Error("video_worker_credential_not_approved");
  const supabaseUrl = required("SUPABASE_URL");
  const key = required("PROPERTY_MEDIA_SERVICE_ROLE_KEY");
  const workerId = env["VIDEO_WORKER_ID"] ?? `worker-${randomUUID()}`;
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(workerId)) throw new Error("video_worker_id_invalid");
  if (!env["FFMPEG_BIN"] || !env["FFPROBE_BIN"]) throw new Error("video_worker_tools_missing");
  const tempRoot = env["VIDEO_WORKER_TEMP_DIR"] ?? "/tmp/urban-video-worker";
  if (!isAbsolute(tempRoot) || tempRoot === "/" || tempRoot.startsWith("/workspaces/"))
    throw new Error("video_worker_temp_path_invalid");
  await removeStaleVideoJobDirectories(tempRoot);
  const client = createClient(supabaseUrl, key, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: {
      fetch: (input, init) => {
        const timeout = AbortSignal.timeout(30_000);
        const requestSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
        const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout;
        return fetch(input, { ...init, signal });
      },
    },
  }) as unknown as WorkerRpcClient;
  const toolchain = await verifyVideoToolchain(env["FFMPEG_BIN"], env["FFPROBE_BIN"]);
  console.info(
    JSON.stringify({
      event: "video_worker_ready",
      worker_id: workerId,
      ffmpeg_build: toolchain.build,
    }),
  );
  let stopping = false;
  process.once("SIGTERM", () => {
    stopping = true;
  });
  process.once("SIGINT", () => {
    stopping = true;
  });
  const once = env["VIDEO_WORKER_ONCE"] === "true";
  const pollMs = Math.min(30_000, Math.max(1_000, Number(env["VIDEO_WORKER_POLL_MS"] ?? 5_000)));
  while (!stopping) {
    const cleanupClaim = await client.rpc("media_claim_video_cleanup_job", {
      p_worker_id: workerId,
      p_lease_seconds: 600,
    });
    if (cleanupClaim.error) throw new Error("video_worker_cleanup_claim_unavailable");
    const cleanup = checkedCleanupClaim(cleanupClaim.data, workerId);
    if (cleanup) {
      await processCleanupClaim(client, cleanup);
      continue;
    }
    const { data, error } = await client.rpc("media_claim_video_job", {
      p_worker_id: workerId,
      p_lease_seconds: 600,
    });
    if (error) throw new Error("video_worker_claim_unavailable");
    const job = checkedClaim(data, workerId);
    if (job) await processClaim(client, job, { ...toolchain, tempRoot });
    else if (once) break;
    else await new Promise((done) => setTimeout(done, pollMs));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runVideoWorker().catch((error: unknown) => {
    const systemError = error instanceof Error ? (error as NodeJS.ErrnoException) : undefined;
    const code =
      error instanceof VideoProcessingError
        ? error.code
        : error instanceof Error && /^[a-z0-9_-]{1,80}$/.test(error.message)
          ? error.message
          : systemError?.code === "EACCES"
            ? "worker_filesystem_permission_denied"
            : systemError?.code === "ENOENT"
              ? "worker_runtime_path_missing"
              : "worker_start_failed";
    console.error(JSON.stringify({ event: "video_worker_stopped", code }));
    process.exitCode = 1;
  });
}
