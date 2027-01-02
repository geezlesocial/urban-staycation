import { describe, expect, it } from "vitest";
import { convertMinorAmount, currencyMinorDigits, formatMinorAmount } from "@/lib/currency";

describe("currency minor-unit calculations", () => {
  it("converts PHP to NGN, PHP to USD, USD to PHP, and cross-currency values", () => {
    expect(convertMinorAmount(10_000, "PHP", "NGN", 25)).toBe(250_000);
    expect(convertMinorAmount(10_000, "PHP", "USD", 0.0175)).toBe(175);
    expect(convertMinorAmount(1_000, "USD", "PHP", 57.1234)).toBe(57_123);
    expect(convertMinorAmount(1_000, "EUR", "JPY", 160.25)).toBe(1_603);
  });

  it("uses currency-specific precision and deterministic half-up rounding", () => {
    expect(currencyMinorDigits("JPY")).toBe(0);
    expect(currencyMinorDigits("BHD")).toBe(3);
    expect(convertMinorAmount(100, "USD", "JPY", 150.5)).toBe(151);
    expect(convertMinorAmount(100, "USD", "BHD", 0.377)).toBe(377);
    expect(formatMinorAmount(15_051, "JPY")).toContain("15,051");
    expect(formatMinorAmount(377, "BHD")).toContain("0.377");
  });

  it("rejects invalid rates, unsafe amounts, currencies, and overflow", () => {
    for (const rate of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => convertMinorAmount(100, "PHP", "USD", rate)).toThrow();
    expect(() => convertMinorAmount(1.2, "PHP", "USD", 1)).toThrow("CURRENCY_AMOUNT_INVALID");
    expect(() => convertMinorAmount(Number.MAX_SAFE_INTEGER, "JPY", "USD", 1e8)).toThrow(
      "CURRENCY_AMOUNT_OVERFLOW",
    );
    expect(() => formatMinorAmount(Number.NaN, "PHP")).toThrow("CURRENCY_AMOUNT_INVALID");
  });
});
