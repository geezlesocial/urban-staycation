import { describe, expect, it } from "vitest";
import {
  calculateTax,
  roundRatioHalfUp,
  TaxCalculationError,
  type TaxRule,
} from "@/lib/tax-engine";

const component = {
  key: "stay",
  amountMinor: 10_000,
  unitCount: 2,
  nightCount: 3,
  guestCount: 4,
  adultCount: 2,
};

function percent(overrides: Partial<TaxRule> = {}): TaxRule {
  return {
    id: "vat",
    version: 1,
    name: "Test tax",
    jurisdiction: "test jurisdiction",
    kind: "percentage",
    basis: "percentage",
    rateBps: 1_200,
    treatment: "exclusive",
    compound: false,
    priority: 1,
    effectiveFrom: "2026-01-01",
    effectiveUntil: null,
    componentKeys: ["stay"],
    classification: "standard",
    ...overrides,
  };
}

const calculate = (
  rules: TaxRule[],
  options: { amountMinor?: number; exemptRuleIds?: string[]; date?: string } = {},
) =>
  calculateTax({
    currency: "PHP",
    evaluatedOn: options.date ?? "2026-12-23",
    components: [{ ...component, amountMinor: options.amountMinor ?? component.amountMinor }],
    rules,
    ...(options.exemptRuleIds ? { exemptRuleIds: options.exemptRuleIds } : {}),
  });

