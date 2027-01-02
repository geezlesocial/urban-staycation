import { describe, it, expect } from "vitest";
import { summarize, reportFilter, csvCell, exportSummary } from "@/lib/reports";
import { everyPage } from "@/lib/pages.server";
const filter = { from: "2030-01-01", until: "2030-01-06" };
const place = { id: "stay", currency: "PHP", name: "=stay", is_demo: false };
const sale = {
  id: "booking",
  property_id: "stay",
  user_id: "guest",
  status: "confirmed",
  arrival: "2030-01-02",
  departure: "2030-01-04",
  currency: "PHP",
  total_minor: 30000,
  is_demo: false,
  booking_units: [{ unit_id: "unit" }],
  quote: { quote: { accommodationMinor: 22000, discountMinor: 2000 } },
};
const entry = {
  booking_id: "booking",
  currency: "PHP",
  amount_minor: 10000,
  provider: "bank",
  kind: "deposit",
  status: "paid",
};
const unit = {
  id: "unit",
  property_id: "stay",
  availableFrom: "2029-03-01",
  blocks: ["[2030-01-04,2030-01-05)"],
};
describe("Business reporting", () => {
  it("separates commitments, supply, sandbox, demo and currencies", () => {
    const groups = summarize(
      filter,
      [place, { ...place, id: "other", currency: "USD" }],
      [sale, { ...sale, is_demo: true }, { ...sale, id: "cancel", status: "cancelled" }],
      [
        entry,
        { ...entry, kind: "refund", amount_minor: 2000 },
        { ...entry, provider: "paymongo" },
        { ...entry, status: "pending" },
      ],
      [unit],
    );
    expect(groups[0]?.total).toMatchObject({
      gross: 30000,
      collected: 10000,
      refunded: 2000,
      net: 8000,
      pending: 10000,
      due: 22000,
      cancellationRate: 50,
      occupancy: 50,
      adr: 10000,
      revpar: 5000,
      taxQuoted: 0,
      taxSnapshotMissing: 1,
    });
    expect(groups[1]?.total.gross).toBe(0);
    expect(exportSummary(groups, filter)).toContain("'=stay");
  });
  it("aggregates validated quoted tax independently from collected cash", () => {
    const quoted = {
      ...sale,
      quote: {
        quote: {
          accommodationMinor: 22000,
          discountMinor: 2000,
          taxSnapshot: {
            schemaVersion: 1,
            currency: "PHP",
            totalMinor: 1440,
            lines: [{ taxMinor: 1440 }],
          },
        },
      },
    };
    const result = summarize(filter, [place], [quoted], [], [unit]);
    expect(result[0]?.total).toMatchObject({
      gross: 30000,
      collected: 0,
      taxQuoted: 1440,
      taxSnapshotMissing: 0,
    });
  });
  it("handles crossover stays without counting them as arrivals", () => {
    const result = summarize(
      filter,
      [place],
      [{ ...sale, arrival: "2029-12-31", departure: "2030-01-02" }],
      [entry],
      [unit],
    );
    expect(result[0]?.total).toMatchObject({ gross: 0, booked: 0, soldUnitNights: 1, adr: 10000 });
  });
  it("reads beyond API caps and rejects truncated results", async () => {
    const rows = Array.from({ length: 1101 }, (_, index) => ({ id: String(index) }));
    expect(
      await everyPage(async (first) => ({
        data: rows.slice(first, first + 83),
        count: rows.length,
        error: null,
      })),
    ).toHaveLength(1101);
    await expect(everyPage(async () => ({ data: [], error: null, count: 1 }))).rejects.toThrow(
      "Incomplete",
    );
    expect(reportFilter.safeParse({ ...filter, until: "2032-01-01" }).success).toBe(false);
  });
  it("quotes CSV and neutralizes formulas even after whitespace", () => {
    for (const value of ["=A1", "  +SUM(B1)", "-2", "@test", "\t=cmd", "\rtest"])
      expect(csvCell(value)[1]).toBe("'");
    expect(csvCell('a,"b')).toBe('"a,""b"');
  });
});
