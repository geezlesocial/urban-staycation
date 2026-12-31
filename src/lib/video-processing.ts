import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import sharp from "sharp";
import {
  access,
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rename,
  stat,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

export const videoProcessingProfile = {
  version: "v2-watermarked-favicon",
  maximumInputBytes: 25 * 1024 * 1024,
  // Proposal 039 fixes the private property-images bucket at the same per-object limit.
  maximumOutputBytes: 25 * 1024 * 1024,
  maximumDurationSeconds: 300,
  maximumInputWidth: 3840,
  maximumInputHeight: 2160,
  maximumFrameRate: 60,
  maximumStreams: 2,
  maximumWallTimeMs: 240_000,
  maximumToolOutputBytes: 1024 * 1024,
  maximumTemporaryBytes: 128 * 1024 * 1024,
  maximumPosterEdge: 1280,
  maximumThumbnailEdge: 480,
} as const;

export const videoWatermarkProfile = {
  version: "my-urban-staycation-favicon-v1",
  assetSha256Hex: "65b2deabc2027c3f5c6e95c64c43ef3b712174ffeb7829197c3a0e4c75dd701c",
  opacity: 0.84,
  sizeRatio: 0.2,
  minimumSizePixels: 16,
  maximumSizePixels: 160,
  safeMarginRatio: 0.035,
} as const;

const pinnedBuildFragment = "n9.1-69-g8cae55430e";
const videoCodecAllowlist = new Set(["av1", "h264", "hevc", "mpeg4", "vp8", "vp9"]);
const audioCodecAllowlist = new Set(["aac", "mp3", "opus", "vorbis"]);
const allowedContainerNames = new Set(["mov", "mp4"]);
const allowedJpegDemuxerNames = new Set(["image2", "image2pipe", "jpeg_pipe"]);

export class VideoProcessingError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
    readonly rejected: boolean,
    readonly diagnostic?: string,
  ) {
    super(code);
    this.name = "VideoProcessingError";
  }
}

export type VideoToolDiagnosticCategory =
  | "thread_limit"
  | "memory_limit"
  | "resource_limit"
  | "decoder_failure"
  | "encoder_failure"
  | "filesystem_failure"
  | "other_tool_failure";

/**
 * Reduce bounded FFmpeg/FFprobe stderr to a fixed operational category. Raw tool
 * output can contain paths or media-controlled text and must not enter worker logs.
 */
export function classifyVideoToolDiagnostic(
  diagnostic: string | undefined,
): VideoToolDiagnosticCategory | null {
  if (!diagnostic) return null;
  const value = diagnostic.toLowerCase();
  if (/resource temporarily unavailable|failed to create thread|pthread_create/.test(value))
    return "thread_limit";
  if (/cannot allocate memory|out of memory|memory allocation failed|failed to map/.test(value))
    return "memory_limit";
  if (/resource limit exceeded|too many processes/.test(value)) return "resource_limit";
  if (
    /error while decoding|failed to decode|invalid data found|ebml header parsing failed/.test(
      value,
    )
  )
    return "decoder_failure";
  if (/unknown encoder|encoder .* not found|error initializing output stream/.test(value))
    return "encoder_failure";
  if (
    /no space left on device|permission denied|error opening output|read-only file system/.test(
      value,
    )
  )
    return "filesystem_failure";
  return "other_tool_failure";
}

export type VideoDerivative = {
  variant: "video-stream" | "video-poster" | "thumbnail";
  filename: "video.webm" | "poster.jpg" | "thumbnail.jpg";
  mimeType: "video/webm" | "image/jpeg";
  fileSizeBytes: number;
  sha256Hex: string;
  width: number;
  height: number;
  durationMs: number | null;
  localPath: string;
};

export type VideoInspection = {
  processing_profile: typeof videoProcessingProfile.version;
  container: "mp4" | "mov" | "webm";
  video_codec: string;
  audio_codec: string | null;
  has_audio: boolean;
  width: number;
  height: number;
  duration_ms: number;
  frame_rate: number;
  rotation_degrees: number;
  watermark?: {
    profile: typeof videoWatermarkProfile.version;
    asset_sha256_hex: typeof videoWatermarkProfile.assetSha256Hex;
    opacity: typeof videoWatermarkProfile.opacity;
    size_ratio: typeof videoWatermarkProfile.sizeRatio;
    safe_margin_ratio: typeof videoWatermarkProfile.safeMarginRatio;
    position: "bottom-right";
  };
};

