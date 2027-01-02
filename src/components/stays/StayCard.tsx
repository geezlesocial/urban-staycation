import { Link } from "@tanstack/react-router";
import { Star, Zap } from "lucide-react";
import type { StayCard as Stay } from "@/lib/catalog.server";
import { compact, type StaySearch } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { DisplayMoney } from "@/components/currency/DisplayMoney";

export function Rating({
  value,
  count,
  className,
}: {
  value: number;
  count: number;
  className?: string;
}) {
  if (count === 0)
    return (
      <span className={cn("text-xs font-medium text-muted-foreground", className)}>
        No reviews yet
      </span>
    );
  return (
    <span
      className={cn("inline-flex items-center gap-1 text-sm font-bold", className)}
      aria-label={`Rated ${value.toFixed(1)} out of 5 from ${count} review${count === 1 ? "" : "s"}`}
    >
      <Star className="h-4 w-4 fill-champagne text-champagne" aria-hidden="true" />
      {value.toFixed(1)}
      <span className="font-medium text-muted-foreground">({count})</span>
    </span>
  );
}

export function StayCard({
  stay,
  carry,
  layout = "grid",
  priority = false,
}: {
  stay: Stay;
  carry?: StaySearch;
  layout?: "grid" | "list";
  priority?: boolean;
}) {
  const search = compact<StaySearch>({
    in: carry?.in,
    out: carry?.out,
    adults: carry?.adults,
    children: carry?.children,
    infants: carry?.infants,
  });
  return (
    <article
      className={cn(
        "group relative overflow-hidden rounded-2xl bg-card shadow-soft transition-shadow hover:shadow-lift",
        layout === "list" && "sm:grid sm:grid-cols-[18rem_1fr]",
      )}
    >
      <div
        className={cn(
          "relative overflow-hidden bg-muted",
          layout === "list" ? "aspect-[4/3] sm:aspect-auto sm:h-full" : "aspect-[4/3]",
        )}
      >
        {stay.coverImage && (
          <img
            src={stay.coverImage}
            alt=""
            loading={priority ? "eager" : "lazy"}
            className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105"
          />
        )}
        <div className="absolute left-3 top-3 flex flex-wrap gap-2">
          {stay.instantBook && (
            <span className="inline-flex items-center gap-1 rounded-full bg-card/95 px-2.5 py-1 text-[0.68rem] font-bold text-foreground">
              <Zap className="h-3 w-3 text-primary" aria-hidden="true" />
              Instant book
            </span>
          )}
          {stay.hasDiscount && (
            <span className="rounded-full bg-champagne px-2.5 py-1 text-[0.68rem] font-bold text-navy">
              Weekly discount
            </span>
          )}
          {stay.isDemo && (
            <span className="rounded-full bg-navy/85 px-2.5 py-1 text-[0.68rem] font-bold text-navy-foreground">
              Sample listing
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-2 p-5">
        <p className="eyebrow">
          {stay.propertyType} · {stay.destinationName}
        </p>
        <h3 className="text-xl font-semibold leading-snug">
          <Link
            to="/stays/$slug"
            params={{ slug: stay.slug }}
            search={search}
            className="after:absolute after:inset-0 focus-visible:outline-hidden focus-visible:after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
          >
            {stay.name}
          </Link>
        </h3>
        {stay.tagline && (
          <p className="line-clamp-2 text-sm text-muted-foreground">{stay.tagline}</p>
        )}
        <div className="mt-auto flex items-end justify-between gap-3 pt-3">
          <div>
            <Rating value={stay.ratingAvg} count={stay.ratingCount} />
            <p className="mt-1 text-xs text-muted-foreground">
              Sleeps {stay.maxGuests} ·{" "}
              {stay.maxBedrooms === 0
                ? "Studio"
                : `${stay.maxBedrooms} bedroom${stay.maxBedrooms === 1 ? "" : "s"}`}
            </p>
          </div>
          <p className="text-right text-sm text-muted-foreground">
            from{" "}
            <span className="block text-lg font-extrabold text-foreground">
              <DisplayMoney amountMinor={stay.fromPriceMinor} currency={stay.currency} />
            </span>
            per night
          </p>
        </div>
      </div>
    </article>
  );
}
