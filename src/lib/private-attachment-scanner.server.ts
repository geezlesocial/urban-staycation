import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import type { PrivateAttachmentMimeType } from "./private-attachment-policy";
import type { PrivateAttachmentScanner } from "./private-attachments.server";

type ProcessResult = { code: number | null; signal: NodeJS.Signals | null };
type SafeStderrClass =
  | "empty"
  | "filesystem"
  | "signature"
  | "sandbox_namespace"
  | "sandbox_session"
  | "sandbox_child"
  | "sandbox_permission"
  | "sandbox_mount"
  | "sandbox_layout"
  | "sandbox_platform"
  | "sandbox_resource"
  | "sandbox_argument"
  | "sandbox_exec_permission"
  | "sandbox_operation_not_permitted"
  | "sandbox_permission_denied"
  | "sandbox_other"
  | "clamav"
  | "other";
type SignatureDatabase = {
  identity: string;
  updatedAt: Date;
};
type ScannerStage =
  | "signature-preflight-start"
  | "signature-preflight-complete"
  | "clamav-scan-start"
  | "clamav-scan-complete"
  | "signature-recheck-start"
  | "signature-recheck-complete";
export type ClamAvInspection = {
  verdict: "clean" | "malicious";
  engineVersion: string;
  signatureDatabaseVersion: string;
  signatureDatabaseUpdatedAt: string;
};

const maximumInputBytes = 15 * 1024 * 1024;
const maximumProcessOutputBytes = 16 * 1024;
const defaultTimeoutMs = 75_000;
const signatureFreshnessMs = 48 * 60 * 60 * 1000;

