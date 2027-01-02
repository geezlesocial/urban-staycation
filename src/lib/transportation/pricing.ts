import type { CurrencyCode, Money } from "./types";

export type TransportationRates = Readonly<{
  currency: CurrencyCode;
  baseFareMinor: number;
  fixedServiceFeeMinor: number;
  airportTransferFeeMinor: number;
  perKilometerMinor: number;
  perMinuteMinor: number;
  perHourMinor: number;
  perDayMinor: number;
  perAdditionalStopMinor: number;
  perWaitingMinuteMinor: number;
  perExtraLuggageMinor: number;
  seasonalFactorBps: number;
  categoryFactorBps: number;
  discountBps: number;
  taxBps: number;
  platformCommissionBps: number;
  rounding: "half_up" | "ceil";
}>;

export type QuoteInput = Readonly<{
  routeDistanceMeters: number;
  billableDurationMinutes: number;
  durationPricing: "per_minute" | "per_hour" | "per_day";
  airportTransfer: boolean;
  additionalStops: number;
  waitingMinutes: number;
  extraLuggageItems: number;
  estimate: boolean;
}>;

export type PriceLine = Readonly<{ code: string; amount: Money }>;

export type TransportationQuote = Readonly<{
  currency: CurrencyCode;
  pricingKind: "estimate" | "fixed";
  lines: readonly PriceLine[];
  subtotal: Money;
  seasonalAdjustment: Money;
  discount: Money;
  tax: Money;
  total: Money;
  platformCommissionEstimate: Money;
}>;

export type PricingError =
  "invalid_currency" | "invalid_rate" | "invalid_quantity" | "unsafe_total";

export type PricingResult =
  | Readonly<{ ok: true; quote: TransportationQuote }>
  | Readonly<{ ok: false; reason: PricingError }>;

function validMinor(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function roundedRatio(
  numerator: bigint,
  denominator: bigint,
  rounding: "half_up" | "ceil",
): bigint {
  if (numerator < 0n || denominator <= 0n)
    throw new RangeError("Pricing ratio must be nonnegative.");
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  if (rounding === "ceil") return quotient + (remainder === 0n ? 0n : 1n);
  return quotient + (remainder * 2n >= denominator ? 1n : 0n);
}

function bps(amount: bigint, rate: number, rounding: "half_up" | "ceil"): bigint {
  const numerator = amount * BigInt(Math.abs(rate));
  const ratio = roundedRatio(numerator, 10_000n, rounding);
  return rate < 0 ? -ratio : ratio;
}

function toSafe(value: bigint): number | undefined {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) return undefined;
  return Number(value);
}

function toSafeSigned(value: bigint): number | undefined {
  if (value < BigInt(Number.MIN_SAFE_INTEGER) || value > BigInt(Number.MAX_SAFE_INTEGER))
    return undefined;
  return Number(value);
}

function isFiveSafeAmounts(
  values: readonly (number | undefined)[],
): values is readonly [number, number, number, number, number] {
  return values.length === 5 && values.every((value) => value !== undefined);
}

