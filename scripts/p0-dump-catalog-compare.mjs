import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const EXCLUDED_SOURCE_SECTIONS = new Set([
  "FUNCTION\0bootstrap_first_owner(uuid, text)",
  "FUNCTION\0handle_new_user()",
  "FUNCTION\0rls_auto_enable()",
]);

const separatelyVerifiedTypes = new Set(["ACL", "DEFAULT ACL", "PUBLICATION TABLE"]);
const separatelyVerifiedTargetSections = new Set(["FUNCTION\0rls_auto_enable()"]);
const PINNED_SOURCE_INVENTORY = Object.freeze({
  publicDefinitions: 239,
  candidateDefinitions: 236,
  acl: 233,
  defaultAcl: 6,
  publicationTables: 1,
});

const headerPattern = /^-- Name: (.*?); Type: (.*?); Schema: (.*?); Owner: (.*?)\r?$/gm;

export function normalizeDumpSection(section) {
  return (
    section
      .replace(/\r\n/g, "\n")
      .replace(/^-- Name: .*\n--\n/, "")
      .replace(/^SET (?:default_tablespace|default_table_access_method)\s*=.*;\s*$/gim, "")
      // PostgreSQL 17.12 adds a server-generated attribute-version marker.
      // pg_dump clients predating that change serialize its per-column value,
      // while a restored target can have a different value. The server ignores
      // attempts to set pg_attver, so compare the actual column definition and
      // discard only this exact public-table ALTER COLUMN metadata statement.
      .replace(
        /^ALTER TABLE ONLY public\.(?:"(?:[^"]|"")*"|[A-Za-z_][A-Za-z_0-9$]*) ALTER COLUMN (?:"(?:[^"]|"")*"|[A-Za-z_][A-Za-z_0-9$]*) SET \([ \t]*pg_attver[ \t]*=[ \t]*[0-9]+[ \t]*\);[ \t]*$/gim,
        "",
      )
      .replace(
        /^ALTER (?:TABLE|SEQUENCE|FUNCTION|TYPE|VIEW|MATERIALIZED VIEW|SCHEMA)\b.*? OWNER TO [^;]+;\s*$/gim,
        "",
      )
      .replace(/^\\(?:un)?restrict\b.*$/gim, "")
      .replace(/\n-- PostgreSQL database dump complete[\s\S]*$/i, "")
      .replace(/[\t ]+$/gm, "")
      .replace(/\n{2,}/g, "\n")
      .trim()
  );
}

export function parsePublicDefinitions(sql) {
  const headers = [...sql.matchAll(headerPattern)];
  const definitions = new Map();

  for (let index = 0; index < headers.length; index += 1) {
    const header = headers[index];
    const [, name, type, schema] = header;
    if (schema !== "public" || separatelyVerifiedTypes.has(type)) continue;

    const start = header.index;
    const next = headers[index + 1];
    const end = next?.index ?? sql.length;
    const key = `${type}\0${name}`;
    if (definitions.has(key)) throw new Error(`Duplicate public catalog section: ${type} ${name}`);
    definitions.set(key, normalizeDumpSection(sql.slice(start, end)));
  }

  return definitions;
}

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest("hex").toUpperCase();
}

function sortedDifference(left, right) {
  return [...left.keys()].filter((key) => !right.has(key)).sort();
}

export function comparePublicDumps(expectedSql, actualSql) {
  const expectedAll = parsePublicDefinitions(expectedSql);
  const actualAll = parsePublicDefinitions(actualSql);
  const managedMissing = [...separatelyVerifiedTargetSections].filter((key) => !actualAll.has(key));
  const managedUnexpected = [...actualAll.keys()].filter(
    (key) =>
      key.startsWith("FUNCTION\0rls_auto_enable") && !separatelyVerifiedTargetSections.has(key),
  );
  const expected = new Map(
    [...expectedAll].filter(([key]) => !separatelyVerifiedTargetSections.has(key)),
  );
  const actual = new Map(
    [...actualAll].filter(([key]) => !separatelyVerifiedTargetSections.has(key)),
  );
  const missing = sortedDifference(expected, actual);
  const unexpected = sortedDifference(actual, expected);
  const changed = [...expected.keys()]
    .filter((key) => actual.has(key) && expected.get(key) !== actual.get(key))
    .sort();

  return {
    expectedCount: expected.size,
    actualCount: actual.size,
    missing: missing.map((key) => ({
      key: key.replace("\0", " "),
      sha256: sha256(expected.get(key)),
    })),
    unexpected: unexpected.map((key) => ({
      key: key.replace("\0", " "),
      sha256: sha256(actual.get(key)),
    })),
    changed: changed.map((key) => ({
      key: key.replace("\0", " "),
      expectedSha256: sha256(expected.get(key)),
      actualSha256: sha256(actual.get(key)),
    })),
    expectedByType: countByType(expected),
    actualByType: countByType(actual),
    managedExpectedCount: separatelyVerifiedTargetSections.size,
    managedActualCount: [...separatelyVerifiedTargetSections].filter((key) => actualAll.has(key))
      .length,
    managedMissing: managedMissing.map((key) => key.replace("\0", " ")),
    managedUnexpected: managedUnexpected.map((key) => key.replace("\0", " ")),
    matches:
      missing.length === 0 &&
      unexpected.length === 0 &&
      changed.length === 0 &&
      managedMissing.length === 0 &&
      managedUnexpected.length === 0,
  };
}

