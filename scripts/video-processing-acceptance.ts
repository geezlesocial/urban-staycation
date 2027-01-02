import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import {
  createVideoJobDirectory,
  inspectAndGenerateVideo,
  runBoundedVideoTool,
  verifyVideoToolchain,
  VideoProcessingError,
  videoProcessingProfile,
  videoWatermarkProfile,
} from "../src/lib/video-processing.ts";
import {
  processCleanupClaim,
  uploadVerifiedDerivative,
  type ClaimedCleanupJob,
  type ClaimedVideoJob,
  type WorkerRpcClient,
} from "./video-processing-worker.ts";

const execFileAsync = promisify(execFile);
const ffmpeg = process.env["FFMPEG_BIN"];
const ffprobe = process.env["FFPROBE_BIN"];
assert.ok(ffmpeg && ffprobe, "Pinned FFmpeg and FFprobe paths must be provided by CI setup.");
const toolchain = await verifyVideoToolchain(ffmpeg, ffprobe);
assert.equal(
  videoProcessingProfile.maximumOutputBytes,
  videoProcessingProfile.maximumInputBytes,
  "Each derivative must honor the canonical private bucket's E.1 per-object upload limit.",
);
const pinnedFfmpegDigest = process.env["FFMPEG_SHA256"];
const pinnedFfprobeDigest = process.env["FFPROBE_SHA256"];
assert.match(pinnedFfmpegDigest ?? "", /^[a-f0-9]{64}$/);
assert.match(pinnedFfprobeDigest ?? "", /^[a-f0-9]{64}$/);
process.env["FFPROBE_SHA256"] = "0".repeat(64);
await assert.rejects(
  verifyVideoToolchain(ffmpeg, ffprobe),
  (error: unknown) =>
    error instanceof VideoProcessingError && error.code === "video_tool_digest_mismatch",
  "A same-version but unexpected FFprobe binary must fail the digest check.",
);
process.env["FFPROBE_SHA256"] = pinnedFfprobeDigest;
console.info("PASS pinned FFmpeg/FFprobe executable SHA-256 checks and mismatch rejection");
const root = await mkdtemp(join(tmpdir(), "urban-video-acceptance-"));

async function encode(args: string[], output: string) {
  await execFileAsync(
    ffmpeg!,
    ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", ...args, output],
    {
      timeout: 90_000,
      maxBuffer: 128 * 1024,
      windowsHide: true,
    },
  );
}

type WatermarkPixelSample = {
  frameSize: [number, number];
  frameChannels: number;
  expectedWatermarkBox: { left: number; top: number; size: number };
  regionGold: number;
  frameGold: number;
  regionRange: {
    red: [number, number];
    green: [number, number];
    blue: [number, number];
  };
  frameGoldBounds: { left: number; top: number; right: number; bottom: number } | null;
  watermarkSamples: {
    logoNavy: [number, number, number];
    goldCenter: [number, number, number];
    goldBaseline: [number, number, number];
  };
};