/** Deterministic estimate/fixed-quote arithmetic. No currency conversion or tax-law claim is made. */
export function calculateTransportationQuote(
  rates: TransportationRates,
  input: QuoteInput,
): PricingResult {
  if (!/^[A-Z]{3}$/.test(rates.currency)) return { ok: false, reason: "invalid_currency" };
  if (rates.rounding !== "half_up" && rates.rounding !== "ceil")
    return { ok: false, reason: "invalid_rate" };
  const rateAmounts = [
    rates.baseFareMinor,
    rates.fixedServiceFeeMinor,
    rates.airportTransferFeeMinor,
    rates.perKilometerMinor,
    rates.perMinuteMinor,
    rates.perHourMinor,
    rates.perDayMinor,
    rates.perAdditionalStopMinor,
    rates.perWaitingMinuteMinor,
    rates.perExtraLuggageMinor,
  ];
  if (
    rateAmounts.some((amount) => !validMinor(amount)) ||
    !Number.isSafeInteger(rates.seasonalFactorBps) ||
    rates.seasonalFactorBps <= 0 ||
    !Number.isSafeInteger(rates.categoryFactorBps) ||
    rates.categoryFactorBps <= 0 ||
    !Number.isSafeInteger(rates.discountBps) ||
    rates.discountBps < 0 ||
    rates.discountBps > 10_000 ||
    !Number.isSafeInteger(rates.taxBps) ||
    rates.taxBps < 0 ||
    rates.taxBps > 100_000 ||
    !Number.isSafeInteger(rates.platformCommissionBps) ||
    rates.platformCommissionBps < 0 ||
    rates.platformCommissionBps > 10_000
  ) {
    return { ok: false, reason: "invalid_rate" };
  }
  const quantities = [
    input.routeDistanceMeters,
    input.billableDurationMinutes,
    input.additionalStops,
    input.waitingMinutes,
    input.extraLuggageItems,
  ];
  if (
    quantities.some((quantity) => !Number.isSafeInteger(quantity) || quantity < 0) ||
    typeof input.airportTransfer !== "boolean"
  ) {
    return { ok: false, reason: "invalid_quantity" };
  }

  const rounding = rates.rounding;
  const base = BigInt(rates.baseFareMinor);
  const fixedService = BigInt(rates.fixedServiceFeeMinor);
  const airport = input.airportTransfer ? BigInt(rates.airportTransferFeeMinor) : 0n;
  const distance = roundedRatio(
    BigInt(input.routeDistanceMeters) * BigInt(rates.perKilometerMinor),
    1_000n,
    rounding,
  );
  let time: bigint;
  if (input.durationPricing === "per_minute") {
    time = BigInt(input.billableDurationMinutes) * BigInt(rates.perMinuteMinor);
  } else if (input.durationPricing === "per_hour") {
    const hours = roundedRatio(BigInt(input.billableDurationMinutes), 60n, "ceil");
    time = hours * BigInt(rates.perHourMinor);
  } else if (input.durationPricing === "per_day") {
    const days = roundedRatio(BigInt(input.billableDurationMinutes), 1_440n, "ceil");
    time = days * BigInt(rates.perDayMinor);
  } else {
    return { ok: false, reason: "invalid_quantity" };
  }
  const stops = BigInt(input.additionalStops) * BigInt(rates.perAdditionalStopMinor);
  const waiting = BigInt(input.waitingMinutes) * BigInt(rates.perWaitingMinuteMinor);
  const luggage = BigInt(input.extraLuggageItems) * BigInt(rates.perExtraLuggageMinor);
  const subtotal = base + fixedService + airport + distance + time + stops + waiting + luggage;
  const categoryAdjustment = bps(subtotal, rates.categoryFactorBps - 10_000, rounding);
  const categoryAdjusted = subtotal + categoryAdjustment;
  const seasonalAdjustment = bps(categoryAdjusted, rates.seasonalFactorBps - 10_000, rounding);
  const adjusted = categoryAdjusted + seasonalAdjustment;
  if (adjusted < 0n) return { ok: false, reason: "invalid_rate" };
  const discount = bps(adjusted, rates.discountBps, rounding);
  const taxable = adjusted - discount;
  const tax = bps(taxable, rates.taxBps, rounding);
  const total = taxable + tax;
  const commission = bps(taxable, rates.platformCommissionBps, rounding);
  const values = [
    base,
    fixedService,
    airport,
    distance,
    time,
    stops,
    waiting,
    luggage,
    subtotal,
  ].map(toSafe);
  if (values.some((value) => value === undefined)) return { ok: false, reason: "unsafe_total" };
  const [
    baseAmount,
    fixedServiceAmount,
    airportAmount,
    distanceAmount,
    timeAmount,
    stopAmount,
    waitingAmount,
    luggageAmount,
    subtotalAmount,
  ] = values as [number, number, number, number, number, number, number, number, number];
  const categoryAdjustmentAmount = toSafeSigned(categoryAdjustment);
  const computedAmounts = [
    toSafeSigned(seasonalAdjustment),
    toSafe(discount),
    toSafe(tax),
    toSafe(total),
    toSafe(commission),
  ];
  if (categoryAdjustmentAmount === undefined) return { ok: false, reason: "unsafe_total" };
  if (!isFiveSafeAmounts(computedAmounts)) return { ok: false, reason: "unsafe_total" };
  const [seasonAmount, discountAmount, taxAmount, totalAmount, commissionAmount] = computedAmounts;
  const money = (amountMinor: number): Money => ({ currency: rates.currency, amountMinor });
  return {
    ok: true,
    quote: {
      currency: rates.currency,
      pricingKind: input.estimate ? "estimate" : "fixed",
      lines: [
        { code: "base_fare", amount: money(baseAmount) },
        { code: "fixed_service", amount: money(fixedServiceAmount) },
        { code: "airport_transfer", amount: money(airportAmount) },
        { code: "distance", amount: money(distanceAmount) },
        { code: "duration", amount: money(timeAmount) },
        { code: "additional_stops", amount: money(stopAmount) },
        { code: "waiting", amount: money(waitingAmount) },
        { code: "extra_luggage", amount: money(luggageAmount) },
        { code: "vehicle_category_adjustment", amount: money(categoryAdjustmentAmount) },
      ],
      subtotal: money(subtotalAmount),
      seasonalAdjustment: money(seasonAmount),
      discount: money(discountAmount),
      tax: money(taxAmount),
      total: money(totalAmount),
      platformCommissionEstimate: money(commissionAmount),
    },
  };
}
