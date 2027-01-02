import { strict as assert } from "node:assert";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID, createHmac, randomBytes, createHash } from "node:crypto";
import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { setTimeout as wait } from "node:timers/promises";
import postgres from "postgres";
import { createClient } from "@supabase/supabase-js";

const { chromium } = createRequire(import.meta.url)("playwright-core");
const baseURL = "http://127.0.0.1:4175";
const mailpitURL = "http://127.0.0.1:54324";
const hardenedContract = process.env.HARDENED_DATABASE_CONTRACT === "true";
const stackName = process.env.URBAN_BROWSER_STACK ?? "urban-stage";
const serverRpcDiagnostics = [];
const serverDiagnosticRemainders = new Set();
const videoWorkerDiagnostics = new WeakMap();
function testTotp(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret.replace(/=+$/, "").toUpperCase()]
    .map((symbol) => {
      const value = alphabet.indexOf(symbol);
      assert(value >= 0);
      return value.toString(2).padStart(5, "0");
    })
    .join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  return String((mac.readUInt32BE(mac[mac.length - 1] & 15) & 0x7fffffff) % 1000000).padStart(
    6,
    "0",
  );
}
function pngChunk(type, payload) {
  const name = Buffer.from(type);
  const body = Buffer.concat([name, payload]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(payload.length);
  return Buffer.concat([length, body, checksum]);
}
function onePixelPng(red, green, blue) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, red, green, blue, 255]))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}
const ready = "button[aria-label^='Open chat']:enabled";
const authClientReady = '[data-auth-client-ready="true"]';
const log = (message) => console.log("Browser acceptance |", message);
function runPrivateAttachmentInspection({ url, serviceRoleKey }) {
  if (
    !process.env.PRIVATE_ATTACHMENTS_SCAN_TMPDIR ||
    !process.env.PRIVATE_ATTACHMENTS_CLAMAV_VERSION
  )
    throw new Error("Pinned ClamAV worker environment is unavailable.");
  return execFileSync("bun", ["scripts/private-attachment-worker.ts"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: {
      ...process.env,
      URBAN_ENV: "test",
      SUPABASE_URL: url,
      PRIVATE_ATTACHMENTS_ENABLED: "true",
      PRIVATE_ATTACHMENTS_MANAGED_RPC_READY: "true",
      PRIVATE_ATTACHMENTS_SERVICE_ROLE_KEY: serviceRoleKey,
      PRIVATE_ATTACHMENTS_CREDENTIAL_APPROVED: "true",
      PRIVATE_ATTACHMENTS_ALLOW_SYNTHETIC_KEY_REUSE: "true",
      PRIVATE_ATTACHMENTS_SCANNER_READY: "true",
      PRIVATE_OPERATIONAL_ATTACHMENTS_READY: "true",
      MANAGED_UNIT_LIFECYCLE_RPC_READY: "true",
    },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 120_000,
    maxBuffer: 64 * 1024,
    windowsHide: true,
  });
}
async function waitForMediaLibraryRefresh(page) {
  await page.waitForFunction(() => {
    const region = document.querySelector('[aria-labelledby="media-library-heading"]');
    return region?.getAttribute("aria-busy") === "true";
  });
  await page.waitForFunction(() => {
    const region = document.querySelector('[aria-labelledby="media-library-heading"]');
    return region?.getAttribute("aria-busy") === "false";
  });
}
function sanitizeBrowserFailure(value) {
  return String(value)
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted-email]")
    .replace(
      /\b(?:Bearer\s+)?(?:eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_.-]+|sb_(?:secret|publishable)_[A-Za-z0-9_-]+)/gi,
      "[redacted-token]",
    )
    .replace(
      /\b(password|secret|token|api[_-]?key|authorization)\s*([:=])\s*[^\s,;)}]+/gi,
      "$1$2[redacted]",
    )
    .replace(/(https?:\/\/[^\s"'<>?#]+)\?[^\s"'<>]*/gi, "$1?[redacted-query]")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 500);
}
const browserDiagnostics = [];
function observeBrowserPage(page, viewport) {
  const record = (source, message) => {
    browserDiagnostics.push(`${viewport}px ${source}: ${sanitizeBrowserFailure(message)}`);
    if (browserDiagnostics.length > 12) browserDiagnostics.shift();
  };
  page.on("pageerror", (error) => record("pageerror", `${error.name}: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") record("console", message.text());
  });
  page.on("requestfailed", (request) => {
    let endpoint = "[invalid-url]";
    try {
      const url = new URL(request.url());
      endpoint = url.origin + url.pathname;
    } catch {
      // Keep a safe placeholder rather than logging a malformed request URL.
    }
    record(
      "requestfailed",
      `${request.method()} ${endpoint}: ${request.failure()?.errorText ?? "unknown failure"}`,
    );
  });
  page.on("response", async (response) => {
    if (response.status() < 400) return;
    const request = response.request();
    let endpoint = "[invalid-url]";
    try {
      const url = new URL(request.url());
      endpoint = url.origin + url.pathname;
    } catch {
      // Keep the diagnostic limited to a safe endpoint identifier.
    }
    const exportedFunction = serverFunctionExport(request);
    const diagnostic = `${request.method()} ${endpoint} status=${response.status()}${exportedFunction ? ` serverFn=${exportedFunction}` : ""}`;
    record("response", diagnostic);
    if (response.status() === 403 && endpoint.endsWith("/auth/v1/user")) {
      try {
        const payload = await response.json();
        const code =
          payload && typeof payload === "object" && "code" in payload
            ? String(payload.code)
            : "unavailable";
        record(
          "auth-rejection",
          `GET ${endpoint} status=403 code=${code.replace(/[^a-z0-9_-]/gi, "").slice(0, 48) || "unavailable"}`,
        );
      } catch {
        record("auth-rejection", `GET ${endpoint} status=403 code=unavailable`);
      }
    }
  });
}
function serverFunctionExport(request) {
  try {
    const encoded = new URL(request.url()).pathname.split("/").at(-1);
    if (!encoded) return null;
    const metadata = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    return typeof metadata.export === "string" ? metadata.export : null;
  } catch {
    return null;
  }
}
async function waitForConfirmationLink(email) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const inbox = await fetch(mailpitURL + "/api/v1/messages?limit=100");
    assert(inbox.ok, "Disposable Mailpit inbox is unavailable.");
    const summary = await inbox.json();
    const matching = summary.messages?.find((message) =>
      message.To?.some((recipient) => recipient.Address?.toLowerCase() === email.toLowerCase()),
    );
    if (matching?.ID) {
      const response = await fetch(
        mailpitURL + "/api/v1/message/" + encodeURIComponent(matching.ID),
      );
      assert(response.ok, "Disposable confirmation email could not be read.");
      const message = await response.json();
      const body = [message.HTML, message.Text]
        .filter((part) => typeof part === "string")
        .join("\n")
        .replace(/&amp;/gi, "&");
      const link = [...body.matchAll(/https?:\/\/[^\s"'<>]+/gi)]
        .map(([value]) => value)
        .find((value) => value.includes("/auth/v1/verify?"));
      if (link) return new URL(link);
    }
    await wait(250);
  }
  throw new Error("Synthetic registration confirmation email did not arrive in Mailpit.");
}
async function verifyVideoPlaybackAndSeek(video) {
  return video.evaluate(async (element) => {
    if (element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("video_data_timeout")), 15000);
        element.addEventListener(
          "loadeddata",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        element.addEventListener(
          "error",
          () => {
            clearTimeout(timer);
            reject(new Error("video_decode_failed"));
          },
          { once: true },
        );
      });
    }
    const duration = element.duration;
    if (!Number.isFinite(duration) || duration <= 0.5) throw new Error("video_duration_missing");
    element.muted = true;
    element.currentTime = 0;
    await element.play();
    await new Promise((resolve) => setTimeout(resolve, 350));
    const progressed = element.currentTime > 0.05;
    const seekTarget = Math.min(0.75, duration / 2);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("video_seek_timeout")), 5000);
      element.addEventListener(
        "seeked",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      element.currentTime = seekTarget;
    });
    const seeked = Math.abs(element.currentTime - seekTarget) < 0.25;
    element.pause();
    return { duration, progressed, seeked, readyState: element.readyState };
  });
}
let browser, server, videoWorker, database, rateServer;
const videoWorkerFailureCategories = new Map();
const videoWorkerLifecycles = new WeakMap();
let step = "isolation checks";
let diagnostic = "";
function cleanupWorkerEnvironment(lifecycle) {
  if (!lifecycle?.directory) return;
  const directory = resolve(lifecycle.directory);
  assert(
    dirname(directory) === resolve(tmpdir()) &&
      basename(directory).startsWith("urban-video-worker-env-"),
    "Synthetic worker temporary directory is outside its approved location.",
  );
  if (lifecycle.workerUser && process.platform !== "win32") {
    const uid = process.getuid?.();
    const gid = process.getgid?.();
    assert(Number.isInteger(uid) && Number.isInteger(gid), "CI worker identity is unavailable.");
    const ownedPaths = [lifecycle.home, lifecycle.cache, lifecycle.environmentFile].filter(
      (path) => path && existsSync(path),
    );
    if (ownedPaths.length) {
      execFileSync("sudo", ["-n", "chown", "-R", `${uid}:${gid}`, "--", ...ownedPaths], {
        stdio: "ignore",
      });
    }
  }
  rmSync(directory, { force: true, recursive: true });
  lifecycle.directory = undefined;
}
async function startSyntheticVideoWorker(apiUrl, serviceRoleKey) {
  if (!hardenedContract) return null;
  assert(process.env.FFMPEG_BIN && process.env.FFPROBE_BIN, "Pinned media tools are required.");
  const workerUser = process.env.VIDEO_WORKER_TEST_USER?.trim();
  const workerEnvironment = {
    URBAN_ENV: "test",
    SUPABASE_URL: apiUrl,
    PROPERTY_MEDIA_SERVICE_ROLE_KEY: serviceRoleKey,
    PROPERTY_MEDIA_CREDENTIAL_APPROVED: "true",
    VIDEO_WORKER_ENABLED: "true",
    VIDEO_WORKER_PROFILE: "v2-watermarked-favicon",
    VIDEO_WATERMARK_ASSET_PATH: fileURLToPath(new URL("../public/favicon.svg", import.meta.url)),
    VIDEO_WORKER_FFMPEG_BUILD: "n9.1-69-g8cae55430e",
    VIDEO_WORKER_ID: "ci-synthetic-video-worker",
    FFMPEG_BIN: process.env.FFMPEG_BIN,
    FFPROBE_BIN: process.env.FFPROBE_BIN,
    FFMPEG_SHA256: process.env.FFMPEG_SHA256,
    FFPROBE_SHA256: process.env.FFPROBE_SHA256,
  };
  // The browser and asynchronous worker share a per-UID RLIMIT_NPROC on Linux.
  // CI supplies a dedicated non-root identity, matching the deployed systemd unit.
  let bunExecutable = workerUser
    ? execFileSync("which", ["bun"], { encoding: "utf8" }).trim()
    : "bun";
  const lifecycle = {
    workerUser,
    detached: Boolean(workerUser),
    closed: false,
    directory: undefined,
    runtime: undefined,
    home: undefined,
    cache: undefined,
    bundle: undefined,
    environmentFile: undefined,
  };
  if (workerUser) {
    lifecycle.directory = mkdtempSync(join(tmpdir(), "urban-video-worker-env-"));
    try {
      chmodSync(lifecycle.directory, 0o711);
      lifecycle.runtime = join(lifecycle.directory, "runtime");
      mkdirSync(lifecycle.runtime, { mode: 0o755 });
      lifecycle.home = join(lifecycle.directory, "home");
      lifecycle.cache = join(lifecycle.home, ".cache");
      mkdirSync(lifecycle.home, { mode: 0o700 });
      mkdirSync(lifecycle.cache, { mode: 0o700 });
      workerEnvironment.VIDEO_WORKER_TEMP_DIR = join(lifecycle.home, "video-jobs");
      const accessibleBunExecutable = join(lifecycle.runtime, "bun");
      copyFileSync(bunExecutable, accessibleBunExecutable, constants.COPYFILE_EXCL);
      chmodSync(accessibleBunExecutable, 0o755);
      const accessibleFfmpeg = join(lifecycle.runtime, "ffmpeg");
      copyFileSync(workerEnvironment.FFMPEG_BIN, accessibleFfmpeg, constants.COPYFILE_EXCL);
      chmodSync(accessibleFfmpeg, 0o755);
      workerEnvironment.FFMPEG_BIN = accessibleFfmpeg;
      const accessibleFfprobe = join(lifecycle.runtime, "ffprobe");
      copyFileSync(workerEnvironment.FFPROBE_BIN, accessibleFfprobe, constants.COPYFILE_EXCL);
      chmodSync(accessibleFfprobe, 0o755);
      workerEnvironment.FFPROBE_BIN = accessibleFfprobe;
      const accessibleWatermark = join(lifecycle.runtime, "watermark.svg");
      copyFileSync(
        workerEnvironment.VIDEO_WATERMARK_ASSET_PATH,
        accessibleWatermark,
        constants.COPYFILE_EXCL,
      );
      chmodSync(accessibleWatermark, 0o644);
      workerEnvironment.VIDEO_WATERMARK_ASSET_PATH = accessibleWatermark;
      lifecycle.bundle = join(lifecycle.runtime, "video-processing-worker.js");
      try {
        execFileSync(
          bunExecutable,
          [
            "build",
            "scripts/video-processing-worker.ts",
            "--target=bun",
            "--packages=bundle",
            "--outfile",
            lifecycle.bundle,
          ],
          {
            cwd: new URL("../", import.meta.url),
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
      } catch (error) {
        const output = [error?.stderr, error?.stdout]
          .map((value) => (Buffer.isBuffer(value) ? value.toString("utf8") : String(value ?? "")))
          .join("\n");
        const diagnostic = output
          .split(/\r?\n/)
          .filter((line) => /^\s*error:/i.test(line))
          .map((line) => line.replace(/(?:[A-Za-z]:\\|\/)[^\s:]+/g, "<path>").trim())
          .join(" ")
          .slice(0, 500);
        const failure = diagnostic || `exit_${error?.status ?? "unknown"}`;
        throw new Error(`Synthetic video worker bundling failed (${failure}).`);
      }
      chmodSync(lifecycle.bundle, 0o644);
      bunExecutable = accessibleBunExecutable;
      workerEnvironment.HOME = lifecycle.home;
      workerEnvironment.XDG_CACHE_HOME = lifecycle.cache;
      lifecycle.environmentFile = join(lifecycle.directory, "worker-env.json");
      writeFileSync(lifecycle.environmentFile, JSON.stringify(workerEnvironment), {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600,
      });
      execFileSync(
        "sudo",
        ["-n", "chown", workerUser, lifecycle.home, lifecycle.cache, lifecycle.environmentFile],
        {
          stdio: "ignore",
        },
      );
      const workerPreflight = [
        "import errno,json,os,subprocess,sys",
        "try:",
        "    with open(sys.argv[1], encoding='utf-8') as source: env=json.load(source)",
        "except OSError as error:",
        "    code='worker_environment_file_permission_denied' if error.errno==errno.EACCES else 'worker_environment_file_unavailable'",
        "except Exception:",
        "    code='worker_environment_file_invalid'",
        "else:",
        "    root,runtime,bundle,bun,ffmpeg,ffprobe,temp_root,watermark=sys.argv[2:]",
        "    if not os.access(root, os.X_OK): code='worker_runtime_directory_traverse_denied'",
        "    elif os.access(root, os.R_OK): code='worker_runtime_directory_listing_allowed'",
        "    elif not os.access(runtime, os.R_OK|os.X_OK): code='worker_runtime_directory_access_denied'",
        "    elif not os.access(bundle, os.R_OK): code='worker_bundle_read_denied'",
        "    elif not os.access(ffmpeg, os.R_OK|os.X_OK) or not os.access(ffprobe, os.R_OK|os.X_OK): code='worker_media_tool_access_denied'",
        "    elif not os.access('/usr/bin/prlimit', os.R_OK|os.X_OK): code='worker_resource_limiter_access_denied'",
        "    elif not os.path.isfile(watermark) or not os.access(watermark, os.R_OK): code='worker_watermark_asset_access_denied'",
        "    elif not os.access(env.get('HOME',''), os.W_OK|os.X_OK): code='worker_home_access_denied'",
        "    elif not os.access(env.get('XDG_CACHE_HOME',''), os.W_OK|os.X_OK): code='worker_cache_access_denied'",
        "    elif os.path.lexists(temp_root): code='worker_temp_root_collision'",
        "    else:",
        "        try:",
        "            os.mkdir(temp_root,0o700)",
        "            os.rmdir(temp_root)",
        "        except PermissionError: code='worker_temp_root_permission_denied'",
        "        except Exception: code='worker_temp_root_check_failed'",
        "        else:",
        "          try:",
        "            result=subprocess.run([bun,'--eval','process.exit(0)'], cwd=root, env=env, capture_output=True, timeout=10)",
        "            code='worker_bun_runtime_check_failed' if result.returncode!=0 else None",
        "            if code is None:",
        "              probe_env=dict(env)",
        "              probe_env.pop('PROPERTY_MEDIA_SERVICE_ROLE_KEY',None)",
        "              result=subprocess.run([bun,'run',bundle], cwd=runtime, env=probe_env, capture_output=True, timeout=10)",
        "              output=(result.stdout+result.stderr).decode('utf-8','replace')",
        "              code='worker_preflight_ready' if 'worker_configuration_missing_property_media_service_role_key' in output else ('worker_bundle_entry_missing' if 'module not found' in output.lower() or 'cannot find module' in output.lower() else 'worker_bundle_entrypoint_unexpected')",
        "          except PermissionError: code='worker_bun_runtime_permission_denied'",
        "          except FileNotFoundError: code='worker_runtime_path_missing'",
        "          except Exception: code='worker_runtime_preflight_failed'",
        "print(json.dumps({'event':'video_worker_preflight','code':code}))",
      ].join("\n");
      const preflightOutput = execFileSync(
        "sudo",
        [
          "-n",
          "--user",
          workerUser,
          "--",
          "python3",
          "-c",
          workerPreflight,
          lifecycle.environmentFile,
          lifecycle.directory,
          lifecycle.runtime,
          lifecycle.bundle,
          bunExecutable,
          accessibleFfmpeg,
          accessibleFfprobe,
          workerEnvironment.VIDEO_WORKER_TEMP_DIR,
          accessibleWatermark,
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      );
      const preflight = JSON.parse(preflightOutput.trim());
      assert(
        preflight.event === "video_worker_preflight" && preflight.code === "worker_preflight_ready",
        `Synthetic video worker preflight failed (${preflight.code ?? "invalid_result"}).`,
      );
    } catch (error) {
      try {
        cleanupWorkerEnvironment(lifecycle);
      } catch {
        throw new Error("Synthetic video worker temporary environment cleanup failed.");
      }
      throw error;
    }
  }
  const workerLauncher = [
    "import errno,json,os,sys",
    "try:",
    "    with open(sys.argv[1], encoding='utf-8') as source: env=json.load(source)",
    "except OSError as error:",
    "    code='worker_environment_file_permission_denied' if error.errno==errno.EACCES else ('worker_environment_file_missing' if error.errno==errno.ENOENT else 'worker_environment_file_os_error')",
    "    print(json.dumps({'event':'video_worker_launcher_failed','code':code}), file=sys.stderr)",
    "    sys.exit(126)",
    "except Exception:",
    "    print(json.dumps({'event':'video_worker_launcher_failed','code':'worker_environment_file_invalid'}), file=sys.stderr)",
    "    sys.exit(126)",
    "try:",
    "    os.execve(sys.argv[2], [sys.argv[2], 'run', *sys.argv[3:]], env)",
    "except OSError as error:",
    "    code='worker_executable_permission_denied' if error.errno==errno.EACCES else ('worker_executable_path_missing' if error.errno==errno.ENOENT else 'worker_exec_os_error')",
    "    print(json.dumps({'event':'video_worker_launcher_failed','code':code}), file=sys.stderr)",
    "    sys.exit(126)",
  ].join("\n");
  const command = workerUser ? "sudo" : "bun";
  const args = workerUser
    ? [
        "-n",
        "--user",
        workerUser,
        "--",
        "python3",
        "-c",
        workerLauncher,
        lifecycle.environmentFile,
        bunExecutable,
        lifecycle.bundle,
      ]
    : ["scripts/video-processing-worker.ts"];
  const child = spawn(command, args, {
    cwd: workerUser ? lifecycle.runtime : new URL("../", import.meta.url),
    env: workerUser
      ? { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin" }
      : workerEnvironment,
    stdio: ["ignore", "pipe", "pipe"],
    detached: Boolean(workerUser),
  });
  videoWorkerLifecycles.set(child, lifecycle);
  const workerDiagnostics = {
    stopCode: null,
    lastJobFailure: null,
    lastJobFailureStage: null,
    lastCleanupFailure: null,
    exitCode: null,
    signal: null,
  };
  videoWorkerDiagnostics.set(child, workerDiagnostics);
  return await new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    let pending = "";
    let stdoutLogBuffer = "";
    let stderrLogBuffer = "";
    let startupFailureCode = null;
    let startupFailureDetail = null;
    let structuredStartupFailureCode = false;
    const captureFailureEvents = (buffer, text) => {
      const combined = (buffer + text).slice(-8192);
      const lines = combined.split(/\r?\n/);
      const remainder = lines.pop() ?? "";
      if (!startupFailureDetail) {
        const detail = [...lines, remainder].find((line) =>
          /eacces|permission denied|cannot find module|module not found/i.test(line),
        );
        if (detail) {
          startupFailureDetail = detail
            .replace(/(?:[A-Za-z]:\\|\/)[^\s:]+/g, (path) => {
              const moduleIndex = path.indexOf("/node_modules/");
              if (moduleIndex >= 0) return "<node_modules>/" + path.slice(moduleIndex + 14);
              return "<path>/" + path.split(/[\\/]/).at(-1);
            })
            .replace(
              /(password|secret|token|authorization|key)\s*[:=]\s*[^\s,;]+/gi,
              "$1=<redacted>",
            )
            .replace(/\s+/g, " ")
            .slice(0, 180);
        }
      }
      for (const line of lines) {
        try {
          const event = JSON.parse(line);
          if (
            ["video_worker_stopped", "video_worker_launcher_failed"].includes(event.event) &&
            typeof event.code === "string" &&
            /^[a-z0-9_-]{1,80}$/.test(event.code)
          ) {
            startupFailureCode = event.code;
            structuredStartupFailureCode = true;
            workerDiagnostics.stopCode = event.code;
          }
          if (
            event.event === "video_job_failed" &&
            typeof event.code === "string" &&
            /^[a-z0-9_-]{1,80}$/.test(event.code)
          ) {
            workerDiagnostics.lastJobFailure = event.code;
            if (
              [
                "source_download",
                "inspect_and_generate",
                "derivative_catalog_stage",
                "derivative_storage_upload",
                "job_completion",
              ].includes(event.stage)
            ) {
              workerDiagnostics.lastJobFailureStage = event.stage;
            }
          }
          if (
            event.event === "video_cleanup_failed" &&
            typeof event.code === "string" &&
            /^[a-z0-9_-]{1,80}$/.test(event.code)
          ) {
            workerDiagnostics.lastCleanupFailure = event.code;
          }
          if (
            event.event === "video_job_failed" &&
            typeof event.job_id === "string" &&
            [
              "thread_limit",
              "memory_limit",
              "resource_limit",
              "decoder_failure",
              "encoder_failure",
              "filesystem_failure",
              "other_tool_failure",
            ].includes(event.diagnostic_category)
          ) {
            videoWorkerFailureCategories.set(event.job_id, event.diagnostic_category);
            while (videoWorkerFailureCategories.size > 16)
              videoWorkerFailureCategories.delete(videoWorkerFailureCategories.keys().next().value);
          }
        } catch {
          // Worker output is not surfaced unless it matches the fixed diagnostic event schema.
        }
      }
      const lowerText = combined.toLowerCase();
      if (!structuredStartupFailureCode) {
        if (lowerText.includes("not allowed to preserve the following environment variables"))
          startupFailureCode = "sudo_environment_preservation_denied";
        else if (lowerText.includes("a password is required"))
          startupFailureCode = "sudo_noninteractive_authentication_failed";
        else if (lowerText.includes("unknown user") || lowerText.includes("user does not exist"))
          startupFailureCode = "video_worker_account_missing";
        else if (lowerText.includes("command not found"))
          startupFailureCode = "worker_launcher_not_found";
        else if (lowerText.includes("unable to execute") && lowerText.includes("permission denied"))
          startupFailureCode = "worker_launcher_exec_permission_denied";
        else if (lowerText.includes("permission denied") || lowerText.includes("eacces")) {
          const deniedOperation = lowerText.match(
            /eacces:\s*permission denied,\s*(open|mkdir|scandir|spawn|access|rename|unlink|chdir|execve)\b/,
          );
          startupFailureCode = deniedOperation
            ? `worker_${deniedOperation[1]}_permission_denied`
            : "worker_startup_permission_denied";
        } else if (lowerText.includes("no such file or directory") || lowerText.includes("enoent"))
          startupFailureCode = "worker_startup_path_missing";
        else if (
          lowerText.includes("cannot find module") ||
          lowerText.includes("failed to resolve") ||
          lowerText.includes("module not found")
        )
          startupFailureCode = "worker_runtime_module_load_failed";
        else if (lowerText.includes("sudo:")) startupFailureCode = "sudo_startup_failed";
        else if (!startupFailureCode && combined.trim())
          startupFailureCode = "worker_startup_stderr_unclassified";
      }
      return remainder;
    };
    const finish = (error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) {
        reject(error);
      } else {
        if (lifecycle.environmentFile && existsSync(lifecycle.environmentFile)) {
          rmSync(lifecycle.environmentFile, { force: true });
          lifecycle.environmentFile = undefined;
        }
        resolve(child);
      }
    };
    child.stdout.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      pending = (pending + text).slice(-4096);
      stdoutLogBuffer = captureFailureEvents(stdoutLogBuffer, text);
      if (pending.includes('"event":"video_worker_ready"')) finish(null);
    });
    child.stderr.on("data", (chunk) => {
      stderrLogBuffer = captureFailureEvents(stderrLogBuffer, chunk.toString("utf8"));
    });
    child.once("error", () => {
      startupFailureCode ??= "synthetic_video_worker_spawn_failed";
    });
    // Wait for stdio to drain before reading the worker's safe structured stop code.
    child.once("close", (code) => {
      lifecycle.closed = true;
      workerDiagnostics.exitCode = code;
      workerDiagnostics.signal = child.signalCode;
      if (settled) return;
      try {
        cleanupWorkerEnvironment(lifecycle);
      } catch {
        finish(
          new Error(
            "Synthetic video worker exited and its temporary environment could not be reclaimed.",
          ),
        );
        return;
      }
      finish(
        new Error(
          `Synthetic video worker exited before readiness (${code}` +
            (startupFailureCode ? `; safe diagnostic: ${startupFailureCode}` : "") +
            (startupFailureDetail ? `; detail: ${startupFailureDetail}` : "") +
            ").",
        ),
      );
    });
    timer = setTimeout(() => {
      startupFailureCode ??= "synthetic_video_worker_readiness_timeout";
      signalChild(child, "SIGKILL");
    }, 30_000);
  });
}
function signalChild(child, signal) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    const lifecycle = videoWorkerLifecycles.get(child);
    if (lifecycle?.detached && child.pid && process.platform !== "win32")
      process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch (error) {
    if (error?.code !== "ESRCH") throw error;
  }
}
async function stopChild(child) {
  if (!child) return;
  const lifecycle = videoWorkerLifecycles.get(child);
  if (lifecycle && !lifecycle.closed) {
    const closed = new Promise((resolve) => child.once("close", resolve));
    if (child.exitCode === null && child.signalCode === null) signalChild(child, "SIGTERM");
    const timer = setTimeout(() => signalChild(child, "SIGKILL"), 10_000);
    await closed;
    clearTimeout(timer);
  }
  if (lifecycle?.directory) cleanupWorkerEnvironment(lifecycle);
  videoWorkerLifecycles.delete(child);
}
try {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  const root = process.env.RUNNER_TEMP;
  assert(root);
  assert.match(stackName, /^urban-stage(?:-hardened)?$/);
  step = "read disposable stack status";
  const settings = JSON.parse(
    execFileSync(root + "/supabase", ["status", "-o", "json"], {
      cwd: join(root, stackName),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
  const { API_URL, DB_URL, ANON_KEY, SERVICE_ROLE_KEY } = settings;
  step = "verify disposable connection addresses";
  assert(API_URL === "http://127.0.0.1:54321" && ANON_KEY && SERVICE_ROLE_KEY);
  const connection = new URL(DB_URL);
  assert(
    connection.protocol.startsWith("postgres") &&
      connection.host === "127.0.0.1:54322" &&
      connection.pathname === "/postgres" &&
      !connection.search,
  );
  database = postgres(DB_URL, { max: 1, onnotice: () => {} });
  assert(
    (
      await database`select to_regclass('public.bookings') is null and not exists(select 1 from auth.users) as empty`
    )[0].empty,
  );
  step = hardenedContract ? "load hardened test contract" : "load baseline test schema";
  await database.unsafe(
    readFileSync(
      new URL("../drizzle/migrations/0000_core_booking_platform.sql", import.meta.url),
      "utf8",
    ),
  );
  if (hardenedContract) {
    for (const proposal of [
      "001_access_contract.sql",
      "002_owner_controls.sql",
      "003_guest_arrival.sql",
      "012_hosted_access_helpers.sql",
      "014_vendor_application_foundation.sql",
      "022_guest_stay_change_requests.sql",
      "023_transactional_staff_stay_operations.sql",
      "025_housekeeping_maintenance_operations.sql",
      "027_unit_operation_assignee_directory.sql",
      "033_unit_operations_lifecycle_and_guest_requests.sql",
      "034_advanced_property_operations_and_guest_privacy.sql",
      "011_media_library_schema.sql",
      "035_property_gallery_lifecycle.sql",
      "036_central_media_library_bridge.sql",
      "037_central_cms_media_cleanup.sql",
      "038_unit_gallery_lifecycle.sql",
      "039_private_property_video_intake.sql",
      "040_video_processing_worker.sql",
      "041_video_publication_captions_watermark.sql",
      "042_remote_media_import_queue.sql",
      "043_video_external_embedding.sql",
      "044_private_attachment_lifecycle.sql",
      "045_clamav_inspection_and_operational_attachments.sql",
      "046_vendor_application_private_documents.sql",
      "047_review_evidence_moderation.sql",
    ]) {
      await database.unsafe(
        readFileSync(new URL("../docs/managed-proposals/" + proposal, import.meta.url), "utf8"),
      );
    }
    await database`update public.private_attachment_settings
      set enabled=true,operational_contexts_enabled=true where singleton`;
    await database`update public.private_attachment_policies set enabled=true
      where context_kind in ('unit_task','guest_service_request','vendor_application')`;
    await database`update public.private_attachment_settings
      set vendor_documents_enabled=true,review_evidence_enabled=true where singleton`;
    await database`update public.private_attachment_policies set enabled=true
      where context_kind='review_evidence'`;
    const [reviewGate] = await database`
      select s.review_evidence_enabled as setting_enabled,p.enabled as policy_enabled
      from public.private_attachment_settings s
      join public.private_attachment_policies p on p.context_kind='review_evidence'
      where s.singleton
    `;
    assert.equal(reviewGate?.setting_enabled, true, "hardened review evidence setting is explicit");
    assert.equal(reviewGate?.policy_enabled, true, "hardened review evidence policy is explicit");
  }
  await database`notify pgrst,'reload schema'`;
  log(hardenedContract ? "hardened proposed database contract loaded" : "baseline database loaded");
  const destination = randomUUID();
  const property = randomUUID();
  const primaryUnit = randomUUID();
  await database`insert into destinations(id,name,slug,country,timezone) values(${destination},'QA','qa','Test','UTC')`;
  await database`insert into properties(id,name,slug,property_type,destination_id,timezone,currency) values(${property},'QA stay','qa-stay','loft',${destination},'UTC','PHP')`;
  await database`insert into units(id,property_id,name,base_price_minor)
    values(${primaryUnit},${property},'QA unit',10000)`;
  await database`update properties set status='published',is_featured=true where id=${property}`;
  rateServer = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/v2/rates") {
      response.writeHead(404).end();
      return;
    }
    const base = (url.searchParams.get("base") ?? "").toUpperCase();
    const quotes = (url.searchParams.get("quotes") ?? "")
      .split(",")
      .map((code) => code.toUpperCase());
    const date = new Date().toISOString().slice(0, 10);
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify(
        quotes.map((quote) => ({
          date,
          base,
          quote,
          rate: quote === "USD" ? 0.0175 : quote === "EUR" ? 0.016 : 1.25,
        })),
      ),
    );
  });
  await new Promise((resolve, reject) => {
    rateServer.once("error", reject);
    rateServer.listen(0, "127.0.0.1", resolve);
  });
  const rateAddress = rateServer.address();
  assert(rateAddress && typeof rateAddress === "object");
  const rateApi = "http://127.0.0.1:" + rateAddress.port;
  const auth = createClient(API_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const listedBuckets = await auth.storage.listBuckets();
  assert.equal(listedBuckets.error, null, "Could not inspect disposable storage buckets.");
  const propertyBucket = listedBuckets.data.find((bucket) => bucket.name === "property-images");
  if (propertyBucket) {
    assert.equal(propertyBucket.public, false, "Property image bucket must remain private.");
    if (hardenedContract) {
      const configured = await auth.storage.updateBucket("property-images", {
        public: false,
        fileSizeLimit: 25 * 1024 * 1024,
        allowedMimeTypes: [
          "image/jpeg",
          "image/png",
          "image/webp",
          "video/mp4",
          "video/quicktime",
          "video/webm",
        ],
      });
      assert.equal(
        configured.error,
        null,
        "Could not configure the disposable private video bucket.",
      );
      const refreshed = await auth.storage.getBucket("property-images");
      assert.equal(refreshed.data?.public, false);
      assert.equal(refreshed.data?.file_size_limit, 25 * 1024 * 1024);
      assert.deepEqual(refreshed.data?.allowed_mime_types?.toSorted(), [
        "image/jpeg",
        "image/png",
        "image/webp",
        "video/mp4",
        "video/quicktime",
        "video/webm",
      ]);
    } else {
      assert.equal(propertyBucket.file_size_limit, 5 * 1024 * 1024);
      assert.deepEqual(propertyBucket.allowed_mime_types?.toSorted(), [
        "image/jpeg",
        "image/png",
        "image/webp",
      ]);
    }
  } else {
    const createdBucket = await auth.storage.createBucket("property-images", {
      public: false,
      fileSizeLimit: hardenedContract ? 25 * 1024 * 1024 : 5 * 1024 * 1024,
      allowedMimeTypes: hardenedContract
        ? ["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "video/webm"]
        : ["image/jpeg", "image/png", "image/webp"],
    });
    assert.equal(
      createdBucket.error,
      null,
      "Could not create private disposable property image bucket.",
    );
  }
  const cmsMediaBucket = listedBuckets.data.find((bucket) => bucket.name === "cms-media");
  if (cmsMediaBucket) {
    assert.equal(cmsMediaBucket.public, false, "CMS media bucket must remain private.");
    assert.equal(cmsMediaBucket.file_size_limit, 5 * 1024 * 1024);
    assert.deepEqual(cmsMediaBucket.allowed_mime_types?.toSorted(), [
      "image/jpeg",
      "image/png",
      "image/webp",
    ]);
  } else {
    const createdBucket = await auth.storage.createBucket("cms-media", {
      public: false,
      fileSizeLimit: 5 * 1024 * 1024,
      allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
    });
    assert.equal(
      createdBucket.error,
      null,
      "Could not create private disposable CMS media bucket.",
    );
  }
  server = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "dev",
      "--host",
      "127.0.0.1",
      "--port",
      "4175",
      "--strictPort",
    ],
    {
      cwd: new URL("../", import.meta.url),
      env: {
        ...process.env,
        URBAN_ENV: "test",
        STAFF_REQUIRE_MFA: "true",
        SUPABASE_URL: API_URL,
        VITE_SUPABASE_URL: API_URL,
        SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
        PROPERTY_MEDIA_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
        PROPERTY_MEDIA_CREDENTIAL_APPROVED: "true",
        PROPERTY_MEDIA_ALLOW_SYNTHETIC_KEY_REUSE: "true",
        PRIVATE_ATTACHMENTS_ENABLED: hardenedContract ? "true" : "false",
        PRIVATE_ATTACHMENTS_MANAGED_RPC_READY: hardenedContract ? "true" : "false",
        PRIVATE_ATTACHMENTS_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
        PRIVATE_ATTACHMENTS_CREDENTIAL_APPROVED: hardenedContract ? "true" : "false",
        PRIVATE_ATTACHMENTS_ALLOW_SYNTHETIC_KEY_REUSE: "true",
        PRIVATE_ATTACHMENTS_SCANNER_READY: hardenedContract ? "true" : "false",
        PRIVATE_OPERATIONAL_ATTACHMENTS_READY: hardenedContract ? "true" : "false",
        MANAGED_VENDOR_APPLICATION_RPC_READY: hardenedContract ? "true" : "false",
        PRIVATE_VENDOR_DOCUMENTS_READY: hardenedContract ? "true" : "false",
        MANAGED_REVIEW_EVIDENCE_RPC_READY: hardenedContract ? "true" : "false",
        PRIVATE_REVIEW_EVIDENCE_READY: hardenedContract ? "true" : "false",
        MANAGED_UNIT_OPERATIONS_RPC_READY: hardenedContract ? "true" : "false",
        MANAGED_UNIT_LIFECYCLE_RPC_READY: hardenedContract ? "true" : "false",
        MANAGED_UNIT_ADVANCED_OPERATIONS_READY: hardenedContract ? "true" : "false",
        MANAGED_UNIT_ASSIGNMENT_DIRECTORY_READY: hardenedContract ? "true" : "false",
        MANAGED_BOOKING_OPERATIONS_RPC_READY: hardenedContract ? "true" : "false",
        VITE_MANAGED_UNIT_GUEST_OPERATIONS_RPC_READY: hardenedContract ? "true" : "false",
        VITE_CHAT_ATTACHMENTS: hardenedContract ? "true" : "false",
        PROPERTY_GALLERY_MANAGED_RPC_READY: hardenedContract ? "true" : "false",
        PROPERTY_VIDEO_MANAGED_RPC_READY: hardenedContract ? "true" : "false",
        PROPERTY_VIDEO_UPLOADS_ENABLED: hardenedContract ? "true" : "false",
        VIDEO_WORKER_ENABLED: hardenedContract ? "true" : "false",
        VIDEO_WORKER_PROFILE: hardenedContract ? "v2-watermarked-favicon" : "",
        VIDEO_WATERMARK_ASSET_PATH: fileURLToPath(
          new URL("../public/favicon.svg", import.meta.url),
        ),
        VIDEO_PUBLICATION_ENABLED: hardenedContract ? "true" : "false",
        VIDEO_EXTERNAL_EMBED_ENABLED: hardenedContract ? "true" : "false",
        VIDEO_WORKER_FFMPEG_BUILD: hardenedContract ? "n9.1-69-g8cae55430e" : "",
        PROPERTY_MEDIA_UPLOAD_SIGNING_KEY: randomBytes(32).toString("base64url"),
        PROPERTY_UPLOADS_ENABLED: "true",
        CMS_MEDIA_UPLOADS_ENABLED: "true",
        CMS_MEDIA_CLEANUP_ENABLED: "true",
        SUPABASE_PUBLISHABLE_KEY: ANON_KEY,
        VITE_SUPABASE_PUBLISHABLE_KEY: ANON_KEY,
        SUPABASE_PROJECT_ID: "local",
        VITE_SUPABASE_PROJECT_ID: "local",
        URBAN_EXPECTED_DATABASE_PROJECT_ID: "local",
        URBAN_EXPECTED_DATABASE_HOST: "127.0.0.1",
        MANAGED_CONVERSATION_RPC_READY: hardenedContract ? "true" : "false",
        PAYMONGO_SANDBOX_ENABLED: "false",
        CURRENCY_CONVERSION_ENABLED: "true",
        FRANKFURTER_API_BASE_URL: rateApi,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const collectServerDiagnostics = (stream) => {
    let remainder = "";
    stream?.setEncoding("utf8");
    stream?.on("data", (chunk) => {
      remainder += chunk;
      const lines = remainder.split(/\r?\n/);
      remainder = lines.pop() ?? "";
      for (const line of lines) {
        const match = line.match(
          /media_rpc_failure name=([A-Za-z0-9_]{1,80}) code=([A-Z0-9_]{1,32})/,
        );
        if (!match) continue;
        serverRpcDiagnostics.push(`rpc=${match[1]} code=${match[2]}`);
        if (serverRpcDiagnostics.length > 12) serverRpcDiagnostics.shift();
      }
      if (remainder.length > 2048) remainder = remainder.slice(-2048);
    });
    serverDiagnosticRemainders.add(() => {
      const match = remainder.match(
        /media_rpc_failure name=([A-Za-z0-9_]{1,80}) code=([A-Z0-9_]{1,32})/,
      );
      if (!match) return;
      serverRpcDiagnostics.push(`rpc=${match[1]} code=${match[2]}`);
      if (serverRpcDiagnostics.length > 12) serverRpcDiagnostics.shift();
      remainder = "";
    });
  };
  collectServerDiagnostics(server.stdout);
  collectServerDiagnostics(server.stderr);
  step = "isolated app startup";
  for (let attempt = 0; attempt < 90; attempt++) {
    if (
      await fetch(baseURL + "/auth")
        .then((response) => response.ok)
        .catch(() => false)
    )
      break;
    assert(attempt < 89 && server.exitCode === null);
    await wait(1000);
  }
  if (hardenedContract) {
    step = "synthetic isolated video worker startup";
    videoWorker = await startSyntheticVideoWorker(API_URL, SERVICE_ROLE_KEY);
    log(
      "isolated video worker ready with pinned FFmpeg/FFprobe and disposable service credentials",
    );
  }
  step = "Chrome launch";
  browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--renderer-process-limit=2", "--disable-gpu"],
  });
  step = "responsive homepage viewport acceptance";
  const viewportPage = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  observeBrowserPage(viewportPage, 1280);
  await viewportPage.route("**/*", (route) =>
    [baseURL, API_URL].includes(new URL(route.request().url()).origin)
      ? route.continue()
      : route.abort(),
  );
  await viewportPage.goto(baseURL + "/", { waitUntil: "domcontentloaded" });
  await viewportPage.locator(".home-hero__title").waitFor();
  await viewportPage.locator('form[aria-label="Find a stay"]').waitFor();
  await viewportPage.locator(ready).waitFor();
  step = "open desktop currency selector";
  await viewportPage.getByRole("button", { name: "Choose display currency" }).click();
  step = "search desktop display currencies";
  const currencySearch = viewportPage.getByPlaceholder("Search currency or country");
  await currencySearch.waitFor({ state: "visible" });
  assert.equal(await currencySearch.getAttribute("aria-label"), "Search currencies");
  await currencySearch.fill("USD");
  await viewportPage.locator("[cmdk-item]").filter({ hasText: "USD" }).click();
  await viewportPage.getByText("estimate", { exact: true }).first().waitFor();
  assert.equal(
    await viewportPage.evaluate(() => localStorage.getItem("urban.display-currency.v1")),
    "USD",
  );
  assert((await viewportPage.getByText("Original:").count()) > 0);
  log("searchable display currency, saved preference, and original-currency estimate passed");
  const homepageViewports = [
    [1280, 720],
    [1366, 768],
    [1440, 900],
    [1536, 864],
    [1920, 1080],
    [320, 568],
    [360, 800],
    [375, 812],
    [390, 844],
    [412, 915],
    [430, 932],
    [768, 1024],
    [820, 1180],
    [1024, 768],
  ];
  for (const [width, height] of homepageViewports) {
    await viewportPage.setViewportSize({ width, height });
    if (width === 320) {
      await viewportPage
        .locator('[data-chat-overlaps-search="true"]')
        .waitFor({ state: "attached" });
    }
    const layout = await viewportPage.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => {
            const hero = document.querySelector(".home-hero");
            const title = document.querySelector(".home-hero__title");
            const search = document.querySelector('form[aria-label="Find a stay"]');
            const header = document.querySelector("header");
            const chat = document.querySelector('button[aria-label^="Open chat"]');
            const searchRect = search?.getBoundingClientRect();
            const chatSuppressed = !!chat?.closest('[data-chat-overlaps-search="true"]');
            const chatVisible =
              !!chat && getComputedStyle(chat).visibility !== "hidden" && !chatSuppressed;
            const chatRect = chatVisible ? chat?.getBoundingClientRect() : undefined;
            resolve({
              viewport: window.innerWidth,
              scrollWidth: document.documentElement.scrollWidth,
              height: window.innerHeight,
              titleTop: title?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY,
              headerBottom: header?.getBoundingClientRect().bottom ?? 0,
              searchBottom: search?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY,
              heroHeight: hero?.getBoundingClientRect().height ?? 0,
              chatWithinViewport:
                !chatRect ||
                (chatRect.left >= 0 &&
                  chatRect.top >= 0 &&
                  chatRect.right <= window.innerWidth + 1 &&
                  chatRect.bottom <= window.innerHeight + 1),
              chatOverlapsSearch:
                !!chatRect &&
                !!searchRect &&
                chatRect.left < searchRect.right &&
                chatRect.right > searchRect.left &&
                chatRect.top < searchRect.bottom &&
                chatRect.bottom > searchRect.top,
              chatSuppressed,
            });
          }),
        ),
    );
    diagnostic =
      "viewport=" +
      width +
      "x" +
      height +
      ", scrollWidth=" +
      layout.scrollWidth +
      ", titleTop=" +
      layout.titleTop +
      ", headerBottom=" +
      layout.headerBottom +
      ", searchBottom=" +
      layout.searchBottom +
      ", chatWithinViewport=" +
      layout.chatWithinViewport +
      ", chatOverlapsSearch=" +
      layout.chatOverlapsSearch +
      ", chatSuppressed=" +
      layout.chatSuppressed;
    assert.equal(layout.viewport, width);
    assert(
      layout.scrollWidth <= width + 1,
      "Homepage overflows horizontally at " + width + "x" + height,
    );
    assert(layout.heroHeight >= 1, "Homepage hero is missing at " + width + "x" + height);
    assert(
      layout.titleTop >= layout.headerBottom - 1,
      "Homepage heading overlaps navigation at " + width + "x" + height,
    );
    assert(
      layout.searchBottom <= height + 1,
      "Homepage search controls fall below the first viewport at " + width + "x" + height,
    );
    assert(
      layout.chatWithinViewport,
      "Floating chat leaves the viewport at " + width + "x" + height,
    );
    assert(
      !layout.chatOverlapsSearch,
      "Floating chat overlaps homepage search at " + width + "x" + height,
    );
    if (width === 320)
      assert(layout.chatSuppressed, "Floating chat did not yield to the search at 320px.");
    diagnostic = "";
    log("homepage viewport " + width + "x" + height + " passed");
  }
  step = "mobile currency selector";
  await viewportPage.setViewportSize({ width: 390, height: 844 });
  await viewportPage.getByRole("button", { name: "Open menu" }).click();
  await viewportPage.getByRole("button", { name: "Choose display currency" }).click();
  const mobileCurrencySearch = viewportPage.getByPlaceholder("Search currency or country");
  await mobileCurrencySearch.waitFor({ state: "visible" });
  assert.equal(await mobileCurrencySearch.getAttribute("aria-label"), "Search currencies");
  await mobileCurrencySearch.fill("GBP");
  await viewportPage.locator("[cmdk-item]").filter({ hasText: "GBP" }).click();
  assert.equal(
    await viewportPage.evaluate(() => localStorage.getItem("urban.display-currency.v1")),
    "GBP",
  );
  log("mobile menu currency selection and saved preference passed");
  await viewportPage.close();
  for (const width of [390, 1440]) {
    const contexts = [];
    const open = async (role) => {
      step = "authentication " + role;
      const context = await browser.newContext({
        baseURL,
        viewport: { width, height: 860 },
        serviceWorkers: "block",
        hasTouch: width === 390,
        isMobile: width === 390,
      });
      contexts.push(context);
      await context.route("**/*", (route) =>
        [baseURL, API_URL].includes(new URL(route.request().url()).origin)
          ? route.continue()
          : route.abort(),
      );
      const page = await context.newPage();
      observeBrowserPage(page, width);
      page.setDefaultTimeout(45000);
      if (role === "visitor") return { page, context };
      const credentials = {
        email: randomUUID() + "@example.invalid",
        password: randomUUID() + "A1!",
      };
      let userId;
      let totpSecret;
      if (role === "customer A") {
        step = "registration mode switching at " + width;
        await page.goto("/auth");
        await page.locator(authClientReady).waitFor();
        assert.equal(
          await page.locator(authClientReady).evaluate((panel) => panel.hasAttribute("inert")),
          false,
        );
        if (width >= 768) {
          await page
            .getByRole("link", { name: "Sign in", exact: true })
            .waitFor({ state: "visible" });
        }
        await page.locator(ready).waitFor();
        const signInTab = page.getByRole("tab", { name: "Sign in" });
        const signUpTab = page.getByRole("tab", { name: "Create account" });
        await signUpTab.click();
        await page.waitForURL((url) => url.searchParams.get("mode") === "signup");
        await page.locator("#up-name").waitFor({ state: "visible" });
        assert.equal(await signUpTab.getAttribute("aria-selected"), "true");
        await page.fill("#up-pass", "temporary password");
        await signInTab.click();
        await page.waitForURL((url) => url.searchParams.get("mode") === "signin");
        assert.equal(await page.locator("#in-pass").inputValue(), "");
        await signUpTab.click();
        await page.waitForURL((url) => url.searchParams.get("mode") === "signup");
        await page.goto("/auth?mode=signin&redirect=%2Faccount%2Fbookings");
        await page.locator(authClientReady).waitFor();
        await signUpTab.click();
        await page.waitForURL(
          (url) =>
            url.searchParams.get("mode") === "signup" &&
            url.searchParams.get("redirect") === "/account/bookings",
        );
        await page.goBack();
        await page.waitForURL((url) => url.searchParams.get("mode") === "signin");
        assert.equal(await signInTab.getAttribute("aria-selected"), "true");
        await page.goForward();
        await page.waitForURL((url) => url.searchParams.get("mode") === "signup");
        assert.equal(await signUpTab.getAttribute("aria-selected"), "true");
        await signUpTab.focus();
        await page.keyboard.press("ArrowLeft");
        await page.waitForURL((url) => url.searchParams.get("mode") === "signin");
        await page.keyboard.press("ArrowRight");
        await page.waitForURL((url) => url.searchParams.get("mode") === "signup");
        if (width === 390) {
          await signInTab.focus();
          const bounds = await signUpTab.boundingBox();
          assert(bounds);
          await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
          await page.waitForURL((url) => url.searchParams.get("mode") === "signup");
        }

        step = "direct registration URL and refresh at " + width;
        await page.goto("/auth?mode=signup&redirect=%2Faccount%2Fbookings");
        await page.locator(authClientReady).waitFor();
        await page.reload();
        await page.locator(authClientReady).waitFor();
        await page.locator("#up-name").waitFor({ state: "visible" });
        assert.equal(
          await page.getByRole("tab", { name: "Create account" }).getAttribute("aria-selected"),
          "true",
        );
        assert.equal(await page.locator("#up-name").isEnabled(), true);
        assert.equal(await page.locator("#up-email").isEnabled(), true);
        assert.equal(await page.locator("#up-pass").isEnabled(), true);
        await page.getByRole("button", { name: "Show password" }).click();
        assert.equal(await page.locator("#up-pass").getAttribute("type"), "text");
        await page.getByRole("button", { name: "Hide password" }).click();
        assert.equal(await page.locator("#up-pass").getAttribute("type"), "password");

        step = "registration field validation at " + width;
        await page.fill("#up-name", "Synthetic Customer");
        await page.fill("#up-email", "not-an-email");
        await page.fill("#up-pass", credentials.password);
        await page.fill("#up-confirm", credentials.password);
        assert.equal(
          await page.locator("#up-email").evaluate((input) => input.checkValidity()),
          false,
        );
        await page.fill("#up-email", credentials.email);
        await page.fill("#up-confirm", "a different password");
        await page.getByRole("button", { name: "Create account", exact: true }).click();
        await page.getByRole("alert").filter({ hasText: "Passwords do not match." }).waitFor();
        const beforeInvalidSignup = await auth.auth.admin.listUsers({ page: 1, perPage: 1000 });
        assert(!beforeInvalidSignup.data.users.some((user) => user.email === credentials.email));

        step = "synthetic registration and email verification at " + width;
        await page.fill("#up-confirm", credentials.password);
        await page.getByRole("button", { name: "Create account", exact: true }).click();
        await page
          .getByRole("status")
          .filter({ hasText: "Check your email for a link to confirm your account" })
          .waitFor();
        const registered = await auth.auth.admin.listUsers({ page: 1, perPage: 1000 });
        const user = registered.data.users.find((item) => item.email === credentials.email);
        assert(user && !user.email_confirmed_at);
        userId = user.id;
        const [savedProfile] = await database`
          select display_name from public.profiles where id=${userId}
        `;
        assert.equal(savedProfile?.display_name, "Synthetic Customer");
        const resent = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname.endsWith("/auth/v1/resend") &&
            response.request().method() === "POST",
        );
        await wait(1100);
        await page.getByRole("button", { name: "Resend verification email" }).click();
        assert.equal((await resent).status(), 200);
        await page
          .getByRole("status")
          .filter({ hasText: "a new confirmation link has been sent" })
          .waitFor();
        await page.getByRole("tab", { name: "Sign in" }).click();
        await page.locator("#in-email").fill(credentials.email);
        await page.locator("#in-pass").fill(credentials.password);
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        await page
          .getByRole("alert")
          .filter({ hasText: "Please confirm your email first" })
          .waitFor();
        step = "confirmation link delivery and verification at " + width;
        const confirmationLink = await waitForConfirmationLink(credentials.email);
        assert.equal(confirmationLink.origin, API_URL);
        await page.goto(confirmationLink.toString());
        await page.waitForURL((url) => url.origin === baseURL);
        const [confirmedAccount] = await database`
          select email_confirmed_at from auth.users where id=${userId}
        `;
        assert(confirmedAccount?.email_confirmed_at);
        await page.goto("/account/profile");
        const signOut = page.getByRole("button", { name: "Sign out" });
        if (await signOut.isVisible().catch(() => false)) {
          await signOut.click();
          await page.waitForURL(/\/auth(?:\?|$)/);
        }
        await page.goto("/auth?mode=signin");
        await page.locator(authClientReady).waitFor();
        await page.locator("#in-email").fill(credentials.email);
        await page.locator("#in-pass").fill(credentials.password);
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        await page.waitForURL("**/account/bookings");
        const [ordinaryRoles] = await database`
          select count(*)::int as count from public.user_roles where user_id=${userId}
        `;
        assert.equal(ordinaryRoles.count, 0);
        log(
          width +
            " registration tabs, URL history, touch/keyboard, validation, verification and sign-in passed",
        );
      } else {
        const account = await auth.auth.admin.createUser({ ...credentials, email_confirm: true });
        assert(account.data.user && !account.error);
        userId = account.data.user.id;
      }
      if (["admin", "support"].includes(role))
        await database`insert into public.user_roles(user_id,role) values(${userId},${role})`;
      if (role !== "customer A") {
        await page.goto("/auth");
        await page.locator(authClientReady).waitFor();
        await page.locator(ready).waitFor();
        await page.fill("#in-email", credentials.email);
        await page.fill("#in-pass", credentials.password);
        await page.locator("form button[type=submit]").first().click();
        await page.waitForURL("**/account/bookings");
      }
      if (["admin", "support", "customer B"].includes(role)) {
        const authStatuses = [];
        page.on("response", (response) => {
          if (new URL(response.url()).pathname.includes("/auth/v1/factors"))
            authStatuses.push(response.request().method() + ":" + response.status());
        });
        step = "MFA guard and enrollment " + role;
        await page.goto("/admin/dashboard");
        step = "MFA guard redirect " + role;
        await page.waitForURL(/\/account\/profile(?:\?|$)/);
        step = "MFA profile control " + role;
        await page.getByText("Sign-in security", { exact: true }).click();
        const setup = page.getByRole("button", { name: "Set up authenticator" });
        await setup.waitFor({ timeout: 15000 }).catch(async () => {
          diagnostic =
            "retry=" +
            (await page.getByRole("button", { name: "Retry authentication check" }).isVisible()) +
            ", active=" +
            (await page
              .getByText("Two-factor verification active for this session.", { exact: true })
              .isVisible()) +
            ", factors=" +
            authStatuses.join(",");
          throw new Error("MFA setup unavailable");
        });
        step = "MFA enroll response " + role;
        const enrolled = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname.endsWith("/auth/v1/factors") &&
            response.request().method() === "POST",
        );
        await setup.click().catch(async () => {
          diagnostic =
            "clickBlocked, disabled=" +
            (await setup.isDisabled()) +
            ", factors=" +
            authStatuses.join(",");
          throw new Error("MFA setup click blocked");
        });
        const factorResponse = await enrolled.catch(async () => {
          diagnostic =
            "factors=" +
            authStatuses.join(",") +
            ", setupVisible=" +
            (await setup.isVisible()) +
            ", codeVisible=" +
            (await page.getByLabel("Six-digit authenticator code").isVisible()) +
            ", errorVisible=" +
            (await page
              .getByText("Could not change sign-in security.", { exact: false })
              .isVisible());
          throw new Error("MFA enrollment response missing");
        });
        diagnostic =
          "enrollStatus=" + factorResponse.status() + ", factors=" + authStatuses.join(",");
        const factor = await factorResponse.json();
        diagnostic +=
          ", code=" +
          String(factor.code ?? factor.error_code ?? factor.error ?? "unknown")
            .replace(/[^a-z0-9_]/gi, "")
            .slice(0, 64);
        assert(factor.totp?.secret);
        totpSecret = factor.totp.secret;
        diagnostic = "";
        step = "MFA code verification " + role;
        if (Date.now() % 30000 > 26000) await wait(4100);
        await page.getByLabel("Six-digit authenticator code").fill(testTotp(factor.totp.secret));
        await page.getByRole("button", { name: "Verify", exact: true }).click();
        step = "MFA active session " + role;
        await page
          .getByText("Two-factor verification active for this session.", { exact: true })
          .waitFor();
        if (role === "admin" && hardenedContract && width === 390) {
          step = "operator approval for synthetic first-owner bootstrap";
          const ticket = "phase8-browser-" + randomUUID();
          await database`
            insert into public.owner_bootstrap_authorizations
              (target_user_id,approved_by,operator_ref,expires_at)
            values(${userId},'synthetic-operator',${ticket},statement_timestamp()+interval '1 hour')
          `;
          await page.reload();
          await page.getByRole("heading", { name: "Business owner onboarding" }).waitFor();
          step = "caller-bound synthetic first-owner bootstrap from profile";
          page.once("dialog", (dialog) => void dialog.accept());
          await page.getByRole("button", { name: "Complete owner onboarding" }).click();
          await page.waitForURL("**/auth", { timeout: 20000 });
          const [owner] = await database`
            select role from public.user_roles where user_id=${userId} and property_id is null
              and role='owner'
          `;
          assert.equal(owner?.role, "owner");
          const [audit] = await database`
            select action,new_role,approved_by,operator_ref from public.role_change_audit
            where target_id=${userId} and action='INSERT' and new_role='owner'
          `;
          assert.equal(audit?.new_role, "owner");
          assert.equal(audit?.approved_by, "synthetic-operator");
          assert.equal(audit?.operator_ref, ticket);
          const [consumed] = await database`
            select consumed_by from public.owner_bootstrap_authorizations
            where target_user_id=${userId} and operator_ref=${ticket}
          `;
          assert.equal(consumed?.consumed_by, userId);
          step = "owner fresh MFA sign-in after session revocation";
          await page.locator(authClientReady).waitFor();
          await page.locator("#in-email").fill(credentials.email);
          await page.locator("#in-pass").fill(credentials.password);
          await page.getByRole("button", { name: "Sign in", exact: true }).click();
          await page.waitForURL("**/account/bookings");
          await page.goto("/account/profile");
          await page.getByText("Sign-in security", { exact: true }).click();
          await page.getByLabel("Six-digit authenticator code").fill(testTotp(totpSecret));
          await page.getByRole("button", { name: "Verify", exact: true }).click();
          await page
            .getByText("Two-factor verification active for this session.", { exact: true })
            .waitFor();
          log("caller-bound first-owner bootstrap, audit, session revocation and fresh MFA passed");
        }
      }
      return { page, context, userId, credentials, totpSecret };
    };
    const customer = await open("customer A");
    const other = await open("customer B");
    const manager = await open("admin");
    const support = await open("support");
    const visitor = await open("visitor");
    step = "administrative route guards";
    await visitor.page.goto("/admin/dashboard");
    await visitor.page.waitForURL(/\/auth\?redirect/);
    await customer.page.goto("/admin/dashboard");
    await customer.page.waitForURL(/\/account\/profile(?:\?|$)/);
    await customer.page
      .getByRole("heading", { name: "Administrator access", exact: true })
      .waitFor();
    await customer.page
      .getByRole("status")
      .filter({
        hasText: "A verified authenticator is required before the staff role can be checked",
      })
      .waitFor();
    await other.page.goto("/admin/dashboard");
    await other.page.waitForURL(/\/account\/profile(?:\?|$)/);
    await other.page.getByRole("heading", { name: "Administrator access", exact: true }).waitFor();
    await other.page
      .getByRole("status")
      .filter({
        hasText: "This account does not have a global administrator role.",
      })
      .waitFor();
    await manager.page.goto("/admin/dashboard");
    await manager.page
      .locator("h1")
      .filter({ hasText: /dashboard/i })
      .waitFor();
    step = "dashboard operational metric definitions";
    for (const metric of [
      "Open conversations",
      "Non-demo booking requests",
      "Non-demo confirmed bookings",
      "Non-demo published properties",
      "Demo properties",
      "Active units (all inventory)",
    ])
      await manager.page.getByText(metric, { exact: true }).waitFor();
    await manager.page
      .getByText(/Booking and property counts exclude records marked as demo/)
      .waitFor();
    log(
      width +
        " authenticated four accounts and checked anonymous, no-MFA, and ordinary-role admin denials",
    );
    const panel = manager.page;
    if (width === 390) {
      step = "admin global search and property deep link";
      const recordSearch = panel.getByRole("searchbox", { name: "Search admin records" });
      await recordSearch.fill("QA stay");
      const propertyResult = panel.getByRole("link", {
        name: "Open property QA stay in admin",
      });
      await propertyResult.waitFor();
      await propertyResult.click();
      await panel.waitForURL(
        (url) => url.pathname === "/admin/properties" && url.searchParams.get("q") === "qa-stay",
      );
      const propertyFilter = panel.getByLabel("Property name or slug");
      await propertyFilter.waitFor();
      assert.equal(await propertyFilter.inputValue(), "qa-stay");
      await panel.locator("details").filter({ hasText: "QA stay" }).first().waitFor();
    }
    step = "desk index redirect at " + width;
    await panel.goto("/admin");
    await panel.waitForURL("**/admin/dashboard");
    await panel.getByRole("navigation", { name: "Breadcrumb" }).waitFor();
    await panel
      .getByText(/development/i)
      .first()
      .waitFor({ state: "attached" });
    assert.equal(await panel.getByRole("link", { name: "Stays", exact: true }).count(), 0);
    if (width < 768) {
      step = "open mobile staff navigation at " + width;
      await panel.getByRole("button", { name: "Open admin navigation" }).click();
    }
    const nav = panel.locator('nav[aria-label="Staff desk"]:visible').first();
    await nav.waitFor({ state: "visible" });
    step = "search visible staff navigation at " + width;
    const sectionSearch = panel.getByRole("searchbox", { name: "Find an admin section" });
    await sectionSearch.fill("website and content");
    await nav.getByRole("link", { name: "Website content" }).waitFor();
    await nav.getByRole("link", { name: "Media library" }).waitFor();
    assert.equal(await nav.locator("a").count(), 2);
    await sectionSearch.fill("vendor applications");
    const vendorReviewLink = nav.getByRole("link", { name: "Vendor applications" });
    await vendorReviewLink.waitFor();
    assert.equal(await nav.locator("a").count(), 1);
    assert.equal(await vendorReviewLink.getAttribute("href"), "/admin/vendor-applications");
    await sectionSearch.fill("");
    if (width >= 768) {
      await panel.getByRole("button", { name: "Collapse admin sidebar" }).click();
      assert.equal(await nav.locator("a").count(), 21);
      await panel.getByRole("button", { name: "Expand admin sidebar" }).click();
    }
    const paths = await nav.locator("a").evaluateAll((links) => links.map((link) => link.pathname));
    assert.equal(new Set(paths).size, 21);
    for (const path of paths) {
      step = "staff desk " + path + " at " + width;
      assert(/^\/admin\/[a-z-]+$/.test(path));
      await panel.goto(path);
      if (path === "/admin/vendor-applications") {
        await panel.getByRole("heading", { name: "Application review" }).waitFor();
        if (hardenedContract) {
          if (width === 390) {
            await panel.getByText("No open applications", { exact: true }).waitFor();
          } else {
            const syntheticReviewCard = panel
              .locator("article")
              .filter({ hasText: "Synthetic G3 Stay" })
              .first();
            await syntheticReviewCard.waitFor();
            await syntheticReviewCard.getByText(/under review|needs information/i).waitFor();
          }
        } else {
          await panel
            .getByText(/Review is unavailable until the managed application schema/)
            .waitFor();
        }
        continue;
      }
      await panel.locator("section:has(> header h1) > fieldset").first().waitFor();
      assert.equal(new URL(panel.url()).pathname, path);
      if (path === "/admin/media") {
        await panel.getByRole("heading", { name: "Media library", exact: true }).waitFor();
        await panel.getByRole("heading", { name: "Property gallery assets" }).waitFor();
        await panel.getByRole("region", { name: "Media library management" }).waitFor();
        await panel.getByRole("heading", { name: "Import media from an approved URL" }).waitFor();
        await panel.getByText(/URL imports are unavailable/).waitFor();
        assert.equal(
          await panel.getByLabel("HTTPS media URL").count(),
          0,
          "Remote-import input must remain absent while its worker, schema, and network gates are closed.",
        );
        assert.equal(
          (await fetch(baseURL + "/embed/videos/" + randomUUID())).status,
          404,
          "The first-party player stays unavailable without an enabled published asset.",
        );
      }
      if (path === "/admin/reports") {
        const download = panel.waitForEvent("download");
        await panel.getByRole("button", { name: /Export CSV/ }).click();
        assert.equal(await (await download).failure(), null);
        await panel.evaluate(() => {
          window.print = () => {
            document.documentElement.dataset.reportPrinted = String(
              document.querySelectorAll("#printable-report details:not([open])").length === 0,
            );
          };
        });
        await panel.getByRole("button", { name: "Print report" }).click();
        assert.equal(
          await panel.evaluate(() => document.documentElement.dataset.reportPrinted),
          "true",
        );
      }
      if (path === "/admin/settings") {
        step = "authorized currency rate refresh " + width;
        await panel.getByRole("heading", { name: "International display currency" }).waitFor();
        await panel.getByRole("button", { name: "Refresh reference rates" }).click();
        await panel.getByText("Reference rates refreshed", { exact: true }).waitFor();
      }
      if (path === "/admin/properties" && width === 390) {
        const qaProperty = panel.locator("details").filter({ hasText: "QA stay" }).first();
        await qaProperty.locator("summary").first().click();
        const gallery = qaProperty.locator("details").filter({ hasText: "Gallery" }).first();
        await gallery.locator("summary").click();
        if (!hardenedContract) {
          step = "gallery mutation controls fail closed without the managed proposal";
          await gallery.getByText(/Gallery edits are unavailable until/).waitFor();
          assert.equal(await gallery.getByLabel("Choose property images from device").count(), 0);
        } else {
          step = "direct device property gallery upload and private object persistence";
          assert.equal(
            await gallery
              .getByLabel("Capture property image with device camera")
              .getAttribute("capture"),
            "environment",
            "The property media form must expose the mobile rear-camera picker hint.",
          );
          const firstImage = onePixelPng(24, 127, 120);
          const secondImage = onePixelPng(200, 166, 106);
          await gallery.getByLabel("Choose property images from device").setInputFiles([
            { name: "browser-property-cover.png", mimeType: "image/png", buffer: firstImage },
            { name: "browser-property-room.png", mimeType: "image/png", buffer: secondImage },
          ]);
          await gallery
            .getByLabel("Image description for browser-property-cover.png")
            .fill("Synthetic property cover");
          await gallery
            .getByLabel("Image description for browser-property-room.png")
            .fill("Synthetic room gallery image");
          await gallery.getByRole("button", { name: "Upload selected images" }).click();
          const uploadOutcome = await Promise.race([
            gallery
              .getByText(/Saved to property gallery/)
              .nth(1)
              .waitFor({ timeout: 45000 })
              .then(() => "saved"),
            gallery
              .getByText(
                /Upload failed\. Check storage availability and your access, then retry\.|The property gallery was not changed\./,
              )
              .waitFor({ timeout: 45000 })
              .then(() => "failed"),
          ]).catch(async (error) => {
            const queueStatus = await gallery.getByLabel("Selected image uploads").innerText();
            const persisted = await database`
            select alt from public.property_images
            where property_id=${property}
              and alt in ('Synthetic property cover','Synthetic room gallery image')
            order by alt
          `;
            diagnostic =
              "queue=" + JSON.stringify(queueStatus) + ", persisted=" + JSON.stringify(persisted);
            throw new Error(
              "The upload batch did not reach a saved or failed state: " +
                (error instanceof Error ? error.name : "unknown error"),
            );
          });
          if (uploadOutcome !== "saved") {
            const queueStatus = await gallery.getByLabel("Selected image uploads").innerText();
            const persisted = await database`
            select alt from public.property_images
            where property_id=${property}
              and alt in ('Synthetic property cover','Synthetic room gallery image')
            order by alt
          `;
            diagnostic =
              "queue=" + JSON.stringify(queueStatus) + ", persisted=" + JSON.stringify(persisted);
          }
          assert.equal(uploadOutcome, "saved", "Both device-selected property images must upload.");
          const storedImages = await database`
          select id,url,alt,title,caption,category,media_kind,media_asset_id,sort_order
          from public.property_images
          where property_id=${property}
            and alt in ('Synthetic property cover','Synthetic room gallery image')
          order by alt
        `;
          assert.equal(storedImages.length, 2, "Property image metadata did not persist.");
          assert(
            storedImages.every((image) => image.media_kind === "image" && image.media_asset_id),
          );
          for (const savedImage of storedImages) {
            const objectName = savedImage.url.split("/").pop();
            assert(objectName && /^[a-f0-9-]{36}\.png$/.test(objectName));
            const storedObject = await auth.storage
              .from("property-images")
              .download(`${property}/${objectName}`);
            assert.equal(storedObject.error, null, "Private property object was not saved.");
            const served = await fetch(baseURL + savedImage.url);
            assert.equal(
              served.status,
              200,
              "Published property media endpoint did not serve the image.",
            );
            assert.deepEqual(
              Buffer.from(await served.arrayBuffer()),
              Buffer.from(await storedObject.data.arrayBuffer()),
              "Public image endpoint bytes differ from the stored object.",
            );
          }
          const galleryCard = (alt) =>
            gallery.getByRole("img", { name: alt }).locator("xpath=ancestor::article");
          const coverCard = galleryCard("Synthetic property cover");
          await coverCard.getByRole("button", { name: "Set as cover" }).click();
          await coverCard.getByRole("button", { name: "Current cover" }).waitFor();
          const selectedCover = await database`
          select cover_image from public.properties where id=${property}
        `;
          assert.equal(
            selectedCover[0].cover_image,
            storedImages.find((image) => image.alt === "Synthetic property cover").url,
          );
          await galleryCard("Synthetic room gallery image")
            .getByRole("button", { name: "Move up" })
            .click();
          let reorderedImages = [];
          for (let attempt = 0; attempt < 40; attempt += 1) {
            reorderedImages = await database`
            select alt,sort_order from public.property_images
            where property_id=${property}
              and alt in ('Synthetic property cover','Synthetic room gallery image')
            order by sort_order
          `;
            if (
              reorderedImages.length === 2 &&
              reorderedImages[0].alt === "Synthetic room gallery image" &&
              reorderedImages[1].alt === "Synthetic property cover"
            )
              break;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          assert.deepEqual(
            reorderedImages.map((image) => image.alt),
            ["Synthetic room gallery image", "Synthetic property cover"],
          );
          const roomCard = galleryCard("Synthetic room gallery image");
          await roomCard.getByLabel("Title").fill("Room gallery title");
          await roomCard.getByLabel("Caption").fill("Synthetic room caption");
          await roomCard.getByLabel("Category").selectOption("bedroom");
          await roomCard.getByRole("button", { name: "Save details" }).click();
          await gallery.getByText(/Saving gallery changes\./).waitFor();
          await gallery.getByText(/Gallery changes saved\./).waitFor();
          const savedMetadata = await database`
          select title,caption,category from public.property_images
          where property_id=${property} and alt='Synthetic room gallery image'
        `;
          assert.deepEqual(
            [...savedMetadata],
            [
              {
                title: "Room gallery title",
                caption: "Synthetic room caption",
                category: "bedroom",
              },
            ],
          );
          await galleryCard("Synthetic property cover")
            .getByRole("button", { name: /^Preview/ })
            .click();
          await panel
            .getByRole("dialog")
            .getByRole("heading", { name: /browser-property-cover/ })
            .waitFor();
          await panel.keyboard.press("Escape");

          const preReplacement = await database`
          select id,url,media_asset_id from public.property_images
          where property_id=${property} and alt='Synthetic room gallery image'
        `;
          await galleryCard("Synthetic room gallery image")
            .locator('input[type="file"]')
            .setInputFiles({
              name: "browser-property-room-replacement.png",
              mimeType: "image/png",
              buffer: onePixelPng(32, 72, 188),
            });
          await gallery.getByRole("button", { name: "Upload selected images" }).click();
          await gallery.getByText("Saved to property gallery").nth(2).waitFor();
          const postReplacement = await database`
          select id,url,media_asset_id from public.property_images
          where property_id=${property} and alt='Synthetic room gallery image'
        `;
          assert.equal(
            postReplacement[0].id,
            preReplacement[0].id,
            "Replacement must preserve the gallery row identity.",
          );
          assert.notEqual(
            postReplacement[0].url,
            preReplacement[0].url,
            "Replacement must use a new unique object path.",
          );
          assert.notEqual(postReplacement[0].media_asset_id, preReplacement[0].media_asset_id);
          const replacedObjectName = postReplacement[0].url.split("/").pop();
          const replacedObject = await auth.storage
            .from("property-images")
            .download(`${property}/${replacedObjectName}`);
          assert.equal(replacedObject.error, null, "Sanitized replacement object was not stored.");
          const oldObjectName = preReplacement[0].url.split("/").pop();
          const oldReplacedObject = await auth.storage
            .from("property-images")
            .download(`${property}/${oldObjectName}`);
          assert(
            oldReplacedObject.error,
            "Unreferenced replaced object should be removed after the purge RPC.",
          );

          panel.once("dialog", (dialog) => void dialog.accept());
          await galleryCard("Synthetic room gallery image")
            .getByRole("button", { name: "Remove image" })
            .click();
          await gallery.getByText(/Saving gallery changes\./).waitFor();
          await gallery.getByText(/Gallery changes saved\./).waitFor();
          const afterRemoval = await database`
          select count(*)::int as count from public.property_images
          where property_id=${property} and alt='Synthetic room gallery image'
        `;
          assert.equal(afterRemoval[0].count, 0, "Confirmed gallery removal did not persist.");
          const removedObject = await auth.storage
            .from("property-images")
            .download(`${property}/${replacedObjectName}`);
          assert(removedObject.error, "Unreferenced removed gallery object should be deleted.");

          await gallery.getByLabel("Choose property images from device").setInputFiles({
            name: "browser-property-referenced.png",
            mimeType: "image/png",
            buffer: onePixelPng(125, 48, 193),
          });
          await gallery
            .getByLabel("Image description for browser-property-referenced.png")
            .fill("Synthetic referenced image");
          await gallery.getByRole("button", { name: "Upload selected images" }).click();
          await gallery.getByText("Saved to property gallery").nth(3).waitFor();
          const referencedImage = await database`
          select id,url,media_asset_id from public.property_images
          where property_id=${property} and alt='Synthetic referenced image'
        `;
          assert.equal(referencedImage.length, 1);
          await database`
          insert into public.media_usage_references(
            asset_id,target_kind,property_id,unit_id,cms_key,slot_key,created_by
          ) values(${referencedImage[0].media_asset_id},'property',${property},null,null,'qa-reference',${manager.userId})
        `;
          panel.once("dialog", (dialog) => void dialog.accept());
          await galleryCard("Synthetic referenced image")
            .getByRole("button", { name: "Remove image" })
            .click();
          await gallery.getByText(/Saving gallery changes\./).waitFor();
          await gallery.getByText(/Gallery changes saved\./).waitFor();
          const retainedAsset = await database`
          select a.publication_status,a.object_path from public.media_assets a
          where a.id=${referencedImage[0].media_asset_id}
        `;
          assert.equal(
            retainedAsset[0].publication_status,
            "published",
            "An actively referenced asset must not be archived.",
          );
          const retainedObject = await auth.storage
            .from("property-images")
            .download(retainedAsset[0].object_path);
          assert.equal(
            retainedObject.error,
            null,
            "An actively referenced object must not be deleted.",
          );

          await gallery.getByLabel("Choose property images from device").setInputFiles({
            name: "browser-disguised-executable.png",
            mimeType: "image/png",
            buffer: Buffer.from("MZ"),
          });
          await gallery
            .getByLabel("Image description for browser-disguised-executable.png")
            .fill("Must be rejected by binary signature validation");
          await gallery.getByRole("button", { name: "Upload selected images" }).click();
          await gallery
            .getByText(/The uploaded file is not a supported image\./)
            .first()
            .waitFor();
          const rejectedImage = await database`
          select count(*)::int as count from public.property_images
          where property_id=${property}
            and alt='Must be rejected by binary signature validation'
        `;
          assert.equal(
            rejectedImage[0].count,
            0,
            "Disguised executable was persisted as an image.",
          );
          await gallery.getByRole("button", { name: "Remove selected file" }).click();
          await panel.reload({ waitUntil: "domcontentloaded" });
          const reloadedProperty = panel.locator("details").filter({ hasText: "QA stay" }).first();
          await reloadedProperty.locator("summary").first().click();
          const reloadedGallery = reloadedProperty
            .locator("details")
            .filter({ hasText: "Gallery" })
            .first();
          await reloadedGallery.locator("summary").click();
          await reloadedGallery.getByRole("img", { name: "Synthetic property cover" }).waitFor();
          const removedReferenceRows = await database`
          select count(*)::int as count from public.property_images
          where property_id=${property} and alt='Synthetic referenced image'
        `;
          assert.equal(removedReferenceRows[0].count, 0);
          assert.equal(
            await reloadedGallery.getByRole("img", { name: "Synthetic referenced image" }).count(),
            0,
            "A removed gallery entry must not render after reload.",
          );
          await panel.goto(baseURL + "/stays/qa-stay", { waitUntil: "domcontentloaded" });
          await panel.getByRole("img", { name: "Synthetic property cover" }).first().waitFor();
          log(
            "secure upload, durable metadata, cover selection, reorder, fullscreen preview, replacement, reference-safe removal, unsafe-file rejection and public listing render passed",
          );
        }
      }
      if (path === "/admin/units" && width === 390 && hardenedContract) {
        step = "unit-specific synthetic image upload and private storage persistence";
        const propertyPanel = panel.locator("details").filter({ hasText: "QA stay" }).first();
        await propertyPanel.locator("summary").first().click();
        const unitEditor = propertyPanel.locator("details").filter({ hasText: "QA unit" }).last();
        await unitEditor.locator("summary").first().click();
        const unitGallery = unitEditor.getByRole("region", { name: "Unit image gallery" });
        await unitGallery.waitFor();
        assert.equal(
          await unitGallery.getByLabel("Capture unit image with camera").getAttribute("capture"),
          "environment",
          "The unit media form must expose the mobile rear-camera picker hint.",
        );
        const coverBytes = onePixelPng(34, 126, 121);
        const roomBytes = onePixelPng(190, 152, 96);
        await unitGallery.getByLabel("Choose unit images").setInputFiles([
          { name: "browser-unit-cover.png", mimeType: "image/png", buffer: coverBytes },
          { name: "browser-unit-room.png", mimeType: "image/png", buffer: roomBytes },
        ]);
        await unitGallery
          .getByLabel("Alternative text for browser-unit-cover.png")
          .fill("Synthetic unit cover");
        await unitGallery
          .getByLabel("Title for browser-unit-cover.png")
          .fill("Synthetic unit cover");
        await unitGallery
          .getByLabel("Alternative text for browser-unit-room.png")
          .fill("Synthetic unit bedroom");
        await unitGallery
          .getByLabel("Title for browser-unit-room.png")
          .fill("Synthetic unit bedroom");
        await unitGallery.getByLabel("Category for browser-unit-room.png").selectOption("bedroom");
        await unitGallery.getByRole("button", { name: "Upload reviewed images" }).click();
        const uploadOutcome = await unitGallery.evaluate(
          (region) =>
            new Promise((resolve) => {
              const readOutcome = () => {
                const status = Array.from(region.querySelectorAll('[role="status"]'))
                  .map((element) => element.textContent?.trim() ?? "")
                  .filter(Boolean)
                  .join(" | ");
                const alerts = Array.from(region.querySelectorAll('[role="alert"]'))
                  .map((element) => element.textContent?.trim() ?? "")
                  .filter(Boolean);
                if (status.includes("Saved 2 unit images."))
                  return { kind: "saved", status, alerts };
                if (alerts.length) return { kind: "error", status, alerts };
                return null;
              };
              let finished = false;
              const observer = new MutationObserver(() => {
                const result = readOutcome();
                if (result && !finished) {
                  finished = true;
                  observer.disconnect();
                  window.clearTimeout(timeout);
                  resolve(result);
                }
              });
              const timeout = window.setTimeout(() => {
                if (finished) return;
                finished = true;
                observer.disconnect();
                resolve({ kind: "timeout", ...readOutcome() });
              }, 45000);
              observer.observe(region, { childList: true, subtree: true, characterData: true });
              const initial = readOutcome();
              if (initial) {
                finished = true;
                observer.disconnect();
                window.clearTimeout(timeout);
                resolve(initial);
              }
            }),
        );
        if (uploadOutcome.kind !== "saved") {
          const uploadState = await database`
            select status,count(*)::int as count
            from public.media_upload_sessions
            where unit_id=${primaryUnit} and purpose='unit-image'
            group by status order by status
          `;
          throw new Error(
            "Unit image upload did not save both files: " +
              JSON.stringify({ outcome: uploadOutcome, uploadState }),
          );
        }
        let uploadedUnitRows = await database`
          select r.id as reference_id,r.asset_id,r.alt_text,r.target_category,r.position,
            u.media_cover_asset_id,(u.media_cover_asset_id=r.asset_id) as is_cover,
            a.object_path,a.category as catalog_category
          from public.media_usage_references r join public.media_assets a on a.id=r.asset_id
          join public.units u on u.id=r.unit_id
          where r.target_kind='unit' and r.slot_key='unit-gallery' and r.unit_id=${primaryUnit}
            and r.alt_text in ('Synthetic unit cover','Synthetic unit bedroom')
          order by r.position
        `;
        assert.equal(
          uploadedUnitRows.length,
          2,
          "Both selected unit images must save as canonical assets.",
        );
        assert.deepEqual(
          uploadedUnitRows.map((row) => row.position),
          [0, 1],
        );
        assert.equal(
          uploadedUnitRows[0].media_cover_asset_id,
          null,
          "Uploading unit images must not silently select a cover.",
        );
        assert.equal(
          uploadedUnitRows.some((row) => row.is_cover),
          false,
          "New unit images must remain unselected until staff chooses a cover.",
        );
        assert.equal(
          uploadedUnitRows.find((row) => row.alt_text === "Synthetic unit bedroom").target_category,
          "bedroom",
        );
        assert.equal(
          uploadedUnitRows.find((row) => row.alt_text === "Synthetic unit bedroom")
            .catalog_category,
          "interior",
          "The detailed unit category must map to an allowed shared-catalog category.",
        );
        for (const row of uploadedUnitRows) {
          const stored = await auth.storage.from("property-images").download(row.object_path);
          assert.equal(
            stored.error,
            null,
            "The unit image was not saved to private property storage.",
          );
          assert(stored.data.size > 0, "The saved unit image has no storage bytes.");
          const served = await fetch(
            baseURL + `/api/public/unit-photos/${primaryUnit}/${row.object_path.split("/").at(-1)}`,
          );
          assert.equal(
            served.status,
            200,
            "Published active unit media did not resolve through its scoped route.",
          );
          assert((await served.arrayBuffer()).byteLength > 0);
        }

        step = "synthetic silent unit video processing and private derivative acceptance";
        const videoPanel = unitGallery.getByRole("region", { name: "Private video intake" });
        const videoFilePicker = videoPanel.getByLabel("Select unit video files");
        await videoFilePicker.focus();
        assert.equal(
          await panel.evaluate(() => document.activeElement?.getAttribute("aria-label")),
          "Select unit video files",
          "The video file picker must be reachable by keyboard focus.",
        );
        assert(
          process.env.FFMPEG_BIN,
          "The pinned FFmpeg binary is required for the browser fixture.",
        );
        const syntheticVideoPath = root + "/browser-unit-silent-walkthrough.webm";
        execFileSync(
          process.env.FFMPEG_BIN,
          [
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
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
            syntheticVideoPath,
          ],
          { timeout: 90_000, maxBuffer: 25 * 1024 * 1024, windowsHide: true },
        );
        const syntheticVideo = readFileSync(syntheticVideoPath);
        assert(syntheticVideo.length > 16 && syntheticVideo.length <= 25 * 1024 * 1024);
        await videoFilePicker.setInputFiles({
          name: "browser-unit-silent-walkthrough.webm",
          mimeType: "video/webm",
          buffer: syntheticVideo,
        });
        await videoPanel
          .getByLabel("Video title for browser-unit-silent-walkthrough.webm")
          .fill("Synthetic silent unit walkthrough");
        await videoPanel
          .getByLabel("Video description for browser-unit-silent-walkthrough.webm")
          .fill("Generated in isolated disposable browser acceptance.");
        const reviewUploadButton = videoPanel.getByRole("button", {
          name: "Upload reviewed videos",
        });
        await reviewUploadButton.waitFor({ state: "visible" });
        await reviewUploadButton.click();
        let videoRows = [];
        for (let attempt = 0; attempt < 90; attempt += 1) {
          videoRows = await database`
            select a.id,a.object_path,a.file_size_bytes::int as file_size_bytes,a.sha256_hex,a.visibility,
              a.publication_status,a.processing_status,j.status as job_status,
              j.result_metadata,
              j.id as job_id,
              j.safe_error_code as safe_error_code,
              j.attempts::int as job_attempts,
              (j.worker_id is not null) as job_has_worker,
              (j.available_at<=clock_timestamp()) as job_available,
              a.storage_state,
              (a.catalog_archived_at is null) as asset_not_archived,
              r.target_kind,r.unit_id,r.slot_key,
              (
                j.job_type='inspect' AND j.attempts<5
                AND ((j.status='queued' AND j.available_at<=clock_timestamp())
                  OR (j.status='running' AND j.lease_expires_at<=clock_timestamp()))
                AND a.mime_type IN ('video/mp4','video/quicktime','video/webm')
                AND a.visibility='private' AND a.publication_status='draft'
                AND a.storage_state='active' AND a.catalog_archived_at IS NULL
                AND EXISTS (
                  SELECT 1 FROM public.media_usage_references eligible
                  WHERE eligible.asset_id=a.id AND eligible.property_id=a.property_id
                    AND eligible.target_kind='unit' AND eligible.unit_id=a.unit_id
                    AND eligible.slot_key='unit-video'
                )
              ) as worker_claim_eligible,
              (select count(*)::int from public.media_derivatives d where d.asset_id=a.id) as derivative_count
            from public.media_assets a
            join public.media_usage_references r on r.asset_id=a.id
            join public.media_processing_jobs j on j.asset_id=a.id and j.job_type='inspect'
            where a.title='Synthetic silent unit walkthrough' and a.property_id=${property}
              and a.unit_id=${primaryUnit}
            order by a.created_at desc limit 1
          `;
          if (videoRows.length && videoRows[0].job_status === "failed") {
            await wait(100);
            const diagnosticCategory = videoWorkerFailureCategories.get(videoRows[0].job_id);
            throw new Error(
              "The real synthetic video worker rejected the generated browser fixture (safe code: " +
                (videoRows[0].safe_error_code ?? "unavailable") +
                "; diagnostic category: " +
                (diagnosticCategory ?? "unavailable") +
                ").",
            );
          }
          if (
            videoRows.length &&
            videoRows[0].processing_status === "ready" &&
            videoRows[0].job_status === "complete" &&
            videoRows[0].derivative_count === 3
          )
            break;
          if (videoRows.length && videoWorker && videoWorker.exitCode !== null) break;
          await wait(1000);
        }
        assert.equal(
          videoRows.length,
          1,
          "A successful browser upload must create one canonical video asset.",
        );
        const videoRow = videoRows[0];
        if (
          videoRow.processing_status !== "ready" ||
          videoRow.job_status !== "complete" ||
          videoRow.derivative_count !== 3
        ) {
          const worker = videoWorker ? videoWorkerDiagnostics.get(videoWorker) : null;
          const diagnostic = {
            asset_status: videoRow.processing_status,
            job_status: videoRow.job_status,
            job_attempts: videoRow.job_attempts,
            safe_error_code:
              typeof videoRow.safe_error_code === "string" &&
              /^[a-z0-9_-]{1,80}$/.test(videoRow.safe_error_code)
                ? videoRow.safe_error_code
                : null,
            job_has_worker: videoRow.job_has_worker,
            job_available: videoRow.job_available,
            storage_state: videoRow.storage_state,
            asset_not_archived: videoRow.asset_not_archived,
            reference_scope_matches:
              videoRow.target_kind === "unit" &&
              videoRow.unit_id === primaryUnit &&
              videoRow.slot_key === "unit-video",
            worker_claim_eligible: videoRow.worker_claim_eligible,
            derivative_count: videoRow.derivative_count,
            worker_stop_code: worker?.stopCode ?? null,
            worker_job_failure: worker?.lastJobFailure ?? null,
            worker_failure_stage: worker?.lastJobFailureStage ?? null,
            worker_cleanup_failure: worker?.lastCleanupFailure ?? null,
            worker_exit_code: worker?.exitCode ?? null,
            worker_signal: worker?.signal ?? null,
          };
          throw new Error(
            "Synthetic video processing did not reach its accepted state (safe diagnostic: " +
              JSON.stringify(diagnostic) +
              ").",
          );
        }
        assert.equal(videoRow.file_size_bytes, syntheticVideo.length);
        assert.equal(
          videoRow.sha256_hex,
          createHash("sha256").update(syntheticVideo).digest("hex"),
        );
        assert.equal(videoRow.visibility, "private");
        assert.equal(videoRow.publication_status, "draft");
        assert.equal(videoRow.processing_status, "ready");
        assert.equal(videoRow.job_status, "complete");
        assert.equal(videoRow.result_metadata.processing_profile, "v2-watermarked-favicon");
        assert.deepEqual(videoRow.result_metadata.watermark, {
          profile: "my-urban-staycation-favicon-v1",
          asset_sha256_hex: "65b2deabc2027c3f5c6e95c64c43ef3b712174ffeb7829197c3a0e4c75dd701c",
          opacity: 0.84,
          size_ratio: 0.2,
          safe_margin_ratio: 0.035,
          position: "bottom-right",
        });
        assert.equal(videoRow.derivative_count, 3);
        assert.equal(videoRow.target_kind, "unit");
        assert.equal(videoRow.unit_id, primaryUnit);
        assert.equal(videoRow.slot_key, "unit-video");
        const storedVideo = await auth.storage
          .from("property-images")
          .download(videoRow.object_path);
        assert.equal(
          storedVideo.error,
          null,
          "The real synthetic video bytes must persist in private Storage.",
        );
        assert.deepEqual(Buffer.from(await storedVideo.data.arrayBuffer()), syntheticVideo);
        const derivativeRows = await database`
          select variant,bucket,object_path,mime_type,file_size_bytes::int as file_size_bytes,
            sha256_hex,width,height,duration_ms
          from public.media_derivatives where asset_id=${videoRow.id} order by variant
        `;
        assert.deepEqual(
          derivativeRows.map((row) => row.variant),
          ["thumbnail", "video-poster", "video-stream"],
        );
        const derivativePrefix = `${property}/units/${primaryUnit}/video-derivatives/v2/${videoRow.id}/${videoRow.sha256_hex}/`;
        for (const derivative of derivativeRows) {
          assert.equal(derivative.bucket, "property-images");
          assert(derivative.object_path.startsWith(derivativePrefix));
          assert.equal(
            derivative.mime_type,
            derivative.variant === "video-stream" ? "video/webm" : "image/jpeg",
          );
          const stored = await auth.storage
            .from("property-images")
            .download(derivative.object_path);
          assert.equal(
            stored.error,
            null,
            "A verified private derivative must be present in storage.",
          );
          const bytes = Buffer.from(await stored.data.arrayBuffer());
          assert.equal(bytes.length, derivative.file_size_bytes);
          assert.equal(createHash("sha256").update(bytes).digest("hex"), derivative.sha256_hex);
          if (derivative.variant === "video-stream") {
            assert.equal(
              bytes.subarray(0, 4).toString("hex"),
              "1a45dfa3",
              "The stream must be a real WebM container.",
            );
            assert(derivative.duration_ms >= 250 && derivative.duration_ms <= 300000);
          } else {
            assert.equal(
              bytes.subarray(0, 2).toString("hex"),
              "ffd8",
              "Poster and thumbnail must be real JPEG bytes.",
            );
            assert.equal(derivative.duration_ms, null);
          }
          assert(derivative.width > 0 && derivative.width <= 1920);
          assert(derivative.height > 0 && derivative.height <= 1080);
        }
        const expiringPrivateGrant = await auth.storage
          .from("property-images")
          .createSignedUrl(videoRow.object_path, 1);
        assert.equal(expiringPrivateGrant.error, null);
        await wait(2500);
        const expiredGrantResponse = await fetch(expiringPrivateGrant.data.signedUrl, {
          redirect: "error",
        });
        assert.notEqual(
          expiredGrantResponse.status,
          200,
          "An expired private media grant must not return the original video bytes.",
        );
        const unauthenticatedStorage = createClient(API_URL, ANON_KEY, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const deniedOriginal = await unauthenticatedStorage.storage
          .from("property-images")
          .download(videoRow.object_path);
        assert(deniedOriginal.error, "Anonymous callers must not read the private original video.");
        for (const derivative of derivativeRows) {
          const denied = await unauthenticatedStorage.storage
            .from("property-images")
            .download(derivative.object_path);
          assert(denied.error, "Anonymous callers must not read private video derivatives.");
        }
        const directDerivativeRead = await unauthenticatedStorage
          .from("media_derivatives")
          .select("object_path")
          .eq("asset_id", videoRow.id);
        assert(
          directDerivativeRead.error || directDerivativeRead.data?.length === 0,
          "Browser roles cannot enumerate derivative catalog rows.",
        );
        await videoPanel.getByText("Private · queued for inspection").waitFor();
        await videoPanel.getByText(/^Ready for publication review\b/).waitFor({ timeout: 15_000 });
        await panel.reload({ waitUntil: "domcontentloaded" });
        const refreshedPropertyPanel = panel
          .locator("details")
          .filter({ hasText: "QA stay" })
          .first();
        await refreshedPropertyPanel.locator("summary").first().click();
        const refreshedUnitEditor = refreshedPropertyPanel
          .locator("details")
          .filter({ hasText: "QA unit" })
          .last();
        await refreshedUnitEditor.locator("summary").first().click();
        const refreshedVideoPanel = refreshedUnitEditor.getByRole("region", {
          name: "Private video intake",
        });
        await refreshedVideoPanel
          .getByText(/^Ready for publication review\b/)
          .waitFor({ timeout: 15_000 });
        const publicationControls = refreshedUnitEditor.getByRole("region", {
          name: "Publication and captions for Synthetic silent unit walkthrough",
        });
        await publicationControls.getByText("Publication: draft", { exact: true }).waitFor();
        await publicationControls.getByText("Brand watermark verified", { exact: true }).waitFor();
        const captionContent =
          "WEBVTT\n\n00:00:00.000 --> 00:00:01.500\nA quiet synthetic room walkthrough.\n";
        await publicationControls.getByLabel("Default caption track").check();
        await publicationControls.getByLabel("Upload UTF-8 WebVTT captions").setInputFiles({
          name: "browser-unit-en.vtt",
          mimeType: "text/vtt",
          buffer: Buffer.from(captionContent, "utf8"),
        });
        await publicationControls.getByRole("button", { name: "Add caption track" }).click();
        await publicationControls
          .getByText(/English · en · 1 cues · default/)
          .waitFor({ timeout: 10_000 });
        const captionRows =
          await database`select id,language_tag,label,is_default,webvtt_content,sha256_hex,cue_count
          from public.media_video_caption_tracks where asset_id=${videoRow.id}`;
        assert.equal(captionRows.length, 1);
        assert.equal(captionRows[0].language_tag, "en");
        assert.equal(captionRows[0].is_default, true);
        assert.equal(captionRows[0].webvtt_content, captionContent);
        assert.equal(
          captionRows[0].sha256_hex,
          createHash("sha256").update(captionContent).digest("hex"),
        );
        assert.equal(captionRows[0].cue_count, 1);

        step = "authorized processed administrator video preview playback and seeking";
        await publicationControls
          .getByRole("button", { name: "Preview processed private video" })
          .click();
        const privatePreview = publicationControls.getByLabel(
          "Private processed preview of Synthetic silent unit walkthrough",
        );
        const privatePlayback = await verifyVideoPlaybackAndSeek(privatePreview);
        assert(
          privatePlayback.progressed && privatePlayback.seeked && privatePlayback.duration >= 1.5,
          "The AAL2-authorized private derivative preview must decode, play and seek.",
        );
        assert.equal(
          (await fetch(baseURL + "/api/public/videos/" + videoRow.id)).status,
          404,
          "Draft derivatives must remain unavailable through the anonymous delivery route.",
        );
        await publicationControls.getByRole("button", { name: "Publish video" }).click();
        await publicationControls.getByText("Publication: published", { exact: true }).waitFor();
        const savedCaptionId = captionRows[0].id;
        if (hardenedContract) {
          step = "authorized branded external player and frame-origin policy";
          const embedControls = publicationControls.getByRole("region", {
            name: "External video embed settings",
          });
          await embedControls
            .getByLabel("Allow the branded, watermarked player on approved domains")
            .check();
          await embedControls
            .getByLabel("Approved external embed domains")
            .fill("https://embed.partner.example.com");
          await embedControls.getByRole("button", { name: "Save embed settings" }).click();
          await embedControls.getByRole("button", { name: "Copy iframe code" }).waitFor();
          const generatedEmbedCode = await embedControls
            .getByLabel("Embeddable iframe code")
            .innerText();
          assert.match(generatedEmbedCode, /loading="lazy"/);
          assert.match(generatedEmbedCode, /aspect-ratio:16\/9/);
          assert.match(generatedEmbedCode, /strict-origin-when-cross-origin/);
          const embedResponse = await fetch(baseURL + "/embed/videos/" + videoRow.id);
          assert.equal(embedResponse.status, 200);
          assert.match(
            embedResponse.headers.get("content-security-policy") ?? "",
            /frame-ancestors 'self' https:\/\/embed\.partner\.example\.com/,
          );
          const embedPolicy = embedResponse.headers.get("content-security-policy") ?? "";
          assert.match(embedPolicy, /style-src 'nonce-[A-Za-z0-9+/]+=*'/);
          assert.doesNotMatch(embedPolicy, /unsafe-inline/);
          assert.match(embedResponse.headers.get("cache-control") ?? "", /no-store/);
          const embedDocument = await embedResponse.text();
          assert.match(embedDocument, /My Urban Staycation/);
          assert.match(embedDocument, new RegExp("/captions/" + savedCaptionId));
          assert.doesNotMatch(embedDocument, /video-original|storage\/v1\/object\/sign/i);
          const firstPartyFrame = publicationControls.frameLocator(
            'iframe[title="Preview of Synthetic silent unit walkthrough external player"]',
          );
          const embeddedPlayback = await verifyVideoPlaybackAndSeek(
            firstPartyFrame.getByLabel("Synthetic silent unit walkthrough"),
          );
          assert(
            embeddedPlayback.progressed && embeddedPlayback.seeked,
            "The first-party player must play and seek the processed watermarked derivative.",
          );
          const partnerOriginPage = await panel.context().newPage();
          await partnerOriginPage.route("https://embed.partner.example.com/fixture", (route) =>
            route.fulfill({
              status: 200,
              contentType: "text/html; charset=utf-8",
              body: `<!doctype html><html><body><iframe title="Approved partner player" src="https://player.myurban.test/embed/videos/${videoRow.id}" allow="fullscreen; picture-in-picture" allowfullscreen></iframe></body></html>`,
            }),
          );
          await partnerOriginPage.route("https://player.myurban.test/**", async (route) => {
            const requested = new URL(route.request().url());
            const headers = route.request().headers();
            const upstream = await fetch(baseURL + requested.pathname + requested.search, {
              headers: headers.range ? { range: headers.range } : {},
            });
            const responseHeaders = {};
            for (const name of [
              "accept-ranges",
              "cache-control",
              "content-length",
              "content-range",
              "content-security-policy",
              "content-type",
              "pragma",
              "referrer-policy",
              "x-content-type-options",
            ]) {
              const value = upstream.headers.get(name);
              if (value) responseHeaders[name] = value;
            }
            await route.fulfill({
              status: upstream.status,
              headers: responseHeaders,
              body: Buffer.from(await upstream.arrayBuffer()),
            });
          });
          await partnerOriginPage.goto("https://embed.partner.example.com/fixture");
          const approvedPartnerFrame = partnerOriginPage.frameLocator(
            'iframe[title="Approved partner player"]',
          );
          const partnerPlayback = await verifyVideoPlaybackAndSeek(
            approvedPartnerFrame.getByLabel("Synthetic silent unit walkthrough"),
          );
          assert(
            partnerPlayback.progressed && partnerPlayback.seeked,
            "The approved HTTPS partner origin must load and play the first-party watermarked player.",
          );
          await partnerOriginPage.close();
        }
        const rangeResponse = await fetch(baseURL + "/api/public/videos/" + videoRow.id, {
          headers: { Range: "bytes=0-127" },
        });
        assert.equal(rangeResponse.status, 206, "Published playback must support byte ranges.");
        assert.match(rangeResponse.headers.get("content-range") ?? "", /^bytes 0-127\/\d+$/);
        assert.match(rangeResponse.headers.get("cache-control") ?? "", /private, no-store/);
        assert.equal((await rangeResponse.arrayBuffer()).byteLength, 128);
        for (const variant of ["poster", "thumbnail"]) {
          const previewResponse = await fetch(
            baseURL + "/api/public/videos/" + videoRow.id + "/" + variant,
          );
          assert.equal(
            previewResponse.status,
            200,
            `Published ${variant} should be delivered through the controlled route.`,
          );
          assert.match(previewResponse.headers.get("content-type") ?? "", /^image\/jpeg/);
          assert.match(previewResponse.headers.get("cache-control") ?? "", /private, no-store/);
          assert.equal(
            Buffer.from(await previewResponse.arrayBuffer())
              .subarray(0, 2)
              .toString("hex"),
            "ffd8",
            `Published ${variant} must contain a JPEG derivative.`,
          );
        }
        const captionResponse = await fetch(
          baseURL + "/api/public/videos/" + videoRow.id + "/captions/" + savedCaptionId,
        );
        assert.equal(captionResponse.status, 200);
        assert.match(captionResponse.headers.get("content-type") ?? "", /^text\/vtt/);
        assert.match(captionResponse.headers.get("cache-control") ?? "", /private, no-store/);
        assert.equal(await captionResponse.text(), captionContent);

        step = "anonymous published unit video playback, captions and seek";
        const publicContext = await browser.newContext({
          baseURL,
          viewport: { width: 390, height: 844 },
          serviceWorkers: "block",
          hasTouch: true,
          isMobile: true,
        });
        await publicContext.route("**/*", (route) =>
          [baseURL, API_URL].includes(new URL(route.request().url()).origin)
            ? route.continue()
            : route.abort(),
        );
        const publicPage = await publicContext.newPage();
        observeBrowserPage(publicPage, 390);
        publicPage.setDefaultTimeout(45000);
        await publicPage.goto("/stays/qa-stay", { waitUntil: "load" });
        await publicPage.waitForLoadState("networkidle", { timeout: 10_000 });
        const openUnitGallery = publicPage.getByRole("button", {
          name: "Open unit gallery for QA unit",
        });
        await openUnitGallery.waitFor({ state: "visible" });
        await openUnitGallery.click();
        const publicGallery = publicPage.getByRole("dialog");
        await publicGallery.waitFor({ state: "visible" });
        const publicGalleryHeading = publicGallery.getByRole("heading", {
          name: "QA unit gallery",
        });
        try {
          await publicGalleryHeading.waitFor({ state: "visible", timeout: 10_000 });
        } catch (error) {
          const galleryState = await publicPage.evaluate(() => ({
            dialogs: Array.from(document.querySelectorAll('[role="dialog"]')).map((dialog) => ({
              visible: dialog.getBoundingClientRect().width > 0,
              headings: Array.from(dialog.querySelectorAll("h1,h2,h3"))
                .map((heading) => heading.textContent?.trim() ?? "")
                .filter(Boolean),
            })),
            galleryButtons: Array.from(document.querySelectorAll("button[aria-label*='gallery']"))
              .map((button) => button.getAttribute("aria-label"))
              .filter(Boolean),
          }));
          throw new Error(
            `Published unit gallery dialog heading was not available: ${JSON.stringify(galleryState)}; ${error instanceof Error ? error.message : "unknown browser error"}`,
          );
        }
        await publicGallery.getByRole("button", { name: "Next slide" }).click();
        await publicGallery.getByRole("button", { name: "Next slide" }).click();
        const publicVideo = publicGallery.getByLabel("Synthetic silent unit walkthrough");
        const publicPlayback = await verifyVideoPlaybackAndSeek(publicVideo);
        assert(
          publicPlayback.progressed && publicPlayback.seeked && publicPlayback.duration >= 1.5,
          "The published unit video must play and seek in the responsive public gallery.",
        );
        await publicVideo.evaluate((element) => {
          const track = element.querySelector("track[kind='captions']");
          if (track) track.track.mode = "showing";
        });
        await publicPage.waitForFunction(() => {
          const element = document.querySelector(
            'video[aria-label="Synthetic silent unit walkthrough"] track[kind="captions"]',
          );
          return element?.readyState === 2 && element.track.cues?.length === 1;
        });
        const captionPlayback = await publicVideo.evaluate((element) => {
          const track = element.querySelector("track[kind='captions']");
          return {
            count: track?.track.cues?.length ?? 0,
            cue: track?.track.cues?.[0]?.text ?? "",
            default: track?.default ?? false,
            language: track?.srclang ?? "",
          };
        });
        assert.deepEqual(captionPlayback, {
          count: 1,
          cue: "A quiet synthetic room walkthrough.",
          default: true,
          language: "en",
        });
        await publicContext.close();

        step = "ready unit video replacement intake";
        await videoFilePicker.setInputFiles({
          name: "browser-unit-silent-replacement.webm",
          mimeType: "video/webm",
          buffer: syntheticVideo,
        });
        await videoPanel
          .getByLabel("Video title for browser-unit-silent-replacement.webm")
          .fill("Synthetic replacement unit walkthrough");
        await videoPanel
          .getByLabel("Video description for browser-unit-silent-replacement.webm")
          .fill("Second synthetic version for atomic publication replacement.");
        await reviewUploadButton.click();
        let replacementVideoRows = [];
        for (let attempt = 0; attempt < 90; attempt += 1) {
          replacementVideoRows = await database`
            select a.id,a.publication_status,a.processing_status,j.status as job_status,a.updated_at,
              j.safe_error_code as safe_error_code,j.id as job_id
            from public.media_assets a
            join public.media_processing_jobs j on j.asset_id=a.id and j.job_type='inspect'
            where a.title='Synthetic replacement unit walkthrough' and a.property_id=${property}
              and a.unit_id=${primaryUnit}
            order by a.created_at desc limit 1`;
          if (replacementVideoRows.length && replacementVideoRows[0].job_status === "failed") {
            throw new Error(
              "The replacement video did not pass isolated processing (safe code: " +
                (replacementVideoRows[0].safe_error_code ?? "unavailable") +
                ").",
            );
          }
          if (
            replacementVideoRows.length &&
            replacementVideoRows[0].processing_status === "ready" &&
            replacementVideoRows[0].job_status === "complete"
          )
            break;
          await wait(1000);
        }
        assert.equal(replacementVideoRows.length, 1);
        const replacementVideoRow = replacementVideoRows[0];
        assert.equal(replacementVideoRow.publication_status, "draft");
        assert.equal(replacementVideoRow.processing_status, "ready");
        assert.equal(replacementVideoRow.job_status, "complete");

        step = "central Media Library property and unit video management";
        const mediaLibraryPage = await manager.context.newPage();
        observeBrowserPage(mediaLibraryPage, 390);
        mediaLibraryPage.setDefaultTimeout(45000);
        await mediaLibraryPage.goto("/admin/media");
        await mediaLibraryPage
          .getByRole("heading", { name: "Property and unit video library" })
          .waitFor();
        await mediaLibraryPage
          .getByLabel("Choose property for video management")
          .selectOption({ label: "QA stay · published" });
        await mediaLibraryPage
          .getByLabel("Choose property or unit video location")
          .selectOption({ label: "QA unit" });
        const libraryControls = mediaLibraryPage.getByRole("region", {
          name: "Publication and captions for Synthetic silent unit walkthrough",
        });
        await libraryControls.getByText("Publication: published", { exact: true }).waitFor();
        const replacementControls = mediaLibraryPage.getByRole("region", {
          name: "Publication and captions for Synthetic replacement unit walkthrough",
        });
        await replacementControls.getByText("Publication: draft", { exact: true }).waitFor();
        await replacementControls
          .getByLabel("Published video to replace with Synthetic replacement unit walkthrough")
          .selectOption({ label: "Synthetic silent unit walkthrough" });
        await replacementControls.getByRole("button", { name: "Replace atomically" }).click();
        await replacementControls.getByText("Publication: published", { exact: true }).waitFor();
        await libraryControls.getByText("Publication: draft", { exact: true }).waitFor();
        assert.equal(
          (await fetch(baseURL + "/api/public/videos/" + videoRow.id)).status,
          404,
          "Atomic replacement must stop new access to the prior published video.",
        );
        assert.equal(
          (await fetch(baseURL + "/embed/videos/" + videoRow.id)).status,
          404,
          "Atomic replacement must revoke new first-party embed documents for the previous video.",
        );
        assert.equal(
          (
            await fetch(baseURL + "/api/public/videos/" + replacementVideoRow.id, {
              headers: { Range: "bytes=0-127" },
            })
          ).status,
          206,
          "Atomic replacement must publish the ready derivative in the same database transition.",
        );
        await replacementControls.getByRole("button", { name: "Unpublish video" }).click();
        await replacementControls.getByText("Publication: draft", { exact: true }).waitFor();
        await libraryControls.getByText("Publication: draft", { exact: true }).waitFor();
        await mediaLibraryPage.close();
        assert.equal(
          (
            await fetch(baseURL + "/api/public/videos/" + videoRow.id, {
              headers: { Range: "bytes=0-127" },
            })
          ).status,
          404,
          "Unpublication must revoke all subsequent range requests.",
        );
        assert.equal(
          (
            await fetch(baseURL + "/api/public/videos/" + replacementVideoRow.id, {
              headers: { Range: "bytes=0-127" },
            })
          ).status,
          404,
          "Unpublication must revoke the replacement video too.",
        );
        assert.equal(
          (
            await database`select count(*)::int as count
              from public.media_video_public_caption_content(${videoRow.id}::uuid,${savedCaptionId}::uuid)`
          )[0].count,
          0,
          "Unpublication must immediately revoke subsequent caption access.",
        );
        log(
          "watermarked synthetic video was captioned, AAL2-previewed, published, played, seeked, unpublishing revoked range/caption delivery; originals remained private; private preview " +
            Math.round(privatePlayback.duration * 1000) +
            " ms and public preview " +
            Math.round(publicPlayback.duration * 1000) +
            " ms",
        );

        step = "unit gallery cover, ordering, metadata and preview";
        const unitImageCard = (alt) =>
          unitGallery.getByRole("img", { name: alt }).locator("xpath=ancestor::li").first();
        const coverCard = unitImageCard("Synthetic unit cover");
        const setCoverButton = coverCard.getByRole("button", { name: "Set cover" });
        const retryGallery = unitGallery.getByRole("button", {
          name: "Retry loading unit images",
        });
        if (await retryGallery.count()) await retryGallery.click();
        try {
          await unitGallery.getByRole("img", { name: "Synthetic unit cover" }).waitFor({
            timeout: 15000,
          });
          await setCoverButton.click({ timeout: 10000 });
        } catch (error) {
          const pageState = await panel
            .evaluate(() => ({
              path: window.location.pathname,
              title: document.title,
              headings: Array.from(document.querySelectorAll("h1, h2, h3"))
                .map((element) => element.textContent?.trim())
                .filter(Boolean)
                .slice(0, 16),
              details: Array.from(document.querySelectorAll("details"))
                .map((element) => ({
                  summary: element.querySelector(":scope > summary")?.textContent?.trim() ?? "",
                  open: element.open,
                }))
                .filter((item) => /QA stay|QA unit/i.test(item.summary))
                .slice(0, 8),
              alerts: Array.from(document.querySelectorAll('[role="alert"]'))
                .map((element) => element.textContent?.trim())
                .filter(Boolean)
                .slice(0, 8),
              unitGalleryErrorKind: document
                .querySelector("[data-unit-gallery-error-kind]")
                ?.getAttribute("data-unit-gallery-error-kind"),
              unitGalleryRegions: document.querySelectorAll('[aria-label="Unit image gallery"]')
                .length,
            }))
            .catch(() => ({
              path: "unavailable",
              title: "unavailable",
              headings: [],
              details: [],
              alerts: [],
              unitGalleryErrorKind: "unavailable",
              unitGalleryRegions: 0,
            }));
          const renderedState = await unitGallery
            .evaluate((region) => ({
              connected: region.isConnected,
              status: Array.from(region.querySelectorAll('[role="status"]')).map((element) =>
                element.textContent?.trim(),
              ),
              alerts: Array.from(region.querySelectorAll('[role="alert"]')).map((element) =>
                element.textContent?.trim(),
              ),
              cards: Array.from(region.querySelectorAll("li")).map((card) => ({
                imageAlt: card.querySelector("img")?.getAttribute("alt") ?? null,
                buttons: Array.from(card.querySelectorAll("button")).map((button) => ({
                  label: button.getAttribute("aria-label"),
                  text: button.textContent?.trim(),
                  disabled: button.hasAttribute("disabled"),
                  visible: button.getClientRects().length > 0,
                })),
              })),
            }))
            .catch(() => ({ connected: false, status: [], alerts: [], cards: [] }));
          const persistedCover = await database`
            select media_cover_asset_id from public.units where id=${primaryUnit}
          `;
          log("Unit gallery cover failure state: " + JSON.stringify(pageState));
          throw new Error(
            "Unit cover control was unavailable: " +
              JSON.stringify({ renderedState, persistedCover, pageState, cause: String(error) }),
          );
        }
        await unitGallery.getByText("Unit gallery changes saved.", { exact: true }).waitFor();
        assert.equal(
          (await database`select media_cover_asset_id from units where id=${primaryUnit}`)[0]
            .media_cover_asset_id,
          uploadedUnitRows.find((row) => row.alt_text === "Synthetic unit cover").asset_id,
        );
        const readUnitGalleryOrder = () => database`
          select alt_text,position from media_usage_references
          where target_kind='unit' and slot_key='unit-gallery' and unit_id=${primaryUnit}
          order by position
        `;
        const waitForRenderedUnitGalleryOrder = (expected) =>
          panel.waitForFunction((order) => {
            const region = document.querySelector('[aria-label="Unit image gallery"]');
            const rendered = Array.from(region?.querySelectorAll("li") ?? [])
              .map((card) => card.querySelector("img")?.getAttribute("alt") ?? "")
              .filter(Boolean);
            return (
              rendered.length === order.length &&
              rendered.every((alt, index) => alt === order[index])
            );
          }, expected);
        const moveUnitGalleryImage = async (alt, direction, expectedOrder) => {
          const label = `Move ${alt} ${direction}`;
          try {
            await unitImageCard(alt).getByRole("button", { name: label }).click({ timeout: 15000 });
            await waitForRenderedUnitGalleryOrder(expectedOrder);
          } catch (error) {
            const rendered = await unitGallery
              .evaluate((region) =>
                (() => {
                  const cards = Array.from(region.querySelectorAll("li"));
                  const matched = cards.filter(
                    (card) =>
                      card.querySelector("img")?.getAttribute("alt") === "Synthetic unit bedroom",
                  );
                  return {
                    status: Array.from(region.querySelectorAll('[role="status"]')).map((item) =>
                      item.textContent?.trim(),
                    ),
                    alerts: Array.from(region.querySelectorAll('[role="alert"]')).map((item) =>
                      item.textContent?.trim(),
                    ),
                    cards: cards.map(
                      (card) => card.querySelector("img")?.getAttribute("alt") ?? "",
                    ),
                    target: matched.map((card) =>
                      Array.from(card.querySelectorAll("button")).map((button) => ({
                        label: button.getAttribute("aria-label"),
                        disabled: button.disabled,
                        visible: button.getClientRects().length > 0,
                      })),
                    ),
                  };
                })(),
              )
              .catch(() => ({ status: [], alerts: [], cards: [], target: [] }));
            const persistedOrder = await readUnitGalleryOrder();
            const [{ media_gallery_version: version, media_cover_asset_id: cover }] =
              await database`select media_gallery_version,media_cover_asset_id
                from public.units where id=${primaryUnit}`;
            log(
              "Unit gallery reorder diagnostic: " +
                JSON.stringify({
                  alt,
                  direction,
                  expectedOrder,
                  persistedOrder,
                  version,
                  cover,
                  rendered,
                }),
            );
            throw new Error(`Unit gallery reorder failed: ${String(error)}`);
          }
        };
        let unitPositions = await readUnitGalleryOrder();
        assert.deepEqual(
          unitPositions.map((row) => row.position),
          [0, 1],
          "The two synthetic unit images must have contiguous gallery positions before reorder.",
        );
        const roomPosition = unitPositions.findIndex(
          (row) => row.alt_text === "Synthetic unit bedroom",
        );
        assert.notEqual(
          roomPosition,
          -1,
          "The synthetic bedroom image must be attached to the unit.",
        );
        await waitForRenderedUnitGalleryOrder(unitPositions.map((row) => row.alt_text));
        if (roomPosition === 0) {
          await moveUnitGalleryImage("Synthetic unit bedroom", "later", [
            "Synthetic unit cover",
            "Synthetic unit bedroom",
          ]);
          unitPositions = await readUnitGalleryOrder();
          assert.deepEqual(
            unitPositions.map((row) => row.alt_text),
            ["Synthetic unit cover", "Synthetic unit bedroom"],
          );
        }
        await moveUnitGalleryImage("Synthetic unit bedroom", "earlier", [
          "Synthetic unit bedroom",
          "Synthetic unit cover",
        ]);
        unitPositions = await readUnitGalleryOrder();
        assert.deepEqual(
          unitPositions.map((row) => row.alt_text),
          ["Synthetic unit bedroom", "Synthetic unit cover"],
        );
        const metadataCard = unitImageCard("Synthetic unit bedroom");
        await metadataCard.getByLabel("Unit image title 1").fill("Updated unit bedroom");
        await metadataCard.getByLabel("Unit image caption 1").fill("Synthetic room detail");
        await metadataCard.getByRole("button", { name: "Save details" }).click();
        let updatedReference = [];
        for (let attempt = 0; attempt < 50; attempt += 1) {
          updatedReference = await database`
            select target_title,caption,target_category from media_usage_references
            where target_kind='unit' and slot_key='unit-gallery' and unit_id=${primaryUnit}
              and alt_text='Synthetic unit bedroom'
          `;
          if (
            updatedReference[0]?.target_title === "Updated unit bedroom" &&
            updatedReference[0]?.caption === "Synthetic room detail"
          )
            break;
          await wait(100);
        }
        assert.deepEqual(updatedReference[0], {
          target_title: "Updated unit bedroom",
          caption: "Synthetic room detail",
          target_category: "bedroom",
        });
        await metadataCard.getByRole("button", { name: "Preview Updated unit bedroom" }).click();
        await panel
          .getByRole("dialog")
          .getByRole("heading", { name: "Unit image preview" })
          .waitFor();
        await panel.keyboard.press("Escape");

        step = "unit gallery replacement and same-property canonical asset reuse";
        const beforeReplace = await database`
          select id as reference_id,asset_id from media_usage_references
          where target_kind='unit' and slot_key='unit-gallery' and unit_id=${primaryUnit}
            and alt_text='Synthetic unit bedroom'
        `;
        await unitImageCard("Synthetic unit bedroom")
          .locator('input[type="file"]')
          .setInputFiles({
            name: "browser-unit-room-replacement.png",
            mimeType: "image/png",
            buffer: onePixelPng(32, 74, 187),
          });
        await unitGallery
          .getByLabel("Alternative text for browser-unit-room-replacement.png")
          .fill("Synthetic unit replacement");
        await unitGallery.getByRole("button", { name: "Upload reviewed images" }).click();
        await unitGallery
          .getByText("Saved 1 unit image.", { exact: true })
          .waitFor({ timeout: 45000 });
        const afterReplace = await database`
          select id as reference_id,asset_id from media_usage_references
          where target_kind='unit' and slot_key='unit-gallery' and unit_id=${primaryUnit}
            and alt_text='Synthetic unit replacement'
        `;
        assert.equal(afterReplace[0].reference_id, beforeReplace[0].reference_id);
        assert.notEqual(afterReplace[0].asset_id, beforeReplace[0].asset_id);
        assert.equal(
          (
            await database`select count(*)::int as count from media_assets where id=${beforeReplace[0].asset_id}`
          )[0].count,
          1,
          "Replacement must retain the former canonical asset rather than deleting shared bytes.",
        );

        const reusableAsset = await database`
          select id,object_path from media_assets
          where property_id=${property} and original_filename='browser-property-referenced.png'
            and bucket='property-images' and storage_state='active'
          limit 1
        `;
        assert.equal(
          reusableAsset.length,
          1,
          "Expected a same-property canonical asset from the property gallery.",
        );
        const assetCountBeforeAttach = (
          await database`
          select count(*)::int as count from media_assets where object_path=${reusableAsset[0].object_path}
        `
        )[0].count;
        const attachSection = unitGallery
          .locator("details")
          .filter({ hasText: "Attach an existing asset from this property" })
          .first();
        await attachSection.locator(":scope > summary").click();
        await attachSection
          .getByLabel("Search compatible property media")
          .fill("browser-property-referenced.png");
        const compatibleRow = attachSection
          .locator("li")
          .filter({ hasText: "browser-property-referenced.png" })
          .first();
        await compatibleRow.getByRole("button", { name: "Attach", exact: true }).waitFor();
        await compatibleRow.getByRole("button", { name: "Attach", exact: true }).click();
        await unitGallery.getByText("Unit gallery changes saved.", { exact: true }).waitFor();
        assert.equal(
          (
            await database`select count(*)::int as count from media_assets where object_path=${reusableAsset[0].object_path}`
          )[0].count,
          assetCountBeforeAttach,
          "Reusing a same-property image must not duplicate storage metadata or bytes.",
        );
        assert.equal(
          (
            await database`select count(*)::int as count from media_usage_references
            where target_kind='unit' and slot_key='unit-gallery' and unit_id=${primaryUnit}
              and asset_id=${reusableAsset[0].id}`
          )[0].count,
          1,
        );

        const publicStay = await panel.goto(baseURL + "/stays/qa-stay", {
          waitUntil: "domcontentloaded",
        });
        assert.equal(publicStay.status(), 200);
        await panel.getByRole("button", { name: "Open unit gallery for QA unit" }).waitFor();
        await panel.getByText(/3 unit photos/).waitFor();
        log(
          "unit image upload, metadata, cover, order, replacement, parent asset reuse and public unit rendering passed",
        );
      }
      if (path === "/admin/content" && width === 390) {
        step = "CMS category create with gallery";
        const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
        const categoryTitle = "Browser guide " + suffix;
        const categorySlug = "browser-guide-" + suffix;
        const categoryEditor = panel
          .locator("details")
          .filter({ hasText: "Create category" })
          .first();
        await categoryEditor.locator(":scope > summary").click();
        await categoryEditor.getByLabel("Title", { exact: true }).fill(categoryTitle);
        await categoryEditor.getByLabel("URL slug").fill(categorySlug);
        await categoryEditor.getByLabel("Visibility").selectOption("published");
        await categoryEditor.getByRole("button", { name: "Add gallery image" }).click();
        await categoryEditor.getByLabel("Gallery image 1 alt text").fill("City guide cover");
        const cmsImage = onePixelPng(48, 98, 175);
        await categoryEditor.getByLabel("Choose image file for Gallery image 1").setInputFiles({
          name: "browser-cms-guide-cover.png",
          mimeType: "image/png",
          buffer: cmsImage,
        });
        await categoryEditor.getByRole("button", { name: "Upload selected image" }).click();
        const cmsImageUrlInput = categoryEditor.getByLabel("Gallery image 1 URL");
        await panel.waitForFunction(
          (input) =>
            input instanceof HTMLInputElement && input.value.startsWith("/api/public/cms-media/"),
          await cmsImageUrlInput.elementHandle(),
        );
        const mediaPicker = categoryEditor
          .locator("details")
          .filter({ hasText: "Select from media library" })
          .first();
        await mediaPicker.locator(":scope > summary").click();
        await mediaPicker.getByLabel("Search media library").fill("browser-cms-guide-cover.png");
        const searchedMedia = mediaPicker.getByRole("button", {
          name: /browser-cms-guide-cover\.png/,
        });
        await searchedMedia.waitFor();
        assert.equal(
          await searchedMedia.count(),
          1,
          "Filename search should return the matching persisted media item.",
        );
        await searchedMedia.click();
        const cmsImageUrl = await cmsImageUrlInput.inputValue();
        const cmsMediaRecord = await database`
          select value from public.site_settings
          where key like 'media:v1:%' and value->>'alt'='City guide cover'
          order by updated_at desc limit 1
        `;
        assert.equal(cmsMediaRecord.length, 1, "CMS upload metadata was not stored.");
        const cmsMedia = cmsMediaRecord[0].value;
        assert.match(cmsMedia.objectPath, /^[a-f0-9-]{36}\/[a-f0-9-]{36}\.png$/);
        const privateCmsObject = await auth.storage.from("cms-media").download(cmsMedia.objectPath);
        assert.equal(privateCmsObject.error, null, "Private CMS image bytes were not stored.");
        assert.deepEqual(
          Buffer.from(await privateCmsObject.data.arrayBuffer()),
          cmsImage,
          "Stored CMS media bytes differ from the selected local file.",
        );
        assert.equal(
          (await fetch(baseURL + cmsImageUrl)).status,
          404,
          "Unpublished CMS media must not be publicly served.",
        );
        step =
          "central media library upload and legacy category filter (" +
          (hardenedContract ? "hardened" : "baseline") +
          ")";
        await panel.goto("/admin/media");
        if (!hardenedContract) {
          await panel
            .getByText(
              "The canonical catalog is unavailable until its managed schema proposal is accepted.",
              { exact: true },
            )
            .waitFor();
        }
        const centralMediaManager = panel.getByRole("region", {
          name: "Media library management",
        });
        const centralLibraryFilename = "browser-cms-central-library-" + randomUUID() + ".png";
        await centralMediaManager.getByLabel("Image file").setInputFiles({
          name: centralLibraryFilename,
          mimeType: "image/png",
          buffer: cmsImage,
        });
        await centralMediaManager
          .getByLabel("New library image alt text")
          .fill("Central library test image");
        await centralMediaManager.getByRole("button", { name: "Upload image" }).click();
        await panel
          .getByText("Image uploaded to the private CMS library.", { exact: true })
          .waitFor();
        const centralImageRow = await database`
          select value from public.site_settings
          where key like 'media:v1:%' and value->>'name'=${centralLibraryFilename}
          limit 1
        `;
        assert.equal(
          centralImageRow.length,
          1,
          "Central uploader did not persist a CMS media record.",
        );
        const centralImage = centralImageRow[0].value;
        const centralImageObject = await auth.storage
          .from("cms-media")
          .download(centralImage.objectPath);
        assert.equal(
          centralImageObject.error,
          null,
          "Central uploader did not persist image bytes.",
        );
        assert.deepEqual(
          Buffer.from(await centralImageObject.data.arrayBuffer()),
          cmsImage,
          "Central uploader stored bytes different from the synthetic input.",
        );
        const legacyCategoryProbe = await auth
          .from("site_settings")
          .select("key")
          .eq("key", `media:v1:${centralImage.id}`)
          .filter("value->>archivedAt", "is", "null")
          .or("value->>category.eq.general,value->>category.is.null");
        assert.equal(
          legacyCategoryProbe.error,
          null,
          "The API rejected the legacy general-category filter.",
        );
        assert.deepEqual(
          legacyCategoryProbe.data?.map((row) => row.key),
          [`media:v1:${centralImage.id}`],
          "The legacy general-category filter did not return its uploaded CMS asset.",
        );
        await centralMediaManager.getByLabel("Filter media by category").selectOption("general");
        await waitForMediaLibraryRefresh(panel);
        const centralManagedAsset = centralMediaManager
          .locator("article")
          .filter({ hasText: centralLibraryFilename });
        const centralVisibleAssetCount = await centralManagedAsset.count();
        const centralLibraryMessages = await centralMediaManager
          .locator('[role="alert"], [role="status"]')
          .allTextContents();
        assert.equal(
          centralVisibleAssetCount,
          1,
          "The general-category refresh did not render the uploaded CMS asset; messages=" +
            JSON.stringify(centralLibraryMessages),
        );
        await centralManagedAsset.waitFor();
        const centralAssetCheckbox = centralManagedAsset.getByRole("checkbox", {
          name: "Select " + centralLibraryFilename,
        });
        const centralAssetCheckboxCount = await centralAssetCheckbox.count();
        const centralAssetControlState = await centralManagedAsset.evaluate((article) => ({
          checkboxes: Array.from(article.querySelectorAll('input[type="checkbox"]')).map(
            (input) => ({
              label: input.getAttribute("aria-label"),
              disabled: input.disabled,
            }),
          ),
          storageState: article.textContent?.match(
            /storage (active|deletion_pending|deleted|legacy|unknown)/,
          )?.[1],
        }));
        assert.equal(
          centralAssetCheckboxCount,
          1,
          "The uploaded CMS asset must render one accessible selection control; state=" +
            JSON.stringify(centralAssetControlState),
        );
        assert.equal(
          await centralAssetCheckbox.isEnabled(),
          true,
          "The uploaded CMS asset must be selectable; state=" +
            JSON.stringify(centralAssetControlState),
        );
        let expectedBulkUpdates = 1;
        if (hardenedContract) {
          step = "central media library multi-asset selection (hardened)";
          const categoryFilter = centralMediaManager.getByLabel("Filter media by category");
          await categoryFilter.selectOption("all");
          assert.equal(await categoryFilter.inputValue(), "all");
          await centralMediaManager.getByLabel("Search managed media library").fill("browser-cms-");
          const reusedCmsAsset = centralMediaManager
            .locator("article")
            .filter({ hasText: "browser-cms-guide-cover.png" });
          await reusedCmsAsset.waitFor({ timeout: 10_000 });
          assert.equal(
            await centralManagedAsset.count(),
            1,
            "The current upload should remain visible alongside the reused CMS asset.",
          );
          await reusedCmsAsset
            .getByRole("checkbox", { name: "Select browser-cms-guide-cover.png" })
            .check();
          expectedBulkUpdates = 2;
        }
        await centralAssetCheckbox.check({ timeout: 5000 });
        await centralMediaManager
          .getByText(`${expectedBulkUpdates} selected`, { exact: true })
          .waitFor();
        step =
          "central media bulk metadata update (" +
          (hardenedContract ? "hardened" : "baseline") +
          ")";
        await centralMediaManager.getByLabel("Bulk media category").selectOption("editorial");
        await centralMediaManager.getByLabel("Bulk media tags").fill("central, synthetic");
        panel.once("dialog", (dialog) => void dialog.accept());
        await centralMediaManager.getByRole("button", { name: "Apply category and tags" }).click();
        await panel
          .getByText(`Updated metadata for ${expectedBulkUpdates} asset(s).`, { exact: true })
          .waitFor();
        const updatedCentralRecord = await database`
          select value from public.site_settings
          where key like 'media:v1:%' and value->>'name'=${centralLibraryFilename}
          limit 1
        `;
        assert.equal(updatedCentralRecord.length, 1);
        assert.equal(updatedCentralRecord[0].value.category, "editorial");
        assert.deepEqual(updatedCentralRecord[0].value.tags, ["central", "synthetic"]);
        if (hardenedContract) {
          const updatedCentralAsset = await database`
            select category,tags from public.media_assets where id=${updatedCentralRecord[0].value.id}
          `;
          assert.deepEqual(updatedCentralAsset[0], {
            category: "editorial",
            tags: ["central", "synthetic"],
          });
          const updatedReusedCmsRecord = await database`
            select value from public.site_settings
            where key like 'media:v1:%' and value->>'name'='browser-cms-guide-cover.png'
            limit 1
          `;
          assert.equal(updatedReusedCmsRecord.length, 1);
          const updatedReusedCmsAsset = await database`
            select category,tags from public.media_assets where id=${updatedReusedCmsRecord[0].value.id}
          `;
          assert.deepEqual(updatedReusedCmsAsset[0], {
            category: "editorial",
            tags: ["central", "synthetic"],
          });
        }
        step =
          "central media archive and restore (" +
          (hardenedContract ? "hardened" : "baseline") +
          ")";
        const archiveCategoryFilter = centralMediaManager.getByLabel("Filter media by category");
        if ((await archiveCategoryFilter.inputValue()) !== "all") {
          await archiveCategoryFilter.selectOption("all");
          await waitForMediaLibraryRefresh(panel);
        }
        await centralManagedAsset
          .getByRole("checkbox", { name: "Select " + centralLibraryFilename })
          .check();
        panel.once("dialog", (dialog) => void dialog.accept());
        await centralMediaManager.getByRole("button", { name: "Archive selected" }).click();
        await panel.getByText("Updated 1 asset(s).", { exact: true }).waitFor();
        await centralMediaManager.getByLabel("Show archived media").check();
        const archivedCentralAsset = centralMediaManager
          .locator("article")
          .filter({ hasText: centralLibraryFilename });
        await archivedCentralAsset.getByRole("button", { name: "Restore asset" }).waitFor();
        await archivedCentralAsset
          .getByRole("checkbox", { name: "Select " + centralLibraryFilename })
          .check();
        await centralMediaManager.getByRole("button", { name: "Restore selected" }).click();
        await panel.getByText("Updated 1 asset(s).", { exact: true }).waitFor();

        if (hardenedContract) {
          step = "central media reference-safe permanent cleanup";
          const cleanupLibraryFilename = "browser-cms-cleanup-" + randomUUID() + ".png";
          const cleanupUploadSuccess = panel.getByText(
            "Image uploaded to the private CMS library.",
            { exact: true },
          );
          await cleanupUploadSuccess.waitFor({ state: "hidden" });
          await centralMediaManager.getByLabel("Image file").setInputFiles({
            name: cleanupLibraryFilename,
            mimeType: "image/png",
            buffer: cmsImage,
          });
          await centralMediaManager
            .getByLabel("New library image alt text")
            .fill("Synthetic cleanup image");
          await centralMediaManager.getByRole("button", { name: "Upload image" }).click();
          const cleanupUploader = centralMediaManager.getByRole("group", {
            name: "Upload an image to the CMS library",
          });
          const cleanupUploadError = cleanupUploader.getByRole("alert");
          const failedUploadRequests = [];
          const captureFailedUploadRequest = (request) => {
            if (request.resourceType() === "xhr" || request.resourceType() === "fetch") {
              failedUploadRequests.push(
                `${request.method()}:${request.failure()?.errorText ?? "request_failed"}`,
              );
            }
          };
          panel.on("requestfailed", captureFailedUploadRequest);
          try {
            await cleanupUploadSuccess
              .or(cleanupUploadError)
              .waitFor({ state: "visible", timeout: 45_000 });
          } catch (cause) {
            const progressValue = await cleanupUploader
              .getByLabel("Media library upload progress")
              .getAttribute("value")
              .catch(() => null);
            const statusText = await cleanupUploader.locator("span").allTextContents();
            panel.off("requestfailed", captureFailedUploadRequest);
            const failureDetails = [
              `progress=${progressValue ?? "none"}`,
              `status=${statusText.join(" ").trim() || "none"}`,
              `failedXhr=${failedUploadRequests.join(",") || "none"}`,
            ].join("; ");
            throw new Error(
              `Synthetic CMS cleanup upload produced no terminal UI state (${failureDetails})`,
              { cause },
            );
          }
          panel.off("requestfailed", captureFailedUploadRequest);
          if (await cleanupUploadError.isVisible()) {
            const message =
              (await cleanupUploadError.textContent())?.trim() || "unknown upload error";
            throw new Error(`Synthetic CMS cleanup upload failed: ${message}`);
          }
          const cleanupMediaRecord = await database`
            select value from public.site_settings
            where key like 'media:v1:%' and value->>'name'=${cleanupLibraryFilename}
            limit 1
          `;
          assert.equal(
            cleanupMediaRecord.length,
            1,
            "Cleanup fixture metadata was not persisted for the fresh upload.",
          );
          const cleanupMedia = cleanupMediaRecord[0].value;
          const cleanupMediaObject = await auth.storage
            .from("cms-media")
            .download(cleanupMedia.objectPath);
          assert.equal(
            cleanupMediaObject.error,
            null,
            "Cleanup fixture bytes were not stored privately.",
          );
          await centralMediaManager.getByLabel("Filter media by category").selectOption("general");
          const cleanupManagerRow = centralMediaManager
            .locator("article")
            .filter({ hasText: cleanupLibraryFilename });
          await cleanupManagerRow.waitFor();
          await cleanupManagerRow
            .getByRole("checkbox", { name: "Select " + cleanupLibraryFilename })
            .check();
          panel.once("dialog", (dialog) => void dialog.accept());
          await centralMediaManager.getByRole("button", { name: "Archive selected" }).click();
          await centralMediaManager.getByLabel("Show archived media").check();
          await cleanupManagerRow.getByRole("button", { name: "Restore asset" }).waitFor();
          const canonicalInventory = panel.getByRole("region", {
            name: "Canonical cross-context image inventory",
          });
          await canonicalInventory.getByLabel("Include archived canonical media").check();
          const cleanupInventoryRow = canonicalInventory
            .locator("article")
            .filter({ hasText: cleanupLibraryFilename });
          await cleanupInventoryRow.waitFor();
          await cleanupInventoryRow
            .getByRole("button", { name: "Permanently remove unused image" })
            .waitFor();
          panel.once("dialog", (dialog) => void dialog.accept());
          await cleanupInventoryRow
            .getByRole("button", { name: "Permanently remove unused image" })
            .click();
          await panel
            .getByText(
              "Image objects were removed; the catalog and audit tombstone were retained.",
              {
                exact: true,
              },
            )
            .waitFor();
          const cleanupAcceptance = await database`
            select a.storage_state,j.status,
              (select count(*)::int from public.media_cleanup_objects o where o.job_id=j.id) as object_count,
              (select count(*)::int from public.media_cleanup_objects o where o.job_id=j.id and o.status='deleted') as deleted_count,
              exists(select 1 from storage.objects s where s.bucket_id='cms-media' and s.name=${cleanupMedia.objectPath}) as source_exists,
              exists(select 1 from public.site_settings s where s.key=${`media:v1:${cleanupMedia.id}`}) as tombstone_exists
            from public.media_assets a join public.media_cleanup_jobs j on j.asset_id=a.id
            where a.id=${cleanupMedia.id}
          `;
          assert.deepEqual(cleanupAcceptance[0], {
            storage_state: "deleted",
            status: "complete",
            object_count: 1,
            deleted_count: 1,
            source_exists: false,
            tombstone_exists: true,
          });
          const deletedDownload = await auth.storage
            .from("cms-media")
            .download(cleanupMedia.objectPath);
          assert.ok(
            deletedDownload.error,
            "A deleted private object must no longer be downloadable.",
          );
        }
        await panel.goto("/admin/content");
        await categoryEditor.locator(":scope > summary").click();
        await categoryEditor.getByRole("button", { name: "Add gallery image" }).click();
        await categoryEditor.getByLabel("Choose image file for Gallery image 1").setInputFiles({
          name: "browser-cms-disguised-executable.png",
          mimeType: "image/png",
          buffer: Buffer.from("MZ"),
        });
        const cmsObjectCountBeforeRejection = await database`
          select count(*)::int as count from storage.objects where bucket_id='cms-media'
        `;
        await categoryEditor.getByRole("button", { name: "Upload selected image" }).click();
        const cmsRejectionAlert = panel.getByRole("alert").last();
        await cmsRejectionAlert.waitFor({ timeout: 15_000 });
        const cmsRejectionMessage = (await cmsRejectionAlert.innerText()).trim();
        assert.match(
          cmsRejectionMessage,
          /image|upload|file|storage|signature/i,
          "An unsafe CMS image must surface a relevant rejection message.",
        );
        const rejectedCmsImage = await database`
          select count(*)::int as count from public.site_settings
          where key like 'media:v1:%' and value->>'name'='browser-cms-disguised-executable.png'
        `;
        assert.equal(
          rejectedCmsImage[0].count,
          0,
          "A disguised executable was registered as CMS media.",
        );
        const cmsObjectCountAfterRejection = await database`
          select count(*)::int as count from storage.objects where bucket_id='cms-media'
        `;
        assert.equal(
          cmsObjectCountAfterRejection[0].count,
          cmsObjectCountBeforeRejection[0].count,
          "A rejected CMS upload left an unreferenced Storage object.",
        );

        step = "CMS media metadata, archive and restore";
        const mediaManager = panel.getByRole("region", { name: "Media library management" });
        await mediaManager.getByRole("button", { name: "List view" }).click();
        assert.equal(
          await mediaManager
            .getByRole("button", { name: "List view" })
            .getAttribute("aria-pressed"),
          "true",
          "Media list view was not selected.",
        );
        await mediaManager.getByRole("button", { name: "Grid view" }).click();
        const managedSearch = mediaManager.getByLabel("Search managed media library");
        await managedSearch.fill("browser-cms-guide-cover.png");
        const mimeFilter = mediaManager.getByLabel("Filter media by type");
        await mimeFilter.selectOption("image/webp");
        await mediaManager.getByText("No media matches this search.", { exact: true }).waitFor();
        await mimeFilter.selectOption("image/png");
        const managedAsset = mediaManager
          .locator("article")
          .filter({ hasText: "browser-cms-guide-cover.png" });
        await managedAsset.waitFor();
        await managedAsset
          .getByLabel("Library title for browser-cms-guide-cover.png")
          .fill("Synthetic city guide asset");
        await managedAsset
          .getByLabel("Library alt text for browser-cms-guide-cover.png")
          .fill("Updated city guide cover");
        await managedAsset
          .getByLabel("Library caption for browser-cms-guide-cover.png")
          .fill("Synthetic media library caption");
        await managedAsset
          .getByLabel("Library category for browser-cms-guide-cover.png")
          .selectOption("editorial");
        await managedAsset
          .getByLabel("Library tags for browser-cms-guide-cover.png")
          .fill("city, guide, synthetic");
        await managedAsset.getByRole("button", { name: "Save media details" }).click();
        await panel.getByText("Media details saved.", { exact: true }).waitFor();
        const editedMediaRecord = await database`
          select value from public.site_settings
          where key like 'media:v1:%' and value->>'name'='browser-cms-guide-cover.png'
          limit 1
        `;
        assert.equal(editedMediaRecord.length, 1);
        assert.equal(editedMediaRecord[0].value.alt, "Updated city guide cover");
        assert.equal(editedMediaRecord[0].value.caption, "Synthetic media library caption");
        assert.equal(editedMediaRecord[0].value.title, "Synthetic city guide asset");
        assert.equal(editedMediaRecord[0].value.category, "editorial");
        assert.deepEqual(editedMediaRecord[0].value.tags, ["city", "guide", "synthetic"]);
        panel.once("dialog", (dialog) => void dialog.accept());
        await managedAsset.getByRole("button", { name: "Archive asset" }).click();
        await mediaManager.getByText("No media matches this search.", { exact: true }).waitFor();
        const archivedMediaRecord = await database`
          select value->>'archivedAt' as archived_at from public.site_settings
          where key like 'media:v1:%' and value->>'name'='browser-cms-guide-cover.png'
          limit 1
        `;
        assert.ok(archivedMediaRecord[0]?.archived_at, "Archive status was not persisted.");
        await mediaManager.getByLabel("Show archived media").check();
        const archivedAsset = mediaManager
          .locator("article")
          .filter({ hasText: "browser-cms-guide-cover.png" });
        await archivedAsset.getByRole("button", { name: "Restore asset" }).waitFor();
        await archivedAsset.getByRole("button", { name: "Restore asset" }).click();
        await mediaManager.getByRole("button", { name: "Archive asset" }).waitFor();
        const restoredMediaRecord = await database`
          select value->>'archivedAt' as archived_at from public.site_settings
          where key like 'media:v1:%' and value->>'name'='browser-cms-guide-cover.png'
          limit 1
        `;
        assert.equal(
          restoredMediaRecord[0]?.archived_at,
          null,
          "Restore status was not persisted.",
        );
        await categoryEditor.getByRole("button", { name: "Remove selected image" }).click();
        await categoryEditor.getByLabel("Title", { exact: true }).fill(categoryTitle);
        await categoryEditor.getByLabel("URL slug").fill(categorySlug);
        await categoryEditor.getByLabel("Visibility").selectOption("published");
        await mediaPicker.locator(":scope > summary").click();
        await mediaPicker.getByLabel("Search media library").fill("browser-cms-guide-cover.png");
        const restoredCmsPickerAsset = mediaPicker.getByRole("button", {
          name: /browser-cms-guide-cover\.png/,
        });
        await restoredCmsPickerAsset.waitFor();
        await restoredCmsPickerAsset.click();
        const categoryGalleryPicker = categoryEditor
          .locator("details")
          .filter({ hasText: "Select from media library" })
          .nth(1);
        await categoryGalleryPicker.locator(":scope > summary").click();
        await categoryGalleryPicker
          .getByLabel("Search media library")
          .fill("browser-cms-guide-cover.png");
        const restoredCmsGalleryAsset = categoryGalleryPicker.getByRole("button", {
          name: /browser-cms-guide-cover\.png/,
        });
        await restoredCmsGalleryAsset.waitFor();
        await restoredCmsGalleryAsset.click();
        await categoryEditor.getByLabel("Gallery image 1 alt text").fill("City guide cover");
        await categoryEditor.getByRole("button", { name: "Create category" }).click();
        await panel.getByRole("heading", { name: categoryTitle, exact: true }).waitFor();
        const servedCmsImage = await fetch(baseURL + cmsImageUrl);
        assert.equal(
          servedCmsImage.status,
          200,
          "Published CMS media endpoint did not serve its image.",
        );
        assert.equal(servedCmsImage.headers.get("content-type"), "image/png");
        assert.deepEqual(
          Buffer.from(await servedCmsImage.arrayBuffer()),
          cmsImage,
          "Public CMS media bytes differ from the private stored object.",
        );
        const persistedCategory = await database`
          select value->'gallery' as gallery
          from public.site_settings
          where key = ${"cms:v1:category:" + categorySlug}
          limit 1
        `;
        const galleryReferencesUploadedImage = persistedCategory[0]?.gallery?.some(
          (item) => item?.url === cmsImageUrl,
        );
        assert.equal(
          galleryReferencesUploadedImage,
          true,
          "The published category did not retain its selected gallery media reference.",
        );
        step = "canonical CMS and property image inventory";
        await panel.goto("/admin/media");
        const canonicalInventory = panel.getByRole("region", {
          name: "Canonical cross-context image inventory",
        });
        if (!hardenedContract) {
          await canonicalInventory
            .getByText(
              "The canonical catalog is unavailable until its managed schema proposal is accepted.",
              { exact: true },
            )
            .waitFor();
        } else {
          const canonicalFixtureEvidence = await database`
            select a.bucket,a.original_filename,a.mime_type,a.catalog_archived_at,
              count(r.id)::int as reference_count,
              count(r.id) filter (where r.target_kind='cms')::int as cms_references
            from public.media_assets a
            left join public.media_usage_references r on r.asset_id=a.id
            where a.original_filename='browser-cms-guide-cover.png'
            group by a.id
          `;
          log("Synthetic canonical catalog fixture: " + JSON.stringify(canonicalFixtureEvidence));
          const canonicalCmsAsset = canonicalInventory
            .locator("article")
            .filter({ hasText: "browser-cms-guide-cover.png" });
          await canonicalCmsAsset.waitFor({ timeout: 8_000 }).catch(() => {});
          assert.equal(
            await canonicalCmsAsset.count(),
            1,
            "Canonical CMS asset missing; database fixture=" +
              JSON.stringify(canonicalFixtureEvidence) +
              "; inventory state=" +
              (await canonicalInventory.innerText()).slice(0, 2_000),
          );
          assert.match(
            await canonicalCmsAsset.innerText(),
            /\d+ CMS, \d+ property, \d+ unit/i,
            "Canonical CMS reference information is missing or malformed.",
          );
          const canonicalSearch = canonicalInventory.getByLabel("Search canonical media inventory");
          await canonicalSearch.fill("browser-property-referenced.png");
          const canonicalPropertyAsset = canonicalInventory
            .locator("article")
            .filter({ hasText: "browser-property-referenced.png" });
          await canonicalPropertyAsset.waitFor();
          const canonicalPropertyInventoryText = await canonicalPropertyAsset.innerText();
          const canonicalPropertyReferences = await database`
            select target_kind,property_id,unit_id,slot_key,asset_id
            from public.media_usage_references
            where asset_id=(
              select id from public.media_assets
              where original_filename='browser-property-referenced.png'
                and property_id=${property}
              limit 1
            )
            order by target_kind,slot_key
          `;
          assert.match(
            canonicalPropertyInventoryText,
            /2 authorized references \(0 CMS, 1 property, 1 unit\)/,
            "Canonical inventory did not reconcile the property gallery reference. " +
              JSON.stringify({
                inventory: canonicalPropertyInventoryText,
                references: canonicalPropertyReferences,
              }),
          );
          assert.deepEqual(
            canonicalPropertyReferences.map((reference) => reference.target_kind),
            ["property", "unit"],
            "Same-property unit reuse must retain one property and one unit reference.",
          );
          assert.equal(
            canonicalPropertyReferences.find((reference) => reference.target_kind === "property")
              ?.property_id,
            property,
          );
          const canonicalUnitReference = canonicalPropertyReferences.find(
            (reference) => reference.target_kind === "unit",
          );
          assert.equal(canonicalUnitReference?.property_id, property);
          assert.equal(canonicalUnitReference?.unit_id, primaryUnit);
        }

        await panel.goto("/admin/media");
        const activeMediaManager = panel.getByRole("region", {
          name: "Media library management",
        });
        const inUseMedia = activeMediaManager
          .locator("article")
          .filter({ hasText: "browser-cms-guide-cover.png" });
        const visibleMediaStatus = await inUseMedia.locator("p").allTextContents();
        log(
          "CMS media usage diagnostics | category reference=" +
            Boolean(galleryReferencesUploadedImage) +
            " | library status=" +
            JSON.stringify(visibleMediaStatus),
        );
        await inUseMedia.getByText(/Active.*[1-9]\d* CMS references?/).waitFor();
        panel.once("dialog", (dialog) => void dialog.accept());
        await inUseMedia.getByRole("button", { name: "Archive asset" }).click();
        await panel.goto("/admin/content");
        const savedCategoryEditor = panel
          .locator("details")
          .filter({ hasText: "Create category" })
          .first();
        await savedCategoryEditor.locator(":scope > summary").click();
        const activeMediaPicker = savedCategoryEditor
          .locator("details")
          .filter({ hasText: "Select from media library" })
          .first();
        await activeMediaPicker.locator(":scope > summary").click();
        await activeMediaPicker
          .getByRole("button", { name: /browser-cms-guide-cover\.png/ })
          .waitFor({ state: "detached" });
        const archivedPublishedImage = await fetch(baseURL + cmsImageUrl);
        assert.equal(
          archivedPublishedImage.status,
          200,
          "Archiving a referenced asset must not break published content.",
        );
        await panel.goto("/admin/media");
        const restoreMedia = panel.getByRole("region", {
          name: "Media library management",
        });
        await restoreMedia.getByLabel("Show archived media").check();
        const restoreTarget = restoreMedia
          .locator("article")
          .filter({ hasText: "browser-cms-guide-cover.png" });
        await restoreTarget.getByRole("button", { name: "Restore asset" }).waitFor();
        await restoreTarget.getByRole("button", { name: "Restore asset" }).click();
        await panel.goto("/admin/content");
        log("CMS device image upload, private storage, metadata and published-media access passed");

        step = "CMS post create, publication and category filtering";
        const postTitle = "Browser story " + suffix;
        const postSlug = "browser-story-" + suffix;
        const postEditor = panel.locator("details").filter({ hasText: "Create post" }).first();
        await postEditor.locator(":scope > summary").click();
        await postEditor.getByLabel("Title", { exact: true }).fill(postTitle);
        await postEditor.getByLabel("URL slug").fill(postSlug);
        await postEditor.getByLabel("Summary").fill("A synthetic published story.");
        await postEditor.getByLabel("Page or article text").fill("Browser acceptance story body.");
        await postEditor.getByRole("button", { name: "Add heading block" }).click();
        await postEditor.getByLabel("Block 1 heading text").fill("A structured story section");
        await postEditor.getByLabel("Blog category").selectOption(categorySlug);
        await postEditor.getByLabel("Visibility").selectOption("published");
        await postEditor.getByRole("button", { name: "Add gallery image" }).click();
        await postEditor
          .getByLabel("Gallery image 1 URL")
          .fill("https://images.example.invalid/story.jpg");
        await postEditor.getByLabel("Gallery image 1 alt text").fill("Story gallery image");
        await postEditor.getByRole("button", { name: "Create post" }).click();
        await panel.getByRole("heading", { name: postTitle, exact: true }).waitFor();
        const [savedPost] = await database`
          select value->>'body' as body, value->>'status' as status, value->'blocks' as blocks
          from public.site_settings where key=${"cms:v1:post:" + postSlug}
        `;
        assert.equal(savedPost?.body, "Browser acceptance story body.");
        assert.equal(savedPost?.status, "published");
        assert.equal(savedPost?.blocks?.[0]?.text, "A structured story section");
        log("CMS post content persisted with published status");

        step = "CMS public category filter and post navigation";
        await panel.goto("/blog");
        await panel.getByLabel("Filter stories by category").selectOption(categorySlug);
        const postLink = panel.getByRole("link", { name: postTitle, exact: true });
        await postLink.waitFor();
        assert.equal(await postLink.getAttribute("href"), "/blog/" + postSlug);
        await postLink.click();
        await panel.waitForURL("**/blog/" + postSlug);
        await panel
          .waitForFunction(
            (expectedTitle) =>
              document.querySelector("main h1")?.textContent?.trim() === expectedTitle,
            postTitle,
          )
          .catch(async () => {
            const headings = await panel.locator("main h1").allTextContents();
            const mainText = await panel
              .locator("main")
              .first()
              .innerText()
              .catch(() => "");
            throw new Error(
              "Published story detail did not render: " +
                JSON.stringify({
                  path: new URL(panel.url()).pathname,
                  headings,
                  mainText: mainText.slice(0, 800),
                }),
            );
          });
        step = "CMS public post body and gallery rendering";
        const publicArticle = panel.locator("article");
        await publicArticle.waitFor();
        const renderedBody = await publicArticle.textContent();
        assert(
          renderedBody?.includes("Browser acceptance story body."),
          `Published article body is missing from DOM: ${JSON.stringify(renderedBody)}`,
        );
        await panel
          .getByRole("heading", { name: "A structured story section", exact: true })
          .waitFor();
        await panel.getByRole("img", { name: "Story gallery image" }).waitFor();

        step = "CMS post edit and archive confirmation";
        const editedTitle = postTitle + " updated";
        await panel.goto("/admin/content");
        let postRecord = panel.locator("article").filter({ hasText: postTitle }).first();
        await postRecord.locator("summary").filter({ hasText: "Edit" }).click();
        await postRecord.getByLabel("Title", { exact: true }).fill(editedTitle);
        await postRecord.getByRole("button", { name: "Save content" }).click();
        await panel.getByRole("heading", { name: editedTitle, exact: true }).waitFor();
        await panel.goto("/blog/" + postSlug);
        await panel.getByRole("heading", { name: editedTitle, exact: true }).waitFor();
        await panel.goto("/admin/content");
        postRecord = panel.locator("article").filter({ hasText: editedTitle }).first();
        panel.once("dialog", (dialog) => dialog.accept());
        await postRecord.getByRole("button", { name: "Archive" }).click();
        await postRecord.getByText("archived", { exact: false }).waitFor();
        await panel.goto("/blog/" + postSlug);
        await panel.getByText("Story not found.", { exact: true }).waitFor();

        step = "CMS page creation: open content manager";
        await panel.goto("/admin/content");
        const pageTitle = "Browser page " + suffix;
        const pageSlug = "browser-page-" + suffix;
        const pageEditor = panel.locator("details").filter({ hasText: "Create page" }).first();
        step = "CMS page creation: open page form";
        await pageEditor.locator(":scope > summary").click();
        step = "CMS page creation: fill page fields";
        await pageEditor.getByLabel("Title", { exact: true }).fill(pageTitle);
        await pageEditor.getByLabel("URL slug").fill(pageSlug);
        await pageEditor.getByLabel("Page or article text").fill("Public page acceptance body.");
        await pageEditor.getByLabel("Visibility").selectOption("published");
        const pageForm = pageEditor.locator("form");
        await pageForm.evaluate((form) => {
          form.dataset.browserAcceptanceSubmitObserved = "false";
          form.addEventListener(
            "submit",
            () => {
              form.dataset.browserAcceptanceSubmitObserved = "true";
            },
            { capture: true, once: true },
          );
        });
        const pageWriteResponses = [];
        const capturePageWriteResponse = (response) => {
          const requestUrl = new URL(response.url());
          if (requestUrl.origin === baseURL && response.request().method() === "POST")
            pageWriteResponses.push({ path: requestUrl.pathname, status: response.status() });
        };
        const toastObserver = await panel.evaluateHandle(() => {
          const state = { messages: [], observer: null };
          state.observer = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
              for (const node of mutation.addedNodes) {
                if (!(node instanceof Element)) continue;
                const toasts = [
                  ...(node.matches("[data-sonner-toast]") ? [node] : []),
                  ...node.querySelectorAll("[data-sonner-toast]"),
                ];
                for (const toast of toasts) {
                  const message = toast.textContent?.trim();
                  if (message) state.messages.push(message.slice(0, 240));
                }
              }
            }
          });
          state.observer.observe(document.body, { childList: true, subtree: true });
          return state;
        });
        panel.on("response", capturePageWriteResponse);
        step = "CMS page creation: submit form";
        await pageEditor.getByRole("button", { name: "Create page" }).click();
        step = "CMS page creation: wait for saved record in admin list";
        try {
          await panel
            .getByRole("heading", { name: pageTitle, exact: true })
            .waitFor({ timeout: 10000 });
          panel.off("response", capturePageWriteResponse);
          await toastObserver.evaluate((state) => state.observer.disconnect());
        } catch (error) {
          panel.off("response", capturePageWriteResponse);
          const capturedToasts = await toastObserver
            .evaluate((state) => {
              state.observer.disconnect();
              return state.messages.slice(-10);
            })
            .catch(() => []);
          let persistedRecordCount = -1;
          try {
            const rows = await database`
              select count(*)::int as count
              from public.site_settings
              where key = ${"cms:v1:page:" + pageSlug}
            `;
            persistedRecordCount = Number(rows[0]?.count ?? 0);
          } catch {
            // Preserve the original timeout while reporting only whether the disposable DB check ran.
          }
          const validationErrors = await pageEditor
            .locator(":invalid")
            .count()
            .catch(() => -1);
          const visibleMessages = await panel
            .locator('[role="alert"], [data-sonner-toast]')
            .allTextContents()
            .catch(() => []);
          const submitObserved = await pageForm
            .evaluate((form) => form.dataset.browserAcceptanceSubmitObserved === "true")
            .catch(() => false);
          throw new Error(
            "Saved page did not appear in the admin list; disposable database row count=" +
              persistedRecordCount +
              ", invalid form control count=" +
              validationErrors +
              ", form submit observed=" +
              submitObserved +
              ", same-origin POST responses=" +
              JSON.stringify(pageWriteResponses) +
              ", captured toast history=" +
              JSON.stringify(capturedToasts) +
              ", visible messages=" +
              JSON.stringify(visibleMessages.map((message) => message.slice(0, 240))) +
              "; original wait: " +
              (error instanceof Error ? error.message : String(error)),
          );
        }
        step = "CMS public page: navigate to published page";
        await panel.goto("/pages/" + pageSlug);
        step = "CMS public page: wait for published body";
        await panel.getByText("Public page acceptance body.", { exact: true }).waitFor();

        step = "CMS scheduled post hidden until publication time";
        await panel.goto("/admin/content");
        const scheduledTitle = "Scheduled story " + suffix;
        const scheduledSlug = "scheduled-story-" + suffix;
        const scheduledFor = new Date(Date.now() + 86_400_000);
        const scheduledLocal = new Date(
          scheduledFor.getTime() - scheduledFor.getTimezoneOffset() * 60_000,
        )
          .toISOString()
          .slice(0, 16);
        const scheduledEditor = panel.locator("details").filter({ hasText: "Create post" }).first();
        await scheduledEditor.locator(":scope > summary").click();
        await scheduledEditor.getByLabel("Title", { exact: true }).fill(scheduledTitle);
        await scheduledEditor.getByLabel("URL slug").fill(scheduledSlug);
        await scheduledEditor.getByLabel("Page or article text").fill("Scheduled story body.");
        await scheduledEditor.getByLabel("Visibility").selectOption("scheduled");
        await scheduledEditor
          .getByLabel("Publish date and time (your local time)")
          .fill(scheduledLocal);
        await scheduledEditor.getByRole("button", { name: "Create post" }).click();
        await panel.getByRole("heading", { name: scheduledTitle, exact: true }).waitFor();
        await panel.goto("/blog");
        const scheduledLink = panel.getByRole("link", { name: scheduledTitle, exact: true });
        assert.equal(await scheduledLink.count(), 0);
        const dueAt = new Date(Date.now() - 60_000).toISOString();
        await database`
          update public.site_settings
          set value=jsonb_set(value,'{scheduledAt}',to_jsonb(${dueAt}::text),true), updated_at=now()
          where key=${"cms:v1:post:" + scheduledSlug}
        `;
        await panel.reload();
        await scheduledLink.waitFor();
        log(
          "CMS category, post, page, gallery, scheduled publication, edit, archive and public routes passed",
        );
      }
      if (path === "/admin/pricing") {
        step = "rate and extra management " + width;
        await panel.locator("summary").filter({ hasText: "QA stay" }).first().click();
        await panel
          .getByText("Add seasonal or event rate", { exact: true })
          .filter({ visible: true })
          .click();
        const rateForm = panel
          .locator("form")
          .filter({ hasText: "Create rate" })
          .filter({ visible: true });
        const label = "Season " + width;
        for (const [name, value] of Object.entries({
          label,
          start: "2099-05-01",
          end: "2099-05-02",
          adjustment: "1200",
        }))
          await rateForm.locator('[name="' + name + '"]').fill(value);
        await rateForm.getByRole("button").click();
        const rate = panel.locator("summary").filter({ hasText: label });
        await rate.click();
        panel.once("dialog", (dialog) => dialog.accept());
        await panel.getByRole("button", { name: "Remove future rate" }).click();
        await rate.waitFor({ state: "detached" });
        await panel.getByText("Add extra", { exact: true }).filter({ visible: true }).click();
        const extra = panel
          .locator("form")
          .filter({ hasText: "Create extra" })
          .filter({ visible: true });
        await extra.locator("[name=name]").fill("Parking " + width);
        await extra.locator("[name=price]").fill("120.50");
        await extra.getByRole("button").click();
        await panel
          .locator("summary")
          .filter({ hasText: "Parking " + width })
          .click();
        const editExtra = panel
          .locator("form")
          .filter({ hasText: "Update extra" })
          .filter({ visible: true });
        await editExtra.locator("input[name=active]").check();
        panel.once("dialog", (dialog) => dialog.accept());
        await editExtra.getByRole("button").click();
        await panel
          .locator("summary")
          .filter({ hasText: "Parking " + width })
          .filter({ hasNotText: "Paused" })
          .waitFor();
        const [saved] =
          await database`select is_active,price_minor from addons where property_id=${property} and name=${"Parking " + width}`;
        assert(saved.is_active && saved.price_minor === 12050);
        assert.equal(
          (
            await database`select id from rate_rules where property_id=${property} and label=${label}`
          ).length,
          0,
        );
        log(width + " future rate create/remove and extra create/enable passed");
      }
      if (path === "/admin/promotions") {
        step = "create, activate and pause scoped promotion " + width;
        await panel.getByText("Create promotion", { exact: true }).click();
        const form = panel.locator("form").filter({ hasText: "Save paused promotion" });
        await form.locator("select[name=property]").selectOption(property);
        const code = "QA-" + width;
        for (const [name, value] of Object.entries({
          code,
          label: "QA offer",
          value: "500",
          limit: "20",
          starts: "2025-01-01",
          ends: "2099-12-31",
        }))
          await form.locator('[name="' + name + '"]').fill(value);
        await form.getByRole("button").click();
        const card = panel.locator("strong").filter({ hasText: code }).locator("..");
        for (const label of ["Activate", "Pause"]) {
          panel.once("dialog", (dialog) => dialog.accept());
          await card.getByRole("button", { name: label, exact: true }).click();
          await card
            .getByRole("button", { name: label === "Activate" ? "Pause" : "Activate", exact: true })
            .waitFor();
        }
        const [promotion] =
          await database`select is_active,property_id from promotions where code=${code}`;
        assert(promotion.property_id === property && promotion.is_active === false);
      }
      assert(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    if (width === 390) {
      step = "permission-filtered support navigation";
      await support.page.goto("/admin/dashboard");
      await support.page.getByText("Assigned open conversations", { exact: true }).waitFor();
      assert.equal(await support.page.getByText("Demo properties", { exact: true }).count(), 0);
      await support.page.goto("/admin/messages");
      const supportNav = support.page.locator('nav[aria-label="Staff desk"]').first();
      await supportNav.waitFor({ state: "attached" });
      const supportPaths = await supportNav
        .locator("a")
        .evaluateAll((links) => links.map((link) => link.pathname));
      assert.deepEqual(supportPaths, ["/admin/dashboard", "/admin/messages"]);
      assert.equal(
        await support.page.getByRole("searchbox", { name: "Search admin records" }).count(),
        0,
      );
    }
    if (width === 390) {
      step = "version-checked booking setting update and stale-write rejection";
      await panel.goto("/admin/settings");
      await panel.getByRole("heading", { name: "Booking and reservation settings" }).waitFor();
      await panel.getByRole("heading", { name: "Public website announcements" }).waitFor();
      const settingsForm = panel.locator("form:has(input[name='expectedUpdatedAt'])");
      const staleSettingsPage = await manager.context.newPage();
      observeBrowserPage(staleSettingsPage, width);
      await staleSettingsPage.goto("/admin/settings");
      await staleSettingsPage
        .getByRole("heading", { name: "Booking and reservation settings" })
        .waitFor();
      const staleSettingsForm = staleSettingsPage.locator(
        "form:has(input[name='expectedUpdatedAt'])",
      );
      const [originalSetting] = await database`
        select (value #>> '{}')::integer as minutes, updated_at::text as updated_at
        from public.site_settings where key='hold_minutes'
      `;
      const staleVersion = await staleSettingsForm
        .locator('[name="expectedUpdatedAt"]')
        .inputValue();
      assert(Number.isFinite(Date.parse(staleVersion)));
      assert.equal(Date.parse(staleVersion), Date.parse(originalSetting.updated_at));
      const changedMinutes = originalSetting.minutes === 60 ? 59 : originalSetting.minutes + 1;
      await settingsForm.locator('[name="minutes"]').fill(String(changedMinutes));
      await settingsForm.getByRole("button", { name: "Save", exact: true }).click();
      await panel.getByText("Changes saved", { exact: true }).waitFor();
      await panel.waitForFunction(
        (prior) =>
          (document.querySelector('input[name="expectedUpdatedAt"]')?.value ?? "") !== prior,
        staleVersion,
      );
      const freshVersion = await settingsForm.locator('[name="expectedUpdatedAt"]').inputValue();
      assert.notEqual(freshVersion, staleVersion);
      assert.equal(
        await staleSettingsForm.locator('[name="expectedUpdatedAt"]').inputValue(),
        staleVersion,
      );
      await staleSettingsForm.getByRole("button", { name: "Save", exact: true }).click();
      await staleSettingsPage
        .getByText("This setting changed since you opened it. Refresh and try again.", {
          exact: true,
        })
        .waitFor();
      const [afterStaleWrite] = await database`
        select (value #>> '{}')::integer as minutes
        from public.site_settings where key='hold_minutes'
      `;
      assert.equal(afterStaleWrite.minutes, changedMinutes);
      await staleSettingsPage.close();
      const responsiveWidths = [320, 360, 390, 412, 768, 1024, 1366, 1440, 1920];
      const responsiveRoutes = [
        "/admin/dashboard",
        "/admin/bookings",
        "/admin/units",
        "/admin/media",
        "/admin/settings",
      ];
      for (const responsiveWidth of responsiveWidths) {
        await panel.setViewportSize({ width: responsiveWidth, height: 860 });
        for (const responsiveRoute of responsiveRoutes) {
          step = "admin responsive layout " + responsiveRoute + " at " + responsiveWidth;
          await panel.goto(responsiveRoute);
          await panel.locator("section:has(> header h1) > fieldset").first().waitFor();
          if (responsiveRoute === "/admin/units")
            await panel.getByRole("region", { name: "Housekeeping and maintenance" }).waitFor();
          assert.equal(new URL(panel.url()).pathname, responsiveRoute);
          await panel
            .getByText(/development/i)
            .first()
            .waitFor({ state: "attached" });
          if (responsiveWidth >= 1024 && responsiveRoute === "/admin/dashboard") {
            const geometry = await panel.evaluate(() => {
              const sidebar = document.querySelector("aside");
              const scroller = sidebar?.querySelector(
                '[role="region"][aria-label="Staff desk sections"]',
              );
              const payment = sidebar?.querySelector('a[href="/admin/payments"]');
              const publicLink = sidebar?.querySelector('a[aria-label="View public website"]');
              if (!sidebar || !scroller || !payment || !publicLink) return null;
              scroller.scrollTop = scroller.scrollHeight;
              const paymentRect = payment.getBoundingClientRect();
              const publicRect = publicLink.getBoundingClientRect();
              const sidebarRect = sidebar.getBoundingClientRect();
              return {
                paymentBottom: paymentRect.bottom,
                publicTop: publicRect.top,
                publicBottom: publicRect.bottom,
                sidebarTop: sidebarRect.top,
                sidebarBottom: sidebarRect.bottom,
              };
            });
            assert(geometry, "Desktop staff navigation and public shortcut must be present.");
            assert(
              geometry.paymentBottom <= geometry.publicTop + 1,
              "Public website shortcut overlaps the Payments navigation item at " +
                responsiveWidth +
                "px.",
            );
            assert(
              geometry.publicTop >= geometry.sidebarTop - 1 &&
                geometry.publicBottom <= geometry.sidebarBottom + 1,
              "Public website shortcut must remain inside the desktop sidebar.",
            );
          }
          assert(
            await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
            "Admin layout overflows horizontally at " +
              responsiveWidth +
              "px on " +
              responsiveRoute,
          );
        }
      }
      await panel.setViewportSize({ width, height: 860 });
      log("dashboard, bookings, units and settings responsive layout passed at 9 viewport widths");
    }
    log(
      width +
        " admin index and 21 owner entries (20 sections plus vendor review), promotion lifecycle and CSV passed",
    );
    const guest = customer.page,
      desk = manager.page;
    const button = (page, name) => page.getByRole("button", { name, exact: true });
    const subject = "Question " + randomUUID();
    const answer = "Reply " + randomUUID();
    const question = "Availability " + randomUUID();
    const send = async (page, message) => {
      await page.getByLabel("Message", { exact: true }).fill(message);
      await button(page, "Send message").click();
      await page.getByText(message, { exact: true }).waitFor();
    };
    step = "message submission and unread count";
    await desk.goto("/admin/messages");
    await desk.getByText(/No conversations yet|Choose a conversation/).waitFor();
    await desk.getByText(/Secure supervisor routing is disabled in this environment/).waitFor();
    let received = false;
    let receivedMessageInsert = false;
    let receivedEventMetadata = "not_seen";
    guest.on("websocket", (socket) => {
      if (socket.url().includes("/realtime/"))
        socket.on("framereceived", (frame) => {
          const payload = frame.payload.toString();
          if (!payload.includes(answer)) return;
          received = true;
          try {
            let root = JSON.parse(payload);
            if (typeof root === "string") root = JSON.parse(root);
            const envelopes = [];
            const changes = [];
            const inspect = (value, depth = 0) => {
              if (!value || typeof value !== "object" || depth > 5) return;
              if (Array.isArray(value)) {
                value.forEach((item) => inspect(item, depth + 1));
                return;
              }
              if (value.event === "postgres_changes") envelopes.push(value);
              if (
                value.schema === "public" &&
                value.table === "messages" &&
                value.type === "INSERT"
              )
                changes.push(value);
              Object.values(value).forEach((item) => inspect(item, depth + 1));
            };
            inspect(root);
            const event = envelopes[0];
            const eventName = event?.event ?? (Array.isArray(root) ? root[3] : undefined);
            const eventPayload = event?.payload ?? (Array.isArray(root) ? root[4] : undefined);
            const data = changes[0];
            const safeValue = (value) =>
              typeof value === "string" && /^[a-zA-Z_]{1,40}$/.test(value) ? value : "other";
            const rootKeys =
              root && typeof root === "object"
                ? Object.keys(root).sort().join(".") || "none"
                : typeof root;
            const payloadKeys =
              Object.keys(eventPayload ?? {})
                .sort()
                .join(".") || "none";
            const dataKeys =
              Object.keys(data ?? {})
                .sort()
                .join(".") || "none";
            receivedEventMetadata = [
              `event=${safeValue(eventName)}`,
              `schema=${safeValue(data?.schema)}`,
              `table=${safeValue(data?.table)}`,
              `type=${safeValue(data?.type)}`,
              `rootKeys=${rootKeys}`,
              `payloadKeys=${payloadKeys}`,
              `dataKeys=${dataKeys}`,
            ].join(",");
            receivedMessageInsert = eventName === "postgres_changes" && !!data;
          } catch {
            receivedMessageInsert = false;
            receivedEventMetadata = "unparseable_json";
          }
        });
    });
    await guest.goto("/account/messages");
    await button(guest, "New conversation").click();
    await guest.getByLabel("Subject").fill(subject);
    await send(guest, question);
    const row = desk.getByRole("button").filter({ hasText: subject });
    await row.getByText("· 1 unread", { exact: true }).waitFor();
    await row.click();
    await desk.getByText(question, { exact: true }).waitFor();
    await row.getByText("· 1 unread", { exact: true }).waitFor({ state: "detached" });
    if (hardenedContract && width === 390) {
      step = "private conversation upload, quarantine and direct-access denial";
      const syntheticImage = onePixelPng(20, 110, 190);
      await guest.getByLabel("Choose a private conversation attachment").setInputFiles({
        name: "synthetic-private-evidence.png",
        mimeType: "image/png",
        buffer: syntheticImage,
      });
      await guest
        .getByText("Attachment is awaiting security inspection.", { exact: true })
        .waitFor();
      const [attachment] = await database`
        select a.id,a.lifecycle_state,a.object_key,a.sha256_hex,a.actual_size_bytes,
          m.id as message_id,m.body,a.context_id
        from public.private_attachments a
        join public.messages m on m.conversation_id=a.context_id and m.body='attachment:'||a.id::text
        where a.context_id=(select id from public.conversations where subject=${subject})
          and a.created_by=${customer.userId}
        order by a.created_at desc limit 1
      `;
      assert(attachment, "The private conversation attachment did not create its scoped message.");
      assert.equal(attachment.lifecycle_state, "quarantined");
      assert.equal(attachment.body, `attachment:${attachment.id}`);
      const privilegedStored = await auth.storage
        .from("private-attachments")
        .download(attachment.object_key);
      assert.equal(
        privilegedStored.error,
        null,
        "Synthetic private object bytes must exist in local Storage.",
      );
      const storedBytes = Buffer.from(await privilegedStored.data.arrayBuffer());
      assert.equal(
        Number(attachment.actual_size_bytes),
        storedBytes.length,
        "Attachment metadata must describe the sanitized stored byte length.",
      );
      assert.equal(
        attachment.sha256_hex,
        createHash("sha256").update(storedBytes).digest("hex"),
        "Attachment metadata must match the actual sanitized private Storage bytes.",
      );
      assert.deepEqual(
        storedBytes.subarray(0, 8),
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        "Sanitized stored attachment must remain a valid PNG.",
      );
      const customerStorage = createClient(API_URL, ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      assert.equal(
        (await customerStorage.auth.signInWithPassword(customer.credentials)).error,
        null,
      );
      const directAuthenticated = await customerStorage.storage
        .from("private-attachments")
        .download(attachment.object_key);
      assert(
        directAuthenticated.error,
        "The uploader must not bypass the authorized download route.",
      );
      const anonymousStorage = createClient(API_URL, ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const directAnonymous = await anonymousStorage.storage
        .from("private-attachments")
        .download(attachment.object_key);
      assert(directAnonymous.error, "Anonymous Storage access must be denied.");
      const session = (await customerStorage.auth.getSession()).data.session;
      assert(session?.access_token);
      const blockedDownload = await fetch(
        `${baseURL}/api/private-attachments/${attachment.context_id}/${attachment.message_id}/${attachment.id}`,
        { headers: { Authorization: `Bearer ${session.access_token}` }, cache: "no-store" },
      );
      assert.equal(
        blockedDownload.status,
        404,
        "Quarantined bytes must not be served by the app route.",
      );
      const inspectionOutput = runPrivateAttachmentInspection({
        url: API_URL,
        serviceRoleKey: SERVICE_ROLE_KEY,
      });
      assert.match(inspectionOutput, /worker: available\s*$/u);
      const [scannedAttachment] = await database`
        select lifecycle_state,inspection_engine,inspection_version,inspected_sha256_hex,
          signature_database_version,signature_database_updated_at,sha256_hex
        from public.private_attachments where id=${attachment.id}
      `;
      assert.equal(scannedAttachment.lifecycle_state, "available");
      assert.equal(scannedAttachment.inspection_engine, "clamav");
      assert.equal(
        scannedAttachment.inspection_version,
        process.env.PRIVATE_ATTACHMENTS_CLAMAV_VERSION,
      );
      assert.equal(scannedAttachment.inspected_sha256_hex, scannedAttachment.sha256_hex);
      assert.match(scannedAttachment.signature_database_version, /daily-\d+/u);
      assert(scannedAttachment.signature_database_updated_at);
      const releasedDownload = await fetch(
        `${baseURL}/api/private-attachments/${attachment.context_id}/${attachment.message_id}/${attachment.id}`,
        {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: "no-store",
          redirect: "error",
        },
      );
      assert.equal(
        releasedDownload.status,
        200,
        "a clean scanned image should be available to its current parent member",
      );
      assert.equal(releasedDownload.headers.get("cache-control")?.includes("no-store"), true);
      const releasedBytes = Buffer.from(await releasedDownload.arrayBuffer());
      assert.equal(createHash("sha256").update(releasedBytes).digest("hex"), attachment.sha256_hex);
      const stillPrivate = await customerStorage.storage
        .from("private-attachments")
        .download(attachment.object_key);
      assert(
        stillPrivate.error,
        "a released attachment must remain inaccessible from direct Storage",
      );
      // Supabase defaults to global sign-out; these probe clients must not revoke the page's session.
      await customerStorage.auth.signOut({ scope: "local" });
      await anonymousStorage.auth.signOut({ scope: "local" });
      log(
        "actual ClamAV quarantine-to-release, exact digest, authorized no-store download, and direct Storage denial passed",
      );
    }
    step = "assignment, response, realtime and receipt";
    await button(desk, "Assign to me").click();
    await button(desk, "Assigned to you").waitFor();
    await send(desk, answer);
    await guest.bringToFront();
    let customerReceivedReply = true;
    try {
      await guest.getByText(answer, { exact: true }).waitFor({ timeout: 15000 });
    } catch {
      customerReceivedReply = false;
    }
    if (!customerReceivedReply) {
      const persistedRows = await database`
        select id,conversation_id,sender_role from public.messages where body=${answer}
      `;
      const customerProbe = createClient(API_URL, ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const authenticated = await customerProbe.auth.signInWithPassword(customer.credentials);
      let rlsResult = "auth_failed";
      let threadRlsResult = "not_checked";
      if (!authenticated.error) {
        const visible = await customerProbe
          .from("messages")
          .select("id,sender_role")
          .eq("body", answer);
        rlsResult = visible.error
          ? "query_error_" + (visible.error.code ?? "unknown")
          : "rows_" + (visible.data?.length ?? 0);
        const threadId = persistedRows[0]?.conversation_id;
        if (threadId) {
          const visibleThread = await customerProbe
            .from("conversations")
            .select("id")
            .eq("id", threadId);
          threadRlsResult = visibleThread.error
            ? "query_error_" + (visibleThread.error.code ?? "unknown")
            : "rows_" + (visibleThread.data?.length ?? 0);
        }
      }
      const visibleInInbox = await guest.getByText(answer, { exact: true }).count();
      const messageLog = guest.locator('[role="log"][aria-label="Messages"]').first();
      const logState =
        (await messageLog.count()) > 0
          ? await messageLog.evaluate(
              (element, values) => {
                const text = element.textContent ?? "";
                return {
                  hasQuestion: text.includes(values.question),
                  hasAnswer: text.includes(values.answer),
                };
              },
              { question, answer },
            )
          : { hasQuestion: false, hasAnswer: false };
      const subjectRowCount = await guest.getByRole("button").filter({ hasText: subject }).count();
      const historyErrorCount = await guest.getByRole("alert").count();
      diagnostic =
        "staffReplyPersisted=" +
        String(persistedRows.length > 0) +
        ", customerRls=" +
        rlsResult +
        ", customerThreadRls=" +
        threadRlsResult +
        ", inboxMatches=" +
        visibleInInbox +
        ", logQuestion=" +
        String(logState.hasQuestion) +
        ", logAnswer=" +
        String(logState.hasAnswer) +
        ", subjectRows=" +
        subjectRowCount +
        ", historyErrors=" +
        historyErrorCount +
        ", realtimeFrame=" +
        String(received) +
        ", realtimeMessageInsert=" +
        String(receivedMessageInsert) +
        ", realtimeMetadata=" +
        receivedEventMetadata;
      throw new Error("Customer inbox did not render the staff reply.");
    }
    assert(
      receivedMessageInsert,
      "The customer did not receive the staff message INSERT event (" +
        receivedEventMetadata +
        ").",
    );
    await desk
      .getByText(/You .* · Read/)
      .first()
      .waitFor();
    log(width + " messaging, unread count, assignment, realtime frame and receipt passed");
    step = "network recovery and persistence";
    const sessionBeforeDisconnect = await guest.evaluate(() =>
      Object.keys(localStorage).some((key) => key.endsWith("-auth-token")),
    );
    assert(
      sessionBeforeDisconnect,
      "The renter auth session must be persisted before network recovery.",
    );
    await customer.context.setOffline(true);
    const offline = "While offline " + randomUUID();
    await send(desk, offline);
    const readReceipt = guest.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        serverFunctionExport(response.request())?.startsWith("changeThread_"),
      { timeout: 20000 },
    );
    await customer.context.setOffline(false);
    await guest.getByText(offline, { exact: true }).waitFor();
    const receiptResponse = await readReceipt;
    assert(
      receiptResponse.ok(),
      "The guest read receipt must finish successfully before reloading the conversation.",
    );
    const sessionBeforeReload = await guest.evaluate(() =>
      Object.keys(localStorage).some((key) => key.endsWith("-auth-token")),
    );
    assert(
      sessionBeforeReload,
      "The renter auth session was cleared before the post-recovery reload.",
    );
    await guest.reload();
    await guest.waitForFunction(
      () => {
        const newConversation = [...document.querySelectorAll("button")].some(
          (button) => button.textContent?.trim() === "New conversation",
        );
        const inboxError = [...document.querySelectorAll('[role="alert"]')].some((alert) =>
          alert.textContent?.includes("Could not open inbox"),
        );
        return newConversation || inboxError || window.location.pathname !== "/account/messages";
      },
      undefined,
      { timeout: 45000 },
    );
    const reloadedInbox = {
      ...(await guest.evaluate(() => ({
        path: window.location.pathname,
        hasRedirectQuery: window.location.search.length > 0,
        newConversation: [...document.querySelectorAll("button")].some(
          (button) => button.textContent?.trim() === "New conversation",
        ),
        inboxError: [...document.querySelectorAll('[role="alert"]')]
          .map((alert) => alert.textContent?.trim() ?? "")
          .some((text) => text.includes("Could not open inbox")),
        hasPersistedAuthSession: Object.keys(localStorage).some((key) =>
          key.endsWith("-auth-token"),
        ),
      }))),
      hasSessionBeforeReload: sessionBeforeReload,
    };
    assert(
      reloadedInbox.newConversation,
      "The authenticated renter inbox did not recover after reload: " +
        JSON.stringify(reloadedInbox),
    );
    await guest.getByRole("button").filter({ hasText: subject }).click();
    await guest.getByText(offline, { exact: true }).waitFor();
    step = "resolution and isolation";
    await button(desk, "Resolve").click();
    await button(desk, "Reopen").waitFor();
    await other.page.goto("/account/messages");
    await button(other.page, "New conversation").waitFor();
    assert.equal(await other.page.getByText(subject).count(), 0);
    const stranger = createClient(API_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    assert(!(await stranger.auth.signInWithPassword(other.credentials)).error);
    const [thread] =
      await database`select id,assigned_to,status from public.conversations where user_id=${customer.userId}`;
    assert(thread.assigned_to === manager.userId && thread.status === "resolved");
    for (const [table, column] of [
      ["conversations", "id"],
      ["messages", "conversation_id"],
    ]) {
      const result = await stranger.from(table).select("id").eq(column, thread.id);
      assert(!result.error && result.data?.length === 0);
    }
    await stranger.auth.signOut({ scope: "local" });
    step = "staff grant revocation";
    await database`delete from user_roles where user_id=${support.userId} and role='support'`;
    await support.page.goto("/admin/messages");
    await support.page.waitForURL(/\/account\/profile(?:\?|$)/);
    log(width + " MFA enrollment, rejection before verification and staff grant revocation passed");
    step = "compare saved stays " + width;
    const second = randomUUID();
    await database`update properties set status='published' where id=${property}`;
    await database`insert into properties(id,name,slug,property_type,destination_id,timezone,currency,status) values(${second},'Second stay',${"another-" + width},'loft',${destination},'UTC','PHP','published')`;
    await database`insert into units(property_id,name,base_price_minor) values(${second},'Another unit',20000)`;
    await database`insert into wishlists(user_id,property_id) values(${customer.userId},${property}),(${customer.userId},${second})`;
    await guest.goto("/account/wishlist");
    await guest.getByRole("checkbox", { name: /Compare QA stay/ }).check();
    await guest.getByRole("checkbox", { name: /Compare Second stay/ }).check();
    await guest.locator("#comparison").waitFor();
    assert.equal(await guest.locator("#comparison article").count(), 2);
    step = "confirmed booking handbook and calendar " + width;
    const [unit] = await database`select id from units where property_id=${second}`;
    const [hold] =
      await database`select * from create_booking_hold(${second},array[${unit.id}::uuid],current_date+30,current_date+32,${customer.userId},'QA guest',${customer.credentials.email},null,1,0,0,null,'PHP',40000,20000,'{"houseRules":["Respect quiet hours"],"units":["Another unit"],"cancellationPolicy":"flexible","checkInTime":"14:00","checkOutTime":"11:00"}',null,${randomUUID()},15)`;
    await database`select finalize_booking_hold(${hold.reference},'pending_request')`;
    const admin = manager.page;
    await admin.goto("/admin/bookings");
    const reservation = admin.locator("details").filter({ hasText: hold.reference }).first();
    await reservation.waitFor();
    await reservation.locator("summary").click();
    admin.once("dialog", (dialog) => dialog.accept());
    await reservation.getByRole("button", { name: "Approve request" }).click();
    await reservation.getByText("Confirmed", { exact: true }).waitFor();
    const [savedReservation] =
      await database`select status from bookings where reference=${hold.reference}`;
    assert.equal(savedReservation.status, "confirmed");
    if (hardenedContract && width === 390) {
      step = "confirmed reservation, check-in, guest request, checkout and turnover lifecycle";
      const lifecycleUnitId = randomUUID();
      const lifecycleUnitName = "Synthetic lifecycle unit " + randomUUID().slice(0, 8);
      await database`
        insert into public.units(id,property_id,name,base_price_minor)
        values(${lifecycleUnitId},${second},${lifecycleUnitName},20000)`;
      const [lifecycleProperty] = await database`
        update public.properties
        set check_out_time=(clock_timestamp() at time zone 'UTC' - interval '1 minute')::time
        where id=${second}
        returning to_char(check_out_time::time,'HH24:MI') as check_out_time`;
      await database`
        insert into public.user_roles(user_id,role,property_id)
        values(${other.userId},'housekeeping',${second})`;
      const [lifecycleHold] = await database`select * from create_booking_hold(
          ${second},array[${lifecycleUnitId}::uuid],current_date+30,current_date+32,
          ${customer.userId},'Synthetic lifecycle guest',${customer.credentials.email},
          null,1,0,0,null,'PHP',40000,20000,
          ${JSON.stringify({
            houseRules: ["Respect quiet hours"],
            units: [lifecycleUnitName],
            cancellationPolicy: "flexible",
            checkInTime: "14:00",
            checkOutTime: lifecycleProperty.check_out_time,
          })},
          null,${randomUUID()},15)`;
      await database`select finalize_booking_hold(${lifecycleHold.reference},'pending_request')`;
      await admin.goto("/admin/bookings");
      let lifecycleCard = admin
        .locator("details")
        .filter({ hasText: lifecycleHold.reference })
        .first();
      await lifecycleCard.waitFor();
      await lifecycleCard.locator("summary").click();
      admin.once("dialog", (dialog) => dialog.accept());
      await lifecycleCard.getByRole("button", { name: "Approve request" }).click();
      await lifecycleCard.getByText("Confirmed", { exact: true }).waitFor();
      const [lifecycleBooking] =
        await database`select id from public.bookings where reference=${lifecycleHold.reference}`;
      assert(lifecycleBooking?.id);
      await database`
        update public.bookings set arrival=current_date,departure=current_date+1
        where id=${lifecycleBooking.id}`;
      await database`
        update public.unit_allocations
        set stay=daterange(current_date,current_date+1,'[)')
        where booking_id=${lifecycleBooking.id} and unit_id=${lifecycleUnitId}
          and kind='booking' and status='active'`;
      const syntheticPaymentReference = "browser-lifecycle-" + randomUUID();
      // Synthetic disposable-ledger evidence only; no gateway or money movement occurs.
      await database`
        insert into public.payments(
          booking_id,provider,provider_ref,kind,status,amount_minor,currency,idempotency_key
        ) values(
          ${lifecycleBooking.id},'synthetic',${syntheticPaymentReference},'full','paid',
          40000,'PHP',${syntheticPaymentReference}
        )`;

      await guest.goto("/account/bookings");
      const guestLifecycleCard = guest
        .locator("li")
        .filter({ hasText: lifecycleHold.reference })
        .first();
      await guestLifecycleCard.waitFor();
      await guestLifecycleCard
        .getByText("Stay readiness: ready for check-in", { exact: true })
        .waitFor();
      await admin.goto("/admin/bookings");
      lifecycleCard = admin.locator("details").filter({ hasText: lifecycleHold.reference }).first();
      await lifecycleCard.waitFor();
      await lifecycleCard.locator("summary").click();
      await lifecycleCard.getByRole("checkbox").check();
      admin.once("dialog", (dialog) => dialog.accept());
      await lifecycleCard.getByRole("button", { name: "Check in", exact: true }).click();
      await lifecycleCard.getByText(/Checked in.*Guest verified/).waitFor();
      const [checkedInBooking] =
        await database`select status,check_in_guest_verified from public.bookings where id=${lifecycleBooking.id}`;
      assert.deepEqual(checkedInBooking, { status: "checked_in", check_in_guest_verified: true });
      await guest.goto("/account/bookings");
      await guest
        .locator("li")
        .filter({ hasText: lifecycleHold.reference })
        .getByText("Stay readiness: checked in", { exact: true })
        .waitFor();

      const lifecycleServiceDescription = "Synthetic stay service request " + randomUUID();
      await guest
        .locator("li")
        .filter({ hasText: lifecycleHold.reference })
        .getByLabel("What do you need?")
        .fill(lifecycleServiceDescription);
      await guestLifecycleCard.getByRole("button", { name: "Send request", exact: true }).click();
      await guest.getByText(lifecycleServiceDescription, { exact: true }).waitFor();
      const [lifecycleRequest] = await database`
        select id,status from public.unit_service_requests
        where booking_id=${lifecycleBooking.id} and requester_id=${customer.userId}
          and description=${lifecycleServiceDescription}`;
      assert(lifecycleRequest?.id);
      assert.equal(lifecycleRequest.status, "open");

      const lifecycleOwnerAccessToken = await admin.evaluate(() => {
        for (const key of Object.keys(localStorage).filter((item) =>
          item.endsWith("-auth-token"),
        )) {
          try {
            const value = JSON.parse(localStorage.getItem(key) ?? "null");
            if (typeof value?.access_token === "string") return value.access_token;
          } catch {
            // Ignore unrelated storage values; never print session material.
          }
        }
        return null;
      });
      assert(
        lifecycleOwnerAccessToken,
        "the fresh owner session must remain available for RLS verification",
      );
      const lifecycleOwnerReader = createClient(API_URL, ANON_KEY, {
        global: { headers: { Authorization: `Bearer ${lifecycleOwnerAccessToken}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const lifecycleOwnerRequestRead = await lifecycleOwnerReader
        .from("unit_service_requests")
        .select("id,status")
        .eq("id", lifecycleRequest.id);
      assert.equal(
        lifecycleOwnerRequestRead.error,
        null,
        "the verified owner request read must not error",
      );
      assert.deepEqual(lifecycleOwnerRequestRead.data, [
        { id: lifecycleRequest.id, status: "open" },
      ]);

      await admin.goto("/admin/bookings");
      await admin.waitForURL("**/admin/bookings");
      const lifecycleRequestQueue = admin.locator('section[aria-label="Guest service requests"]');
      await lifecycleRequestQueue.waitFor({ state: "visible" });
      const lifecycleRequestCard = lifecycleRequestQueue
        .locator("article")
        .filter({ hasText: lifecycleServiceDescription })
        .first();
      await lifecycleRequestCard.waitFor({ state: "visible" }).catch(async () => {
        const queueText = (await lifecycleRequestQueue.innerText())
          .replace(/\s+/g, " ")
          .slice(0, 240);
        throw new Error(
          "The AAL2 owner can read the open request through RLS, but the booking operations queue did not render it. Queue text: " +
            queueText,
        );
      });
      const acknowledgeLifecycleRequest = lifecycleRequestCard.getByRole("button", {
        name: "Acknowledge",
      });
      await acknowledgeLifecycleRequest.waitFor({ state: "visible" }).catch(async () => {
        const requestText = (await lifecycleRequestCard.innerText())
          .replace(/\s+/g, " ")
          .slice(0, 240);
        throw new Error(
          "The rendered open service request is missing its acknowledgement action. Request card: " +
            requestText,
        );
      });
      await acknowledgeLifecycleRequest.click();
      await lifecycleRequestCard.getByRole("button", { name: "Start request" }).waitFor();
      await lifecycleRequestCard.getByRole("button", { name: "Start request" }).click();
      const internalResolutionNote = "Synthetic staff-only resolution note " + randomUUID();
      await lifecycleRequestCard.getByLabel("Resolution note").fill(internalResolutionNote);
      await lifecycleRequestCard.getByRole("button", { name: "Resolve request" }).click();
      await lifecycleRequestCard.getByRole("button", { name: "Close request" }).waitFor();
      await lifecycleRequestCard.getByRole("button", { name: "Close request" }).click();
      await lifecycleRequestCard
        .locator("p.text-xs")
        .filter({ hasText: /^closed · version \d+ ·/ })
        .waitFor();
      const [closedRequest] = await database`
        select status from public.unit_service_requests where id=${lifecycleRequest.id}`;
      assert.equal(closedRequest.status, "closed");
      const [resolutionEvent] = await database`
        select note from public.unit_service_request_events
        where request_id=${lifecycleRequest.id} and action='resolve'
        order by id desc limit 1`;
      assert.equal(resolutionEvent.note, internalResolutionNote);
      await guest.goto("/account/bookings");
      const guestResolvedRequest = guest
        .locator("li")
        .filter({ hasText: lifecycleHold.reference })
        .locator("article")
        .filter({ hasText: lifecycleServiceDescription })
        .first();
      await guestResolvedRequest
        .locator("p.font-medium")
        .filter({ hasText: /· closed$/ })
        .waitFor();
      assert.equal(
        await guestResolvedRequest.getByText(internalResolutionNote, { exact: true }).count(),
        0,
        "staff-only service resolution notes must not be exposed in renter history",
      );

      // The disposable fixture advances only the stay dates to its checkout day;
      // booking operations and synthetic payment reconciliation remain real RPCs.
      await database`
        update public.bookings set arrival=current_date-1,departure=current_date
        where id=${lifecycleBooking.id}`;
      await database`
        update public.unit_allocations
        set stay=daterange(current_date-1,current_date,'[)')
        where booking_id=${lifecycleBooking.id} and unit_id=${lifecycleUnitId}
          and kind='booking' and status='active'`;
      await admin.goto("/admin/bookings");
      lifecycleCard = admin.locator("details").filter({ hasText: lifecycleHold.reference }).first();
      await lifecycleCard.waitFor();
      await lifecycleCard.locator("summary").click();
      admin.once("dialog", (dialog) => dialog.accept());
      await lifecycleCard.getByRole("button", { name: "Check out", exact: true }).click();
      await lifecycleCard.getByText("Checked out", { exact: true }).waitFor();
      const [turnover] = await database`
        select t.id,t.status,t.version,s.state
        from public.unit_operational_tasks t
        join public.unit_operational_status s on s.unit_id=t.unit_id
        where t.booking_id=${lifecycleBooking.id} and t.unit_id=${lifecycleUnitId}
          and t.task_type='housekeeping'`;
      assert(turnover?.id, "checkout must create the reservation-linked turnover task");
      assert.equal(turnover.status, "pending");
      assert.equal(turnover.state, "dirty");

      await admin.goto("/admin/units");
      const turnoverCard = admin
        .locator("article")
        .filter({ hasText: lifecycleUnitName })
        .filter({ hasText: "Turnover cleaning and inspection" })
        .first();
      await turnoverCard.waitFor();
      await turnoverCard.getByLabel("Assign to").selectOption(other.userId);
      await turnoverCard.getByRole("button", { name: "Assign task" }).click();
      await turnoverCard.getByRole("button", { name: "Start work" }).waitFor();
      await turnoverCard.getByRole("button", { name: "Start work" }).click();
      await turnoverCard.getByRole("button", { name: "Send for inspection" }).waitFor();
      await turnoverCard.getByRole("button", { name: "Send for inspection" }).click();
      await turnoverCard.getByRole("button", { name: "Pass inspection" }).waitFor();
      await turnoverCard.getByRole("button", { name: "Pass inspection" }).click();
      await turnoverCard.waitFor({ state: "detached" });
      const [readyAfterInspection] = await database`
        select s.state,t.status from public.unit_operational_status s
        join public.unit_operational_tasks t on t.unit_id=s.unit_id
        where t.id=${turnover.id}`;
      assert.deepEqual(readyAfterInspection, { state: "ready", status: "completed" });

      await admin.goto("/admin/bookings");
      lifecycleCard = admin.locator("details").filter({ hasText: lifecycleHold.reference }).first();
      await lifecycleCard.waitFor();
      await lifecycleCard.locator("summary").click();
      admin.once("dialog", (dialog) => dialog.accept());
      await lifecycleCard.getByRole("button", { name: "Complete stay", exact: true }).click();
      await lifecycleCard.getByText("Completed", { exact: true }).waitFor();
      const [completedStay] =
        await database`select status,user_id from public.bookings where id=${lifecycleBooking.id}`;
      assert.equal(completedStay.status, "completed");
      assert.equal(completedStay.user_id, customer.userId);
      const guestReadinessResponse = guest.waitForResponse((response) => {
        const request = response.request();
        return (
          new URL(request.url()).pathname.endsWith("/rest/v1/rpc/read_my_booking_unit_readiness") &&
          (request.postData() ?? "").includes(lifecycleBooking.id)
        );
      });
      const guestServiceHistoryResponse = guest.waitForResponse((response) => {
        const request = response.request();
        return (
          new URL(request.url()).pathname.endsWith(
            "/rest/v1/rpc/read_my_unit_service_request_history",
          ) && (request.postData() ?? "").includes(lifecycleBooking.id)
        );
      });
      await guest.goto("/account/bookings");
      const [readinessResult, serviceHistoryResult] = await Promise.all([
        guestReadinessResponse,
        guestServiceHistoryResponse,
      ]);
      assert(
        readinessResult.ok(),
        "completed guest readiness RPC must succeed; HTTP " + readinessResult.status(),
      );
      assert(
        serviceHistoryResult.ok(),
        "completed guest service history RPC must succeed; HTTP " + serviceHistoryResult.status(),
      );
      const readinessPayload = await readinessResult.json();
      const readinessRow = Array.isArray(readinessPayload) ? readinessPayload[0] : readinessPayload;
      assert(
        readinessRow &&
          ["post_stay", "ready", "occupied", "preparing", "unavailable"].includes(
            readinessRow.readiness,
          ) &&
          (readinessRow.updated_at === null || typeof readinessRow.updated_at === "string"),
        "completed guest readiness RPC must return a supported readiness state",
      );
      const serviceHistoryRows = await serviceHistoryResult.json();
      assert(
        Array.isArray(serviceHistoryRows) &&
          serviceHistoryRows.every(
            (request) =>
              typeof request.request_id === "string" &&
              typeof request.booking_id === "string" &&
              typeof request.unit_id === "string" &&
              ["maintenance", "housekeeping", "amenity", "other"].includes(request.request_type) &&
              typeof request.description === "string" &&
              ["open", "acknowledged", "in_progress", "resolved", "closed"].includes(
                request.status,
              ) &&
              typeof request.created_at === "string" &&
              typeof request.updated_at === "string" &&
              Array.isArray(request.history),
          ),
        "completed guest service history RPC must return normalized request rows",
      );
      const completedBookingsResponse = guest.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          url.pathname.endsWith("/rest/v1/bookings") &&
          (url.searchParams.get("status") ?? "").includes("completed")
        );
      });
      await guest.getByRole("button", { name: "Completed", exact: true }).click();
      const completedBookingsResult = await completedBookingsResponse;
      assert(
        completedBookingsResult.ok(),
        "completed booking history request must succeed; HTTP " + completedBookingsResult.status(),
      );
      const completedBookings = await completedBookingsResult.json();
      assert(
        Array.isArray(completedBookings) &&
          completedBookings.some((booking) => booking.reference === lifecycleHold.reference),
        "completed booking history must return the synthetic guest booking; rows=" +
          (Array.isArray(completedBookings) ? completedBookings.length : "invalid"),
      );
      const completedGuestCard = guest
        .locator("li")
        .filter({ hasText: lifecycleHold.reference })
        .first();
      await completedGuestCard.waitFor();
      assert.match(await completedGuestCard.innerText(), /\bCompleted\b/);
      log(
        "390 reservation approval, verified check-in, private guest request updates, reconciled synthetic checkout, turnover inspection and completed guest history passed",
      );

      step = "guest service evidence upload, real scanning and authorized delivery";
      await guest.goto("/account/bookings");
      const serviceDescription = "Synthetic maintenance evidence " + randomUUID();
      await guest.getByLabel("What do you need?").fill(serviceDescription);
      await button(guest, "Send request").click();
      await guest.getByText(serviceDescription, { exact: true }).waitFor();
      const [serviceRequest] = await database`
        select id,status from public.unit_service_requests
        where requester_id=${customer.userId} and description=${serviceDescription}
      `;
      assert(serviceRequest && serviceRequest.status === "open");
      const requestPanel = guest.getByRole("region", { name: "Private operational attachments" });
      await requestPanel
        .getByText("No private attachments for this record.", { exact: true })
        .waitFor();
      await requestPanel.getByLabel("Select a private image or PDF (up to 15 MB)").setInputFiles({
        name: "synthetic-guest-service-evidence.png",
        mimeType: "image/png",
        buffer: onePixelPng(30, 110, 190),
      });
      await requestPanel.getByRole("button", { name: "Upload for inspection" }).click();
      await requestPanel.getByText("quarantined", { exact: false }).waitFor();
      let [guestEvidence] = await database`
        select id,lifecycle_state,object_key,sha256_hex
        from public.private_attachments where context_kind='guest_service_request'
          and context_id=${serviceRequest.id} and created_by=${customer.userId}
        order by created_at desc limit 1
      `;
      assert(guestEvidence && guestEvidence.lifecycle_state === "quarantined");
      const workerResult = runPrivateAttachmentInspection({
        url: API_URL,
        serviceRoleKey: SERVICE_ROLE_KEY,
      });
      assert.match(workerResult, /worker: available\s*$/u);
      [guestEvidence] = await database`
        select id,lifecycle_state,object_key,sha256_hex,inspection_engine,inspected_sha256_hex
        from public.private_attachments where id=${guestEvidence.id}
      `;
      assert.equal(guestEvidence.lifecycle_state, "available");
      assert.equal(guestEvidence.inspection_engine, "clamav");
      assert.equal(guestEvidence.inspected_sha256_hex, guestEvidence.sha256_hex);
      const guestEvidenceClient = createClient(API_URL, ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      assert.equal(
        (await guestEvidenceClient.auth.signInWithPassword(customer.credentials)).error,
        null,
      );
      assert(
        (
          await guestEvidenceClient.storage
            .from("private-attachments")
            .download(guestEvidence.object_key)
        ).error,
        "guest operational evidence must not be served from direct Storage",
      );
      const guestSession = (await guestEvidenceClient.auth.getSession()).data.session;
      assert(guestSession?.access_token);
      const guestDelivery = await fetch(`${baseURL}/api/private-attachments/${guestEvidence.id}`, {
        headers: { Authorization: `Bearer ${guestSession.access_token}` },
        cache: "no-store",
        redirect: "error",
      });
      assert.equal(guestDelivery.status, 200);
      assert.equal(guestDelivery.headers.get("content-type"), "image/png");
      assert.equal(guestDelivery.headers.get("cache-control")?.includes("no-store"), true);
      const deliveredGuestEvidence = Buffer.from(await guestDelivery.arrayBuffer());
      assert.equal(
        createHash("sha256").update(deliveredGuestEvidence).digest("hex"),
        guestEvidence.sha256_hex,
      );
      step = "staff evidence is hidden from the renter and remains scoped to AAL2 property staff";
      const staffRequest = manager.page
        .locator("article")
        .filter({ hasText: serviceDescription })
        .first();
      await manager.page.goto("/admin/bookings");
      await staffRequest.waitFor();
      const staffRequestAttachments = staffRequest.getByRole("region", {
        name: "Private operational attachments",
      });
      await staffRequestAttachments
        .getByLabel("Select a private image or PDF (up to 15 MB)")
        .setInputFiles({
          name: "synthetic-staff-service-evidence.png",
          mimeType: "image/png",
          buffer: onePixelPng(160, 90, 35),
        });
      await staffRequestAttachments.getByRole("button", { name: "Upload for inspection" }).click();
      await staffRequestAttachments.getByText("quarantined", { exact: false }).waitFor();
      let [staffEvidence] = await database`
        select id,lifecycle_state,object_key,sha256_hex
        from public.private_attachments where context_kind='guest_service_request'
          and context_id=${serviceRequest.id} and created_by=${manager.userId}
        order by created_at desc limit 1
      `;
      assert(staffEvidence && staffEvidence.lifecycle_state === "quarantined");
      const staffWorker = runPrivateAttachmentInspection({
        url: API_URL,
        serviceRoleKey: SERVICE_ROLE_KEY,
      });
      assert.match(staffWorker, /worker: available\s*$/u);
      [staffEvidence] = await database`
        select id,lifecycle_state,object_key,sha256_hex
        from public.private_attachments where id=${staffEvidence.id}
      `;
      assert.equal(staffEvidence.lifecycle_state, "available");

      await guest.goto("/account/bookings");
      const renterRequestCard = guest
        .locator("article")
        .filter({ hasText: serviceDescription })
        .first();
      const renterAttachmentRegion = renterRequestCard.getByRole("region", {
        name: "Private operational attachments",
      });
      await renterAttachmentRegion.waitFor();
      assert.equal(
        await renterAttachmentRegion
          .getByText("synthetic-guest-service-evidence.png", { exact: true })
          .count(),
        1,
        "the renter must retain access to their own accepted evidence",
      );
      assert.equal(
        await guest.getByText("synthetic-staff-service-evidence.png", { exact: true }).count(),
        0,
        "staff operational evidence must not appear in the renter interface by default",
      );
      const renterSession = (await guestEvidenceClient.auth.getSession()).data.session;
      assert(renterSession?.access_token);
      const deniedStaffDelivery = await fetch(
        `${baseURL}/api/private-attachments/${staffEvidence.id}`,
        {
          headers: { Authorization: `Bearer ${renterSession.access_token}` },
          cache: "no-store",
          redirect: "error",
        },
      );
      assert.equal(deniedStaffDelivery.status, 404);
      await guestEvidenceClient.auth.signOut({ scope: "local" });
      const managerAccessToken = await manager.page.evaluate(() => {
        for (const key of Object.keys(localStorage).filter((item) =>
          item.endsWith("-auth-token"),
        )) {
          try {
            const value = JSON.parse(localStorage.getItem(key) ?? "null");
            if (typeof value?.access_token === "string") return value.access_token;
          } catch {
            // Ignore unrelated storage values; the token is never logged.
          }
        }
        return null;
      });
      assert(managerAccessToken, "the freshly authenticated AAL2 manager session must persist");
      const authorizedStaffDelivery = await fetch(
        `${baseURL}/api/private-attachments/${staffEvidence.id}`,
        {
          headers: { Authorization: `Bearer ${managerAccessToken}` },
          cache: "no-store",
          redirect: "error",
        },
      );
      assert.equal(authorizedStaffDelivery.status, 200);
      assert.equal(
        createHash("sha256")
          .update(Buffer.from(await authorizedStaffDelivery.arrayBuffer()))
          .digest("hex"),
        staffEvidence.sha256_hex,
      );
      await guestEvidenceClient.auth.signOut({ scope: "local" });

      step = "administrator work-order evidence controls";
      const [tomorrow] = await database`select (current_date+1)::text as day`;
      const workOrderTitle = "Synthetic equipment inspection " + randomUUID();
      await manager.page.goto("/admin/units");
      const workOrderForm = manager.page
        .locator("form")
        .filter({ has: manager.page.getByLabel("Work order title") });
      await workOrderForm.waitFor();
      await workOrderForm.locator('[name="workOrderUnit"]').selectOption(primaryUnit);
      await workOrderForm.getByLabel("Work order title").fill(workOrderTitle);
      await workOrderForm.getByLabel("Inventory block starts").fill(tomorrow.day);
      const [workOrderEnd] = await database`select (current_date+2)::text as day`;
      await workOrderForm.getByLabel("Inventory block ends (exclusive)").fill(workOrderEnd.day);
      await workOrderForm
        .getByLabel("Due date/time · property local")
        .fill(tomorrow.day + "T18:00");
      await workOrderForm.getByRole("button", { name: "Create maintenance work order" }).click();
      await manager.page.getByText(workOrderTitle, { exact: true }).waitFor();
      const workOrderCard = manager.page
        .locator("article")
        .filter({ hasText: workOrderTitle })
        .first();
      await workOrderCard.waitFor();
      const workOrderAttachments = workOrderCard.getByRole("region", {
        name: "Private operational attachments",
      });
      await workOrderAttachments
        .getByText("No private attachments for this record.", { exact: true })
        .waitFor();
      await workOrderAttachments
        .getByLabel("Select a private image or PDF (up to 15 MB)")
        .setInputFiles({
          name: "synthetic-work-order-evidence.png",
          mimeType: "image/png",
          buffer: onePixelPng(200, 80, 40),
        });
      await workOrderAttachments.getByRole("button", { name: "Upload for inspection" }).click();
      await workOrderAttachments.getByText("quarantined", { exact: false }).waitFor();
      const workOrderWorker = runPrivateAttachmentInspection({
        url: API_URL,
        serviceRoleKey: SERVICE_ROLE_KEY,
      });
      assert.match(workOrderWorker, /worker: available\s*$/u);
      await workOrderAttachments.getByRole("button", { name: "Preview image" }).waitFor();
      await workOrderAttachments.getByRole("button", { name: "Preview image" }).click();
      await workOrderAttachments.getByRole("img", { name: /Private evidence preview/ }).waitFor();
      const evidenceDownload = manager.page.waitForEvent("download");
      await workOrderAttachments.getByRole("button", { name: "Download" }).click();
      assert.equal(await (await evidenceDownload).failure(), null);
      step = "vendor application document ownership, AAL2 review and actual ClamAV delivery";
      await guest.goto("/account/vendor-application");
      await guest.getByLabel("Registered business name").fill("Synthetic G3 Business Ltd");
      await guest.getByLabel("Public business name").fill("Synthetic G3 Stay");
      await guest.getByLabel("Country code").fill("SG");
      await guest
        .getByLabel("Business and accommodation overview")
        .fill("Synthetic accommodation application used only in disposable browser acceptance.");
      await guest.getByRole("button", { name: "Submit for review" }).click();
      await guest
        .getByText("Your application was submitted for review.", { exact: true })
        .waitFor();
      const [vendorApplication] = await database`
        select id,status from public.vendor_applications
        where applicant_user_id=${customer.userId} and display_name='Synthetic G3 Stay'
      `;
      assert(vendorApplication && vendorApplication.status === "under_review");
      const vendorDocumentFilename = "synthetic-vendor-registration.png";
      await guest
        .getByLabel("Description for the review team")
        .fill("Synthetic registration image for disposable acceptance.");
      await guest.getByLabel("Add or replace a document").setInputFiles({
        name: vendorDocumentFilename,
        mimeType: "image/png",
        buffer: onePixelPng(45, 120, 80),
      });
      const applicantDocumentRegion = guest.getByRole("list", {
        name: "Private application documents",
      });
      await applicantDocumentRegion.getByText(vendorDocumentFilename, { exact: true }).waitFor();
      let [vendorDocument] = await database`
        select id,lifecycle_state,object_key,sha256_hex,version
        from public.private_attachments where context_kind='vendor_application'
          and context_id=${vendorApplication.id} and created_by=${customer.userId}
        order by created_at desc limit 1
      `;
      assert(vendorDocument && vendorDocument.lifecycle_state === "quarantined");
      const vendorApplicantClient = createClient(API_URL, ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      assert.equal(
        (await vendorApplicantClient.auth.signInWithPassword(customer.credentials)).error,
        null,
      );
      const legacyDirectUpload = await vendorApplicantClient.storage
        .from("vendor-application-documents")
        .upload(`${vendorApplication.id}/legacy-direct-upload.png`, onePixelPng(180, 90, 40), {
          contentType: "image/png",
          upsert: false,
        });
      assert(
        legacyDirectUpload.error,
        "legacy direct Storage uploads stay denied without modifying Supabase-owned policies",
      );
      assert(
        (
          await vendorApplicantClient.storage
            .from("private-attachments")
            .download(vendorDocument.object_key)
        ).error,
        "vendor applicants must not read private objects directly from Storage",
      );
      const foreignApplicantClient = createClient(API_URL, ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      assert.equal(
        (await foreignApplicantClient.auth.signInWithPassword(other.credentials)).error,
        null,
      );
      const foreignMetadata = await foreignApplicantClient.rpc("list_private_attachments", {
        p_context_kind: "vendor_application",
        p_context_id: vendorApplication.id,
      });
      assert(foreignMetadata.error, "an unrelated applicant cannot list vendor document metadata");
      const foreignToken = (await foreignApplicantClient.auth.getSession()).data.session
        ?.access_token;
      assert(foreignToken);
      const foreignDelivery = await fetch(
        `${baseURL}/api/private-attachments/${vendorDocument.id}`,
        {
          headers: { Authorization: `Bearer ${foreignToken}` },
          cache: "no-store",
          redirect: "error",
        },
      );
      assert.equal(foreignDelivery.status, 404);
      const vendorScanner = runPrivateAttachmentInspection({
        url: API_URL,
        serviceRoleKey: SERVICE_ROLE_KEY,
      });
      assert.match(vendorScanner, /worker: available\s*$/u);
      [vendorDocument] = await database`
        select id,lifecycle_state,object_key,sha256_hex,version,inspection_engine,inspected_sha256_hex
        from public.private_attachments where id=${vendorDocument.id}
      `;
      assert.equal(vendorDocument.lifecycle_state, "available");
      assert.equal(vendorDocument.inspection_engine, "clamav");
      assert.equal(vendorDocument.inspected_sha256_hex, vendorDocument.sha256_hex);
      await guest.reload();
      const applicantPreview = guest.getByRole("list", { name: "Private application documents" });
      await applicantPreview.getByRole("button", { name: "Preview", exact: true }).click();
      await guest.getByRole("img", { name: /Private application document preview/ }).waitFor();

      await manager.page.goto("/admin/vendor-applications");
      const vendorReviewCard = manager.page
        .locator("article")
        .filter({ hasText: "Synthetic G3 Stay" })
        .first();
      await vendorReviewCard.waitFor();
      await vendorReviewCard.getByRole("button", { name: "Load private documents" }).click();
      await vendorReviewCard.getByText(vendorDocumentFilename, { exact: false }).waitFor();
      await vendorReviewCard.getByRole("button", { name: "Preview", exact: true }).click();
      await manager.page.getByRole("img", { name: /Private vendor document preview/ }).waitFor();
      const requestCorrection = "Please provide a clearer synthetic registration image.";
      await vendorReviewCard.getByLabel("Request more information").fill(requestCorrection);
      await vendorReviewCard.getByRole("button", { name: "Request information" }).click();
      await manager.page.getByText("Information request recorded.", { exact: true }).waitFor();
      await guest.reload();
      await guest.getByText(requestCorrection, { exact: true }).waitFor();
      await guest.getByLabel("Your response").fill("A corrected synthetic image will be supplied.");
      await guest.getByRole("button", { name: "Send response" }).click();
      await guest
        .getByText("Your information was sent to the review team.", { exact: true })
        .waitFor();
      await guest.getByRole("button", { name: "Archive", exact: true }).click();
      await guest
        .getByLabel("Description for the review team")
        .fill("Replacement synthetic registration for disposable acceptance.");
      const replacementFilename = "synthetic-vendor-registration-replacement.png";
      await guest.getByLabel("Add or replace a document").setInputFiles({
        name: replacementFilename,
        mimeType: "image/png",
        buffer: onePixelPng(100, 65, 180),
      });
      await guest
        .getByRole("list", { name: "Private application documents" })
        .getByText(replacementFilename, { exact: true })
        .waitFor();
      let [replacementDocument] = await database`
        select id,lifecycle_state,object_key,sha256_hex
        from public.private_attachments where context_kind='vendor_application'
          and context_id=${vendorApplication.id} and created_by=${customer.userId}
        order by created_at desc limit 1
      `;
      assert(replacementDocument && replacementDocument.lifecycle_state === "quarantined");
      const replacementScanner = runPrivateAttachmentInspection({
        url: API_URL,
        serviceRoleKey: SERVICE_ROLE_KEY,
      });
      assert.match(replacementScanner, /worker: available\s*$/u);
      [replacementDocument] = await database`
        select id,lifecycle_state,sha256_hex,inspection_engine,inspected_sha256_hex
        from public.private_attachments where id=${replacementDocument.id}
      `;
      assert.equal(replacementDocument.lifecycle_state, "available");
      assert.equal(replacementDocument.inspection_engine, "clamav");
      assert.equal(replacementDocument.inspected_sha256_hex, replacementDocument.sha256_hex);
      await guest.reload();
      await guest
        .getByRole("list", { name: "Private application documents" })
        .getByText("archived", { exact: false })
        .waitFor();
      await manager.page.reload();
      const refreshedReviewCard = manager.page
        .locator("article")
        .filter({ hasText: "Synthetic G3 Stay" })
        .first();
      await refreshedReviewCard.waitFor();
      await refreshedReviewCard.getByRole("button", { name: "Load private documents" }).click();
      await refreshedReviewCard.getByText(replacementFilename, { exact: false }).waitFor();
      assert(
        (
          await vendorApplicantClient.storage
            .from("private-attachments")
            .download(vendorDocument.object_key)
        ).error,
        "archived vendor evidence stays inaccessible through direct Storage",
      );
      await vendorApplicantClient.auth.signOut({ scope: "local" });
      await foreignApplicantClient.auth.signOut({ scope: "local" });
      step = "private review evidence, ClamAV release and AAL2 moderation acceptance";
      const reviewReference = "MUS-" + randomBytes(4).toString("hex").toUpperCase();
      const reviewBody = "Synthetic private-evidence review " + randomUUID();
      const reviewBooking = randomUUID();
      await database`
        insert into public.bookings(
          id,reference,property_id,user_id,guest_name,guest_email,guest_token_hash,status,
          arrival,departure,currency,total_minor,deposit_minor,quote
        ) values(
          ${reviewBooking},${reviewReference},${property},${customer.userId},
          'Synthetic Reviewer',${customer.credentials.email},${createHash("sha256").update(randomUUID()).digest("hex")},
          'completed',current_date-2,current_date-1,'PHP',12000,0,
          ${JSON.stringify({ quote: { currency: "PHP", lines: [] }, units: ["QA unit"] })}::jsonb
        )
      `;
      await guest.goto("/booking/" + reviewReference);
      await guest.getByRole("heading", { name: "Review your stay", exact: true }).waitFor();
      await guest.getByLabel("Rating out of five").selectOption("5");
      await guest.getByLabel("Your review").fill(reviewBody);
      await guest.getByRole("button", { name: "Submit review", exact: true }).click();
      await guest
        .getByText("Thank you. Your review is awaiting moderation.", { exact: true })
        .waitFor();
      const [privateReview] = await database`
        select id,status from public.reviews where booking_id=${reviewBooking}
      `;
      assert(privateReview && privateReview.status === "pending");
      const ownerReviewPanel = guest.getByRole("region", { name: "Private review evidence" });
      await ownerReviewPanel
        .getByText("No private evidence has been submitted.", { exact: true })
        .waitFor();
      const reviewEvidenceFilename = "synthetic-private-review-evidence.png";
      await ownerReviewPanel
        .getByLabel("Evidence description")
        .fill("Synthetic review evidence for disposable browser acceptance.");
      await ownerReviewPanel
        .getByLabel("Select a private image or PDF (up to 10 MB)")
        .setInputFiles({
          name: reviewEvidenceFilename,
          mimeType: "image/png",
          buffer: onePixelPng(45, 170, 90),
        });
      await ownerReviewPanel
        .getByRole("button", { name: "Upload private evidence", exact: true })
        .click();
      await ownerReviewPanel.getByText("quarantined", { exact: false }).waitFor();
      let [reviewEvidence] = await database`
        select id,lifecycle_state,object_key,sha256_hex,version
        from public.private_attachments where context_kind='review_evidence'
          and context_id=${privateReview.id} and created_by=${customer.userId}
        order by created_at desc limit 1
      `;
      assert(reviewEvidence && reviewEvidence.lifecycle_state === "quarantined");
      const reviewOwnerClient = createClient(API_URL, ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      assert.equal(
        (await reviewOwnerClient.auth.signInWithPassword(customer.credentials)).error,
        null,
      );
      assert(
        (
          await reviewOwnerClient.storage
            .from("private-attachments")
            .download(reviewEvidence.object_key)
        ).error,
        "review evidence remains unavailable through direct Storage even to its owner",
      );
      assert(
        (
          await reviewOwnerClient.storage
            .from("private-attachments")
            .upload(
              `review_evidence/${privateReview.id}/${randomUUID()}`,
              onePixelPng(20, 35, 140),
              { contentType: "image/png", upsert: false },
            )
        ).error,
        "review evidence cannot bypass the catalog through direct Storage upload",
      );
      const reviewOwnerToken = (await reviewOwnerClient.auth.getSession()).data.session
        ?.access_token;
      assert(reviewOwnerToken);
      const otherCustomerPrivateRpc = await foreignApplicantClient.rpc("list_private_attachments", {
        p_context_kind: "review_evidence",
        p_context_id: privateReview.id,
      });
      assert(
        otherCustomerPrivateRpc.error,
        "a different customer cannot read review evidence metadata",
      );
      const crossBookingDelivery = await fetch(
        `${baseURL}/api/private-attachments/${reviewEvidence.id}`,
        {
          headers: {
            Authorization: `Bearer ${(await foreignApplicantClient.auth.getSession()).data.session?.access_token}`,
          },
          cache: "no-store",
          redirect: "error",
        },
      );
      assert.equal(crossBookingDelivery.status, 404);
      const reviewScanner = runPrivateAttachmentInspection({
        url: API_URL,
        serviceRoleKey: SERVICE_ROLE_KEY,
      });
      assert.match(reviewScanner, /worker: available\s*$/u);
      [reviewEvidence] = await database`
        select id,lifecycle_state,object_key,sha256_hex,version,inspection_engine,inspected_sha256_hex
        from public.private_attachments where id=${reviewEvidence.id}
      `;
      assert.equal(reviewEvidence.lifecycle_state, "available");
      assert.equal(reviewEvidence.inspection_engine, "clamav");
      assert.equal(reviewEvidence.inspected_sha256_hex, reviewEvidence.sha256_hex);
      assert(
        (
          await reviewOwnerClient.storage
            .from("private-attachments")
            .download(reviewEvidence.object_key)
        ).error,
        "clean review evidence remains unavailable through direct Storage to its owner",
      );
      const ownerEvidenceResponse = await fetch(
        `${baseURL}/api/private-attachments/${reviewEvidence.id}`,
        {
          headers: { Authorization: `Bearer ${reviewOwnerToken}` },
          cache: "no-store",
          redirect: "error",
        },
      );
      assert.equal(ownerEvidenceResponse.status, 200);
      assert.equal(
        createHash("sha256")
          .update(Buffer.from(await ownerEvidenceResponse.arrayBuffer()))
          .digest("hex"),
        reviewEvidence.sha256_hex,
      );
      await guest.reload();
      const refreshedOwnerEvidence = guest.getByRole("region", { name: "Private review evidence" });
      await refreshedOwnerEvidence.getByText(reviewEvidenceFilename, { exact: true }).waitFor();
      await refreshedOwnerEvidence.getByRole("button", { name: "Preview", exact: true }).click();
      await guest.getByRole("img", { name: /Private review evidence preview/ }).waitFor();
      const ownerEvidenceDownload = guest.waitForEvent("download");
      await refreshedOwnerEvidence.getByRole("button", { name: "Download", exact: true }).click();
      assert.equal(await (await ownerEvidenceDownload).failure(), null);
      step = "fresh-AAL2 moderator queue, session revocation and private evidence delivery";
      const moderatorSession = createClient(API_URL, ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      assert.equal(
        (await moderatorSession.auth.signInWithPassword(manager.credentials)).error,
        null,
      );
      const moderatorFactors = await moderatorSession.auth.mfa.listFactors();
      const moderatorFactor = moderatorFactors.data?.totp.find(
        (factor) => factor.status === "verified",
      );
      assert(
        moderatorFactor && manager.totpSecret,
        "the synthetic moderator must have verified TOTP",
      );
      const moderatorStepUp = await moderatorSession.auth.mfa.challengeAndVerify({
        factorId: moderatorFactor.id,
        code: testTotp(manager.totpSecret),
      });
      assert.equal(moderatorStepUp.error, null);
      const moderatorAal = await moderatorSession.auth.mfa.getAuthenticatorAssuranceLevel();
      assert.equal(moderatorAal.data?.currentLevel, "aal2");
      const moderatorSessionAfterStepUp = await moderatorSession.auth.getSession();
      assert.equal(moderatorSessionAfterStepUp.error, null);
      const moderatorToken = moderatorSessionAfterStepUp.data.session?.access_token;
      assert(
        moderatorToken,
        "the fresh-AAL2 moderator session must remain available after step-up",
      );
      assert(
        (
          await moderatorSession.storage
            .from("private-attachments")
            .download(reviewEvidence.object_key)
        ).error,
        "fresh-AAL2 moderators still cannot bypass authorized private delivery with direct Storage",
      );
      const activeModeration = await moderatorSession.rpc("list_review_moderation_queue", {
        p_property_id: property,
      });
      assert.equal(activeModeration.error, null);
      assert(activeModeration.data.some((row) => row.id === privateReview.id));
      const moderatorEvidenceResponse = await fetch(
        `${baseURL}/api/private-attachments/${reviewEvidence.id}`,
        {
          headers: { Authorization: `Bearer ${moderatorToken}` },
          cache: "no-store",
          redirect: "error",
        },
      );
      assert.equal(moderatorEvidenceResponse.status, 200);
      assert.equal(
        createHash("sha256")
          .update(Buffer.from(await moderatorEvidenceResponse.arrayBuffer()))
          .digest("hex"),
        reviewEvidence.sha256_hex,
      );
      await moderatorSession.auth.signOut({ scope: "local" });
      const revokedSessionRpc = await fetch(`${API_URL}/rest/v1/rpc/list_review_moderation_queue`, {
        method: "POST",
        headers: {
          apikey: ANON_KEY,
          Authorization: `Bearer ${moderatorToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ p_property_id: property }),
        cache: "no-store",
      });
      assert.notEqual(
        revokedSessionRpc.status,
        200,
        "a still-unexpired token from a signed-out Auth session must fail the session-row check",
      );
      const revokedError = await revokedSessionRpc.text();
      assert.match(revokedError, /REVIEW_MODERATOR_PROPERTY_SCOPE_DENIED/u);
      await manager.page.goto("/admin/reviews");
      const reviewCard = manager.page.locator("article").filter({ hasText: reviewBody }).first();
      await reviewCard.waitFor();
      const moderatorEvidence = reviewCard.getByRole("region", {
        name: "Private review evidence moderation",
      });
      await moderatorEvidence.getByText(reviewEvidenceFilename, { exact: true }).waitFor();
      await moderatorEvidence.getByRole("button", { name: "Preview", exact: true }).click();
      await manager.page.getByRole("img", { name: /Private review evidence preview/ }).waitFor();
      const moderatorEvidenceDownload = manager.page.waitForEvent("download");
      await moderatorEvidence.getByRole("button", { name: "Download", exact: true }).click();
      assert.equal(await (await moderatorEvidenceDownload).failure(), null);
      await moderatorEvidence.getByRole("button", { name: "Archive" }).click();
      await moderatorEvidence.getByText("archived", { exact: false }).waitFor();
      const archivedEvidenceDelivery = await fetch(
        `${baseURL}/api/private-attachments/${reviewEvidence.id}`,
        {
          headers: { Authorization: `Bearer ${reviewOwnerToken}` },
          cache: "no-store",
          redirect: "error",
        },
      );
      assert.equal(archivedEvidenceDelivery.status, 404);
      await guest.reload();
      const replacementOwnerEvidence = guest.getByRole("region", {
        name: "Private review evidence",
      });
      await replacementOwnerEvidence.getByText("archived", { exact: false }).waitFor();
      const reviewReplacementFilename = "synthetic-private-review-evidence-replacement.png";
      await replacementOwnerEvidence
        .getByLabel("Evidence description")
        .fill("Synthetic replacement after moderator archive in disposable acceptance.");
      await replacementOwnerEvidence
        .getByLabel("Select a private image or PDF (up to 10 MB)")
        .setInputFiles({
          name: reviewReplacementFilename,
          mimeType: "image/png",
          buffer: onePixelPng(140, 60, 90),
        });
      await replacementOwnerEvidence
        .getByRole("button", { name: "Upload private evidence", exact: true })
        .click();
      await replacementOwnerEvidence.getByText("quarantined", { exact: false }).waitFor();
      let [replacementReviewEvidence] = await database`
        select id,lifecycle_state,object_key,sha256_hex,version
        from public.private_attachments where context_kind='review_evidence'
          and context_id=${privateReview.id} and created_by=${customer.userId}
          and original_filename=${reviewReplacementFilename}
        order by created_at desc limit 1
      `;
      assert(
        replacementReviewEvidence && replacementReviewEvidence.lifecycle_state === "quarantined",
      );
      const replacementReviewScanner = runPrivateAttachmentInspection({
        url: API_URL,
        serviceRoleKey: SERVICE_ROLE_KEY,
      });
      assert.match(replacementReviewScanner, /worker: available\s*$/u);
      [replacementReviewEvidence] = await database`
        select id,lifecycle_state,object_key,sha256_hex,version,inspection_engine,inspected_sha256_hex
        from public.private_attachments where id=${replacementReviewEvidence.id}
      `;
      assert.equal(replacementReviewEvidence.lifecycle_state, "available");
      assert.equal(replacementReviewEvidence.inspection_engine, "clamav");
      assert.equal(
        replacementReviewEvidence.inspected_sha256_hex,
        replacementReviewEvidence.sha256_hex,
      );
      await guest.reload();
      await guest
        .getByRole("region", { name: "Private review evidence" })
        .getByText(reviewReplacementFilename, { exact: true })
        .waitFor();
      await manager.page.reload();
      const replacementReviewCard = manager.page
        .locator("article")
        .filter({ hasText: reviewBody })
        .first();
      await replacementReviewCard.waitFor();
      await replacementReviewCard
        .getByRole("region", { name: "Private review evidence moderation" })
        .getByText(reviewReplacementFilename, { exact: true })
        .waitFor();
      await reviewCard.getByLabel("Rejection reason").selectOption("policy");
      await reviewCard.getByRole("button", { name: "Reject", exact: true }).click();
      await manager.page.getByText("Changes saved", { exact: true }).waitFor();
      const [rejectedReview] = await database`
        select status from public.reviews where id=${privateReview.id}
      `;
      assert.equal(rejectedReview.status, "rejected");
      const reviewDecisionEvents = await database`
        select from_status,to_status,reason_code from public.private_review_moderation_events
        where review_id=${privateReview.id}
      `;
      assert.deepEqual(Array.from(reviewDecisionEvents), [
        { from_status: "pending", to_status: "rejected", reason_code: "policy" },
      ]);
      await guest.reload();
      await guest.getByText("Review status: rejected", { exact: true }).waitFor();
      assert.equal(
        await guest.getByRole("region", { name: "Private review evidence" }).count(),
        0,
        "review evidence controls disappear when moderation closes",
      );
      const postModerationUpload = await reviewOwnerClient.rpc(
        "begin_private_review_evidence_upload",
        {
          p_review: privateReview.id,
          p_idempotency_key: randomUUID(),
          p_original_filename: "late.png",
          p_expected_size: 64,
          p_expected_mime: "image/png",
          p_expected_sha256_hex: "a".repeat(64),
          p_evidence_category: "other",
          p_description: "A late evidence upload must be rejected.",
        },
      );
      assert(postModerationUpload.error, "closed reviews reject additional evidence upload");
      await reviewOwnerClient.auth.signOut({ scope: "local" });
      log(
        "guest, work-order, vendor and private review evidence passed synthetic ClamAV and scope checks; review evidence passed owner and fresh-AAL2 moderator UI delivery, audited rejection/archive and post-sign-out JWT denial",
      );
    }
    await guest.goto("/booking/" + hold.reference);
    await guest.getByText("Guest handbook", { exact: true }).click();
    await guest.getByText("Respect quiet hours", { exact: true }).waitFor();
    const calendar = guest.waitForEvent("download");
    await button(guest, "Add stay to calendar").click();
    const eventFile = await calendar;
    assert.equal(await eventFile.failure(), null);
    assert.equal(eventFile.suggestedFilename(), hold.reference + ".ics");
    log(width + " wishlist comparison, confirmed guest handbook and calendar export passed");
    step = "logout";
    await guest.goto("/account/profile");
    await button(guest, "Sign out").click();
    await guest.waitForFunction(
      () => !Object.keys(localStorage).some((key) => key.endsWith("-auth-token")),
    );
    await guest.goto("/account/messages");
    await guest.waitForURL(/\/auth\?redirect/);
    if (width === 390) {
      for (const responsiveWidth of [768, 1440]) {
        step = "unit media layout at " + responsiveWidth + "px";
        await manager.page.setViewportSize({ width: responsiveWidth, height: 960 });
        await manager.page.goto("/admin/units");
        const propertyPanel = manager.page
          .locator("details")
          .filter({ hasText: "QA stay" })
          .first();
        await propertyPanel.locator(":scope > summary").click();
        const unitEditor = propertyPanel.locator("details").filter({ hasText: "QA unit" }).last();
        await unitEditor.locator(":scope > summary").click();
        if (hardenedContract) {
          await unitEditor.getByRole("region", { name: "Unit image gallery" }).waitFor();
        } else {
          await unitEditor.getByRole("alert").waitFor();
          assert.equal(
            await unitEditor.getByLabel("Choose unit images").count(),
            0,
            "The baseline schema-pending unit editor must not expose upload controls.",
          );
        }
        const layout = await manager.page.evaluate(() => ({
          viewport: window.innerWidth,
          document: document.documentElement.scrollWidth,
        }));
        assert(
          layout.document <= layout.viewport + 1,
          "Unit media layout overflows horizontally at " +
            responsiveWidth +
            "px: " +
            JSON.stringify(layout),
        );
      }
      log("unit editor layout passed mobile, tablet and desktop viewport checks");
    }
    for (const context of contexts) await context.close();
    log(width + " reconnect, refresh, resolution, UI and RLS isolation, logout passed");
  }
} catch (error) {
  for (const flush of serverDiagnosticRemainders.values()) flush();
  const errorMessage = sanitizeBrowserFailure(
    error instanceof Error ? error.name + ": " + error.message : String(error),
  );
  const safeDiagnostic = diagnostic ? sanitizeBrowserFailure(diagnostic) : "";
  const browserEvidence = browserDiagnostics.slice(-5).join(" | ");
  const safeServerDiagnostics = serverRpcDiagnostics.slice(-5).join(",");
  const failure =
    "Isolated browser acceptance failed at " +
    step +
    (safeDiagnostic ? " (" + safeDiagnostic + ")" : "") +
    (safeServerDiagnostics ? " [server RPC diagnostics: " + safeServerDiagnostics + "]" : "") +
    (browserEvidence ? " [browser evidence: " + browserEvidence + "]" : "") +
    ": " +
    errorMessage;
  console.error(
    "::error file=scripts/browser-acceptance.mjs,title=Isolated browser acceptance::" + failure,
  );
  console.error(failure);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await stopChild(videoWorker);
  server?.kill();
  if (rateServer?.listening) await new Promise((resolve) => rateServer.close(resolve));
  await database?.end();
}