type ProbeStream = {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  tags?: Record<string, string>;
  side_data_list?: Array<{ rotation?: number }>;
};
type ProbeResult = {
  streams?: ProbeStream[];
  format?: {
    format_name?: string;
    duration?: string;
    size?: string;
    tags?: Record<string, string>;
  };
};

function toolError(code: string, retryable = false, rejected = false): VideoProcessingError {
  return new VideoProcessingError(code, retryable, rejected);
}

function isInside(parent: string, child: string) {
  const path = relative(parent, child);
  return path !== "" && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

async function ensureWorkerPaths(inputPath: string, workDir: string) {
  const realWorkDir = await realpath(workDir);
  const inputInfo = await lstat(inputPath);
  const realInput = await realpath(inputPath);
  if (!inputInfo.isFile() || inputInfo.isSymbolicLink() || !isInside(realWorkDir, realInput))
    throw toolError("input_path_rejected", false, true);
  if (
    process.platform === "linux" &&
    typeof process.getuid === "function" &&
    process.getuid() === 0
  )
    throw toolError("worker_must_not_run_as_root");
  return { realWorkDir, realInput };
}

async function boundedChild(
  executable: string,
  args: string[],
  options: { timeoutMs: number; maxOutputBytes?: number; cwd: string },
) {
  const maxOutput = options.maxOutputBytes ?? videoProcessingProfile.maximumToolOutputBytes;
  let command = executable;
  let commandArgs = args;
  if (process.platform === "linux") {
    command = process.env["PRLIMIT_BIN"] ?? "/usr/bin/prlimit";
    commandArgs = [
      // Keep the virtual-address ceiling aligned with the systemd worker's
      // 768 MiB MemoryMax; the cgroup still enforces the resident-memory cap.
      "--as=805306368",
      "--cpu=120",
      "--fsize=134217728",
      // FFmpeg libraries otherwise inherit an 8 MiB pthread stack on many
      // Linux runners. A 4 MiB child stack keeps thread creation inside the
      // existing address-space ceiling without raising any resource limit.
      "--stack=4194304",
      // RLIMIT_NPROC is per real UID and counts threads across that UID. Keep
      // bounded headroom for shared CI accounts; the deployed systemd unit has
      // the stricter cgroup TasksMax=40 limit for the dedicated worker user.
      "--nproc=128",
      "--",
      executable,
      ...args,
    ];
  } else if (process.platform !== "win32" && process.platform !== "darwin") {
    throw toolError("worker_platform_unsupported");
  }

  return await new Promise<{ stdout: string; stderr: string }>((resolvePromise, rejectPromise) => {
    const child = spawn(command, commandArgs, {
      cwd: options.cwd,
      env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", LANG: "C", LC_ALL: "C" },
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let stdoutSize = 0;
    let stderrSize = 0;
    let settled = false;
    const stop = (reason: VideoProcessingError) => {
      if (settled) return;
      settled = true;
      if (child.pid && process.platform !== "win32") {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      } else child.kill("SIGKILL");
      rejectPromise(reason);
    };
    const timer = setTimeout(() => stop(toolError("tool_timeout")), options.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutSize += chunk.length;
      if (stdoutSize > maxOutput) return stop(toolError("tool_output_limit"));
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrSize += chunk.length;
      if (stderrSize <= 64 * 1024) stderr.push(chunk);
    });
    child.once("error", () => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        rejectPromise(toolError("tool_unavailable", true));
      }
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (code !== 0) {
        const diagnostic = Buffer.concat(stderr)
          .toString("utf8")
          .replace(/(?:\/[^\s:]+)+/g, "[path]")
          .replace(/\s+/g, " ")
          .trim()
          .slice(-1024);
        rejectPromise(
          new VideoProcessingError(
            "media_tool_rejected_input",
            false,
            true,
            diagnostic || undefined,
          ),
        );
        return;
      }
      resolvePromise({
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      });
    });
  });
}

export async function runBoundedVideoTool(
  executable: string,
  args: string[],
  options: { timeoutMs: number; maxOutputBytes?: number; cwd: string },
) {
  return boundedChild(executable, args, options);
}

