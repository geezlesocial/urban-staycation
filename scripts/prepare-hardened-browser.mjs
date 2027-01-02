import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
const root = process.env.RUNNER_TEMP;
assert(root);
const cli = join(root, "supabase");
const baselineDirectory = join(root, "urban-stage");
const hardenedDirectory = join(root, "urban-stage-hardened");
const projectId = "urban-stage-g3-hardened";

function runCli(directory, args, options = {}) {
  return execFileSync(cli, args, {
    cwd: directory,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    ...options,
  });
}

const baselineSettings = JSON.parse(runCli(baselineDirectory, ["status", "-o", "json"]));
assert.equal(baselineSettings.API_URL, "http://127.0.0.1:54321");
const baselineConnection = new URL(baselineSettings.DB_URL);
assert(
  baselineConnection.protocol.startsWith("postgres") &&
    baselineConnection.hostname === "127.0.0.1" &&
    baselineConnection.port === "54322" &&
    baselineConnection.pathname === "/postgres" &&
    !baselineConnection.search,
);

const baselineDatabase = postgres(baselineSettings.DB_URL, { max: 1, onnotice: () => {} });
try {
  const [{ unexpected }] = await baselineDatabase`
    select count(*)::int as unexpected from auth.users
    where email is null or email !~ '^[0-9a-f-]{36}@example[.]invalid$'
  `;
  assert.equal(
    unexpected,
    0,
    "refusing to continue while the baseline stack contains non-synthetic identities",
  );
  await baselineDatabase`delete from auth.users where email ~ '^[0-9a-f-]{36}@example[.]invalid$'`;
  const [{ remaining }] = await baselineDatabase`select count(*)::int as remaining from auth.users`;
  assert.equal(
    remaining,
    0,
    "refusing to preserve unexpected Auth identities in the baseline stack",
  );
} finally {
  await baselineDatabase.end();
}

runCli(baselineDirectory, ["stop", "--no-backup"], { stdio: "ignore" });
assert.equal(
  existsSync(hardenedDirectory),
  false,
  "refusing to reuse an existing hardened Supabase project directory",
);
mkdirSync(hardenedDirectory);
runCli(hardenedDirectory, ["init", "--yes"], { stdio: "ignore" });
runCli(hardenedDirectory, ["config", "convert", "--to", "toml", "--yes"], {
  stdio: "ignore",
});

const baselineConfigPath = join(baselineDirectory, "supabase", "config.toml");
const hardenedConfigPath = join(hardenedDirectory, "supabase", "config.toml");
const baselineConfig = readFileSync(baselineConfigPath, "utf8");
const projectIdLines = baselineConfig.match(/^project_id\s*=\s*"([A-Za-z0-9_-]+)"\s*$/gm) ?? [];
assert.equal(projectIdLines.length, 1, "expected exactly one baseline Supabase project ID");
const baselineProjectId = projectIdLines[0].match(/"([A-Za-z0-9_-]+)"/)?.[1];
assert(baselineProjectId);
assert.notEqual(
  baselineProjectId,
  projectId,
  "hardened project must have an independent volume identity",
);
const hardenedConfig = baselineConfig.replace(
  /^project_id\s*=\s*"[A-Za-z0-9_-]+"\s*$/m,
  `project_id = "${projectId}"`,
);
assert.notEqual(hardenedConfig, baselineConfig, "a distinct Supabase project ID is required");
writeFileSync(hardenedConfigPath, hardenedConfig, "utf8");
runCli(hardenedDirectory, ["config", "validate"], { stdio: "ignore" });
runCli(
  hardenedDirectory,
  ["start", "-x", "studio,imgproxy,edge-runtime,logflare,vector,supavisor"],
  { stdio: "ignore" },
);

const hardenedSettings = JSON.parse(runCli(hardenedDirectory, ["status", "-o", "json"]));
assert.equal(hardenedSettings.API_URL, "http://127.0.0.1:54321");
const hardenedConnection = new URL(hardenedSettings.DB_URL);
assert(
  hardenedConnection.protocol.startsWith("postgres") &&
    hardenedConnection.hostname === "127.0.0.1" &&
    hardenedConnection.port === "54322" &&
    hardenedConnection.pathname === "/postgres" &&
    !hardenedConnection.search,
);

const hardenedDatabase = postgres(hardenedSettings.DB_URL, { max: 1, onnotice: () => {} });
try {
  const [baseline] = await hardenedDatabase`
    select to_regclass('public.bookings') is null as public_schema_empty,
      (select count(*)::int from auth.users) as auth_users,
      (select count(*)::int from storage.objects) as storage_objects
  `;
  assert.equal(baseline.public_schema_empty, true);
  assert.equal(baseline.auth_users, 0);
  assert.equal(baseline.storage_objects, 0);
} finally {
  await hardenedDatabase.end();
}

console.log(
  "Fresh loopback-only hardened Supabase test project is ready; the baseline stack was stopped without schema cascade, volume removal, or hosted access.",
);