function runBounded(
  bubblewrapPath: string,
  executable: string,
  args: string[],
  options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    timeoutMs: number;
    databasePath: string;
    scratch: string;
    sandbox?: boolean;
    captureStderrClass?: boolean;
  },
): Promise<{ result: ProcessResult; stdout: string; stderrClass?: SafeStderrClass }> {
  return new Promise((resolvePromise, reject) => {
    const sandboxArgs = [
      "--die-with-parent",
      // Match the tested CI invocation: Bubblewrap, not Node, creates the
      // sandbox session. Keeping this child attached also avoids starting
      // Bubblewrap as a session leader before it handles --new-session.
      "--new-session",
      "--unshare-all",
      "--ro-bind",
      "/usr",
      "/usr",
      "--ro-bind",
      "/lib",
      "/lib",
      "--ro-bind",
      "/lib64",
      "/lib64",
      "--proc",
      "/proc",
      "--dev",
      "/dev",
      "--tmpfs",
      "/tmp",
      "--ro-bind",
      options.databasePath,
      "/scanner-db",
      "--bind",
      options.scratch,
      "/work",
      "--chdir",
      "/work",
      "--clearenv",
      "--setenv",
      "PATH",
      "/usr/bin",
      "--setenv",
      "HOME",
      "/work",
      "--setenv",
      "TMPDIR",
      "/tmp",
      "--setenv",
      "LC_ALL",
      "C",
      "--",
      executable,
      ...args,
    ];
    const child = spawn(
      options.sandbox === false ? executable : bubblewrapPath,
      options.sandbox === false ? args : sandboxArgs,
      {
        cwd: options.cwd,
        env: options.env,
        shell: false,
        windowsHide: true,
        detached: false,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    let outputBytes = 0;
    let settled = false;
    let terminationReason: string | undefined;
    const killTree = () => {
      // Bubblewrap has --die-with-parent, so killing this direct child also
      // kills its sandboxed command. Node does not detach it into a separate
      // process group; a negative-PID signal could target an unrelated group.
      child.kill("SIGKILL");
    };
    const timeout = setTimeout(() => {
      terminationReason = "scanner_timeout";
      killTree();
    }, options.timeoutMs);
    const finishWithError = (code: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(new Error(code));
    };
    const consume = (chunk: Buffer | string, isStdout: boolean) => {
      if (terminationReason) return;
      outputBytes += Buffer.byteLength(chunk);
      if (outputBytes > maximumProcessOutputBytes) {
        terminationReason = "scanner_output_limit";
        killTree();
        return;
      }
      if (isStdout) stdout += chunk.toString();
      else if (options.captureStderrClass) stderr += chunk.toString();
      // Scanner output can contain filenames and signature labels. Only an
      // allowlisted failure class is returned for the signature-tool preflight.
    };
    child.stdout.on("data", (chunk: Buffer | string) => consume(chunk, true));
    child.stderr.on("data", (chunk: Buffer | string) => consume(chunk, false));
    child.once("error", () => {
      if (!terminationReason) finishWithError("scanner_unavailable");
    });
    child.once("close", (code, signal) => {
      if (settled) return;
      if (terminationReason) {
        finishWithError(terminationReason);
        return;
      }
      settled = true;
      clearTimeout(timeout);
      let stderrClass: SafeStderrClass | undefined;
      if (options.captureStderrClass) {
        if (!stderr.trim()) stderrClass = "empty";
        else if (
          /permission denied|no such file|cannot open|can't open|failed to open|not found/iu.test(
            stderr,
          )
        )
          stderrClass = "filesystem";
        else if (/signature|verification|database/iu.test(stderr)) stderrClass = "signature";
        else if (/^\s*bwrap:/imu.test(stderr)) {
          if (/namespace|unshare|userns|uid map|gid map/iu.test(stderr))
            stderrClass = "sandbox_namespace";
          else if (/session|setsid/iu.test(stderr)) stderrClass = "sandbox_session";
          else if (/child process|exited with (?:code|status)/iu.test(stderr))
            stderrClass = "sandbox_child";
          else if (/mount|bind/iu.test(stderr)) stderrClass = "sandbox_mount";
          else if (/root|chdir|working directory/iu.test(stderr)) stderrClass = "sandbox_layout";
          else if (/resource|space|limit|allocat/iu.test(stderr)) stderrClass = "sandbox_resource";
          else if (/unknown option|invalid option|invalid argument|parse/iu.test(stderr))
            stderrClass = "sandbox_argument";
          else if (/not supported|unsupported/iu.test(stderr)) stderrClass = "sandbox_platform";
          else if (/execv[ep].*permission denied/iu.test(stderr))
            stderrClass = "sandbox_exec_permission";
          else if (/operation not permitted/iu.test(stderr))
            stderrClass = "sandbox_operation_not_permitted";
          else if (/permission denied/iu.test(stderr)) stderrClass = "sandbox_permission_denied";
          else if (/permission/iu.test(stderr)) stderrClass = "sandbox_permission";
          else stderrClass = "sandbox_other";
        } else if (/^\s*(?:libclamav|sigtool|clamscan|clamd|freshclam)[^\n]*:/imu.test(stderr))
          stderrClass = "clamav";
        else stderrClass = "other";
      }
      resolvePromise({
        result: { code, signal },
        stdout,
        ...(stderrClass ? { stderrClass } : {}),
      });
    });
  });
}

function requireLinuxWorker() {
  if (process.platform !== "linux" || typeof process.getuid !== "function")
    throw new Error("scanner_linux_runtime_required");
  if (process.getuid() === 0) throw new Error("scanner_root_execution_forbidden");
}

function configuredPath(name: string, fallback?: string) {
  const value = process.env[name] ?? fallback;
  if (!value || !isAbsolute(value) || value.includes("\0"))
    throw new Error("scanner_configuration_invalid");
  return resolve(value);
}

function parseSignatureInfo(text: string) {
  const version = text.match(/^Version:\s*(\d+)\s*$/im)?.[1];
  const buildTime = text.match(/^Build time:\s*(.+?)\s*$/im)?.[1];
  const verified = /Verification OK\./i.test(text);
  if (!version || !buildTime || !verified) throw new Error("signature_database_invalid");
  const updatedAt = new Date(buildTime);
  if (!Number.isFinite(updatedAt.getTime())) throw new Error("signature_database_invalid");
  return { version, updatedAt };
}

async function databaseInfo(
  databasePath: string,
  sigtoolPath: string,
  scratch: string,
  env: NodeJS.ProcessEnv,
  bubblewrapPath: string,
  phase: "preflight" | "post_scan",
): Promise<SignatureDatabase> {
  const names = await readdir(databasePath);
  const found = new Map<string, string>();
  for (const file of names) {
    const match = /^(main|daily|bytecode)\.(?:cvd|cld)$/u.exec(file);
    if (!match) continue;
    const path = join(databasePath, file);
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || (info.mode & 0o222) !== 0)
      throw new Error("signature_database_invalid");
    found.set(match[1]!, path);
  }
  if (!found.has("main") || !found.has("daily")) throw new Error("signature_database_missing");

  const versions: string[] = [];
  let dailyUpdatedAt: Date | undefined;
  for (const name of ["main", "daily", "bytecode"] as const) {
    const path = found.get(name);
    if (!path) continue;
    const run = await runBounded(
      bubblewrapPath,
      sigtoolPath,
      ["--info", join("/scanner-db", basename(path))],
      {
        cwd: scratch,
        env,
        timeoutMs: 10_000,
        databasePath,
        scratch,
        captureStderrClass: true,
      },
    );
    if (run.result.code !== 0 || run.result.signal) {
      const status = run.result.signal
        ? `signal_${run.result.signal.toLowerCase()}`
        : `exit_${run.result.code ?? "unknown"}`;
      throw new Error(
        `signature_database_invalid_${phase}_${name}_${status}_${run.stderrClass ?? "unknown"}`,
      );
    }
    const parsed = parseSignatureInfo(run.stdout);
    versions.push(`${name}-${parsed.version}`);
    if (name === "daily") dailyUpdatedAt = parsed.updatedAt;
  }
  if (!dailyUpdatedAt) throw new Error("signature_database_missing");
  return { identity: versions.join("."), updatedAt: dailyUpdatedAt };
}