export async function verifyVideoToolchain(ffmpegPath: string, ffprobePath: string) {
  if (process.platform !== "linux") throw toolError("video_worker_requires_linux_isolation");
  const expectedFfmpegHash = process.env["FFMPEG_SHA256"] ?? "";
  const expectedFfprobeHash = process.env["FFPROBE_SHA256"] ?? "";
  if (!/^[0-9a-f]{64}$/.test(expectedFfmpegHash) || !/^[0-9a-f]{64}$/.test(expectedFfprobeHash))
    throw toolError("video_tool_digest_missing");
  const [ffmpegReal, ffprobeReal, prlimitInfo] = await Promise.all([
    realpath(ffmpegPath),
    realpath(ffprobePath),
    stat(process.env["PRLIMIT_BIN"] ?? "/usr/bin/prlimit").catch(() => null),
  ]);
  if (!prlimitInfo?.isFile()) throw toolError("resource_limiter_unavailable");
  const [ffmpegInfo, ffprobeInfo] = await Promise.all([stat(ffmpegReal), stat(ffprobeReal)]);
  if (!ffmpegInfo.isFile() || !ffprobeInfo.isFile()) throw toolError("video_tool_file_invalid");
  await Promise.all([access(ffmpegReal, constants.X_OK), access(ffprobeReal, constants.X_OK)]);
  const [actualFfmpegHash, actualFfprobeHash] = await Promise.all([
    hashExecutable(ffmpegReal),
    hashExecutable(ffprobeReal),
  ]);
  if (actualFfmpegHash !== expectedFfmpegHash || actualFfprobeHash !== expectedFfprobeHash)
    throw toolError("video_tool_digest_mismatch");
  const [ffmpeg, ffprobe] = await Promise.all([
    boundedChild(ffmpegReal, ["-version"], { timeoutMs: 5_000, cwd: dirname(ffmpegReal) }),
    boundedChild(ffprobeReal, ["-version"], { timeoutMs: 5_000, cwd: dirname(ffprobeReal) }),
  ]);
  if (!ffmpeg.stdout.startsWith("ffmpeg version ") || !ffmpeg.stdout.includes(pinnedBuildFragment))
    throw toolError("ffmpeg_build_mismatch");
  if (
    !ffprobe.stdout.startsWith("ffprobe version ") ||
    !ffprobe.stdout.includes(pinnedBuildFragment)
  )
    throw toolError("ffprobe_build_mismatch");
  const encoders = await boundedChild(ffmpegReal, ["-hide_banner", "-encoders"], {
    timeoutMs: 10_000,
    maxOutputBytes: 4 * 1024 * 1024,
    cwd: dirname(ffmpegReal),
  });
  if (!encoders.stdout.includes("libvpx-vp9") || !encoders.stdout.includes("libopus"))
    throw toolError("required_web_encoders_unavailable");
  return { build: pinnedBuildFragment, ffmpegPath: ffmpegReal, ffprobePath: ffprobeReal };
}

export function parseVideoFrameRate(value: string | undefined): number {
  if (!value) return Number.NaN;
  const parts = value.split("/");
  if (parts.length !== 2) return Number.NaN;
  if (!parts[0]?.trim() || !parts[1]?.trim()) return Number.NaN;
  const numerator = Number(parts[0]);
  const denominator = Number(parts[1]);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0)
    return Number.NaN;
  return numerator / denominator;
}

function safeRotation(stream: ProbeStream) {
  const value = stream.side_data_list?.find((entry) => Number.isFinite(entry.rotation))?.rotation;
  const tagValue = stream.tags?.["rotate"];
  const raw = value ?? (tagValue === undefined ? 0 : Number(tagValue));
  if (!Number.isFinite(raw)) return null;
  const quarterTurns = Math.round(raw / 90);
  if (Math.abs(raw - quarterTurns * 90) > 0.01) return null;
  return (((quarterTurns * 90) % 360) + 360) % 360;
}

function readEbmlVint(
  data: Buffer,
  offset: number,
  maximumLength: number,
  preserveMarker: boolean,
) {
  const first = data[offset];
  if (first === undefined) return null;
  let marker = 0x80;
  let length = 1;
  while ((first & marker) === 0) {
    marker >>>= 1;
    length += 1;
    if (marker === 0 || length > maximumLength) return null;
  }
  if (offset + length > data.length) return null;
  let value = BigInt(preserveMarker ? first : first & (marker - 1));
  for (let index = 1; index < length; index += 1)
    value = (value << 8n) | BigInt(data[offset + index]!);
  return { length, value };
}

