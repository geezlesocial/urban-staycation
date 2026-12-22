import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import postgres from "postgres";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
const root = process.env.RUNNER_TEMP;
assert(root);
const settings = JSON.parse(
  execFileSync(root + "/supabase", ["status", "-o", "json"], {
    cwd: root + "/urban-stage",
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }),
);
assert(settings.API_URL === "http://127.0.0.1:54321");
const connection = new URL(settings.DB_URL);
assert(
  connection.protocol.startsWith("postgres") &&
    connection.host === "127.0.0.1:54322" &&
    connection.pathname === "/postgres" &&
    !connection.search,
);

const database = postgres(settings.DB_URL, { max: 1, onnotice: () => {} });
try {
  const [{ unexpected }] = await database`
    select count(*)::int as unexpected from auth.users
    where email is null or email !~ '^[0-9a-f-]{36}@example[.]invalid$'
  `;
  assert.equal(
    unexpected,
    0,
    "refusing to reset a disposable database with non-synthetic identities",
  );
  await database`delete from auth.users where email ~ '^[0-9a-f-]{36}@example[.]invalid$'`;
  const [{ remaining }] = await database`select count(*)::int as remaining from auth.users`;
  assert.equal(remaining, 0, "refusing to continue while Auth identities remain");
  await database.unsafe(`
    drop schema public cascade;
    create schema public authorization postgres;
    revoke all on schema public from public;
    grant usage on schema public to anon, authenticated, service_role;
    grant all on schema public to postgres, service_role;
  `);
  await database`notify pgrst,'reload schema'`;
  console.log(
    "Disposable browser database reset; all identities were synthetic; hosted projects were not accessed.",
  );
} finally {
  await database.end();
}
