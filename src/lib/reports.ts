import { z } from "zod";
import { nightsBetween } from "./pricing";
import { occupiedNights } from "./availability";
import { ledgerAmounts } from "./ledger";
import type { Tables } from "@/integrations/supabase/types";

export const reportFilter = z
  .object({ from: z.iso.date(), until: z.iso.date(), property: z.uuid().optional() })
  .refine(
    ({ from, until }) => until > from && nightsBetween(from, until) <= 366,
    "Choose 1 to 366 nights.",
  );
export type ReportFilter = z.infer<typeof reportFilter>;
type Place = Pick<Tables<"properties">, "id" | "name" | "currency" | "is_demo">;
type Sale = Pick<
  Tables<"bookings">,
  | "id"
  | "property_id"
  | "status"
  | "arrival"
  | "departure"
  | "user_id"
  | "currency"
  | "total_minor"
  | "is_demo"
  | "quote"
> & { booking_units: { unit_id: string }[] };
type Entry = Pick<
  Tables<"payments">,
  "booking_id" | "amount_minor" | "currency" | "provider" | "kind" | "status"
>;
type Supply = { id: string; property_id: string; availableFrom: string; blocks: string[] };
const divide = (amount: number, count: number) => (count ? Math.round(amount / count) : null);
const quota = (amount: number, count: number) =>
  count ? Math.round((1000 * amount) / count) / 10 : null;
const taxSnapshot = z
  .object({
    schemaVersion: z.literal(1),
    currency: z.string().regex(/^[A-Z]{3}$/),
    totalMinor: z.int().nonnegative().max(2_147_483_647),
    lines: z.array(z.object({ taxMinor: z.int().nonnegative().max(2_147_483_647) })),
  })
  .refine(
    (snapshot) =>
      snapshot.lines.reduce((sum, line) => sum + line.taxMinor, 0) === snapshot.totalMinor,
  );
const earnings = z.object({
  quote: z.object({
    accommodationMinor: z.int().nonnegative(),
    discountMinor: z.int().nonnegative(),
    taxSnapshot: taxSnapshot.optional(),
  }),
});