async function readEbmlDocType(path: string): Promise<"webm" | "matroska" | null> {
  const file = await open(path, "r");
  try {
    const prefix = Buffer.alloc(16 * 1024);
    const { bytesRead } = await file.read(prefix, 0, prefix.length, 0);
    const data = prefix.subarray(0, bytesRead);
    const headerId = readEbmlVint(data, 0, 4, true);
    const headerSize = headerId && readEbmlVint(data, headerId.length, 8, false);
    if (!headerId || headerId.value !== 0x1a45dfa3n || !headerSize) return null;
    const unknownSize = (1n << BigInt(headerSize.length * 7)) - 1n;
    if (headerSize.value === unknownSize || headerSize.value > BigInt(data.length)) return null;
    const payloadStart = headerId.length + headerSize.length;
    const payloadEnd = payloadStart + Number(headerSize.value);
    if (payloadEnd > data.length) return null;
    let cursor = payloadStart;
    while (cursor < payloadEnd) {
      const elementId = readEbmlVint(data, cursor, 4, true);
      const elementSize = elementId && readEbmlVint(data, cursor + elementId.length, 8, false);
      if (!elementId || !elementSize) return null;
      const unknownElementSize = (1n << BigInt(elementSize.length * 7)) - 1n;
      if (
        elementSize.value === unknownElementSize ||
        elementSize.value > BigInt(Number.MAX_SAFE_INTEGER)
      )
        return null;
      const contentStart = cursor + elementId.length + elementSize.length;
      const contentEnd = contentStart + Number(elementSize.value);
      if (contentEnd > payloadEnd) return null;
      if (elementId.value === 0x4282n) {
        if (elementSize.value < 1n || elementSize.value > 16n) return null;
        const value = data.toString("ascii", contentStart, contentEnd);
        return value === "webm" || value === "matroska" ? value : null;
      }
      cursor = contentEnd;
    }
    return null;
  } finally {
    await file.close();
  }
}

async function inspectInput(
  ffprobePath: string,
  inputPath: string,
  cwd: string,
  inputSize: number,
): Promise<{ probe: ProbeResult; inspection: VideoInspection; audioIndex: number | null }> {
  if (inputSize < 16 || inputSize > videoProcessingProfile.maximumInputBytes)
    throw toolError("input_size_limit", false, true);
  let result: ProbeResult;
  try {
    // ffprobe can initialize a decoder during stream discovery. Cap it to one
    // thread so inspection respects the worker's bounded process budget.
    const probe = await boundedChild(
      ffprobePath,
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-show_format",
        "-show_streams",
        "-of",
        "json",
        "-threads:v",
        "1",
        "-i",
        inputPath,
      ],
      { timeoutMs: 20_000, maxOutputBytes: 2 * 1024 * 1024, cwd },
    );
    result = JSON.parse(probe.stdout) as ProbeResult;
  } catch (error) {
    if (error instanceof VideoProcessingError) {
      if (error.code === "media_tool_rejected_input")
        throw toolError("video_corrupt_or_unsupported", false, true);
      throw error;
    }
    throw toolError("video_probe_invalid", false, true);
  }
  const streams = result.streams ?? [];
  const videoStreams = streams.filter((stream) => stream.codec_type === "video");
  const audioStreams = streams.filter((stream) => stream.codec_type === "audio");
  if (
    streams.length < 1 ||
    streams.length > videoProcessingProfile.maximumStreams ||
    videoStreams.length !== 1 ||
    audioStreams.length > 1 ||
    streams.some((stream) => !["video", "audio"].includes(stream.codec_type ?? ""))
  )
    throw toolError("video_stream_layout_rejected", false, true);
  const video = videoStreams[0]!;
  const codec = video.codec_name ?? "";
  if (!videoCodecAllowlist.has(codec)) throw toolError("video_codec_unsupported", false, true);
  const audio = audioStreams[0];
  if (audio && !audioCodecAllowlist.has(audio.codec_name ?? ""))
    throw toolError("audio_codec_unsupported", false, true);
  const width = Number(video.width);
  const height = Number(video.height);
  const duration = Number(result.format?.duration);
  const rates = [
    parseVideoFrameRate(video.avg_frame_rate),
    parseVideoFrameRate(video.r_frame_rate),
  ].filter((candidate) => Number.isFinite(candidate) && candidate > 0);
  const rate = rates.length ? Math.max(...rates) : Number.NaN;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16)
    throw toolError("video_dimensions_invalid", false, true);
  if (
    width > videoProcessingProfile.maximumInputWidth ||
    height > videoProcessingProfile.maximumInputHeight
  )
    throw toolError("video_resolution_limit", false, true);
  if (
    !Number.isFinite(duration) ||
    duration < 0.25 ||
    duration > videoProcessingProfile.maximumDurationSeconds
  )
    throw toolError("video_duration_limit", false, true);
  if (!Number.isFinite(rate) || rate <= 0 || rate > videoProcessingProfile.maximumFrameRate)
    throw toolError("video_frame_rate_limit", false, true);
  const rotation = safeRotation(video);
  if (rotation === null) throw toolError("video_rotation_invalid", false, true);
  const normalizedWidth = rotation % 180 === 90 ? height : width;
  const normalizedHeight = rotation % 180 === 90 ? width : height;
  if (normalizedWidth / normalizedHeight > 3 || normalizedHeight / normalizedWidth > 3)
    throw toolError("video_aspect_ratio_rejected", false, true);
  const formatNames = (result.format?.format_name ?? "").split(",");
  const majorBrand = result.format?.tags?.["major_brand"]?.trim().toLowerCase();
  const ebmlDocType = formatNames.some((name) => name === "matroska" || name === "webm")
    ? await readEbmlDocType(inputPath)
    : null;
  const container =
    ebmlDocType === "webm"
      ? "webm"
      : formatNames.includes("mov") || formatNames.includes("mp4")
        ? majorBrand === "qt" || majorBrand?.startsWith("qt ")
          ? "mov"
          : "mp4"
        : null;
  const allowedFormat =
    container === "webm"
      ? ebmlDocType === "webm"
      : formatNames.some((name) => allowedContainerNames.has(name));
  if (!container || !allowedFormat) throw toolError("video_container_unsupported", false, true);
  return {
    probe: result,
    audioIndex: audio ? streams.indexOf(audio) : null,
    inspection: {
      processing_profile: videoProcessingProfile.version,
      container,
      video_codec: codec,
      audio_codec: audio?.codec_name ?? null,
      has_audio: Boolean(audio),
      width,
      height,
      duration_ms: Math.round(duration * 1000),
      frame_rate: Math.round(rate * 1000) / 1000,
      rotation_degrees: rotation,
    },
  };
}

