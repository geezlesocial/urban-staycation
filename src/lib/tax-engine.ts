/** Deterministic quote-time tax calculations. Inputs and results use integer currency minor units. */
export type TaxBasis =
  | "percentage"
  | "reservation"
  | "unit"
  | "night"
  | "guest"
  | "adult"
  | "guest_night"
  | "unit_night";

export type TaxComponent = {
  key: string;
  amountMinor: number;
  unitCount: number;
  nightCount: number;
  guestCount: number;
  adultCount: number;
};

export type TaxRule = {
  id: string;
  version: number;
  name: string;
  jurisdiction: string;
  kind: "percentage" | "fixed";
  basis: TaxBasis;
  rateBps?: number;
  amountMinor?: number;
  treatment: "exclusive" | "inclusive";
  compound: boolean;
  priority: number;
  effectiveFrom: string;
  effectiveUntil: string | null;
  componentKeys: string[];
  classification: "standard" | "zero_rated" | "exempt" | "out_of_scope" | "unverified";
  minimumMinor?: number | null;
  maximumMinor?: number | null;
};

export type TaxSnapshotLine = {
  ruleId: string;
  ruleVersion: number;
  name: string;
  jurisdiction: string;
  kind: TaxRule["kind"];
  basis: TaxBasis;
  rateBps: number | null;
  amountMinor: number | null;
  treatment: TaxRule["treatment"];
  compound: boolean;
  classification: TaxRule["classification"];
  taxableMinor: number;
  taxMinor: number;
  exempt: boolean;
};

export type TaxSnapshot = {
  schemaVersion: 1;
  evaluatedOn: string;
  currency: string;
  totalMinor: number;
  lines: TaxSnapshotLine[];
};

export class TaxCalculationError extends Error {
  constructor(
    public code: "INVALID_TAX_RULE" | "INVALID_TAX_INPUT" | "UNSUPPORTED_TAX_COMBINATION",
    message: string,
  ) {
    super(message);
    this.name = "TaxCalculationError";
  }
}

const MAX_MINOR = 2_147_483_647;
const validDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

function integer(value: number, label: string, maximum = MAX_MINOR): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum)
    throw new TaxCalculationError(
      "INVALID_TAX_INPUT",
      `${label} must be a nonnegative integer in range.`,
    );
}

/** Positive amounts are rounded half up without binary floating-point arithmetic. */
export function roundRatioHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n)
    throw new TaxCalculationError(
      "INVALID_TAX_INPUT",
      "Tax ratios must be nonnegative with a positive denominator.",
    );
  return (numerator * 2n + denominator) / (denominator * 2n);
}

function ruleAmount(rule: TaxRule, component: TaxComponent): number {
  if (rule.kind === "percentage") {
    if (
      rule.basis !== "percentage" ||
      !Number.isInteger(rule.rateBps) ||
      rule.rateBps! < 0 ||
      rule.rateBps! > 100_000
    )
      throw new TaxCalculationError(
        "INVALID_TAX_RULE",
        `Tax rule ${rule.id} has an invalid percentage.`,
      );
    return Number(roundRatioHalfUp(BigInt(component.amountMinor) * BigInt(rule.rateBps!), 10_000n));
  }
  if (
    rule.basis === "percentage" ||
    !Number.isSafeInteger(rule.amountMinor) ||
    rule.amountMinor! < 0
  )
    throw new TaxCalculationError(
      "INVALID_TAX_RULE",
      `Tax rule ${rule.id} has an invalid fixed amount.`,
    );
  const count = {
    reservation: 1,
    unit: component.unitCount,
    night: component.nightCount,
    guest: component.guestCount,
    adult: component.adultCount,
    guest_night: component.guestCount * component.nightCount,
    unit_night: component.unitCount * component.nightCount,
  }[rule.basis];
  const result = BigInt(rule.amountMinor!) * BigInt(count);
  if (result > BigInt(MAX_MINOR))
    throw new TaxCalculationError(
      "INVALID_TAX_INPUT",
      "Fixed tax exceeds supported booking amounts.",
    );
  return Number(result);
}

