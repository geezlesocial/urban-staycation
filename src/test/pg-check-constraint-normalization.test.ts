import { describe, expect, it } from "vitest";
import { normalizePostgresCheckDefinition } from "../../scripts/pg-check-constraint-normalization.mjs";

describe("PostgreSQL CHECK definition normalization", () => {
  it("treats PostgreSQL dump/restore grouping changes as equivalent", () => {
    const source = "CHECK ((((a AND b) AND c) AND d))";
    const restored = "CHECK (((a AND b AND c AND d)))";

    expect(normalizePostgresCheckDefinition(source)).toBe(
      normalizePostgresCheckDefinition(restored),
    );
  });

  it("preserves boolean precedence and operator differences", () => {
    expect(normalizePostgresCheckDefinition("CHECK ((a AND (b OR c)))")).not.toBe(
      normalizePostgresCheckDefinition("CHECK (((a AND b) OR c))"),
    );
    expect(normalizePostgresCheckDefinition("CHECK (a AND b)")).not.toBe(
      normalizePostgresCheckDefinition("CHECK (a OR b)"),
    );
  });

  it("does not split boolean keywords inside string literals", () => {
    expect(normalizePostgresCheckDefinition("CHECK ((a = 'A AND B') AND c)")).toBe(
      normalizePostgresCheckDefinition("CHECK (a = 'A AND B' AND c)"),
    );
    expect(normalizePostgresCheckDefinition("CHECK (value = 'A  AND B')")).not.toBe(
      normalizePostgresCheckDefinition("CHECK (value = 'A AND B')"),
    );
  });

  it("preserves BETWEEN's delimiter while flattening an outer conjunction", () => {
    expect(normalizePostgresCheckDefinition("CHECK ((age BETWEEN 1 AND 2) AND active)")).toBe(
      normalizePostgresCheckDefinition("CHECK (age BETWEEN 1 AND 2 AND active)"),
    );
  });

  it("does not split boolean keywords inside CASE expressions", () => {
    expect(
      normalizePostgresCheckDefinition(
        "CHECK ((CASE WHEN a AND b THEN true ELSE false END) AND c)",
      ),
    ).toBe(
      normalizePostgresCheckDefinition("CHECK (CASE WHEN a AND b THEN true ELSE false END AND c)"),
    );
  });

  it("rejects malformed definitions rather than normalizing uncertain input", () => {
    expect(() => normalizePostgresCheckDefinition("UNIQUE (a)")).toThrow(
      "invalid_postgres_check_definition",
    );
    expect(() => normalizePostgresCheckDefinition("CHECK (a AND )")).toThrow(
      "invalid_postgres_check_definition",
    );
  });
});