async function hashFile(path: string) {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    size += chunk.length;
    if (size > videoProcessingProfile.maximumOutputBytes)
      throw toolError("derivative_size_limit", false, true);
    hash.update(chunk);
  }
  if (size === 0) throw toolError("derivative_empty", false, true);
  return { size, sha256Hex: hash.digest("hex") };
}

async function hashExecutable(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function probeDerivative(
  ffprobePath: string,
  path: string,
  cwd: string,
): Promise<ProbeResult> {
  // Keep derivative verification within the same bounded decoder budget.
  const { stdout } = await boundedChild(
    ffprobePath,
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file,pipe",
      "-show_format",
      "-show_streams",
      "-of",
      "json",
      "-threads:v",
      "1",
      "-i",
      path,
    ],
    { timeoutMs: 20_000, maxOutputBytes: 1024 * 1024, cwd },
  );
  return JSON.parse(stdout) as ProbeResult;
}

export async function inspectAndGenerateVideo(
  inputPath: string,
  workDir: string,
  tools: {
    ffmpegPath: string;
    ffprobePath: string;
  },
) {
  const { realWorkDir, realInput } = await ensureWorkerPaths(inputPath, workDir);
  const inputInfo = await stat(realInput);
  if (inputInfo.size > videoProcessingProfile.maximumInputBytes)
    throw toolError("input_size_limit", false, true);
  const { inspection: sourceInspection } = await inspectInput(
    tools.ffprobePath,
    realInput,
    realWorkDir,
    inputInfo.size,
  );
  const videoPath = join(realWorkDir, "video.webm.part");
  const posterPath = join(realWorkDir, "poster.jpg.part");
  const thumbnailPath = join(realWorkDir, "thumbnail.jpg.part");
  // Bundled worker deployments supply the absolute path explicitly because a
  // bundled module's import.meta.url no longer points into the source tree.
  const watermarkAsset =
    process.env["VIDEO_WATERMARK_ASSET_PATH"] ??
    new URL("../../public/favicon.svg", import.meta.url);
  const logoBytes = Buffer.from(
    (await readFile(watermarkAsset)).toString("utf8").replace(/\r\n/g, "\n"),
    "utf8",
  );
  const logoSha256 = createHash("sha256").update(logoBytes).digest("hex");
  if (logoSha256 !== videoWatermarkProfile.assetSha256Hex)
    throw toolError("watermark_brand_asset_digest_mismatch", false, true);
  const normalizedShortEdge = Math.min(sourceInspection.width, sourceInspection.height);
  const watermarkSize = Math.max(
    videoWatermarkProfile.minimumSizePixels,
    Math.min(
      videoWatermarkProfile.maximumSizePixels,
      Math.round(normalizedShortEdge * videoWatermarkProfile.sizeRatio),
    ),
  );
  const raster = await sharp(logoBytes)
    .resize(watermarkSize, watermarkSize, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let index = 3; index < raster.data.length; index += 4)
    raster.data[index] = Math.round(raster.data[index]! * videoWatermarkProfile.opacity);
  const watermarkPath = join(realWorkDir, "brand-watermark.png");
  await sharp(raster.data, {
    raw: { width: raster.info.width, height: raster.info.height, channels: 4 },
  })
    .png({ compressionLevel: 9, adaptiveFiltering: false, palette: false })
    .toFile(watermarkPath);
  const watermarkBytes = (await stat(watermarkPath)).size;
  if (
    watermarkBytes < 32 ||
    inputInfo.size + watermarkBytes >= videoProcessingProfile.maximumTemporaryBytes
  )
    throw toolError("temporary_storage_limit", false, true);
  const scaleFilter =
    "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2";
  const normalizedWidth =
    sourceInspection.rotation_degrees % 180 === 90
      ? sourceInspection.height
      : sourceInspection.width;
  const normalizedHeight =
    sourceInspection.rotation_degrees % 180 === 90
      ? sourceInspection.width
      : sourceInspection.height;
  const outputScale = Math.min(1, 1920 / normalizedWidth, 1080 / normalizedHeight);
  const expectedOutputWidth = Math.max(2, Math.floor((normalizedWidth * outputScale) / 2) * 2);
  const expectedOutputHeight = Math.max(2, Math.floor((normalizedHeight * outputScale) / 2) * 2);
  const watermarkLeft = Math.max(
    0,
    Math.floor(
      (expectedOutputWidth -
        watermarkSize -
        expectedOutputWidth * videoWatermarkProfile.safeMarginRatio) /
        2,
    ) * 2,
  );
  const watermarkTop = Math.max(
    0,
    Math.floor(
      (expectedOutputHeight -
        watermarkSize -
        expectedOutputHeight * videoWatermarkProfile.safeMarginRatio) /
        2,
    ) * 2,
  );
  const filter = `[0:v:0]${scaleFilter}[base];[1:v:0]format=rgba[mark];[base][mark]overlay=x=${watermarkLeft}:y=${watermarkTop}:format=auto:shortest=1,format=yuv420p[outv]`;
  const videoArgs = [
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-xerror",
    "-protocol_whitelist",
    "file,pipe",
    "-err_detect",
    "explode",
    "-threads:v",
    "1",
    "-filter_threads",
    "1",
    "-i",
    realInput,
    "-loop",
    "1",
    "-framerate",
    "1",
    "-i",
    watermarkPath,
    "-filter_complex_threads",
    "1",
    "-map",
    "[outv]",
    "-map",
    "0:a:0?",
    "-sn",
    "-dn",
    "-map_metadata",
    "-1",
    "-map_chapters",
    "-1",
    "-fflags",
    "+bitexact",
    "-filter_complex",
    filter,
    "-c:v",
    "libvpx-vp9",
    "-deadline",
    "good",
    "-cpu-used",
    "6",
    "-threads:v",
    "1",
    "-row-mt",
    "0",
    "-flags:v",
    "+bitexact",
    "-b:v",
    "0",
    "-crf",
    "35",
    "-c:a",
    "libopus",
    "-flags:a",
    "+bitexact",
    "-b:a",
    "96k",
    "-metadata",
    "creation_time=1970-01-01T00:00:00Z",
    "-fs",
    String(
      Math.min(
        videoProcessingProfile.maximumOutputBytes,
        videoProcessingProfile.maximumTemporaryBytes - inputInfo.size - watermarkBytes,
      ),
    ),
    "-f",
    "webm",
    videoPath,
  ];
  try {
    await boundedChild(tools.ffmpegPath, videoArgs, {
      timeoutMs: videoProcessingProfile.maximumWallTimeMs,
      maxOutputBytes: 64 * 1024,
      cwd: realWorkDir,
    });
  } catch (error) {
    if (error instanceof VideoProcessingError && error.code === "media_tool_rejected_input")
      throw new VideoProcessingError(
        "video_decode_or_transcode_failed",
        false,
        true,
        error.diagnostic,
      );
    throw error;
  }
  const outputProbe = await probeDerivative(tools.ffprobePath, videoPath, realWorkDir);
  const outputVideo = outputProbe.streams?.find((stream) => stream.codec_type === "video");
  const outputAudio = outputProbe.streams?.filter((stream) => stream.codec_type === "audio") ?? [];
  const outputDuration = Number(outputProbe.format?.duration);
  const width = Number(outputVideo?.width);
  const height = Number(outputVideo?.height);
  if (
    !outputProbe.format?.format_name?.split(",").includes("webm") ||
    outputVideo?.codec_name !== "vp9" ||
    outputAudio.length !== (sourceInspection.has_audio ? 1 : 0) ||
    (outputAudio.length === 1 && outputAudio[0]?.codec_name !== "opus") ||
    !Number.isInteger(width) ||
    width < 16 ||
    width > 1920 ||
    !Number.isInteger(height) ||
    height < 16 ||
    height > 1080 ||
    width !== expectedOutputWidth ||
    height !== expectedOutputHeight ||
    !Number.isFinite(outputDuration) ||
    outputDuration <= 0 ||
    Math.abs(outputDuration - sourceInspection.duration_ms / 1000) > 0.5
  )
    throw toolError("video_derivative_verification_failed", false, true);
  const videoBytes = (await stat(videoPath)).size;
  if (
    videoBytes > videoProcessingProfile.maximumOutputBytes ||
    inputInfo.size + watermarkBytes + videoBytes > videoProcessingProfile.maximumTemporaryBytes
  )
    throw toolError("temporary_storage_limit", false, true);

  const posterTime = Math.min(
    Math.max(outputDuration * 0.1, 0.05),
    Math.max(0.05, outputDuration - 0.05),
  );
  const posterBudget =
    videoProcessingProfile.maximumTemporaryBytes - inputInfo.size - watermarkBytes - videoBytes;
  if (posterBudget <= 0) throw toolError("temporary_storage_limit", false, true);
  const posterArgs = [
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-protocol_whitelist",
    "file,pipe",
    "-ss",
    posterTime.toFixed(3),
    "-threads:v",
    "1",
    "-i",
    videoPath,
    "-frames:v",
    "1",
    "-an",
    "-vf",
    "scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    "-q:v",
    "3",
    "-map_metadata",
    "-1",
    "-fflags",
    "+bitexact",
    "-flags:v",
    "+bitexact",
    "-threads",
    "1",
    "-fs",
    String(Math.min(videoProcessingProfile.maximumOutputBytes, posterBudget)),
    "-f",
    "image2",
    posterPath,
  ];
  await boundedChild(tools.ffmpegPath, posterArgs, {
    timeoutMs: 30_000,
    maxOutputBytes: 64 * 1024,
    cwd: realWorkDir,
  });
  const posterBytes = (await stat(posterPath)).size;
  if (
    posterBytes > videoProcessingProfile.maximumOutputBytes ||
    inputInfo.size + watermarkBytes + videoBytes + posterBytes >
      videoProcessingProfile.maximumTemporaryBytes
  )
    throw toolError("temporary_storage_limit", false, true);
  const thumbnailBudget =
    videoProcessingProfile.maximumTemporaryBytes -
    inputInfo.size -
    watermarkBytes -
    videoBytes -
    posterBytes;
  if (thumbnailBudget <= 0) throw toolError("temporary_storage_limit", false, true);
  const thumbnailArgs = [
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-protocol_whitelist",
    "file,pipe",
    "-ss",
    posterTime.toFixed(3),
    "-threads:v",
    "1",
    "-i",
    videoPath,
    "-frames:v",
    "1",
    "-an",
    "-vf",
    "scale=w='min(480,iw)':h='min(270,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    "-q:v",
    "4",
    "-map_metadata",
    "-1",
    "-fflags",
    "+bitexact",
    "-flags:v",
    "+bitexact",
    "-threads",
    "1",
    "-fs",
    String(Math.min(videoProcessingProfile.maximumOutputBytes, thumbnailBudget)),
    "-f",
    "image2",
    thumbnailPath,
  ];
  await boundedChild(tools.ffmpegPath, thumbnailArgs, {
    timeoutMs: 30_000,
    maxOutputBytes: 64 * 1024,
    cwd: realWorkDir,
  });

  const outputFiles = [videoPath, posterPath, thumbnailPath] as const;
  const outputStats = await Promise.all(outputFiles.map((path) => stat(path)));
  const totalTemporary =
    inputInfo.size + watermarkBytes + outputStats.reduce((sum, item) => sum + item.size, 0);
  if (totalTemporary > videoProcessingProfile.maximumTemporaryBytes)
    throw toolError("temporary_storage_limit", false, true);
  const videoMetadata = await hashFile(videoPath);
  const posterMetadata = await hashFile(posterPath);
  const thumbnailMetadata = await hashFile(thumbnailPath);
  const posterProbe = await probeDerivative(tools.ffprobePath, posterPath, realWorkDir);
  const thumbnailProbe = await probeDerivative(tools.ffprobePath, thumbnailPath, realWorkDir);
  const posterStream = posterProbe.streams?.find((stream) => stream.codec_type === "video");
  const thumbnailStream = thumbnailProbe.streams?.find((stream) => stream.codec_type === "video");
  const posterFormatValid =
    posterProbe.format?.format_name
      ?.split(",")
      .some((formatName) => allowedJpegDemuxerNames.has(formatName)) === true;
  const thumbnailFormatValid =
    thumbnailProbe.format?.format_name
      ?.split(",")
      .some((formatName) => allowedJpegDemuxerNames.has(formatName)) === true;
  const posterCodecValid = posterStream?.codec_name === "mjpeg";
  const thumbnailCodecValid = thumbnailStream?.codec_name === "mjpeg";
  const posterDiagnostic = [
    `poster_jpeg_demuxer=${posterFormatValid}`,
    `thumbnail_jpeg_demuxer=${thumbnailFormatValid}`,
    `poster_codec_mjpeg=${posterCodecValid}`,
    `thumbnail_codec_mjpeg=${thumbnailCodecValid}`,
  ].join(";");
  if (!posterFormatValid || !thumbnailFormatValid || !posterCodecValid || !thumbnailCodecValid) {
    throw new VideoProcessingError(
      "video_poster_verification_failed",
      false,
      true,
      posterDiagnostic,
    );
  }

  // Rename only inside the private job directory after full decode/probe/hash verification.
  const artifacts: VideoDerivative[] = [];
  const descriptors = [
    {
      temp: videoPath,
      final: join(realWorkDir, "video.webm"),
      variant: "video-stream" as const,
      mimeType: "video/webm" as const,
      metadata: videoMetadata,
      w: width,
      h: height,
      duration: Math.round(outputDuration * 1000),
    },
    {
      temp: posterPath,
      final: join(realWorkDir, "poster.jpg"),
      variant: "video-poster" as const,
      mimeType: "image/jpeg" as const,
      metadata: posterMetadata,
      w: Number(posterStream.width),
      h: Number(posterStream.height),
      duration: null,
    },
    {
      temp: thumbnailPath,
      final: join(realWorkDir, "thumbnail.jpg"),
      variant: "thumbnail" as const,
      mimeType: "image/jpeg" as const,
      metadata: thumbnailMetadata,
      w: Number(thumbnailStream.width),
      h: Number(thumbnailStream.height),
      duration: null,
    },
  ];
  for (const item of descriptors) {
    if (
      item.metadata.size > videoProcessingProfile.maximumOutputBytes ||
      item.w < 1 ||
      item.h < 1 ||
      item.w > 1920 ||
      item.h > 1080
    )
      throw toolError("video_derivative_bounds_invalid", false, true);
    if (!isInside(realWorkDir, item.final))
      throw toolError("derivative_path_rejected", false, true);
    await rename(item.temp, item.final);
    artifacts.push({
      variant: item.variant,
      filename: basename(item.final) as VideoDerivative["filename"],
      mimeType: item.mimeType,
      fileSizeBytes: item.metadata.size,
      sha256Hex: item.metadata.sha256Hex,
      width: item.w,
      height: item.h,
      durationMs: item.duration,
      localPath: item.final,
    });
  }
  return {
    inspection: {
      ...sourceInspection,
      processing_profile: videoProcessingProfile.version,
      width,
      height,
      duration_ms: Math.round(outputDuration * 1000),
      watermark: {
        profile: videoWatermarkProfile.version,
        asset_sha256_hex: videoWatermarkProfile.assetSha256Hex,
        opacity: videoWatermarkProfile.opacity,
        size_ratio: videoWatermarkProfile.sizeRatio,
        safe_margin_ratio: videoWatermarkProfile.safeMarginRatio,
        position: "bottom-right",
      },
    } satisfies VideoInspection,
    artifacts,
    temporaryBytes: totalTemporary,
  };
}

export async function createVideoJobDirectory(root: string) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink())
    throw toolError("worker_temp_root_invalid");
  await chmod(root, 0o700);
  const realRoot = await realpath(root);
  const jobDir = await mkdtemp(join(realRoot, "video-job-"));
  await chmod(jobDir, 0o700);
  return { path: await realpath(jobDir), root: realRoot };
}

export async function sha256File(path: string) {
  return (await hashFile(path)).sha256Hex;
}

export async function makeVideoJobKey(sourceSha256: string, variant: VideoDerivative["variant"]) {
  if (!/^[0-9a-f]{64}$/.test(sourceSha256)) throw toolError("source_hash_invalid", false, true);
  return createHash("sha256")
    .update(`${videoProcessingProfile.version}:${sourceSha256}:${variant}`)
    .digest("hex");
}