function countByType(definitions) {
  const counts = {};
  for (const key of definitions.keys()) {
    const type = key.slice(0, key.indexOf("\0"));
    counts[type] = (counts[type] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.entries(counts).sort(([left], [right]) => left.localeCompare(right)),
  );
}

export function reconcileSourceToCandidate(sourceSql, candidateSql) {
  const source = parsePublicDefinitions(sourceSql);
  const candidate = parsePublicDefinitions(candidateSql);
  const sourceOnly = sortedDifference(source, candidate);
  const candidateOnly = sortedDifference(candidate, source);
  const changed = [...source.keys()]
    .filter((key) => candidate.has(key) && source.get(key) !== candidate.get(key))
    .sort();
  const allowedSourceOnly = [...EXCLUDED_SOURCE_SECTIONS].sort();
  const sourceHeaderCounts = { acl: 0, defaultAcl: 0, publicationTables: 0 };
  for (const match of sourceSql.matchAll(headerPattern)) {
    const [, , type, schema] = match;
    if (schema !== "public") continue;
    if (type === "ACL") sourceHeaderCounts.acl += 1;
    else if (type === "DEFAULT ACL") sourceHeaderCounts.defaultAcl += 1;
    else if (type === "PUBLICATION TABLE") sourceHeaderCounts.publicationTables += 1;
  }

  return {
    sourceCount: source.size,
    candidateCount: candidate.size,
    sourceOnly: sourceOnly.map((key) => key.replace("\0", " ")).sort(),
    candidateOnly: candidateOnly.map((key) => key.replace("\0", " ")).sort(),
    changed: changed.map((key) => key.replace("\0", " ")).sort(),
    allowedSourceOnly,
    separatelyVerifiedSourceSections: sourceHeaderCounts,
    matches:
      sourceOnly.length === allowedSourceOnly.length &&
      sourceOnly.every((key) => EXCLUDED_SOURCE_SECTIONS.has(key)) &&
      candidateOnly.length === 0 &&
      changed.length === 0,
  };
}

export function sourceInventoryMatches(pin) {
  return (
    pin.sourceCount === PINNED_SOURCE_INVENTORY.publicDefinitions &&
    pin.candidateCount === PINNED_SOURCE_INVENTORY.candidateDefinitions &&
    pin.separatelyVerifiedSourceSections.acl === PINNED_SOURCE_INVENTORY.acl &&
    pin.separatelyVerifiedSourceSections.defaultAcl === PINNED_SOURCE_INVENTORY.defaultAcl &&
    pin.separatelyVerifiedSourceSections.publicationTables ===
      PINNED_SOURCE_INVENTORY.publicationTables
  );
}

async function main(args) {
  const [sourcePath, candidatePath, actualPath] = args;
  if (!candidatePath || !actualPath) {
    throw new Error(
      "Usage: node scripts/p0-dump-catalog-compare.mjs <source-schema.sql> <v8-candidate.sql> <target-public-schema.sql>",
    );
  }

  const candidateSql = await readFile(candidatePath, "utf8");
  const actualSql = await readFile(actualPath, "utf8");
  if (sourcePath && sourcePath !== "-") {
    const sourceSql = await readFile(sourcePath, "utf8");
    const pin = reconcileSourceToCandidate(sourceSql, candidateSql);
    console.log(`Canonical source/V8 reconciliation: ${pin.matches ? "PASS" : "FAIL"}`);
    console.log(
      `Source public definitions=${pin.sourceCount}; V8 definitions=${pin.candidateCount}; intentional source-only sections=${pin.sourceOnly.length}`,
    );
    console.log(
      `Separately verified source sections: ACL=${pin.separatelyVerifiedSourceSections.acl}; default ACL=${pin.separatelyVerifiedSourceSections.defaultAcl}; publication members=${pin.separatelyVerifiedSourceSections.publicationTables}`,
    );
    const inventoryMatches = sourceInventoryMatches(pin);
    console.log(`Pinned source inventory: ${inventoryMatches ? "PASS" : "FAIL"}`);
    for (const section of [...pin.sourceOnly, ...pin.candidateOnly, ...pin.changed])
      console.log(`Source/V8 difference: ${section}`);
    if (!pin.matches || !inventoryMatches) process.exitCode = 1;
  }

  const comparison = comparePublicDumps(candidateSql, actualSql);
  console.log(`Recovery public catalog comparison: ${comparison.matches ? "PASS" : "FAIL"}`);
  console.log(
    `Expected definitions=${comparison.expectedCount}; target definitions=${comparison.actualCount}`,
  );
  console.log(`Expected object types=${JSON.stringify(comparison.expectedByType)}`);
  console.log(`Target object types=${JSON.stringify(comparison.actualByType)}`);
  console.log(
    `Separately verified managed target definitions: expected=${comparison.managedExpectedCount}; actual=${comparison.managedActualCount}`,
  );
  for (const item of comparison.managedMissing) console.log(`Missing separately verified ${item}`);
  for (const item of comparison.managedUnexpected)
    console.log(`Unexpected separately verified managed definition ${item}`);
  for (const item of comparison.missing)
    console.log(`Missing ${item.key} expected_sha256=${item.sha256}`);
  for (const item of comparison.unexpected)
    console.log(`Unexpected ${item.key} actual_sha256=${item.sha256}`);
  for (const item of comparison.changed)
    console.log(
      `Changed ${item.key} expected_sha256=${item.expectedSha256} actual_sha256=${item.actualSha256}`,
    );
  if (!comparison.matches) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : "Catalog comparison failed.");
    process.exitCode = 2;
  });
}
