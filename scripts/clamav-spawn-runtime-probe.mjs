#!/usr/bin/env node
import { spawn } from "node:child_process";
import { lstat, mkdtemp, readdir, rm } from "node:fs/promises";
import { basename, join } from "node:path";

const [bubblewrapPath, sigtoolPath, clamavPath, databasePath, scratchRoot] = process.argv.slice(2);
const runtime = process.versions.bun ? "bun" : "node";

function stderrClass(stderr) {
  if (!stderr.trim()) return "empty";
  if (
    /permission denied|no such file|cannot open|can't open|failed to open|not found/iu.test(stderr)
  )
    return "filesystem";
  if (/signature|verification|database/iu.test(stderr)) return "signature";
  if (!/^\s*bwrap:/imu.test(stderr)) return "other";
  if (/namespace|unshare|userns|uid map|gid map/iu.test(stderr)) return "sandbox_namespace";
  if (/session|setsid/iu.test(stderr)) return "sandbox_session";
  if (/child process|exited with (?:code|status)/iu.test(stderr)) return "sandbox_child";
  if (/mount|bind/iu.test(stderr)) return "sandbox_mount";
  if (/root|chdir|working directory/iu.test(stderr)) return "sandbox_layout";
  if (/resource|space|limit|allocat/iu.test(stderr)) return "sandbox_resource";
  if (/unknown option|invalid option|invalid argument|parse/iu.test(stderr))
    return "sandbox_argument";
  if (/not supported|unsupported/iu.test(stderr)) return "sandbox_platform";
  if (/execv[ep].*permission denied/iu.test(stderr)) return "sandbox_exec_permission";
  if (/operation not permitted/iu.test(stderr)) return "sandbox_operation_not_permitted";
  if (/permission denied/iu.test(stderr)) return "sandbox_permission_denied";
  if (/permission/iu.test(stderr)) return "sandbox_permission";
  return "sandbox_other";
}

async function main() {
  if (
    process.platform !== "linux" ||
    !bubblewrapPath ||
    !sigtoolPath ||
    !clamavPath ||
    !databasePath ||
    !scratchRoot
  ) {
    console.error("ClamAV spawn probe configuration invalid.");
    process.exitCode = 2;
    return;
  }

  const databaseNames = await readdir(databasePath);
  const mainName = databaseNames.find((name) => /^main\.(?:cvd|cld)$/u.test(name));
  if (!mainName || !(await lstat(join(databasePath, mainName))).isFile()) {
    console.error("ClamAV spawn probe signature fixture unavailable.");
    process.exitCode = 2;
    return;
  }

  const scratch = await mkdtemp(join(scratchRoot, "attachment-spawn-probe-"));
  try {
    const args = [
      "--die-with-parent",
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
      databasePath,
      "/scanner-db",
      "--bind",
      scratch,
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
      sigtoolPath,
      "--info",
      `/scanner-db/${basename(mainName)}`,
    ];
    const runSandboxProbe = new Promise((resolve) => {
      const child = spawn(bubblewrapPath, args, {
        cwd: scratch,
        env: { PATH: "/usr/bin:/bin", HOME: scratch, TMPDIR: scratch, LC_ALL: "C" },
        shell: false,
        detached: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stderr = "";
      let stdout = "";
      let outputBytes = 0;
      let terminationReason;
      let settled = false;
      const timeout = setTimeout(() => {
        terminationReason = "timeout";
        child.kill("SIGKILL");
      }, 10_000);
      const consume = (chunk, isStdout) => {
        if (terminationReason) return;
        outputBytes += Buffer.byteLength(chunk);
        if (outputBytes > 16 * 1024) {
          terminationReason = "output_limit";
          child.kill("SIGKILL");
        } else if (isStdout) stdout += chunk.toString();
        else stderr += chunk.toString();
      };
      child.stdout.on("data", (chunk) => consume(chunk, true));
      child.stderr.on("data", (chunk) => consume(chunk, false));
      child.once("error", () => {
        if (terminationReason || settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve({ code: null, signal: null, stderrClass: "spawn_error", verified: false });
      });
      child.once("close", (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve({
          code,
          signal,
          stderrClass: stderrClass(stderr),
          verified: code === 0 && !signal && /Verification OK\./u.test(stdout),
          terminationReason,
        });
      });
    });
    const runVersion = (executable) =>
      new Promise((resolve) => {
        const child = spawn(executable, ["--version"], {
          cwd: scratch,
          env: { PATH: "/usr/bin:/bin", HOME: scratch, TMPDIR: scratch, LC_ALL: "C" },
          shell: false,
          detached: false,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let terminationReason;
        let settled = false;
        const timeout = setTimeout(() => {
          terminationReason = "timeout";
          child.kill("SIGKILL");
        }, 10_000);
        const consume = (chunk) => {
          if (terminationReason) return;
          if (Buffer.byteLength(stdout) + Buffer.byteLength(chunk) > 16 * 1024) {
            terminationReason = "output_limit";
            child.kill("SIGKILL");
          } else stdout += chunk.toString();
        };
        child.stdout.on("data", consume);
        child.stderr.on("data", () => undefined);
        child.once("error", () => {
          if (terminationReason || settled) return;
          settled = true;
          clearTimeout(timeout);
          resolve({ code: null, signal: null, terminationReason: "spawn_error", output: "" });
        });
        child.once("close", (code, signal) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          resolve({ code, signal, terminationReason, output: stdout });
        });
      });
    const [result, clamavVersion, bwrapVersion] = await Promise.all([
      runSandboxProbe,
      runVersion(clamavPath),
      runVersion(bubblewrapPath),
    ]);
    const passed =
      result.verified === true &&
      clamavVersion.code === 0 &&
      !clamavVersion.signal &&
      /^ClamAV\s+1\.5\.5/u.test(clamavVersion.output) &&
      bwrapVersion.code === 0 &&
      !bwrapVersion.signal &&
      /^bubblewrap\s+0\.9\.0/u.test(bwrapVersion.output);
    console.log(
      `ClamAV isolated spawn probe: runtime=${runtime} pass=${passed} sandbox_exit=${result.code ?? "unknown"} sandbox_signal=${result.signal ?? "none"} stderr_class=${result.stderrClass} clamav_version_exit=${clamavVersion.code ?? "unknown"} bwrap_version_exit=${bwrapVersion.code ?? "unknown"}`,
    );
    if (!passed) process.exitCode = 1;
  } finally {
    await rm(scratch, { recursive: true, force: true, maxRetries: 2 });
  }
}

try {
  await main();
} catch {
  console.error("ClamAV isolated spawn probe failed before process acceptance.");
  process.exitCode = 1;
}