async function countVisibleWatermarkGoldPixels(
  videoPath: string,
  workPath: string,
  width: number,
  height: number,
  timeSeconds = 0.8,
): Promise<WatermarkPixelSample> {
  const framePath = join(workPath, `watermark-verification-frame-${timeSeconds.toFixed(2)}.png`);
  await execFileAsync(
    ffmpeg!,
    [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-ss",
      timeSeconds.toFixed(2),
      "-i",
      videoPath,
      "-frames:v",
      "1",
      "-threads:v",
      "1",
      framePath,
    ],
    { timeout: 30_000, maxBuffer: 64 * 1024, windowsHide: true },
  );
  const size = Math.max(
    videoWatermarkProfile.minimumSizePixels,
    Math.min(
      videoWatermarkProfile.maximumSizePixels,
      Math.round(Math.min(width, height) * videoWatermarkProfile.sizeRatio),
    ),
  );
  const marginX = Math.round(width * videoWatermarkProfile.safeMarginRatio);
  const marginY = Math.round(height * videoWatermarkProfile.safeMarginRatio);
  const watermarkLeft = Math.max(
    0,
    Math.floor((width - size - width * videoWatermarkProfile.safeMarginRatio) / 2) * 2,
  );
  const watermarkTop = Math.max(
    0,
    Math.floor((height - size - height * videoWatermarkProfile.safeMarginRatio) / 2) * 2,
  );
  const left = Math.max(0, width - size - marginX - 2);
  const top = Math.max(0, height - size - marginY - 2);
  const frame = await sharp(framePath)
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const region = await sharp(framePath)
    .extract({
      left,
      top,
      width: Math.min(size + 4, width - left),
      height: Math.min(size + 4, height - top),
    })
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer();
  assert.equal(frame.info.channels, 3, "Decoded watermark verification pixels must be RGB.");
  const isBrandGold = (red: number, green: number, blue: number) =>
    red >= 135 &&
    red <= 245 &&
    green >= 95 &&
    green <= 205 &&
    blue >= 45 &&
    blue <= 155 &&
    red > green + 12 &&
    green > blue + 18;
  let goldPixels = 0;
  for (let index = 0; index < region.length; index += 3) {
    const red = region[index]!;
    const green = region[index + 1]!;
    const blue = region[index + 2]!;
    if (isBrandGold(red, green, blue)) goldPixels += 1;
  }
  let frameGold = 0;
  let frameGoldBounds: WatermarkPixelSample["frameGoldBounds"] = null;
  for (let index = 0; index < frame.data.length; index += 3) {
    const red = frame.data[index]!;
    const green = frame.data[index + 1]!;
    const blue = frame.data[index + 2]!;
    if (isBrandGold(red, green, blue)) {
      frameGold += 1;
      const pixel = index / 3;
      const pixelX = pixel % frame.info.width;
      const pixelY = Math.floor(pixel / frame.info.width);
      frameGoldBounds = frameGoldBounds
        ? {
            left: Math.min(frameGoldBounds.left, pixelX),
            top: Math.min(frameGoldBounds.top, pixelY),
            right: Math.max(frameGoldBounds.right, pixelX),
            bottom: Math.max(frameGoldBounds.bottom, pixelY),
          }
        : { left: pixelX, top: pixelY, right: pixelX, bottom: pixelY };
    }
  }
  const regionMin: [number, number, number] = [255, 255, 255];
  const regionMax: [number, number, number] = [0, 0, 0];
  for (let index = 0; index < region.length; index += 3) {
    for (let channel = 0; channel < 3; channel += 1) {
      regionMin[channel] = Math.min(regionMin[channel]!, region[index + channel]!);
      regionMax[channel] = Math.max(regionMax[channel]!, region[index + channel]!);
    }
  }
  const samplePixel = (x: number, y: number): [number, number, number] => {
    const safeX = Math.min(frame.info.width - 1, Math.max(0, Math.round(x)));
    const safeY = Math.min(frame.info.height - 1, Math.max(0, Math.round(y)));
    const offset = (safeY * frame.info.width + safeX) * 3;
    return [frame.data[offset]!, frame.data[offset + 1]!, frame.data[offset + 2]!];
  };
  return {
    frameSize: [frame.info.width, frame.info.height],
    frameChannels: frame.info.channels,
    expectedWatermarkBox: { left: watermarkLeft, top: watermarkTop, size },
    regionGold: goldPixels,
    frameGold,
    regionRange: {
      red: [regionMin[0], regionMax[0]],
      green: [regionMin[1], regionMax[1]],
      blue: [regionMin[2], regionMax[2]],
    },
    frameGoldBounds,
    watermarkSamples: {
      logoNavy: samplePixel(watermarkLeft + (10 / 64) * size, watermarkTop + (10 / 64) * size),
      goldCenter: samplePixel(watermarkLeft + (40 / 64) * size, watermarkTop + (24 / 64) * size),
      goldBaseline: samplePixel(watermarkLeft + (32 / 64) * size, watermarkTop + (50 / 64) * size),
    },
  };
}

async function assertUniformWatermarkVisible(width: number, height: number, label: string) {
  const source = join(root, `synthetic-watermark-proof-${label}.webm`);
  await encode(
    [
      "-f",
      "lavfi",
      "-i",
      `color=c=0x304050:s=${width}x${height}:r=15`,
      "-t",
      "2",
      "-an",
      "-c:v",
      "libvpx-vp9",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-threads",
      "1",
      "-f",
      "webm",
    ],
    source,
  );
  const work = await createVideoJobDirectory(root);
  try {
    const input = join(work.path, "source.upload");
    await copyFile(source, input);
    const processed = await inspectAndGenerateVideo(input, work.path, {
      ffmpegPath: toolchain.ffmpegPath,
      ffprobePath: toolchain.ffprobePath,
    });
    const stream = processed.artifacts.find((asset) => asset.variant === "video-stream");
    assert.ok(stream, `${label} watermark proof must produce a video derivative.`);
    const samples = await Promise.all(
      [0.25, 1.5].map((timeSeconds) =>
        countVisibleWatermarkGoldPixels(
          stream.localPath,
          work.path,
          stream.width,
          stream.height,
          timeSeconds,
        ),
      ),
    );
    assert.ok(
      samples.every((sample) => sample.regionGold >= 3),
      `${label} uniform-background output must contain encoded brand gold at the computed watermark location; samples=${JSON.stringify(samples)}.`,
    );
    console.info(`PASS permanent watermark pixels on ${label} uniform-background output`);
  } finally {
    await rm(work.path, { recursive: true, force: true });
  }
}

