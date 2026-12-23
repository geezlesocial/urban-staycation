import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { LayoutGrid, List, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { SearchBar } from "@/components/stays/SearchBar";
import { StayCard } from "@/components/stays/StayCard";
import { ACCESS_LABELS, AMENITY_LABELS, CANCELLATION } from "@/lib/format";
import { filterOptionsQuery, searchQuery } from "@/lib/queries";
import { compact, csv, parseStaySearch, type StaySearch } from "@/lib/search-params";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/search")({
  validateSearch: parseStaySearch,
  loaderDeps: ({ search }) => search,
  loader: async ({ context, deps }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(searchQuery(deps)),
      context.queryClient.ensureQueryData(filterOptionsQuery),
    ]);
  },
  head: () => ({
    meta: [
      { title: "Search city stays — My Urban Staycation" },
      {
        name: "description",
        content:
          "Search apartments, lofts, suites and villas by city, dates, price, bedrooms, amenities and accessibility.",
      },
      { property: "og:title", content: "Search city stays — My Urban Staycation" },
      {
        property: "og:description",
        content:
          "Search apartments, lofts, suites and villas by city, dates, price, bedrooms, amenities and accessibility.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SearchPage,
  errorComponent: () => (
    <div className="container-page py-32 text-center">
      <h1 className="text-3xl">Search is unavailable right now</h1>
      <p className="mt-3 text-muted-foreground">Please refresh the page in a moment.</p>
    </div>
  ),
  notFoundComponent: () => <div className="container-page py-32 text-center">Page not found.</div>,
});

type Patch = { [K in keyof StaySearch]?: StaySearch[K] | undefined };
const SORTS = [
  ["recommended", "Recommended"],
  ["price_asc", "Price: low to high"],
  ["price_desc", "Price: high to low"],
  ["rating", "Top rated"],
] as const;

function CheckGroup({
  legend,
  options,
  selected,
  onToggle,
}: {
  legend: string;
  options: [string, string][];
  selected: string[];
  onToggle: (v: string) => void;
}) {
  return (
    <fieldset className="border-t border-border py-5">
      <legend className="float-left mb-3 w-full text-sm font-bold">{legend}</legend>
      <div className="clear-both grid gap-2.5">
        {options.map(([value, text]) => (
          <label key={value} className="flex items-center gap-3 text-sm">
            <Checkbox checked={selected.includes(value)} onCheckedChange={() => onToggle(value)} />
            {text}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Filters({
  search,
  types,
  update,
}: {
  search: StaySearch;
  types: string[];
  update: (p: Patch) => void;
}) {
  const [min, setMin] = useState(search.min?.toString() ?? "");
  const [max, setMax] = useState(search.max?.toString() ?? "");
  const toggle = (key: "types" | "amen" | "acc" | "cancel") => (v: string) => {
    const cur = csv(search[key]);
    const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
    update({ [key]: next.length ? next.join(",") : undefined });
  };
  const num = (v: string) =>
    v.trim() && Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : undefined;
  return (
    <div>
      <form
        className="pb-5"
        onSubmit={(e) => {
          e.preventDefault();
          update({ min: num(min), max: num(max) });
        }}
      >
        <p className="mb-3 text-sm font-bold">Price per night</p>
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Label htmlFor="f-min" className="text-xs text-muted-foreground">
              Minimum
            </Label>
            <Input
              id="f-min"
              inputMode="numeric"
              value={min}
              onChange={(e) => setMin(e.target.value)}
              placeholder="0"
              className="bg-card"
            />
          </div>
          <div className="flex-1">
            <Label htmlFor="f-max" className="text-xs text-muted-foreground">
              Maximum
            </Label>
            <Input
              id="f-max"
              inputMode="numeric"
              value={max}
              onChange={(e) => setMax(e.target.value)}
              placeholder="Any"
              className="bg-card"
            />
          </div>
          <Button type="submit" variant="outline">
            Apply
          </Button>
        </div>
      </form>
      <fieldset className="border-t border-border py-5">
        <legend className="float-left mb-3 w-full text-sm font-bold">Bedrooms</legend>
        <div className="clear-both flex flex-wrap gap-2">
          {[undefined, 1, 2, 3, 4].map((b) => (
            <Button
              key={b ?? "any"}
              type="button"
              size="sm"
              variant={search.beds === b ? "default" : "outline"}
              className="rounded-full"
              aria-pressed={search.beds === b}
              onClick={() => update({ beds: b })}
            >
              {b === undefined ? "Any" : `${b}+`}
            </Button>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 border-t border-border py-5">
        <label className="flex items-center justify-between gap-3 text-sm font-semibold">
          Instant book only
          <Switch
            checked={search.instant === true}
            onCheckedChange={(v) => update({ instant: v ? true : undefined })}
          />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm font-semibold">
          Stays with discounts
          <Switch
            checked={search.deals === true}
            onCheckedChange={(v) => update({ deals: v ? true : undefined })}
          />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm font-semibold">
          Rated 4 and above
          <Switch
            checked={search.rating === 4}
            onCheckedChange={(v) => update({ rating: v ? 4 : undefined })}
          />
        </label>
      </div>
      <CheckGroup
        legend="Property type"
        options={types.map((t) => [t, t])}
        selected={csv(search.types)}
        onToggle={toggle("types")}
      />
      <CheckGroup
        legend="Amenities"
        options={Object.entries(AMENITY_LABELS)}
        selected={csv(search.amen)}
        onToggle={toggle("amen")}
      />
      <CheckGroup
        legend="Accessibility"
        options={Object.entries(ACCESS_LABELS)}
        selected={csv(search.acc)}
        onToggle={toggle("acc")}
      />
      <CheckGroup
        legend="Cancellation"
        options={Object.entries(CANCELLATION).map(([k, v]) => [k, v.label])}
        selected={csv(search.cancel)}
        onToggle={toggle("cancel")}
      />
    </div>
  );
}

function SearchPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data } = useSuspenseQuery(searchQuery(search));
  const { data: options } = useSuspenseQuery(filterOptionsQuery);
  const update = (patch: Patch) =>
    void navigate({
      to: ".",
      search: (prev) => compact<StaySearch>({ ...prev, page: undefined, ...patch }),
    });
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const view = search.view === "list" ? "list" : "grid";
  const activeFilters = (
    ["min", "max", "beds", "types", "amen", "acc", "cancel", "instant", "rating", "deals"] as const
  ).filter((k) => search[k] !== undefined).length;
  const clear = () =>
    void navigate({
      to: ".",
      search: (prev) =>
        compact<StaySearch>({
          dest: prev.dest,
          in: prev.in,
          out: prev.out,
          adults: prev.adults,
          children: prev.children,
          infants: prev.infants,
          units: prev.units,
          city: prev.city,
          sort: prev.sort,
          view: prev.view,
        }),
    });
  const destName = options.destinations.find((d) => d.slug === search.dest)?.name ?? search.city;
  const filterKey = JSON.stringify([search.min, search.max]);

  return (
    <div className="container-page py-8">
      <SearchBar
        key={JSON.stringify([
          search.dest,
          search.in,
          search.out,
          search.adults,
          search.children,
          search.infants,
          search.units,
        ])}
        initial={search}
        className="shadow-soft"
      />
      <div className="mt-8 grid gap-10 lg:grid-cols-[17rem_1fr]">
        <aside aria-label="Filters" className="hidden lg:block">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-sans text-base font-extrabold">Filters</h2>
            {activeFilters > 0 && (
              <Button variant="link" size="sm" className="h-auto p-0" onClick={clear}>
                Clear all
              </Button>
            )}
          </div>
          <Filters key={filterKey} search={search} types={options.types} update={update} />
        </aside>
        <section aria-label="Results">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold md:text-3xl" role="status">
              {data.total} stay{data.total === 1 ? "" : "s"}
              {destName ? ` in ${destName}` : ""}
            </h1>
            <div className="flex items-center gap-2">
              <Sheet>
                <SheetTrigger asChild>
                  <Button variant="outline" className="lg:hidden">
                    <SlidersHorizontal aria-hidden="true" />
                    Filters{activeFilters > 0 ? ` (${activeFilters})` : ""}
                  </Button>
                </SheetTrigger>
                <SheetContent
                  side="left"
                  className="w-[88vw] overflow-y-auto bg-background sm:max-w-sm"
                >
                  <SheetHeader>
                    <SheetTitle>Filters</SheetTitle>
                  </SheetHeader>
                  <div className="px-4 pb-8">
                    {activeFilters > 0 && (
                      <Button variant="link" size="sm" className="mb-2 h-auto p-0" onClick={clear}>
                        Clear all
                      </Button>
                    )}
                    <Filters
                      key={filterKey}
                      search={search}
                      types={options.types}
                      update={update}
                    />
                  </div>
                </SheetContent>
              </Sheet>
              <Select
                value={search.sort ?? "recommended"}
                onValueChange={(v) => update({ sort: v === "recommended" ? undefined : v })}
              >
                <SelectTrigger className="w-48 bg-card" aria-label="Sort results">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SORTS.map(([v, l]) => (
                    <SelectItem key={v} value={v}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <div
                className="hidden rounded-lg border border-border bg-card p-0.5 sm:flex"
                role="group"
                aria-label="Layout"
              >
                <Button
                  variant={view === "grid" ? "secondary" : "ghost"}
                  size="icon"
                  className="h-8 w-8"
                  aria-label="Grid view"
                  aria-pressed={view === "grid"}
                  onClick={() =>
                    void navigate({
                      to: ".",
                      search: (prev) => compact<StaySearch>({ ...prev, view: undefined }),
                    })
                  }
                >
                  <LayoutGrid />
                </Button>
                <Button
                  variant={view === "list" ? "secondary" : "ghost"}
                  size="icon"
                  className="h-8 w-8"
                  aria-label="List view"
                  aria-pressed={view === "list"}
                  onClick={() =>
                    void navigate({
                      to: ".",
                      search: (prev) => compact<StaySearch>({ ...prev, view: "list" }),
                    })
                  }
                >
                  <List />
                </Button>
              </div>
            </div>
          </div>
          {data.items.length === 0 ? (
            <div className="rounded-2xl bg-card p-12 text-center shadow-soft">
              <h2 className="text-2xl font-semibold">No stays match that search</h2>
              <p className="mx-auto mt-2 max-w-md text-muted-foreground">
                Try different dates, fewer filters or another destination. Stays that are booked or
                blocked for your dates are not shown.
              </p>
              <div className="mt-6 flex justify-center gap-3">
                {activeFilters > 0 && <Button onClick={clear}>Clear filters</Button>}
                <Button asChild variant="outline">
                  <Link to="/search">See all stays</Link>
                </Button>
              </div>
            </div>
          ) : (
            <div
              className={cn(
                "grid gap-7",
                view === "grid" ? "sm:grid-cols-2 xl:grid-cols-3" : "grid-cols-1",
              )}
            >
              {data.items.map((s, i) => (
                <StayCard key={s.slug} stay={s} carry={search} layout={view} priority={i < 3} />
              ))}
            </div>
          )}
          {pages > 1 && (
            <nav aria-label="Pages" className="mt-10 flex items-center justify-center gap-2">
              <Button
                variant="outline"
                disabled={data.page <= 1}
                onClick={() =>
                  void navigate({
                    to: ".",
                    search: (prev) =>
                      compact<StaySearch>({
                        ...prev,
                        page: data.page - 1 > 1 ? data.page - 1 : undefined,
                      }),
                  })
                }
              >
                Previous
              </Button>
              <span className="px-3 text-sm font-semibold">
                Page {data.page} of {pages}
              </span>
              <Button
                variant="outline"
                disabled={data.page >= pages}
                onClick={() =>
                  void navigate({
                    to: ".",
                    search: (prev) => compact<StaySearch>({ ...prev, page: data.page + 1 }),
                  })
                }
              >
                Next
              </Button>
            </nav>
          )}
        </section>
      </div>
    </div>
  );
}
