import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { getReport } from "@/lib/admin.functions";
import { exportSummary, reportFilter, type ReportFilter, type Performance } from "@/lib/reports";
import { formatMoney, toISODate } from "@/lib/format";
import { card, Field } from "./forms";
import { text } from "./values";

function Metrics({ row }: { row: Performance }) {
  const money = (amount: number | null) =>
    amount === null ? "—" : formatMoney(amount, row.currency);
  const rate = (value: number | null) => (value === null ? "—" : value + "%");
  const values = {
    "Gross booking value": money(row.gross),
    Collected: money(row.collected),
    "Refunds completed": money(row.refunded),
    "Net collected": money(row.net),
    Outstanding: money(row.due),
    "Pending payments": money(row.pending),
    "Pending refunds": money(row.pendingRefund),
    "Tax in confirmed quote snapshots": money(row.taxQuoted),
    "Confirmed bookings missing tax snapshot": row.taxSnapshotMissing,
    "Committed stays": row.booked,
    "Cancellation rate": rate(row.cancellationRate),
    "Average booking": money(row.averageBooking),
    Occupancy: rate(row.occupancy),
    "Average daily rate": money(row.adr),
    "Per available unit-night": money(row.revpar),
    "Mean nights": row.averageStay ?? "—",
    "Repeat accounts": rate(row.retention),
  };
  const peak = Math.max(1, ...row.trends.map((point) => point.count));
  return (
    <div className={card + " report-card"}>
      <h2 className="text-xl font-bold">
        {row.property} · {row.currency}
      </h2>
      {row.exceptions > 0 && (
        <p role="alert">Reconcile {row.exceptions} ledger exceptions before using these figures.</p>
      )}
      <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Object.entries(values).map(([key, value]) => (
          <div className="rounded-xl bg-secondary p-3" key={key}>
            <dt>{key}</dt>
            <dd className="text-xl font-bold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p>
        {row.soldUnitNights} occupied / {row.availableUnitNights} available unit-nights
      </p>
      {row.trends.length > 0 && (
        <figure>
          <figcaption className="mb-2 font-bold">Confirmed and completed arrivals</figcaption>
          {row.trends.map(({ month, count }) => (
            <div className="grid grid-cols-[5rem_1fr_3rem] items-center gap-2" key={month}>
              <span>{month}</span>
              <div
                className="h-3 rounded bg-primary"
                style={{ width: (100 * count) / peak + "%" }}
              />
              <strong>{count}</strong>
            </div>
          ))}
        </figure>
      )}
    </div>
  );
}
export function Reports() {
  const [filter, setFilter] = useState<ReportFilter>(() => {
    const now = new Date();
    return {
      from: toISODate(new Date(now.getFullYear(), now.getMonth(), 1)),
      until: toISODate(new Date(now.getFullYear(), now.getMonth() + 1, 1)),
    };
  });
  const [error, setError] = useState("");
  const result = useQuery({
    queryKey: ["business-report", filter],
    queryFn: () => getReport({ data: filter }),
    gcTime: 0,
    retry: false,
  });
  function download() {
    if (!result.data) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([exportSummary(result.data.groups, filter)], { type: "text/csv;charset=utf-8" }),
    );
    link.download = "stay-report-" + filter.from + "-" + filter.until + "-minor-units.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  function printReport() {
    const panel = document.getElementById("printable-report");
    if (!panel || !result.data) return;
    const closed = [...panel.querySelectorAll("details:not([open])")];
    for (const detail of closed) detail.setAttribute("open", "");
    window.addEventListener(
      "afterprint",
      () => {
        for (const detail of closed) detail.removeAttribute("open");
      },
      { once: true },
    );
    window.print();
  }
  return (
    <div id="printable-report">
      <h2 className="text-lg font-semibold">Business report</h2>
      <p className="text-sm">
        Arrivals from {filter.from} before {filter.until}
      </p>
      <form
        key={JSON.stringify(filter)}
        className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          const parsed = reportFilter.safeParse({
            from: text(fields, "from"),
            until: text(fields, "until"),
            property: text(fields, "place") || undefined,
          });
          if (!parsed.success) {
            setError("Choose a period of 1–366 nights.");
            return;
          }
          setError("");
          setFilter(parsed.data);
          if (JSON.stringify(filter) === JSON.stringify(parsed.data)) void result.refetch();
        }}
      >
        <Field label="Arrival from" name="from" value={filter.from} type="date" />
        <Field label="Before" name="until" value={filter.until} type="date" />
        <Field label="Property" name="place" value={filter.property} optional>
          <option value="">All real properties</option>
          {result.data?.places.map((place) => (
            <option key={place.id} value={place.id}>
              {place.name}
            </option>
          ))}
        </Field>
        <Button className="self-end" disabled={result.isFetching}>
          Apply report filters
        </Button>
      </form>
      {error && <p role="alert">{error}</p>}
      <p className="text-sm">
        Amounts follow arrival date, not payment date. Occupancy uses overlapping nights and current
        active inventory. Demo inventory and sandbox payments are excluded. A dash means
        insufficient data.
      </p>
      <p className="text-sm text-muted-foreground">
        Tax in confirmed quote snapshots is a booking-price component, not tax collected, tax
        liability or a filing total. Older bookings without a detailed snapshot are counted
        separately.
      </p>
      {result.isPending ? (
        <p role="status">Calculating report…</p>
      ) : result.isError ? (
        <p role="alert">
          Report unavailable.{" "}
          <button onClick={() => void result.refetch()} className="underline">
            Retry
          </button>
        </p>
      ) : !result.data.groups.length ? (
        <p>No non-demo properties.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={download}>
              Export CSV (minor units)
            </Button>
            <Button variant="outline" onClick={printReport}>
              Print report
            </Button>
          </div>
          {result.data.groups.map((group) => (
            <section className="space-y-4" key={group.total.currency}>
              <Metrics row={group.total} />
              {group.properties.map((place, index) => (
                <details key={index}>
                  <summary className="cursor-pointer py-2 font-semibold text-primary">
                    {place.property}
                  </summary>
                  <Metrics row={place} />
                </details>
              ))}
            </section>
          ))}
        </>
      )}
    </div>
  );
}
