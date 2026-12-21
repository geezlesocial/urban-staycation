import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { compareStay } from "@/lib/compare";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/account/wishlist")({
  head: () => ({
    meta: [
      { title: "Your wishlist — My Urban Staycation" },
      { name: "description", content: "Stays you have saved." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Wishlist,
});

function Wishlist() {
  const { userId } = Route.useRouteContext();
  const qc = useQueryClient();
  const [chosen, setChosen] = useState<string[]>([]);
  const q = useQuery({
    queryKey: ["wishlist", userId, "list"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("wishlists")
        .select(
          "property_id,property:properties!inner(slug,name,tagline,cover_image,currency,min_nights,max_nights,check_in_time,check_out_time,cancellation_policy,amenities,accessibility,units(max_guests,base_price_minor,is_active))",
        )
        .eq("property.status", "published")
        .eq("user_id", userId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const comparison = q.data?.filter((item) => chosen.includes(item.property_id)) ?? [];
  return (
    <div className="container-page py-10 pb-28">
      <p className="eyebrow">Your account</p>
      <h1 className="mt-2 text-4xl font-semibold">Wishlist</h1>
      {q.isPending ? (
        <p className="mt-8 text-muted-foreground">Loading your wishlist…</p>
      ) : q.isError ? (
        <p role="alert" className="mt-8 text-destructive">
          Your wishlist could not be loaded.{" "}
          <button className="underline" onClick={() => void q.refetch()}>
            Retry
          </button>
        </p>
      ) : q.data.length === 0 ? (
        <div className="mt-8 rounded-2xl bg-card p-12 text-center shadow-soft">
          <h2 className="text-2xl font-semibold">Nothing saved yet</h2>
          <p className="mt-2 text-muted-foreground">Tap Save on any stay to keep it here.</p>
          <Button asChild className="mt-6 rounded-full">
            <Link to="/search">Browse stays</Link>
          </Button>
        </div>
      ) : (
        <>
          {q.data.length >= 2 && (
            <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
              <p role="status">
                Choose two or three stays to compare · {comparison.length} selected
              </p>
              {comparison.length >= 2 && (
                <Button asChild>
                  <a href="#comparison">View comparison</a>
                </Button>
              )}
              {!!chosen.length && (
                <Button variant="outline" onClick={() => setChosen([])}>
                  Clear
                </Button>
              )}
            </div>
          )}
          <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {q.data.map((w) => (
              <li key={w.property_id} className="overflow-hidden rounded-2xl bg-card shadow-soft">
                {w.property.cover_image && (
                  <img
                    src={w.property.cover_image}
                    alt=""
                    loading="lazy"
                    className="aspect-[4/3] w-full object-cover"
                  />
                )}
                <div className="p-5">
                  <h2 className="text-xl font-semibold">
                    <Link
                      to="/stays/$slug"
                      params={{ slug: w.property.slug }}
                      className="hover:underline"
                    >
                      {w.property.name}
                    </Link>
                  </h2>
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                    {w.property.tagline}
                  </p>
                  {q.data.length >= 2 && (
                    <label className="mt-3 flex min-h-10 items-center gap-2 text-sm font-semibold">
                      <input
                        className="size-5 accent-primary"
                        type="checkbox"
                        checked={chosen.includes(w.property_id)}
                        disabled={comparison.length >= 3 && !chosen.includes(w.property_id)}
                        onChange={(event) =>
                          setChosen(
                            event.target.checked
                              ? [...chosen, w.property_id]
                              : chosen.filter((id) => id !== w.property_id),
                          )
                        }
                      />{" "}
                      Compare <span className="sr-only">{w.property.name}</span>
                    </label>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-4"
                    onClick={async () => {
                      const { error } = await supabase
                        .from("wishlists")
                        .delete()
                        .eq("property_id", w.property_id)
                        .eq("user_id", userId);
                      if (error) return void toast.error("Could not remove that stay.");
                      setChosen((current) => current.filter((id) => id !== w.property_id));
                      void qc.invalidateQueries({ queryKey: ["wishlist"] });
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {comparison.length >= 2 && (
            <section
              tabIndex={-1}
              id="comparison"
              aria-labelledby="compare-title"
              className="mt-10 scroll-mt-24"
            >
              <h2 className="text-2xl font-semibold" id="compare-title">
                Compare stays
              </h2>
              <p className="my-3 text-sm">
                Rates exclude fees, discounts and taxes. Open a stay for availability and a quote
                for your dates.
              </p>
              <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {comparison.map(({ property_id, property }) => (
                  <article
                    className="min-w-0 rounded-xl border bg-card p-4 [overflow-wrap:anywhere]"
                    key={property_id}
                  >
                    <h3 className="text-xl font-bold">
                      <Link
                        className="underline"
                        to="/stays/$slug"
                        params={{ slug: property.slug }}
                      >
                        {property.name}
                      </Link>
                    </h3>
                    <dl className="mt-3 divide-y text-sm">
                      {compareStay(property).map(([title, value]) => (
                        <div className="py-2" key={title}>
                          <dt className="font-semibold">{title}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </article>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