export class ClamAvPrivateAttachmentScanner implements PrivateAttachmentScanner {
  readonly engine = "clamav";
  readonly version: string;
  private readonly binaryPath: string;
  private readonly sigtoolPath: string;
  private readonly bubblewrapPath: string;
  private readonly databasePath: string;
  private readonly scratchRoot: string;
  private readonly timeoutMs: number;
  private readonly maxAgeMs: number;
  private readonly now: () => number;
  private readonly bubblewrapVersion: string;
  private readonly onStage: (stage: ScannerStage) => void;

  constructor(
    options: {
      binaryPath?: string;
      sigtoolPath?: string;
      bubblewrapPath?: string;
      databasePath?: string;
      scratchRoot?: string;
      timeoutMs?: number;
      maxAgeMs?: number;
      now?: () => number;
      onStage?: (stage: ScannerStage) => void;
    } = {},
  ) {
    requireLinuxWorker();
    this.binaryPath =
      options.binaryPath ??
      configuredPath("PRIVATE_ATTACHMENTS_CLAMAV_BIN", "/usr/local/bin/clamscan");
    this.sigtoolPath =
      options.sigtoolPath ??
      configuredPath("PRIVATE_ATTACHMENTS_SIGTOOL_BIN", "/usr/local/bin/sigtool");
    this.bubblewrapPath =
      options.bubblewrapPath ?? configuredPath("PRIVATE_ATTACHMENTS_BWRAP_BIN", "/usr/bin/bwrap");
    this.databasePath =
      options.databasePath ?? configuredPath("PRIVATE_ATTACHMENTS_SIGNATURE_DB", "/var/lib/clamav");
    this.scratchRoot = options.scratchRoot ?? configuredPath("PRIVATE_ATTACHMENTS_SCAN_TMPDIR");
    this.timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
    this.maxAgeMs = options.maxAgeMs ?? signatureFreshnessMs;
    this.now = options.now ?? Date.now;
    this.onStage = options.onStage ?? (() => undefined);
    const expected = process.env["PRIVATE_ATTACHMENTS_CLAMAV_VERSION"];
    if (!expected || !/^\d+\.\d+\.\d+$/u.test(expected))
      throw new Error("scanner_version_not_pinned");
    this.version = expected;
    const sandboxVersion = process.env["PRIVATE_ATTACHMENTS_BWRAP_VERSION"];
    if (!sandboxVersion || !/^\d+\.\d+\.\d+$/u.test(sandboxVersion))
      throw new Error("scanner_sandbox_version_not_pinned");
    this.bubblewrapVersion = sandboxVersion;
  }

