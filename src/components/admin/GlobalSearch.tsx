import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { searchAdminRecordsFn } from "@/lib/admin.functions";
import type { StaffRole } from "@/lib/admin";

export function GlobalSearch({ role }: { role: StaffRole }) {
  const [term, setTerm] = useState("");
  const [settledTerm, setSettledTerm] = useState("");

  useEffect(() => {
    const timeout = window.setTimeout(() => setSettledTerm(term.trim()), 250);
    return () => window.clearTimeout(timeout);
  }, [term]);

  const normalized = settledTerm.length >= 2 ? settledTerm : "";
  const query = useQuery({
    queryKey: ["admin-global-search", role, normalized],
    queryFn: () => searchAdminRecordsFn({ data: { term: normalized } }),
    enabled: normalized.length >= 2,
    staleTime: 10_000,
    retry: false,
  });

  return (
    <div className="relative min-w-0 flex-[1_1_16rem] sm:max-w-sm">
      <label className="relative block">
        <span className="sr-only">Search admin records</span>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          value={term}
          maxLength={60}
          autoComplete="off"
          placeholder="Search bookings and properties"
          className="h-10 pl-9 pr-10"
          onChange={(event) => setTerm(event.target.value)}
        />
        {term && (
          <button
            type="button"
            aria-label="Clear admin search"
            className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            onClick={() => setTerm("")}
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        )}
      </label>

      {term.trim().length >= 2 && (
        <div
          id="admin-search-results"
          role="region"
          aria-label="Admin search results"
          className="absolute inset-x-0 top-full z-30 mt-2 max-h-[min(70vh,28rem)] overflow-y-auto rounded-xl border bg-card p-3 shadow-xl"
        >
          {normalized.length < 2 ? (
            <p role="status" className="px-2 py-2 text-sm text-muted-foreground">
              Searching…
            </p>
          ) : query.isFetching ? (
            <p role="status" className="px-2 py-2 text-sm text-muted-foreground">
              Searching bookings and properties…
            </p>
          ) : query.isError ? (
            <p role="alert" className="px-2 py-2 text-sm text-destructive">
              Search failed. Check your access and try again.
            </p>
          ) : query.data ? (
            <>
              {query.data.bookings.length > 0 && (
                <section aria-labelledby="admin-search-bookings">
                  <h2
                    id="admin-search-bookings"
                    className="px-2 pb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground"
                  >
                    Bookings
                  </h2>
                  <ul className="grid gap-1">
                    {query.data.bookings.map((booking) => (
                      <li key={booking.id}>
                        <Link
                          to="/admin/$section"
                          params={{ section: "bookings" }}
                          search={{ q: booking.reference }}
                          aria-label={`Open booking ${booking.reference} in admin`}
                          className="block rounded-lg px-2 py-2 text-sm hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                          onClick={() => setTerm("")}
                        >
                          <span className="block font-semibold">
                            {booking.reference} · {booking.guest_name}
                          </span>
                          <span className="text-muted-foreground">
                            {booking.properties.name} · {booking.arrival} to {booking.departure} ·{" "}
                            {booking.status}
                            {booking.is_demo ? " · demo" : ""}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {query.data.properties.length > 0 && (
                <section
                  aria-labelledby="admin-search-properties"
                  className={query.data.bookings.length ? "mt-3 border-t pt-3" : ""}
                >
                  <h2
                    id="admin-search-properties"
                    className="px-2 pb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground"
                  >
                    Properties
                  </h2>
                  <ul className="grid gap-1">
                    {query.data.properties.map((property) => (
                      <li key={property.id}>
                        <Link
                          to="/admin/$section"
                          params={{ section: "properties" }}
                          search={{ q: property.slug }}
                          aria-label={`Open property ${property.name} in admin`}
                          className="block rounded-lg px-2 py-2 text-sm hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                          onClick={() => setTerm("")}
                        >
                          <span className="block font-semibold">{property.name}</span>
                          <span className="text-muted-foreground">
                            {property.slug} · {property.status}
                            {property.is_demo ? " · demo" : ""}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {query.data.bookings.length === 0 && query.data.properties.length === 0 && (
                <p className="px-2 py-2 text-sm text-muted-foreground">
                  No bookings or properties matched that search.
                </p>
              )}
            </>
          ) : (
            <p className="px-2 py-2 text-sm text-muted-foreground">Type at least 2 characters.</p>
          )}
        </div>
      )}
    </div>
  );
}