function validateRule(rule: TaxRule): void {
  if (
    !rule.id ||
    !Number.isSafeInteger(rule.version) ||
    rule.version < 1 ||
    !rule.name ||
    rule.name.trim().length === 0 ||
    !rule.jurisdiction ||
    rule.jurisdiction.trim().length === 0 ||
    !Number.isSafeInteger(rule.priority) ||
    !validDate(rule.effectiveFrom) ||
    (rule.effectiveUntil !== null &&
      (!validDate(rule.effectiveUntil) || rule.effectiveUntil < rule.effectiveFrom)) ||
    new Set(rule.componentKeys).size !== rule.componentKeys.length ||
    rule.componentKeys.length === 0 ||
    rule.componentKeys.some((key) => key.trim().length === 0)
  )
    throw new TaxCalculationError(
      "INVALID_TAX_RULE",
      `Tax rule ${rule.id || "(unnamed)"} is invalid.`,
    );
  if (
    rule.kind === "percentage" &&
    (rule.basis !== "percentage" ||
      !Number.isSafeInteger(rule.rateBps) ||
      rule.rateBps! < 0 ||
      rule.rateBps! > 100_000)
  )
    throw new TaxCalculationError(
      "INVALID_TAX_RULE",
      `Tax rule ${rule.id} has an invalid percentage.`,
    );
  if (
    rule.kind === "fixed" &&
    (rule.basis === "percentage" ||
      !Number.isSafeInteger(rule.amountMinor) ||
      rule.amountMinor! < 0 ||
      rule.amountMinor! > MAX_MINOR)
  )
    throw new TaxCalculationError(
      "INVALID_TAX_RULE",
      `Tax rule ${rule.id} has an invalid fixed amount.`,
    );
  if (rule.treatment === "inclusive" && (rule.kind !== "percentage" || rule.compound))
    throw new TaxCalculationError(
      "UNSUPPORTED_TAX_COMBINATION",
      "Inclusive fixed and compound tax rules need an explicit jurisdiction policy.",
    );
  for (const bound of [rule.minimumMinor, rule.maximumMinor])
    if (bound !== undefined && bound !== null && (!Number.isSafeInteger(bound) || bound < 0))
      throw new TaxCalculationError(
        "INVALID_TAX_RULE",
        `Tax rule ${rule.id} has an invalid tax bound.`,
      );
  if (
    rule.minimumMinor != null &&
    rule.maximumMinor != null &&
    rule.minimumMinor > rule.maximumMinor
  )
    throw new TaxCalculationError(
      "INVALID_TAX_RULE",
      `Tax rule ${rule.id} has reversed tax bounds.`,
    );
}

function clamp(value: number, rule: TaxRule): number {
  return Math.max(
    rule.minimumMinor ?? 0,
    Math.min(rule.maximumMinor ?? Number.MAX_SAFE_INTEGER, value),
  );
}

/**
 * Calculates an immutable quote-time snapshot. Inclusive treatment currently
 * permits one noncompound percentage rule per component; combinations whose
 * jurisdiction-specific ordering is ambiguous fail closed.
 */
