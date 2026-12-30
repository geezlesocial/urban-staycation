import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { getQuote } from "@/lib/catalog.functions";
import type { loadStay } from "@/lib/catalog.server";
import type { Quote } from "@/lib/pricing";
import type { StaySearch } from "@/lib/search-params";
import { DateRangeField, GuestsField } from "./fields";
import { DisplayMoney } from "@/components/currency/DisplayMoney";
import { useCurrency } from "@/components/currency/useCurrency";

export type Stay = NonNullable<Awaited<ReturnType<typeof loadStay>>>;

export function QuoteLines({ quote }: { quote: Quote }) {
  const { currency: displayCurrency } = useCurrency();
  const lines = quote.lines.flatMap((line) =>
    line.key === "tax" && quote.taxSnapshot?.lines.length
      ? quote.taxSnapshot.lines.map((tax) => ({
          key: `tax:${tax.ruleId}`,
          label: tax.classification === "unverified" ? "Taxes" : tax.name,
          amountMinor: tax.taxMinor,
        }))
      : [line],
  );
  return (
    <>
      {displayCurrency !== quote.currency && (
        <p className="mb-3 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
          Converted amounts are estimates using public reference rates. Your quote and any payment
          remain in {quote.currency}.
        </p>
      )}
      <dl className="space-y-2 text-sm">
        {lines.map((l) => (
          <div key={l.key} className="flex justify-between gap-4">
            <dt className="text-muted-foreground">{l.label}</dt>
            <dd className={l.amountMinor < 0 ? "font-semibold text-primary" : "font-semibold"}>
              {l.amountMinor < 0 ? "−" : ""}
              <DisplayMoney amountMinor={Math.abs(l.amountMinor)} currency={quote.currency} />
            </dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 border-t border-border pt-3 text-base">
          <dt className="font-extrabold">Total</dt>
          <dd className="font-extrabold" data-testid="quote-total">
            <DisplayMoney amountMinor={quote.totalMinor} currency={quote.currency} />
          </dd>
        </div>
        {quote.balanceMinor > 0 && (
          <>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Deposit to confirm</dt>
              <dd className="font-semibold">
                <DisplayMoney amountMinor={quote.depositMinor} currency={quote.currency} />
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Balance before arrival</dt>
              <dd className="font-semibold">
                <DisplayMoney amountMinor={quote.balanceMinor} currency={quote.currency} />
              </dd>
            </div>
          </>
        )}
      </dl>
    </>
  );
}

export function BookingPanel({
  stay,
  search,
  onSearch,
}: {
  stay: Stay;
  search: StaySearch;
  onSearch: (patch: { [K in keyof StaySearch]?: StaySearch[K] | undefined }) => void;
}) {
  const navigate = useNavigate();
  const quoteFn = useServerFn(getQuote);
  const adults = search.adults ?? 2;
  const children = search.children ?? 0;
  const infants = search.infants ?? 0;
  const guests = adults + children;
  const [unitIds, setUnitIds] = useState<string[]>(() => {
    const fit = stay.units.find((u) => u.maxGuests >= guests) ?? stay.units[0];
    return fit ? [fit.id] : [];
  });
  const [addonIds, setAddonIds] = useState<string[]>([]);
  const [promoInput, setPromoInput] = useState("");
  const [promo, setPromo] = useState<string | undefined>();
  const ready = Boolean(search.in && search.out && unitIds.length > 0);
  const q = useQuery({
    queryKey: [
      "quote",
      stay.slug,
      search.in,
      search.out,
      adults,
      children,
      infants,
      unitIds,
      addonIds,
      promo,
    ],
    queryFn: () =>
      quoteFn({
        data: {
          slug: stay.slug,
          unitIds,
          arrival: search.in!,
          departure: search.out!,
          adults,
          children,
          infants,
          addonIds,
          ...(promo ? { promoCode: promo } : {}),
        },
      }),
    enabled: ready,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });
  const result = ready ? q.data : undefined;
  const available = result?.availableUnitIds;
  useEffect(() => {
    if (
      result &&
      !result.ok &&
      (result.code === "PROMO_INVALID" || result.code === "PROMO_EXHAUSTED")
    )
      setPromo(undefined);
  }, [result]);
  const promoError =
    result && !result.ok && result.code.startsWith("PROMO") ? result.message : null;
  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  const lowest = Math.min(...stay.units.map((u) => u.basePriceMinor));

  return (
    <div className="rounded-2xl border border-border bg-card p-6 shadow-lift">
      <p className="text-sm text-muted-foreground">
        from{" "}
        <span className="font-display text-3xl font-semibold text-foreground">
          <DisplayMoney amountMinor={lowest} currency={stay.currency} />
        </span>{" "}
        per night
      </p>
      <div className="mt-5 grid gap-2">
        <DateRangeField
          arrival={search.in}
          departure={search.out}
          minDate={stay.today}
          occupied={
            stay.calendar
              ? unitIds.flatMap((unitId) => stay.calendar?.occupied[unitId] ?? [])
              : undefined
          }
          through={stay.calendar?.end}
          onChange={(a, b) => onSearch({ in: a, out: b })}
        />
        <GuestsField
          showUnits={false}
          value={{ adults, children, infants, units: 1 }}
          onChange={(g) =>
            onSearch({
              adults: g.adults,
              children: g.children || undefined,
              infants: g.infants || undefined,
            })
          }
        />
      </div>

      <fieldset className="mt-5">
        <legend className="text-sm font-bold">
          Choose your unit{stay.units.length > 1 ? "s" : ""}
        </legend>
        <div className="mt-2 grid gap-2">
          {stay.units.map((u) => {
            const taken = available !== undefined && !available.includes(u.id);
            return (
              <label
                key={u.id}
                className={`flex items-start gap-3 rounded-xl border p-3 text-sm ${unitIds.includes(u.id) ? "border-primary bg-accent/50" : "border-border"} ${taken ? "opacity-60" : ""}`}
              >
                <Checkbox
                  className="mt-0.5"
                  checked={unitIds.includes(u.id)}
                  onCheckedChange={() => setUnitIds((l) => toggle(l, u.id))}
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{u.name}</span>
                  {(u.gallery[0]?.url || stay.coverImage) && (
                    <span className="mt-2 flex items-center gap-2">
                      <img
                        src={u.coverImage ?? u.gallery[0]?.url ?? stay.coverImage ?? ""}
                        alt={
                          u.coverImage || u.gallery.length
                            ? `Photo of ${u.name}`
                            : `Property-level photo for ${u.name}`
                        }
                        loading="lazy"
                        className="h-12 w-16 rounded-md object-cover"
                      />
                      <span className="text-[11px] text-muted-foreground">
                        {u.gallery.length
                          ? "Photos of this unit"
                          : "Property-level photo · not unit-specific"}
                      </span>
                    </span>
                  )}
                  <span className="block text-xs text-muted-foreground">
                    {u.bedSummary ?? `${u.beds} beds`} · sleeps {u.maxGuests}
                  </span>
                  {taken && (
                    <span className="block text-xs font-semibold text-destructive">
                      Not available for these dates
                    </span>
                  )}
                </span>
                <span className="shrink-0 font-semibold">
                  <DisplayMoney amountMinor={u.basePriceMinor} currency={stay.currency} />
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {stay.addons.length > 0 && (
        <fieldset className="mt-5">
          <legend className="text-sm font-bold">Extras</legend>
          <div className="mt-2 grid gap-2">
            {stay.addons.map((a) => (
              <label key={a.id} className="flex items-start gap-3 text-sm">
                <Checkbox
                  className="mt-0.5"
                  checked={addonIds.includes(a.id)}
                  onCheckedChange={() => setAddonIds((l) => toggle(l, a.id))}
                />
                <span className="flex-1">
                  <span className="font-semibold">{a.name}</span>
                  {a.description && (
                    <span className="block text-xs text-muted-foreground">{a.description}</span>
                  )}
                </span>
                <span className="shrink-0 text-muted-foreground">
                  <DisplayMoney amountMinor={a.priceMinor} currency={stay.currency} />
                  {a.chargePer === "night" ? " / night" : a.chargePer === "guest" ? " / guest" : ""}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <form
        className="mt-5 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setPromo(promoInput.trim().toUpperCase() || undefined);
        }}
      >
        <Input
          value={promoInput}
          onChange={(e) => setPromoInput(e.target.value)}
          placeholder="Promo code"
          aria-label="Promo code"
          className="uppercase"
        />
        <Button type="submit" variant="outline">
          Apply
        </Button>
      </form>
      {promoError && (
        <p role="alert" className="mt-2 text-sm font-semibold text-destructive">
          {promoError}
        </p>
      )}

      <div className="mt-5 border-t border-border pt-5" aria-live="polite">
        {!search.in || !search.out ? (
          <p className="text-sm text-muted-foreground">Add your dates to see the itemised total.</p>
        ) : unitIds.length === 0 ? (
          <p className="text-sm text-muted-foreground">Select at least one unit.</p>
        ) : q.isPending ? (
          <div className="space-y-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-6 w-1/2" />
          </div>
        ) : q.isError ? (
          <p role="alert" className="text-sm font-semibold text-destructive">
            The price could not be calculated.{" "}
            <button type="button" className="underline" onClick={() => void q.refetch()}>
              Try again
            </button>
          </p>
        ) : result?.ok ? (
          <QuoteLines quote={result.quote} />
        ) : result && !promoError ? (
          <p role="alert" className="text-sm font-semibold text-destructive">
            {result.message}
          </p>
        ) : null}
      </div>

      <Button
        size="lg"
        className="mt-5 h-12 w-full rounded-xl text-base font-bold"
        disabled={!result?.ok || q.isFetching}
        onClick={() =>
          void navigate({
            to: "/checkout",
            search: {
              slug: stay.slug,
              in: search.in!,
              out: search.out!,
              adults,
              ...(children ? { children } : {}),
              ...(infants ? { infants } : {}),
              units: unitIds.join(","),
              ...(addonIds.length ? { addons: addonIds.join(",") } : {}),
              ...(promo ? { promo } : {}),
            },
          })
        }
      >
        {stay.instantBook ? "Reserve" : "Request to book"}
      </Button>
      <p className="mt-3 text-center text-xs text-muted-foreground">
        You will not be charged yet. Dates are held once you continue.
      </p>
    </div>
  );
}