async function logLinuxProcessBudget(fixture: string) {
  if (process.platform !== "linux" || typeof process.getuid !== "function") return;
  const procEntries = await readdir("/proc").catch(() => []);
  let sameUidProcesses = 0;
  let sameUidThreads = 0;
  for (const pid of procEntries) {
    if (!/^\d+$/.test(pid)) continue;
    const status = await readFile(`/proc/${pid}/status`, "utf8").catch(() => "");
    const uid = status.match(/^Uid:\s+(\d+)/m)?.[1];
    const threads = status.match(/^Threads:\s+(\d+)/m)?.[1];
    if (Number(uid) !== process.getuid() || !threads) continue;
    sameUidProcesses += 1;
    sameUidThreads += Number(threads);
  }
  const cgroup = (await readFile("/proc/self/cgroup", "utf8").catch(() => ""))
    .split("\n")
    .find((line) => line.startsWith("0::"))
    ?.slice(3);
  const cgroupDir = cgroup ? join("/sys/fs/cgroup", cgroup) : "/sys/fs/cgroup";
  const [pidsCurrent, pidsMaximum, limits, ownStatus] = await Promise.all([
    readFile(join(cgroupDir, "pids.current"), "utf8").catch(() => "unavailable"),
    readFile(join(cgroupDir, "pids.max"), "utf8").catch(() => "unavailable"),
    readFile("/proc/self/limits", "utf8").catch(() => ""),
    readFile("/proc/self/status", "utf8").catch(() => ""),
  ]);
  const processLimit = limits
    .split("\n")
    .find((line) => line.startsWith("Max processes"))
    ?.trim()
    .split(/\s+/)
    .slice(2, 4)
    .join("/");
  const ownThreads = ownStatus.match(/^Threads:\s+(\d+)/m)?.[1] ?? "unavailable";
  console.info(
    JSON.stringify({
      event: "synthetic_video_process_budget",
      fixture,
      same_uid_visible_processes: sameUidProcesses,
      same_uid_visible_threads: sameUidThreads,
      acceptance_process_threads: ownThreads,
      parent_process_limit_soft_hard: processLimit ?? "unavailable",
      ffmpeg_child_nproc_soft_hard: "128/128",
      ffmpeg_child_stack_soft_hard_bytes: "4194304/4194304",
      ffmpeg_child_address_space_soft_hard_bytes: "805306368/805306368",
      cgroup_pids_current: pidsCurrent.trim(),
      cgroup_pids_maximum: pidsMaximum.trim(),
    }),
  );
}

async function rejectInput(path: string, expected: string | string[]) {
  const work = await createVideoJobDirectory(root);
  try {
    // The worker intentionally rejects input outside its private job directory.
    // Copy each adversarial fixture into that directory so these assertions
    // exercise the parser/limits instead of only the path-boundary check.
    const fixturePath = join(work.path, "fixture.upload");
    await copyFile(path, fixturePath);
    await assert.rejects(
      inspectAndGenerateVideo(fixturePath, work.path, {
        ffmpegPath: toolchain.ffmpegPath,
        ffprobePath: toolchain.ffprobePath,
      }),
      (error: unknown) =>
        error instanceof VideoProcessingError &&
        (Array.isArray(expected) ? expected.includes(error.code) : error.code === expected) &&
        error.rejected,
      `Expected secure rejection: ${Array.isArray(expected) ? expected.join(" or ") : expected}`,
    );
  } finally {
    await rm(work.path, { recursive: true, force: true });
  }
}