  async inspect(input: {
    bytes: Uint8Array;
    mimeType: PrivateAttachmentMimeType;
    sha256Hex: string;
  }): Promise<ClamAvInspection> {
    requireLinuxWorker();
    if (
      input.bytes.byteLength < 1 ||
      input.bytes.byteLength > maximumInputBytes ||
      !/^[a-f0-9]{64}$/u.test(input.sha256Hex) ||
      createHash("sha256").update(input.bytes).digest("hex") !== input.sha256Hex
    )
      throw new Error("stored_integrity_mismatch");

    const [scratchStat, databaseStat] = await Promise.all([
      lstat(this.scratchRoot),
      lstat(this.databasePath),
    ]);
    const uid = process.getuid!();
    if (
      !scratchStat.isDirectory() ||
      scratchStat.isSymbolicLink() ||
      scratchStat.uid !== uid ||
      (scratchStat.mode & 0o077) !== 0 ||
      !databaseStat.isDirectory() ||
      databaseStat.isSymbolicLink() ||
      (databaseStat.mode & 0o222) !== 0
    )
      throw new Error("scanner_filesystem_isolation_invalid");

    const scratch = await mkdtemp(join(this.scratchRoot, "attachment-scan-"));
    try {
      const scratchDirectory = await lstat(scratch);
      if (scratchDirectory.uid !== uid || (scratchDirectory.mode & 0o077) !== 0)
        throw new Error("scanner_filesystem_isolation_invalid");
      const env = {
        PATH: "/usr/bin:/bin",
        HOME: scratch,
        TMPDIR: scratch,
        LC_ALL: "C",
      } satisfies NodeJS.ProcessEnv;
      this.onStage("signature-preflight-start");
      // This pinned, no-input version query does not process untrusted bytes.
      // Keep it outside Bubblewrap so signature inspection is the only
      // concurrent user-namespace setup during scanner preflight.
      const [binary, database, sandbox] = await Promise.all([
        runBounded(this.bubblewrapPath, this.binaryPath, ["--version"], {
          cwd: scratch,
          env,
          timeoutMs: 10_000,
          databasePath: this.databasePath,
          scratch,
          sandbox: false,
        }),
        databaseInfo(
          this.databasePath,
          this.sigtoolPath,
          scratch,
          env,
          this.bubblewrapPath,
          "preflight",
        ),
        runBounded(this.bubblewrapPath, this.bubblewrapPath, ["--version"], {
          cwd: scratch,
          env,
          timeoutMs: 10_000,
          databasePath: this.databasePath,
          scratch,
          sandbox: false,
        }),
      ]);
      this.onStage("signature-preflight-complete");
      const engineVersion = binary.stdout.trim().match(/^ClamAV\s+(\d+\.\d+\.\d+)/u)?.[1];
      if (binary.result.code !== 0 || binary.result.signal || engineVersion !== this.version)
        throw new Error("scanner_version_mismatch");
      const sandboxVersion = sandbox.stdout.trim().match(/^bubblewrap\s+(\d+\.\d+\.\d+)/u)?.[1];
      if (
        sandbox.result.code !== 0 ||
        sandbox.result.signal ||
        sandboxVersion !== this.bubblewrapVersion
      )
        throw new Error("scanner_sandbox_version_mismatch");
      const age = this.now() - database.updatedAt.getTime();
      if (age < -5 * 60 * 1000 || age > this.maxAgeMs) throw new Error("signature_database_stale");

      const filePath = join(scratch, "object.bin");
      await writeFile(filePath, input.bytes, { flag: "wx", mode: 0o600 });
      this.onStage("clamav-scan-start");
      const scan = await runBounded(
        this.bubblewrapPath,
        "/usr/bin/prlimit",
        [
          "--as=4294967296",
          "--cpu=60",
          "--fsize=16777216",
          "--nproc=16",
          "--nofile=64",
          "--",
          this.binaryPath,
          "--database",
          "/scanner-db",
          "--no-summary",
          "--infected",
          "--max-filesize=15M",
          "--max-scansize=20M",
          "--max-files=100",
          "--max-recursion=8",
          "--max-scantime=60",
          "--alert-encrypted",
          "/work/object.bin",
        ],
        {
          cwd: scratch,
          env,
          timeoutMs: this.timeoutMs,
          databasePath: this.databasePath,
          scratch,
        },
      );
      if (scan.result.signal || (scan.result.code !== 0 && scan.result.code !== 1))
        throw new Error(scan.result.code === null ? "scanner_timeout" : "scanner_execution_failed");
      this.onStage("clamav-scan-complete");
      this.onStage("signature-recheck-start");
      const after = await databaseInfo(
        this.databasePath,
        this.sigtoolPath,
        scratch,
        env,
        this.bubblewrapPath,
        "post_scan",
      );
      this.onStage("signature-recheck-complete");
      if (
        after.identity !== database.identity ||
        after.updatedAt.getTime() !== database.updatedAt.getTime()
      )
        throw new Error("signature_database_changed_during_scan");
      return {
        verdict: scan.result.code === 0 ? "clean" : "malicious",
        engineVersion: this.version,
        signatureDatabaseVersion: database.identity,
        signatureDatabaseUpdatedAt: database.updatedAt.toISOString(),
      };
    } finally {
      await rm(scratch, { recursive: true, force: true, maxRetries: 2 });
    }
  }
}

export function createClamAvPrivateAttachmentScanner() {
  return new ClamAvPrivateAttachmentScanner();
}
