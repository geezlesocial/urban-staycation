import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { FaqList } from "@/components/stays/FaqList";
import { homeQuery } from "@/lib/queries";

export const Route = createFileRoute("/help")({
  loader: ({ context }) => context.queryClient.ensureQueryData(homeQuery),
  head: () => ({
    meta: [
      { title: "Help and FAQ — My Urban Staycation" },
      {
        name: "description",
        content:
          "Answers about booking, holds, pricing, cancellations and accessibility, plus how to message the team.",
      },
      { property: "og:title", content: "Help and FAQ — My Urban Staycation" },
      {
        property: "og:description",
        content:
          "Answers about booking, holds, pricing, cancellations and accessibility, plus how to message the team.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Help,
  errorComponent: () => (
    <div className="container-page py-32 text-center">
      Help could not be loaded. Please refresh.
    </div>
  ),
  notFoundComponent: () => <div className="container-page py-32 text-center">Page not found.</div>,
});

function Help() {
  const { data } = useSuspenseQuery(homeQuery);
  return (
    <div className="container-page grid gap-12 py-14 lg:grid-cols-[1fr_1.6fr]">
      <div>
        <p className="eyebrow">Help</p>
        <h1 className="mt-3 text-4xl font-semibold md:text-5xl">How can we help?</h1>
        <p className="mt-4 text-muted-foreground">
          Search the common questions about booking, prices and cancellations.
        </p>
        <Button asChild className="mt-6 rounded-full">
          <Link to="/search">Browse stays</Link>
        </Button>
      </div>
      <FaqList faqs={data.faqs} />
    </div>
  );
}