export function calculateTax(input: {
  currency: string;
  evaluatedOn: string;
  components: TaxComponent[];
  rules: TaxRule[];
  exemptRuleIds?: string[];
}): TaxSnapshot {
  if (
    !/^[A-Z]{3}$/.test(input.currency) ||
    !validDate(input.evaluatedOn) ||
    input.components.length === 0
  )
    throw new TaxCalculationError(
      "INVALID_TAX_INPUT",
      "A currency, evaluation date, and tax component are required.",
    );
  if (
    new Set(input.components.map((component) => component.key)).size !== input.components.length ||
    new Set(input.rules.map((rule) => rule.id)).size !== input.rules.length
  )
    throw new TaxCalculationError(
      "INVALID_TAX_INPUT",
      "Tax component and rule identifiers must be unique.",
    );
  for (const component of input.components) {
    if (!component.key)
      throw new TaxCalculationError("INVALID_TAX_INPUT", "Tax component keys cannot be empty.");
    integer(component.amountMinor, "Tax component amount");
    for (const [label, value] of Object.entries({
      units: component.unitCount,
      nights: component.nightCount,
      guests: component.guestCount,
      adults: component.adultCount,
    }))
      integer(value, label, 100_000);
  }
  input.rules.forEach(validateRule);
  const exemptions = new Set(input.exemptRuleIds ?? []);
  const active = input.rules
    .filter(
      (rule) =>
        rule.effectiveFrom <= input.evaluatedOn &&
        (rule.effectiveUntil === null || input.evaluatedOn <= rule.effectiveUntil),
    )
    .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  const ruleTotals = new Map<string, { taxable: number; tax: number }>();

  for (const component of input.components) {
    const matching = active.filter((rule) => rule.componentKeys.includes(component.key));
    const included = matching.filter((rule) => rule.treatment === "inclusive");
    if (included.length && matching.length !== 1)
      throw new TaxCalculationError(
        "UNSUPPORTED_TAX_COMBINATION",
        "Inclusive tax cannot be combined with another active rule on the same component without a managed jurisdiction policy.",
      );
    if (included.length) {
      const rule = included[0]!;
      const exempt = exemptions.has(rule.id) || rule.classification === "exempt";
      const noTaxDue =
        exempt || rule.classification === "out_of_scope" || rule.classification === "zero_rated";
      const grossTax = noTaxDue
        ? 0
        : Number(
            roundRatioHalfUp(
              BigInt(component.amountMinor) * BigInt(rule.rateBps!),
              BigInt(10_000 + rule.rateBps!),
            ),
          );
      const tax = noTaxDue ? 0 : clamp(Math.min(component.amountMinor, grossTax), rule);
      if (tax > component.amountMinor)
        throw new TaxCalculationError(
          "INVALID_TAX_RULE",
          `Inclusive minimum for tax rule ${rule.id} exceeds the gross component amount.`,
        );
      const prior = ruleTotals.get(rule.id) ?? { taxable: 0, tax: 0 };
      ruleTotals.set(rule.id, {
        taxable:
          prior.taxable +
          (rule.classification === "zero_rated" && !exempt
            ? component.amountMinor
            : noTaxDue
              ? 0
              : component.amountMinor - tax),
        tax: prior.tax + tax,
      });
      continue;
    }

    const taxesOnComponent = new Map<string, number>();
    for (const rule of matching) {
      const exempt = exemptions.has(rule.id) || rule.classification === "exempt";
      const noTaxDue =
        exempt || rule.classification === "out_of_scope" || rule.classification === "zero_rated";
      let base = component.amountMinor;
      if (rule.compound) for (const previous of taxesOnComponent.values()) base += previous;
      if (!Number.isSafeInteger(base) || base > MAX_MINOR)
        throw new TaxCalculationError(
          "INVALID_TAX_INPUT",
          "Compound taxable base exceeds supported booking amounts.",
        );
      const raw = noTaxDue
        ? 0
        : rule.kind === "percentage"
          ? Number(roundRatioHalfUp(BigInt(base) * BigInt(rule.rateBps!), 10_000n))
          : ruleAmount(rule, component);
      const tax = noTaxDue ? 0 : clamp(raw, rule);
      taxesOnComponent.set(rule.id, tax);
      const prior = ruleTotals.get(rule.id) ?? { taxable: 0, tax: 0 };
      ruleTotals.set(rule.id, {
        taxable: prior.taxable + (noTaxDue && rule.classification !== "zero_rated" ? 0 : base),
        tax: prior.tax + tax,
      });
    }
  }

  const lines: TaxSnapshotLine[] = active
    .filter((rule) =>
      rule.componentKeys.some((key) => input.components.some((component) => component.key === key)),
    )
    .map((rule) => {
      const totals = ruleTotals.get(rule.id) ?? { taxable: 0, tax: 0 };
      const exempt = exemptions.has(rule.id) || rule.classification === "exempt";
      return {
        ruleId: rule.id,
        ruleVersion: rule.version,
        name: rule.name,
        jurisdiction: rule.jurisdiction,
        kind: rule.kind,
        basis: rule.basis,
        rateBps: rule.kind === "percentage" ? rule.rateBps! : null,
        amountMinor: rule.kind === "fixed" ? rule.amountMinor! : null,
        treatment: rule.treatment,
        compound: rule.compound,
        classification: rule.classification,
        taxableMinor: totals.taxable,
        taxMinor: totals.tax,
        exempt,
      };
    });
  const totalMinor = lines.reduce((sum, line) => sum + line.taxMinor, 0);
  if (
    !Number.isSafeInteger(totalMinor) ||
    totalMinor > MAX_MINOR ||
    lines.some((line) => line.taxMinor > MAX_MINOR || line.taxableMinor > MAX_MINOR)
  )
    throw new TaxCalculationError(
      "INVALID_TAX_INPUT",
      "Calculated tax exceeds supported booking amounts.",
    );
  return {
    schemaVersion: 1,
    evaluatedOn: input.evaluatedOn,
    currency: input.currency,
    totalMinor,
    lines,
  };
}
