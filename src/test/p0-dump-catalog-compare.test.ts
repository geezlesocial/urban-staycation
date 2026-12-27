import { describe, expect, it } from "vitest";
import {
  comparePublicDumps,
  reconcileSourceToCandidate,
  sourceInventoryMatches,
} from "../../scripts/p0-dump-catalog-compare.mjs";

const header = (name: string, type: string, schema = "public", owner = "-") =>
  `-- Name: ${name}; Type: ${type}; Schema: ${schema}; Owner: ${owner}\n--\n`;

describe("P0 source-pinned public catalog comparison", () => {
  it("compares complete object sections independent of owner and dump boilerplate", () => {
    const expected =
      header("properties", "TABLE", "public", "-") +
      "CREATE TABLE public.properties (id uuid NOT NULL);\n" +
      header("rls_auto_enable()", "FUNCTION", "public", "supabase_admin") +
      "CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger;\n";
    const actual =
      header("properties", "TABLE", "public", "postgres") +
      "SET default_table_access_method = heap;\nCREATE TABLE public.properties (id uuid NOT NULL);\nALTER TABLE public.properties OWNER TO postgres;\n" +
      header("rls_auto_enable()", "FUNCTION", "public", "postgres") +
      "CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger;\nALTER FUNCTION public.rls_auto_enable() OWNER TO postgres;\n";

    expect(comparePublicDumps(expected, actual)).toMatchObject({
      expectedCount: 1,
      actualCount: 1,
      managedExpectedCount: 1,
      managedActualCount: 1,
      matches: true,
    });
  });

  it("ignores only PostgreSQL-generated pg_attver markers and still detects schema changes", () => {
    const expected =
      header("properties", "TABLE") +
      "CREATE TABLE public.properties (id uuid NOT NULL);\n" +
      "ALTER TABLE ONLY public.properties ALTER COLUMN id SET (pg_attver=202904776);\n" +
      header("rls_auto_enable()", "FUNCTION") +
      "CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger;\n";
    const sameSchemaDifferentMarker =
      header("properties", "TABLE") +
      "CREATE TABLE public.properties (id uuid NOT NULL);\n" +
      "ALTER TABLE ONLY public.properties ALTER COLUMN id SET (pg_attver=940880864);\n" +
      header("rls_auto_enable()", "FUNCTION") +
      "CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger;\n";
    const changedColumnType = sameSchemaDifferentMarker.replace(
      "id uuid NOT NULL",
      "id text NOT NULL",
    );
    const changedColumnOption = sameSchemaDifferentMarker.replace(
      "pg_attver=940880864",
      "n_distinct=0",
    );

    expect(comparePublicDumps(expected, sameSchemaDifferentMarker).matches).toBe(true);
    expect(comparePublicDumps(expected, changedColumnType).changed).toEqual([
      expect.objectContaining({ key: "TABLE properties" }),
    ]);
    expect(comparePublicDumps(expected, changedColumnOption).changed).toEqual([
      expect.objectContaining({ key: "TABLE properties" }),
    ]);
  });

  it("reports changed, missing and unexpected definitions without printing SQL bodies", () => {
    const expected =
      header("properties", "TABLE") +
      "CREATE TABLE public.properties (id uuid NOT NULL);\n" +
      header("bookings", "TABLE") +
      "CREATE TABLE public.bookings (id uuid NOT NULL);\n" +
      header("rls_auto_enable()", "FUNCTION") +
      "CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger;\n";
    const actual =
      header("properties", "TABLE") +
      "CREATE TABLE public.properties (id text NOT NULL);\n" +
      header("unexpected", "VIEW") +
      "CREATE VIEW public.unexpected AS SELECT 1;\n" +
      header("rls_auto_enable()", "FUNCTION") +
      "CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger;\n";

    const result = comparePublicDumps(expected, actual);
    expect(result.matches).toBe(false);
    expect(result.missing.map(({ key }) => key)).toEqual(["TABLE bookings"]);
    expect(result.unexpected.map(({ key }) => key)).toEqual(["VIEW unexpected"]);
    expect(result.changed.map(({ key }) => key)).toEqual(["TABLE properties"]);
    expect(JSON.stringify(result)).not.toContain("CREATE TABLE");
  });

  it("pins only the three documented source-only definitions", () => {
    const source = [
      header("properties", "TABLE"),
      "CREATE TABLE public.properties (id uuid NOT NULL);\n",
      header("bootstrap_first_owner(uuid, text)", "FUNCTION"),
      "CREATE FUNCTION public.bootstrap_first_owner(uuid, text) RETURNS void;\n",
      header("handle_new_user()", "FUNCTION"),
      "CREATE FUNCTION public.handle_new_user() RETURNS trigger;\n",
      header("rls_auto_enable()", "FUNCTION"),
      "CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger;\n",
      header("DEFAULT PRIVILEGES FOR TABLES", "DEFAULT ACL"),
      "ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO anon;\n",
      header("supabase_realtime messages", "PUBLICATION TABLE"),
      "ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;\n",
    ].join("");
    const candidate =
      header("properties", "TABLE") + "CREATE TABLE public.properties (id uuid NOT NULL);\n";

    expect(reconcileSourceToCandidate(source, candidate)).toMatchObject({
      sourceCount: 4,
      candidateCount: 1,
      separatelyVerifiedSourceSections: { acl: 0, defaultAcl: 1, publicationTables: 1 },
      matches: true,
    });
    expect(
      sourceInventoryMatches({
        sourceCount: 239,
        candidateCount: 236,
        separatelyVerifiedSourceSections: { acl: 233, defaultAcl: 6, publicationTables: 1 },
      }),
    ).toBe(true);
    expect(
      sourceInventoryMatches({
        sourceCount: 239,
        candidateCount: 236,
        separatelyVerifiedSourceSections: { acl: 233, defaultAcl: 3, publicationTables: 1 },
      }),
    ).toBe(false);
  });

  it("requires the separately verified managed event-trigger function and rejects extra overloads", () => {
    const expected = header("properties", "TABLE") + "CREATE TABLE public.properties (id uuid);\n";
    const good =
      expected +
      header("rls_auto_enable()", "FUNCTION") +
      "CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger;\n";
    const missing = comparePublicDumps(expected, expected);
    const overloaded =
      good +
      header("rls_auto_enable(integer)", "FUNCTION") +
      "CREATE FUNCTION public.rls_auto_enable(integer) RETURNS event_trigger;\n";

    expect(missing.matches).toBe(false);
    expect(missing.managedMissing).toEqual(["FUNCTION rls_auto_enable()"]);
    expect(comparePublicDumps(expected, overloaded).managedUnexpected).toEqual([
      "FUNCTION rls_auto_enable(integer)",
    ]);
  });

  it("rejects an undocumented source exclusion or a changed V8 definition", () => {
    const source =
      header("properties", "TABLE") +
      "CREATE TABLE public.properties (id uuid NOT NULL);\n" +
      header("extra_table", "TABLE") +
      "CREATE TABLE public.extra_table (id uuid NOT NULL);\n";
    const candidate =
      header("properties", "TABLE") + "CREATE TABLE public.properties (id text NOT NULL);\n";
    const result = reconcileSourceToCandidate(source, candidate);

    expect(result.matches).toBe(false);
    expect(result.sourceOnly).toEqual(["TABLE extra_table"]);
    expect(result.changed).toEqual(["TABLE properties"]);
  });
});
