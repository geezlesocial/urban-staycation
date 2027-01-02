import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { DisplayMoney } from "@/components/currency/DisplayMoney";
import { homeQuery } from "@/lib/queries";

export const Route = createFileRoute("/offers")({
  loader: ({ context }) => context.queryClient.ensureQueryData(homeQuery),
  head: () => ({
    meta: [
      { title: "Special offers — My Urban Staycation" },
      {
        name: "description",
        content:
          "Current promo codes for city stays. Add a code at checkout to see the saving in your itemised total.",
      },
      { property: "og:title", content: "Special offers — My Urban Staycation" },
      {
        property: "og:description",
        content:
          "Current promo codes for city stays. Add a code at checkout to see the saving in your itemised total.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Offers,
  errorComponent: () => (
    <div className="container-page py-32 text-center">
      Offers could not be loaded. Please refresh.
    </div>
  ),
  notFoundComponent: () => <div className="container-page py-32 text-center">Page not found.</div>,
});

function Offers() {
  const { data } = useSuspenseQuery(homeQuery);
  return (
    <div className="container-page py-14">
      <p className="eyebrow">Special offers</p>
      <h1 className="mt-3 text-4xl font-semibold md:text-5xl">Codes you can use today</h1>
      <p className="mt-4 max-w-xl text-muted-foreground">
        Enter a code on any stay to see the saving line by line. Limited codes stop working once
        they are fully redeemed.
      </p>
      {data.offers.length === 0 ? (
        <div className="mt-12 rounded-2xl bg-card p-10 text-center shadow-soft">
          <h2 className="text-2xl font-semibold">No offers right now</h2>
          <p className="mt-2 text-muted-foreground">New offers are announced on this page.</p>
          <Button asChild className="mt-6 rounded-full">
            <Link to="/search">Browse stays</Link>
          </Button>
        </div>
      ) : (
        <ul className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {data.offers.map((o) => (
            <li
              key={o.code}
              className="flex flex-col rounded-2xl border border-champagne/50 bg-card p-8 shadow-soft"
            >
              <p className="font-display text-5xl font-semibold text-primary">
                {o.kind === "percent" ? (
                  `${o.value / 100}%`
                ) : (
                  <DisplayMoney amountMinor={o.value} currency="PHP" />
                )}
              </p>
              <h2 className="mt-4 text-xl font-semibold">{o.label}</h2>
              <p className="mt-2 text-sm text-muted-foreground">{o.description}</p>
              <dl className="mt-6 space-y-1 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Code</dt>
                  <dd className="font-mono font-bold">{o.code}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Minimum stay</dt>
                  <dd className="font-semibold">
                    {o.minNights} night{o.minNights === 1 ? "" : "s"}
                  </dd>
                </div>
                {o.endsOn && (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Valid until</dt>
                    <dd className="font-semibold">{formatDate(o.endsOn)}</dd>
                  </div>
                )}
              </dl>
              {o.isDemo && (
                <p className="mt-4 text-xs font-semibold text-muted-foreground">
                  Sample offer for testing
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