export function summarize(
  filter: ReportFilter,
  properties: Place[],
  sales: Sale[],
  payments: Entry[],
  inventory: Supply[],
) {
  const { from, until } = filter;
  const selected = properties.filter(
    (place) => !place.is_demo && (!filter.property || filter.property === place.id),
  );
  const ledger = new Map<string, Entry[]>();
  for (const entry of payments) {
    const entries = ledger.get(entry.booking_id) ?? [];
    entries.push(entry);
    ledger.set(entry.booking_id, entries);
  }
  const overlap = (start: string, end: string) =>
    Math.max(0, nightsBetween(start < from ? from : start, end > until ? until : end));
  function group(places: Place[], currency: string, property: string) {
    const ids = new Set(places.map((place) => place.id));
    const customers = new Map<string, number>();
    const trends = new Map<string, number>();
    const units = inventory.filter((unit) => ids.has(unit.property_id));
    const active = new Set(units.map((unit) => unit.id));
    let supply = 0,
      sold = 0,
      room = 0,
      nights = 0,
      booked = 0,
      cancelled = 0,
      gross = 0,
      collected = 0,
      refunded = 0,
      pending = 0,
      pendingRefund = 0,
      due = 0,
      taxQuoted = 0,
      taxSnapshotMissing = 0,
      exceptions = 0;
    let reliable = true;
    for (const unit of units) {
      supply += overlap(unit.availableFrom, until);
      for (const range of unit.blocks.flatMap(occupiedNights))
        supply -= overlap(
          range.start < unit.availableFrom ? unit.availableFrom : range.start,
          range.end,
        );
    }
    for (const sale of sales) {
      if (
        sale.is_demo ||
        !ids.has(sale.property_id) ||
        sale.arrival >= until ||
        sale.departure <= from
      )
        continue;
      if (sale.currency !== currency)
        throw new Error("Historical currency differs from inventory. Reconcile before reporting.");
      const committed = ["confirmed", "completed"].includes(sale.status);
      const length = nightsBetween(sale.arrival, sale.departure);
      if (committed) {
        const occupied = overlap(sale.arrival, sale.departure);
        sold += occupied * sale.booking_units.length;
        const snapshot = earnings.safeParse(sale.quote);
        if (
          !snapshot.success ||
          !sale.booking_units.length ||
          sale.booking_units.some((unit) => !active.has(unit.unit_id))
        )
          reliable = false;
        else {
          const { accommodationMinor, discountMinor } = snapshot.data.quote;
          if (discountMinor > accommodationMinor) reliable = false;
          room += Math.round(((accommodationMinor - discountMinor) * occupied) / length);
        }
      }
      if (sale.arrival < from) continue;
      if (committed) {
        gross += sale.total_minor;
        booked++;
        nights += length;
        const storedQuote = earnings.safeParse(sale.quote);
        const quoteTax = storedQuote.success ? storedQuote.data.quote.taxSnapshot : undefined;
        if (!quoteTax || quoteTax.currency !== sale.currency) taxSnapshotMissing++;
        else {
          const nextTaxQuoted = taxQuoted + quoteTax.totalMinor;
          if (!Number.isSafeInteger(nextTaxQuoted))
            throw new Error("Tax quote summary exceeds safe integer precision.");
          taxQuoted = nextTaxQuoted;
        }
        const month = sale.arrival.slice(0, 7);
        trends.set(month, (trends.get(month) ?? 0) + 1);
        if (sale.user_id) customers.set(sale.user_id, (customers.get(sale.user_id) ?? 0) + 1);
      }
      if (sale.status === "cancelled") cancelled++;
      const amounts = ledgerAmounts(
        currency,
        (ledger.get(sale.id) ?? [])
          .filter((entry) => !/^(paymongo|test|sandbox|demo)$/i.test(entry.provider))
          .map((entry) => ({
            kind: entry.kind,
            status: entry.status,
            currency: entry.currency,
            amountMinor: entry.amount_minor,
          })),
      );
      exceptions += amounts.exceptions;
      pending += amounts.pending;
      pendingRefund += amounts.pendingRefund;
      collected += amounts.collected;
      refunded += amounts.refunded;
      if (committed) due += Math.max(0, sale.total_minor - amounts.net);
    }
    const valid = reliable && supply >= sold;
    return {
      property,
      currency,
      booked,
      cancelled,
      gross,
      collected,
      refunded,
      net: collected - refunded,
      pending,
      pendingRefund,
      due: exceptions ? null : due,
      exceptions,
      taxQuoted,
      taxSnapshotMissing,
      cancellationRate: quota(cancelled, cancelled + booked),
      averageBooking: divide(gross, booked),
      averageStay: booked ? Math.round((nights * 10) / booked) / 10 : null,
      availableUnitNights: supply,
      soldUnitNights: sold,
      occupancy: valid ? quota(sold, supply) : null,
      adr: valid ? divide(room, sold) : null,
      revpar: valid ? divide(room, supply) : null,
      retention: quota([...customers.values()].filter((count) => count > 1).length, customers.size),
      trends: [...trends]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([month, count]) => ({ month, count })),
    };
  }
  return [...new Set(selected.map((place) => place.currency))].map((currency) => {
    const places = selected.filter((place) => place.currency === currency);
    return {
      total: group(places, currency, "All selected"),
      properties: places.map((place) => group([place], currency, place.name)),
    };
  });
}

export type Performance = ReturnType<typeof summarize>[number]["total"];
export function csvCell(value: unknown) {
  const raw = String(value ?? "");
  const safe =
    typeof value === "string" && /^[\s\uFEFF]*[=+@\-\t\r\n＝＋＠－]/u.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function exportSummary(groups: ReturnType<typeof summarize>, filter: ReportFilter) {
  const records = groups.flatMap((group) => [group.total, ...group.properties]);
  const columns = (Object.keys(records[0] ?? {}) as (keyof Performance)[]).filter(
    (key) => key !== "trends",
  );
  return [
    ["from", "untilExclusive", ...columns],
    ...records.map((record) => [filter.from, filter.until, ...columns.map((key) => record[key])]),
  ]
    .map((line) => line.map(csvCell).join(","))
    .join("\r\n");
}
