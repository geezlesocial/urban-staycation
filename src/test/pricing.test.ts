import { describe, expect, it } from "vitest";
import { computeQuote, nightlyRate, stayNights, QuoteError, type QuoteInput } from "@/lib/pricing";

const base: QuoteInput = {
  property: {
    currency: "PHP",
    baseOccupancy: 2,
    extraGuestFeeMinor: 50_000,
    cleaningFeeMinor: 100_000,
    serviceFeeBps: 1000,
    taxBps: 1200,
    depositBps: 3000,
    weekendBps: 1000,
    weeklyDiscountBps: 1000,
    monthlyDiscountBps: 2000,
    minNights: 1,
    maxNights: 60,
    leadDays: 0,
  },
  units: [{ id: "u1", name: "Loft", basePriceMinor: 500_000, maxGuests: 3 }],
  rules: [],
  addons: [],
  promo: null,
  arrival: "2027-02-01",
  departure: "2027-02-03",
  adults: 2,
  children: 0,
  infants: 0,
  today: "2027-01-01",
};

describe("quote engine", () => {
  it("blocks nonpositive nightly prices after overlapping season reductions", () => {
    const rule = {
      label: "Sale",
      kind: "season" as const,
      startsOn: base.arrival,
      endsOn: base.departure,
      adjustBps: -6000,
    };
    expect(() => computeQuote({ ...base, rules: [rule, rule] })).toThrow(/host review/);
  });
  it("rejects normalized calendar dates, duplicate units and out-of-range amounts", () => {
    expect(() => computeQuote({ ...base, arrival: "2027-02-29", departure: "2027-03-05" })).toThrow(
      QuoteError,
    );
    expect(() => computeQuote({ ...base, units: [...base.units, ...base.units] })).toThrow(/once/);
    expect(() =>
      computeQuote({
        ...base,
        units: [{ ...base.units[0]!, basePriceMinor: 100000000 }],
        departure: "2027-03-05",
      }),
    ).toThrow(/host/);
  });
  it("counts nights as [arrival, departure)", () => {
    expect(stayNights("2027-02-01", "2027-02-03")).toEqual(["2027-02-01", "2027-02-02"]);
  });
  it("itemises a weekday stay in minor units", () => {
    const q = computeQuote(base); // Mon + Tue night
    // 2 x 5000.00 = 10000.00; service 10% = 1000.00; tax 12% of (10000 + 1000 cleaning + 1000 service) = 1440.00
    expect(q.accommodationMinor).toBe(1_000_000);
    expect(q.totalMinor).toBe(1_000_000 + 100_000 + 100_000 + 144_000);
    expect(q.taxSnapshot).toMatchObject({
      schemaVersion: 1,
      currency: "PHP",
      totalMinor: 144_000,
      lines: [
        {
          ruleId: "legacy-property-tax",
          ruleVersion: 1,
          rateBps: 1_200,
          taxMinor: 144_000,
          classification: "unverified",
          jurisdiction: "unverified",
        },
      ],
    });
    expect(q.depositMinor).toBe(Math.round(q.totalMinor * 0.3));
    expect(q.balanceMinor).toBe(q.totalMinor - q.depositMinor);
  });
  it("adds the weekend uplift on Friday and Saturday nights only", () => {
    expect(nightlyRate(500_000, "2027-02-05", 1000, [])).toBe(550_000); // Friday
    expect(nightlyRate(500_000, "2027-02-07", 1000, [])).toBe(500_000); // Sunday
  });
  it("lets an event rate replace the season rate", () => {
    const rules = [
      {
        label: "Season",
        kind: "season" as const,
        startsOn: "2027-01-01",
        endsOn: "2027-01-31",
        adjustBps: 2500,
      },
      {
        label: "Festival",
        kind: "event" as const,
        startsOn: "2027-01-12",
        endsOn: "2027-01-12",
        adjustBps: 4000,
      },
    ];
    expect(nightlyRate(100_000, "2027-01-11", 0, rules)).toBe(125_000);
    expect(nightlyRate(100_000, "2027-01-12", 0, rules)).toBe(140_000);
  });
  it("applies the weekly discount from 7 nights and the monthly one from 28", () => {
    const week = computeQuote({ ...base, departure: "2027-02-08" });
    expect(week.lines.find((l) => l.key === "length_discount")?.label).toBe("Weekly stay discount");
    const month = computeQuote({ ...base, departure: "2027-03-01" });
    expect(month.lines.find((l) => l.key === "length_discount")?.label).toBe(
      "Monthly stay discount",
    );
  });
  it("charges extra guests above base occupancy and never counts infants", () => {
    const q = computeQuote({ ...base, adults: 2, children: 1, infants: 2 });
    expect(q.lines.find((l) => l.key === "extra_guests")?.amountMinor).toBe(50_000 * 2);
  });
  it("applies a percentage coupon after the length discount and caps a fixed coupon", () => {
    const pct = computeQuote({
      ...base,
      promo: {
        id: "p",
        code: "URBAN10",
        label: "10% off",
        kind: "percent",
        value: 1000,
        minNights: 2,
      },
    });
    expect(pct.lines.find((l) => l.key === "promo")?.amountMinor).toBe(-100_000);
    const fixed = computeQuote({
      ...base,
      promo: { id: "p", code: "BIG", label: "Big", kind: "fixed", value: 9_999_999, minNights: 1 },
    });
    expect(fixed.lines.find((l) => l.key === "promo")?.amountMinor).toBe(-1_000_000);
  });
  it("prices add-ons per stay, per night and per guest", () => {
    const q = computeQuote({
      ...base,
      addons: [
        { id: "a", name: "Transfer", priceMinor: 10_000, chargePer: "stay" },
        { id: "b", name: "Parking", priceMinor: 10_000, chargePer: "night" },
        { id: "c", name: "Breakfast", priceMinor: 10_000, chargePer: "guest" },
      ],
    });
    expect(q.lines.filter((l) => l.key.startsWith("addon:")).map((l) => l.amountMinor)).toEqual([
      10_000, 20_000, 20_000,
    ]);
  });
  it("rejects stays that break capacity, minimum nights, lead time or coupon rules", () => {
    const code = (i: QuoteInput) => {
      try {
        computeQuote(i);
        return "ok";
      } catch (e) {
        return e instanceof QuoteError ? e.code : "other";
      }
    };
    expect(code({ ...base, adults: 4 })).toBe("CAPACITY");
    expect(code({ ...base, property: { ...base.property, minNights: 3 } })).toBe("MIN_NIGHTS");
    expect(
      code({ ...base, today: "2027-02-01", property: { ...base.property, leadDays: 2 } }),
    ).toBe("LEAD_TIME");
    expect(code({ ...base, today: "2027-02-02" })).toBe("LEAD_TIME");
    expect(code({ ...base, departure: "2027-02-01" })).toBe("INVALID_DATES");
    expect(
      code({
        ...base,
        promo: { id: "p", code: "X", label: "x", kind: "percent", value: 1000, minNights: 5 },
      }),
    ).toBe("PROMO_MIN_NIGHTS");
  });
});