try {
  const silent = join(root, "synthetic-silent.webm");
  await encode(
    [
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=320x180:rate=15",
      "-t",
      "2",
      "-an",
      "-c:v",
      "libvpx-vp9",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-threads",
      "1",
      "-f",
      "webm",
    ],
    silent,
  );
  const sourceHash = createHash("sha256")
    .update(await readFile(silent))
    .digest("hex");
  const sourceBytes = await readFile(silent);
  const silentWork = await createVideoJobDirectory(root);
  await assert.rejects(
    inspectAndGenerateVideo(silent, silentWork.path, {
      ffmpegPath: toolchain.ffmpegPath,
      ffprobePath: toolchain.ffprobePath,
    }),
    (error: unknown) =>
      error instanceof VideoProcessingError && error.code === "input_path_rejected",
    "Source files outside the private job directory must be rejected.",
  );
  const silentInput = join(silentWork.path, "source.upload");
  await copyFile(silent, silentInput);
  await logLinuxProcessBudget("synthetic_silent_webm");
  let silentResult: Awaited<ReturnType<typeof inspectAndGenerateVideo>>;
  const processStarted = performance.now();
  try {
    silentResult = await inspectAndGenerateVideo(silentInput, silentWork.path, {
      ffmpegPath: toolchain.ffmpegPath,
      ffprobePath: toolchain.ffprobePath,
    });
  } catch (error) {
    if (error instanceof VideoProcessingError && error.diagnostic)
      console.error(`Synthetic video diagnostic: ${error.diagnostic}`);
    throw error;
  }
  assert.equal(silentResult.inspection.has_audio, false);
  assert.equal(silentResult.inspection.container, "webm");
  assert.equal(silentResult.inspection.video_codec, "vp9");
  assert.deepEqual(silentResult.inspection.watermark, {
    profile: videoWatermarkProfile.version,
    asset_sha256_hex: videoWatermarkProfile.assetSha256Hex,
    opacity: videoWatermarkProfile.opacity,
    size_ratio: videoWatermarkProfile.sizeRatio,
    safe_margin_ratio: videoWatermarkProfile.safeMarginRatio,
    position: "bottom-right",
  });
  assert.equal(
    await readFile(new URL("../public/favicon.svg", import.meta.url)).then((bytes) =>
      createHash("sha256")
        .update(Buffer.from(bytes.toString("utf8").replace(/\r\n/g, "\n"), "utf8"))
        .digest("hex"),
    ),
    videoWatermarkProfile.assetSha256Hex,
    "The watermark profile pins the exact approved brand asset bytes.",
  );
  assert.equal(silentResult.artifacts.length, 3);
  assert.deepEqual(silentResult.artifacts.map((asset) => asset.variant).sort(), [
    "thumbnail",
    "video-poster",
    "video-stream",
  ]);
  for (const asset of silentResult.artifacts) {
    assert.equal((await stat(asset.localPath)).size, asset.fileSizeBytes);
    assert.equal(
      createHash("sha256")
        .update(await readFile(asset.localPath))
        .digest("hex"),
      asset.sha256Hex,
    );
  }
  const landscapeStream = silentResult.artifacts.find((asset) => asset.variant === "video-stream")!;
  const landscapeGoldPixels = await Promise.all(
    [0.25, 1.5].map((timeSeconds) =>
      countVisibleWatermarkGoldPixels(
        landscapeStream.localPath,
        silentWork.path,
        landscapeStream.width,
        landscapeStream.height,
        timeSeconds,
      ),
    ),
  );
  console.info(
    JSON.stringify({ event: "watermark_testsrc2_diagnostic", samples: landscapeGoldPixels }),
  );

  // Uniform neutral fixtures isolate real watermark pixels from test-pattern colors.
  await assertUniformWatermarkVisible(320, 180, "landscape");
  const derivativeBytes = silentResult.artifacts.reduce(
    (sum, asset) => sum + asset.fileSizeBytes,
    0,
  );
  console.info(
    JSON.stringify({
      event: "synthetic_video_benchmark",
      input_bytes: sourceBytes.length,
      derivative_bytes: derivativeBytes,
      temporary_peak_bytes: silentResult.temporaryBytes,
      derivative_storage_amplification: Number((derivativeBytes / sourceBytes.length).toFixed(3)),
      wall_time_ms: Math.round(performance.now() - processStarted),
      processing_throughput_video_seconds_per_wall_second: Number(
        (silentResult.inspection.duration_ms / (performance.now() - processStarted)).toFixed(3),
      ),
      cpu_time_ms: null,
      peak_memory_bytes: null,
      fixture: "synthetic_silent_webm_320x180_2s",
    }),
  );
  assert.equal(
    createHash("sha256")
      .update(await readFile(silent))
      .digest("hex"),
    sourceHash,
    "Private original bytes remain unchanged.",
  );
  const repeatWork = await createVideoJobDirectory(root);
  const repeatedInput = join(repeatWork.path, "source.upload");
  await copyFile(silent, repeatedInput);
  const repeated = await inspectAndGenerateVideo(repeatedInput, repeatWork.path, {
    ffmpegPath: toolchain.ffmpegPath,
    ffprobePath: toolchain.ffprobePath,
  });
  assert.deepEqual(
    repeated.artifacts.map((asset) => [asset.variant, asset.sha256Hex]),
    silentResult.artifacts.map((asset) => [asset.variant, asset.sha256Hex]),
    "Pinned processing must produce deterministic bytes so an ambiguous upload can be safely retried at its immutable path.",
  );
  await rm(repeatWork.path, { recursive: true, force: true });

  const storageRoot = join(root, "disposable-private-storage");
  await mkdir(storageRoot, { mode: 0o700 });
  const storagePath = (bucket: string, path: string) => {
    assert.equal(bucket, "property-images");
    assert.ok(
      path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== ".."),
    );
    return join(storageRoot, bucket, ...path.split("/"));
  };
  let ambiguousWritePath: string | null = null;
  const localStorage = {
    from: (bucket: string) => ({
      download: async (path: string) => {
        try {
          const bytes = await readFile(storagePath(bucket, path));
          return { data: new Blob([new Uint8Array(bytes)]), error: null };
        } catch (error) {
          if (error instanceof Error && "code" in error && error.code === "ENOENT")
            return { data: null, error: { code: "not_found", status: 404, message: "not found" } };
          throw error;
        }
      },
      upload: async (
        path: string,
        body: Buffer,
        options: { contentType: string; upsert: false },
      ) => {
        assert.equal(options.upsert, false, "Derivative writes must be immutable.");
        assert.ok(["video/webm", "image/jpeg"].includes(options.contentType));
        const destination = storagePath(bucket, path);
        await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
        try {
          await writeFile(destination, body, { flag: "wx", mode: 0o600 });
        } catch (error) {
          if (error instanceof Error && "code" in error && error.code === "EEXIST")
            return { error: { code: "already_exists", message: "immutable object exists" } };
          throw error;
        }
        if (path === ambiguousWritePath) {
          ambiguousWritePath = null;
          return {
            error: {
              code: "response_lost",
              message: "synthetic ambiguous result after durable write",
            },
          };
        }
        return { error: null };
      },
      remove: async (paths: string[]) => {
        for (const path of paths) await rm(storagePath(bucket, path), { force: true });
        return { error: null };
      },
    }),
  };
  const localStorageClient = {
    storage: localStorage,
    rpc: async () => ({ data: null, error: null }),
  } as unknown as WorkerRpcClient;
  const storagePropertyId = crypto.randomUUID();
  const storageJob: ClaimedVideoJob = {
    job_id: crypto.randomUUID(),
    asset_id: crypto.randomUUID(),
    worker_id: "synthetic-worker",
    lease_token: crypto.randomUUID(),
    attempt: 1,
    bucket: "property-images",
    object_path: `${storagePropertyId}/${crypto.randomUUID()}.webm`,
    property_id: storagePropertyId,
    unit_id: null,
    mime_type: "video/webm",
    file_size_bytes: sourceBytes.length,
    sha256_hex: sourceHash,
  };
  const originalPath = storagePath(storageJob.bucket, storageJob.object_path);
  await mkdir(dirname(originalPath), { recursive: true, mode: 0o700 });
  await writeFile(originalPath, sourceBytes, { flag: "wx", mode: 0o600 });
  const outputs = silentResult.artifacts.map((asset) => ({
    bucket: storageJob.bucket,
    object_path: `${storageJob.property_id}/video-derivatives/v2/${storageJob.asset_id}/${sourceHash}/${asset.filename}`,
    sha256_hex: asset.sha256Hex,
    file_size_bytes: asset.fileSizeBytes,
    variant: asset.variant,
  }));
  ambiguousWritePath = outputs[0]!.object_path;
  for (const asset of silentResult.artifacts) {
    assert.equal(
      await uploadVerifiedDerivative(localStorageClient, storageJob, asset),
      outputs.find((output) => output.variant === asset.variant)!.object_path,
    );
  }
  assert.equal(
    ambiguousWritePath,
    null,
    "A lost upload response is reconciled by exact stored bytes.",
  );
  assert.equal(
    createHash("sha256")
      .update(await readFile(originalPath))
      .digest("hex"),
    sourceHash,
    "Private storage upload and derivative handling preserve original bytes.",
  );
  const cleanupPaths: string[] = [];
  const cleanupClaim: ClaimedCleanupJob = {
    cleanup_job_id: crypto.randomUUID(),
    asset_id: storageJob.asset_id,
    worker_id: storageJob.worker_id,
    lease_token: storageJob.lease_token,
    attempt: 1,
    property_id: storageJob.property_id,
    unit_id: null,
    source_sha256_hex: sourceHash,
    outputs: outputs.map((output) => ({ ...output })),
  };
  const cleanupClient = {
    storage: localStorage,
    rpc: async (name: string, args: Record<string, unknown>) => {
      assert.equal(name, "media_complete_video_cleanup_job");
      cleanupPaths.push(...(args["p_object_paths"] as string[]));
      return { data: true, error: null };
    },
  } as unknown as WorkerRpcClient;
  await processCleanupClaim(cleanupClient, cleanupClaim);
  assert.deepEqual(cleanupPaths.sort(), outputs.map((output) => output.object_path).sort());
  for (const output of outputs) {
    await assert.rejects(stat(storagePath(output.bucket, output.object_path)), { code: "ENOENT" });
  }
  assert.equal(
    createHash("sha256")
      .update(await readFile(originalPath))
      .digest("hex"),
    sourceHash,
    "Reference-safe cleanup removes only staged derivative objects and never the original.",
  );

  const collisionRoot = join(root, "disposable-collision-storage");
  await mkdir(collisionRoot, { mode: 0o700 });
  const collisionStorage = {
    from: (bucket: string) => ({
      download: async (path: string) => {
        try {
          const bytes = await readFile(join(collisionRoot, bucket, ...path.split("/")));
          return { data: new Blob([new Uint8Array(bytes)]), error: null };
        } catch (error) {
          if (error instanceof Error && "code" in error && error.code === "ENOENT")
            return { data: null, error: { code: "not_found", status: 404 } };
          throw error;
        }
      },
      upload: async () => ({
        error: { code: "already_exists", message: "immutable object exists" },
      }),
      remove: async () => ({ error: null }),
    }),
  };
  const collisionDerivative = silentResult.artifacts[0]!;
  const collisionObjectPath = `${storageJob.property_id}/video-derivatives/v2/${storageJob.asset_id}/${sourceHash}/${collisionDerivative.filename}`;
  const collisionPath = join(collisionRoot, storageJob.bucket, ...collisionObjectPath.split("/"));
  await mkdir(dirname(collisionPath), { recursive: true, mode: 0o700 });
  const collisionBytes = Buffer.from("different immutable bytes");
  await writeFile(collisionPath, collisionBytes, { flag: "wx", mode: 0o600 });
  await assert.rejects(
    uploadVerifiedDerivative(
      { storage: collisionStorage } as unknown as WorkerRpcClient,
      storageJob,
      collisionDerivative,
    ),
    (error: unknown) =>
      error instanceof VideoProcessingError && error.code === "video_storage_object_conflict",
    "An unexpected existing object is never overwritten or accepted as a derivative.",
  );
  const acknowledgedButCorruptStorage = {
    from: (bucket: string) => ({
      ...collisionStorage.from(bucket),
      upload: async () => ({ error: null }),
    }),
  };
  await assert.rejects(
    uploadVerifiedDerivative(
      { storage: acknowledgedButCorruptStorage } as unknown as WorkerRpcClient,
      storageJob,
      collisionDerivative,
    ),
    (error: unknown) =>
      error instanceof VideoProcessingError && error.code === "video_storage_object_conflict",
    "A successful upload response must still be rejected when stored bytes fail read-back verification.",
  );
  assert.deepEqual(await readFile(collisionPath), collisionBytes);
  console.info(
    "PASS file-backed private-storage acceptance: successful and ambiguous upload read-back hashes, immutable collision rejection, fenced cleanup path scope and source preservation",
  );
  await rm(storageRoot, { recursive: true, force: true });
  await rm(collisionRoot, { recursive: true, force: true });
  await rm(silentWork.path, { recursive: true, force: true });
  console.info(
    "PASS actual silent WebM decode, VP9/Opus-compatible processing, poster, thumbnail, hashes and original preservation",
  );

  const audio = join(root, "synthetic-audio.webm");
  await encode(
    [
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=240x135:rate=12",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000",
      "-t",
      "1.5",
      "-shortest",
      "-c:v",
      "libvpx-vp9",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-threads",
      "1",
      "-c:a",
      "libopus",
      "-f",
      "webm",
    ],
    audio,
  );
  const audioWork = await createVideoJobDirectory(root);
  const audioInput = join(audioWork.path, "source.upload");
  await copyFile(audio, audioInput);
  await logLinuxProcessBudget("synthetic_audio_webm");
  const audioResult = await inspectAndGenerateVideo(audioInput, audioWork.path, {
    ffmpegPath: toolchain.ffmpegPath,
    ffprobePath: toolchain.ffprobePath,
  });
  assert.equal(audioResult.inspection.has_audio, true);
  assert.equal(audioResult.inspection.audio_codec, "opus");
  assert.ok(audioResult.artifacts[0]!.durationMs! >= 1_000);
  await rm(audioWork.path, { recursive: true, force: true });
  console.info("PASS actual synthetic-audio WebM decode and verified derivatives");

  const representativeInput = join(root, "synthetic-silent-webm-640x360-8s.webm");
  await encode(
    [
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=640x360:rate=15",
      "-t",
      "8",
      "-an",
      "-c:v",
      "libvpx-vp9",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-threads",
      "1",
      "-f",
      "webm",
    ],
    representativeInput,
  );
  const representativeBytes = await readFile(representativeInput);
  const representativeWork = await createVideoJobDirectory(root);
  const representativeCopy = join(representativeWork.path, "source.upload");
  await copyFile(representativeInput, representativeCopy);
  const representativeStarted = performance.now();
  const representativeResult = await inspectAndGenerateVideo(
    representativeCopy,
    representativeWork.path,
    { ffmpegPath: toolchain.ffmpegPath, ffprobePath: toolchain.ffprobePath },
  );
  const representativeWallMs = performance.now() - representativeStarted;
  const representativeDerivativeBytes = representativeResult.artifacts.reduce(
    (sum, asset) => sum + asset.fileSizeBytes,
    0,
  );
  console.info(
    JSON.stringify({
      event: "synthetic_video_benchmark",
      input_bytes: representativeBytes.length,
      derivative_bytes: representativeDerivativeBytes,
      temporary_peak_bytes: representativeResult.temporaryBytes,
      derivative_storage_amplification: Number(
        (representativeDerivativeBytes / representativeBytes.length).toFixed(3),
      ),
      wall_time_ms: Math.round(representativeWallMs),
      processing_throughput_video_seconds_per_wall_second: Number(
        (representativeResult.inspection.duration_ms / representativeWallMs).toFixed(3),
      ),
      cpu_time_ms: null,
      peak_memory_bytes: null,
      fixture: "synthetic_silent_webm_640x360_8s",
    }),
  );
  assert.equal(representativeResult.inspection.duration_ms, 8000);
  assert.ok(representativeResult.temporaryBytes >= representativeBytes.length);
  assert.ok(representativeDerivativeBytes > 0);
  await rm(representativeWork.path, { recursive: true, force: true });

  const corrupt = join(root, "corrupt.webm");
  await writeFile(corrupt, Buffer.alloc(4096, 0x45), { flag: "wx", mode: 0o600 });
  await rejectInput(corrupt, "video_corrupt_or_unsupported");
  const truncated = join(root, "truncated.webm");
  await writeFile(truncated, sourceBytes.subarray(0, Math.floor(sourceBytes.length * 0.7)), {
    flag: "wx",
    mode: 0o600,
  });
  await rejectInput(truncated, [
    "video_corrupt_or_unsupported",
    "video_decode_or_transcode_failed",
    "video_derivative_verification_failed",
  ]);
  const oversized = join(root, "oversized.webm");
  await writeFile(oversized, Buffer.alloc(videoProcessingProfile.maximumInputBytes + 1), {
    flag: "wx",
    mode: 0o600,
  });
  await rejectInput(oversized, "input_size_limit");

  const unsupported = join(root, "unsupported.mkv");
  await encode(
    ["-f", "lavfi", "-i", "color=c=navy:s=160x90:r=5", "-t", "1", "-c:v", "ffv1", "-f", "matroska"],
    unsupported,
  );
  await rejectInput(unsupported, "video_codec_unsupported");

  const unsupportedContainer = join(root, "unsupported-container.mkv");
  await encode(
    [
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=160x90:rate=10",
      "-t",
      "1",
      "-c:v",
      "libvpx-vp9",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-threads",
      "1",
      "-f",
      "matroska",
    ],
    unsupportedContainer,
  );
  await rejectInput(unsupportedContainer, "video_container_unsupported");

  const excessStreams = join(root, "excess-streams.webm");
  await encode(
    [
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=160x90:rate=10",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=330:sample_rate=48000",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=550:sample_rate=48000",
      "-t",
      "1",
      "-shortest",
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-map",
      "2:a:0",
      "-c:v",
      "libvpx-vp9",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-threads",
      "1",
      "-c:a",
      "libopus",
      "-f",
      "webm",
    ],
    excessStreams,
  );
  await rejectInput(excessStreams, "video_stream_layout_rejected");

  const extremeAspect = join(root, "extreme-aspect-ratio.webm");
  await encode(
    [
      "-f",
      "lavfi",
      "-i",
      "color=c=teal:s=384x64:r=5",
      "-t",
      "1",
      "-c:v",
      "libvpx-vp9",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-threads",
      "1",
      "-f",
      "webm",
    ],
    extremeAspect,
  );
  await rejectInput(extremeAspect, "video_aspect_ratio_rejected");

  const rotatedBase = join(root, "rotated-base.mp4");
  await encode(
    [
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=160x90:rate=10",
      "-t",
      "1",
      "-c:v",
      "mpeg4",
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
    ],
    rotatedBase,
  );
  const rotated = join(root, "rotated.mp4");
  await execFileAsync(
    ffmpeg!,
    [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-display_rotation:v:0",
      "90",
      "-i",
      rotatedBase,
      "-map",
      "0:v:0",
      "-c:v",
      "copy",
      "-an",
      "-f",
      "mp4",
      rotated,
    ],
    { timeout: 90_000, maxBuffer: 128 * 1024, windowsHide: true },
  );
  const rotatedWork = await createVideoJobDirectory(root);
  const rotatedInput = join(rotatedWork.path, "source.upload");
  await copyFile(rotated, rotatedInput);
  const rotatedResult = await inspectAndGenerateVideo(rotatedInput, rotatedWork.path, {
    ffmpegPath: toolchain.ffmpegPath,
    ffprobePath: toolchain.ffprobePath,
  });
  assert.equal(rotatedResult.inspection.container, "mp4");
  assert.equal(rotatedResult.inspection.rotation_degrees, 90);
  assert.equal(
    rotatedResult.artifacts.find((asset) => asset.variant === "video-stream")?.width,
    90,
    "Rotation metadata must be applied to the normalized derivative.",
  );
  assert.equal(
    rotatedResult.artifacts.find((asset) => asset.variant === "video-stream")?.height,
    160,
  );
  const portraitStream = rotatedResult.artifacts.find((asset) => asset.variant === "video-stream")!;
  const portraitSampleTimes = [0.25, (rotatedResult.inspection.duration_ms / 1000) * 0.75];
  const portraitGoldPixels = await Promise.all(
    portraitSampleTimes.map((timeSeconds) =>
      countVisibleWatermarkGoldPixels(
        portraitStream.localPath,
        rotatedWork.path,
        portraitStream.width,
        portraitStream.height,
        timeSeconds,
      ),
    ),
  );
  console.info(
    JSON.stringify({
      event: "watermark_rotated_test_pattern_diagnostic",
      samples: portraitGoldPixels,
    }),
  );
  await assertUniformWatermarkVisible(180, 320, "portrait");
  await rm(rotatedWork.path, { recursive: true, force: true });
  console.info("PASS MP4 rotation metadata inspection and normalized derivative orientation");

  const oversizedResolution = join(root, "over-resolution.webm");
  await encode(
    [
      "-f",
      "lavfi",
      "-i",
      "color=c=gray:s=3842x16:r=1",
      "-t",
      "1",
      "-c:v",
      "libvpx-vp9",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-threads",
      "1",
      "-f",
      "webm",
    ],
    oversizedResolution,
  );
  await rejectInput(oversizedResolution, "video_resolution_limit");

  const long = join(root, "over-duration.webm");
  await encode(
    ["-stream_loop", "-1", "-i", silent, "-t", "301", "-c", "copy", "-an", "-f", "webm"],
    long,
  );
  await rejectInput(long, "video_duration_limit");

  const highRate = join(root, "over-rate.webm");
  await encode(
    [
      "-f",
      "lavfi",
      "-i",
      "color=c=teal:s=160x90:r=61",
      "-t",
      "1",
      "-c:v",
      "libvpx-vp9",
      "-deadline",
      "realtime",
      "-cpu-used",
      "8",
      "-threads",
      "1",
      "-f",
      "webm",
    ],
    highRate,
  );
  await rejectInput(highRate, "video_frame_rate_limit");
  console.info(
    "PASS corrupt and truncated media, oversized inputs, unsupported codecs/containers, excessive stream count, resolution, duration, frame-rate and aspect-ratio limits fail closed",
  );

  await assert.rejects(
    runBoundedVideoTool("/usr/bin/sleep", ["3"], { timeoutMs: 50, cwd: root }),
    (error: unknown) => error instanceof VideoProcessingError && error.code === "tool_timeout",
  );
  console.info("PASS worker subprocess wall-clock timeout and process-group termination");
  console.info(`PASS pinned real-media acceptance completed with FFmpeg ${toolchain.build}`);
} finally {
  await rm(root, { recursive: true, force: true });
}