describe("deterministic tax engine", () => {
  it("rounds positive minor-unit ratios half up using integers", () => {
    expect(roundRatioHalfUp(1n, 2n)).toBe(1n);
    expect(roundRatioHalfUp(1n, 3n)).toBe(0n);
    expect(roundRatioHalfUp(5n, 2n)).toBe(3n);
  });

  it("calculates an exclusive percentage from the configured taxable base", () => {
    const snapshot = calculate([percent()]);
    expect(snapshot.totalMinor).toBe(1_200);
    expect(snapshot.lines[0]).toMatchObject({
      taxableMinor: 10_000,
      taxMinor: 1_200,
      rateBps: 1_200,
    });
  });

  it("extracts a single inclusive percentage tax from a gross amount", () => {
    const snapshot = calculate([percent({ treatment: "inclusive" })], { amountMinor: 11_200 });
    expect(snapshot.totalMinor).toBe(1_200);
    expect(snapshot.lines[0]).toMatchObject({
      taxableMinor: 10_000,
      taxMinor: 1_200,
      treatment: "inclusive",
    });
  });

  it("aggregates one inclusive rule across multiple independently scoped components", () => {
    const rule = percent({ treatment: "inclusive", componentKeys: ["room", "cleaning"] });
    const snapshot = calculateTax({
      currency: "PHP",
      evaluatedOn: "2026-12-23",
      components: [
        { ...component, key: "room", amountMinor: 11_200 },
        { ...component, key: "cleaning", amountMinor: 5_600 },
      ],
      rules: [rule],
    });
    expect(snapshot.totalMinor).toBe(1_800);
    expect(snapshot.lines[0]).toMatchObject({ taxableMinor: 15_000, taxMinor: 1_800 });
  });

  it("rounds subunit tax consistently and preserves the rule version in the snapshot", () => {
    const snapshot = calculate([percent({ rateBps: 5_000, version: 4 })], { amountMinor: 1 });
    expect(snapshot.totalMinor).toBe(1);
    expect(snapshot.lines[0]).toMatchObject({ ruleVersion: 4, taxableMinor: 1, taxMinor: 1 });
  });

  it("applies noncompound rules to the original base and compound rules after earlier tax", () => {
    const first = percent({ id: "first", rateBps: 1_000, priority: 1 });
    const second = percent({ id: "second", rateBps: 1_000, priority: 2 });
    expect(calculate([first, second]).totalMinor).toBe(2_000);
    expect(calculate([first, { ...second, compound: true }]).totalMinor).toBe(2_100);
  });

  it("orders compound rules by priority with identifier as a stable tie breaker", () => {
    const low = percent({ id: "a", rateBps: 3_333, priority: 5, compound: true });
    const high = percent({ id: "z", rateBps: 5_000, priority: 1, compound: true });
    const forward = calculate([low, high]);
    const reversed = calculate([high, low]);
    expect(forward).toEqual(reversed);
    expect(forward.lines.map((line) => line.ruleId)).toEqual(["z", "a"]);
  });

  it.each([
    ["reservation", 1],
    ["unit", 2],
    ["night", 3],
    ["guest", 4],
    ["adult", 2],
    ["guest_night", 12],
    ["unit_night", 6],
  ] as const)("calculates fixed taxes per %s", (basis, count) => {
    const snapshot = calculate([
      percent({
        id: basis,
        kind: "fixed",
        basis,
        rateBps: 0,
        amountMinor: 25,
        compound: false,
      }),
    ]);
    expect(snapshot.totalMinor).toBe(25 * count);
  });

  it("applies property component scope and aggregates a tax across matching components", () => {
    const snapshot = calculateTax({
      currency: "PHP",
      evaluatedOn: "2026-12-23",
      components: [
        { ...component, key: "room", amountMinor: 2_000 },
        { ...component, key: "cleaning", amountMinor: 1_000 },
      ],
      rules: [percent({ componentKeys: ["room"] })],
    });
    expect(snapshot.totalMinor).toBe(240);
    expect(snapshot.lines[0]?.taxableMinor).toBe(2_000);
  });

  it("distinguishes exempt, zero-rated and out-of-scope treatment without applying minimums", () => {
    const rules = [
      percent({ id: "configured", minimumMinor: 50 }),
      percent({ id: "exempt", classification: "exempt", minimumMinor: 50 }),
      percent({ id: "zero", classification: "zero_rated", minimumMinor: 50 }),
      percent({ id: "outside", classification: "out_of_scope", minimumMinor: 50 }),
    ];
    const snapshot = calculate(rules, { exemptRuleIds: ["configured"] });
    expect(snapshot.totalMinor).toBe(0);
    expect(snapshot.lines.every((line) => line.taxMinor === 0)).toBe(true);
    expect(snapshot.lines.map((line) => line.exempt)).toEqual([true, true, false, false]);
    expect(snapshot.lines.map((line) => line.taxableMinor)).toEqual([0, 0, 0, 10_000]);
  });

  it("honors inclusive exemptions without changing the stored gross amount", () => {
    const snapshot = calculate([percent({ treatment: "inclusive" })], {
      amountMinor: 11_200,
      exemptRuleIds: ["vat"],
    });
    expect(snapshot.totalMinor).toBe(0);
    expect(snapshot.lines[0]).toMatchObject({ taxableMinor: 0, taxMinor: 0, exempt: true });
  });

  it("respects inclusive dates including the final effective day", () => {
    const rule = percent({ effectiveFrom: "2026-12-23", effectiveUntil: "2026-12-23" });
    expect(calculate([rule], { date: "2026-12-22" }).totalMinor).toBe(0);
    expect(calculate([rule], { date: "2026-12-23" }).totalMinor).toBe(1_200);
    expect(calculate([rule], { date: "2026-12-24" }).totalMinor).toBe(0);
  });

  it("applies minimum and maximum tax bounds after deterministic calculation", () => {
    expect(calculate([percent({ minimumMinor: 1_500 })]).totalMinor).toBe(1_500);
    expect(calculate([percent({ maximumMinor: 750 })]).totalMinor).toBe(750);
  });

  it("rejects an inclusive minimum larger than its gross component", () => {
    expect(() =>
      calculate([percent({ treatment: "inclusive", minimumMinor: 500 })], { amountMinor: 100 }),
    ).toThrow(/exceeds the gross component/);
  });

  it("returns no fabricated tax when no rule is active", () => {
    const snapshot = calculate([]);
    expect(snapshot).toMatchObject({ schemaVersion: 1, currency: "PHP", totalMinor: 0, lines: [] });
  });

  it("rejects ambiguous inclusive combinations and fixed inclusive rules", () => {
    expect(() =>
      calculate([percent({ treatment: "inclusive" }), percent({ id: "other" })]),
    ).toThrow(TaxCalculationError);
    expect(() =>
      calculate([
        percent({ kind: "fixed", basis: "unit", amountMinor: 10, treatment: "inclusive" }),
      ]),
    ).toThrow(/Inclusive fixed/);
  });

  it("rejects invalid dates, rates, bounds, currencies and duplicate identifiers", () => {
    expect(() => calculate([percent({ effectiveFrom: "2026-02-30" })])).toThrow(
      TaxCalculationError,
    );
    expect(() => calculate([percent({ rateBps: 100_001 })])).toThrow(/invalid percentage/);
    expect(() => calculate([percent({ minimumMinor: 50, maximumMinor: 10 })])).toThrow(/reversed/);
    expect(() =>
      calculateTax({
        currency: "US",
        evaluatedOn: "2026-12-23",
        components: [component],
        rules: [],
      }),
    ).toThrow(TaxCalculationError);
    expect(() => calculate([percent(), percent()])).toThrow(/identifiers must be unique/);
  });

  it("rejects amounts whose tax total exceeds the supported booking integer range", () => {
    expect(() =>
      calculate([percent({ rateBps: 100_000 })], { amountMinor: 2_147_483_647 }),
    ).toThrow(/exceeds supported/);
  });
});
