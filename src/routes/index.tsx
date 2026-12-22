import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  CalendarCheck,
  MessageCircle,
  ReceiptText,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { FaqList } from "@/components/stays/FaqList";
import { Newsletter } from "@/components/stays/Newsletter";
import { SearchBar } from "@/components/stays/SearchBar";
import { StayCard } from "@/components/stays/StayCard";
import { formatDate } from "@/lib/format";
import { homeQuery } from "@/lib/queries";
import { DisplayMoney } from "@/components/currency/DisplayMoney";

export const Route = createFileRoute("/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(homeQuery),
  head: () => ({
    meta: [
      { title: "My Urban Staycation — Discover your perfect urban escape" },
      {
        name: "description",
        content:
          "Book premium city apartments, lofts and villas directly. Real availability, itemised totals and a team you can message.",
      },
      { property: "og:title", content: "My Urban Staycation — Discover your perfect urban escape" },
      {
        property: "og:description",
        content:
          "Book premium city apartments, lofts and villas directly. Real availability, itemised totals and a team you can message.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Home,
  errorComponent: () => (
    <div className="container-page py-40 text-center">
      <h1 className="text-3xl">We could not load the homepage</h1>
      <p className="mt-3 text-muted-foreground">Please refresh the page in a moment.</p>
    </div>
  ),
  notFoundComponent: () => <div className="container-page py-40 text-center">Page not found.</div>,
});

const WHY = [
  {
    icon: ReceiptText,
    title: "The full price, first",
    text: "Nightly rates, fees and taxes are itemised before you confirm. The total you see is the total you are quoted.",
  },
  {
    icon: CalendarCheck,
    title: "Dates held while you decide",
    text: "Checkout holds your dates for a short window, so nobody else can take them mid-booking.",
  },
  {
    icon: MessageCircle,
    title: "Book with or without an account",
    text: "Check out as a guest with a private booking link, or sign in to keep every stay in one place.",
  },
  {
    icon: ShieldCheck,
    title: "Clear cancellation terms",
    text: "Every stay shows its cancellation policy up front and saves it with your booking.",
  },
];
const HOW = [
  {
    n: "01",
    title: "Search by city and dates",
    text: "Filter by price, bedrooms, amenities and accessibility to find the right home.",
  },
  {
    n: "02",
    title: "Review the itemised total",
    text: "Choose units and extras, apply a code, and see every line of the price.",
  },
  {
    n: "03",
    title: "Hold your dates and confirm",
    text: "Check out as a guest or with an account. You get a reference and a private booking link.",
  },
];

function SectionHead({
  eyebrow,
  title,
  action,
}: {
  eyebrow: string;
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h2 className="mt-3 max-w-2xl text-3xl font-semibold md:text-[2.6rem] md:leading-tight">
          {title}
        </h2>
      </div>
      {action}
    </div>
  );
}

function Home() {
  const { data } = useSuspenseQuery(homeQuery);
  return (
    <>
      <section className="home-hero relative isolate flex items-center overflow-hidden">
        <img
          src="/hero-dusk.jpg"
          alt="A warmly lit condominium living room with floor-to-ceiling windows over a city skyline at dusk"
          fetchPriority="high"
          className="absolute inset-0 -z-10 h-full w-full object-cover"
        />
        <div className="absolute inset-0 -z-10 bg-linear-to-t from-navy/85 via-navy/25 to-navy/40" />
        <div className="home-hero__content container-page w-full">
          <p className="text-xs font-bold uppercase tracking-[0.3em] text-champagne">
            Your City Escape, Your Perfect Stay.
          </p>
          <h1 className="home-hero__title mt-4 max-w-4xl font-semibold text-navy-foreground">
            Discover Your Perfect Urban Escape
          </h1>
          <SearchBar className="home-hero__search max-w-5xl" />
        </div>
      </section>

      {data.featured.length === 0 && data.destinations.length === 0 ? (
        <section className="container-page mt-20 text-center">
          <Sparkles className="mx-auto h-8 w-8 text-champagne" aria-hidden="true" />
          <h2 className="mt-4 text-3xl font-semibold">Our first stays are being prepared</h2>
          <p className="mx-auto mt-3 max-w-md text-muted-foreground">
            Listings will appear here as soon as they are published. Leave your email below to hear
            when they do.
          </p>
        </section>
      ) : (
        <>
          <section aria-labelledby="featured-title" className="container-page mt-20">
            <SectionHead
              eyebrow="Featured stays"
              title="Handpicked Stays for Your Next Escape"
              action={
                <Button asChild variant="outline" className="rounded-full">
                  <Link to="/search">
                    View all stays <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              }
            />
            <h2 id="featured-title" className="sr-only">
              Featured stays
            </h2>
            <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
              {data.featured.map((s) => (
                <StayCard key={s.slug} stay={s} />
              ))}
            </div>
          </section>

          <section aria-label="Destinations" className="container-page mt-24">
            <SectionHead eyebrow="Destinations" title="Explore Our Destinations" />
            <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {data.destinations.map((d) => (
                <li key={d.slug}>
                  <Link
                    to="/search"
                    search={{ dest: d.slug }}
                    className="group relative block aspect-[4/5] overflow-hidden rounded-2xl bg-navy"
                  >
                    {d.imageUrl && (
                      <img
                        src={d.imageUrl}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover opacity-90 transition-transform duration-700 group-hover:scale-105"
                      />
                    )}
                    <span className="absolute inset-0 bg-linear-to-t from-navy/90 via-navy/10 to-transparent" />
                    <span className="absolute inset-x-0 bottom-0 p-5 text-navy-foreground">
                      <span className="block font-display text-2xl font-semibold">{d.name}</span>
                      <span className="mt-1 block text-xs font-semibold opacity-85">
                        {d.stays} stay{d.stays === 1 ? "" : "s"}
                        {d.region ? ` · ${d.region}` : ""}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <section aria-label="Browse by type" className="container-page mt-24">
            <SectionHead eyebrow="Collections" title="Find Your Perfect Type of Stay" />
            <ul className="flex flex-wrap gap-3">
              {data.collections.map((c) => (
                <li key={c.type}>
                  <Link
                    to="/search"
                    search={{ types: c.type }}
                    className="inline-flex items-center gap-3 rounded-full border border-border bg-card py-2 pl-2 pr-5 text-sm font-semibold transition-colors hover:border-primary"
                  >
                    {c.image && (
                      <img
                        src={c.image}
                        alt=""
                        loading="lazy"
                        className="h-10 w-10 rounded-full object-cover"
                      />
                    )}
                    {c.type}
                    <span className="text-muted-foreground">{c.count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      {data.offers.length > 0 && (
        <section aria-label="Special offers" className="container-page mt-24">
          <SectionHead
            eyebrow="Special offers"
            title="Exclusive Offers and Staycation Deals"
            action={
              <Button asChild variant="outline" className="rounded-full">
                <Link to="/offers">
                  All offers <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
            }
          />
          <ul className="grid gap-5 md:grid-cols-3">
            {data.offers.slice(0, 3).map((o) => (
              <li
                key={o.code}
                className="flex flex-col rounded-2xl border border-champagne/50 bg-card p-7 shadow-soft"
              >
                <p className="font-display text-4xl font-semibold text-primary">
                  {o.kind === "percent" ? (
                    `${o.value / 100}%`
                  ) : (
                    <DisplayMoney amountMinor={o.value} currency="PHP" />
                  )}
                  <span className="ml-2 text-base text-muted-foreground">off</span>
                </p>
                <h3 className="mt-3 text-lg font-semibold">{o.label}</h3>
                <p className="mt-2 text-sm text-muted-foreground">{o.description}</p>
                <p className="mt-5 text-xs text-muted-foreground">
                  Code{" "}
                  <span className="rounded-md bg-accent px-2 py-1 font-mono text-sm font-bold text-foreground">
                    {o.code}
                  </span>
                  {o.endsOn ? ` · until ${formatDate(o.endsOn)}` : ""}
                  {o.isDemo ? " · sample offer" : ""}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.reviews.length > 0 && (
        <section aria-label="Guest reviews" className="mt-24 bg-secondary py-20">
          <div className="container-page">
            <SectionHead eyebrow="Guest reviews" title="What Our Guests Say" />
            <ul className="grid gap-6 md:grid-cols-3">
              {data.reviews.slice(0, 3).map((r) => (
                <li key={r.id} className="flex flex-col rounded-2xl bg-card p-7 shadow-soft">
                  <span className="flex gap-0.5" aria-label={`${r.rating} out of 5`}>
                    {Array.from({ length: 5 }, (_, i) => (
                      <Star
                        key={i}
                        className={
                          i < r.rating
                            ? "h-4 w-4 fill-champagne text-champagne"
                            : "h-4 w-4 text-border"
                        }
                        aria-hidden="true"
                      />
                    ))}
                  </span>
                  {r.title && <h3 className="mt-4 text-xl font-semibold">{r.title}</h3>}
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{r.body}</p>
                  <p className="mt-5 text-xs font-semibold">
                    {r.author}
                    {r.isDemo ? " · sample review" : ""}
                  </p>
                  <Link
                    to="/stays/$slug"
                    params={{ slug: r.staySlug }}
                    className="mt-1 text-xs font-semibold text-primary underline-offset-4 hover:underline"
                  >
                    {r.stayName}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <section aria-label="Why book with us" className="container-page mt-24">
        <SectionHead eyebrow="Why stay with us" title="Why Book Direct With My Urban Staycation" />
        <ul className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {WHY.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent text-primary">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <h3 className="mt-5 text-xl font-semibold">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="How it works" className="container-page mt-24">
        <div className="rounded-3xl bg-navy p-8 text-navy-foreground md:p-14">
          <p className="eyebrow text-champagne">How it works</p>
          <h2 className="mt-3 text-3xl font-semibold md:text-4xl">
            Your Perfect Stay in Three Simple Steps
          </h2>
          <ol className="mt-10 grid gap-10 md:grid-cols-3">
            {HOW.map((h) => (
              <li key={h.n}>
                <span className="font-display text-5xl text-champagne">{h.n}</span>
                <h3 className="mt-4 text-xl font-semibold">{h.title}</h3>
                <p className="mt-2 text-sm leading-relaxed opacity-80">{h.text}</p>
              </li>
            ))}
          </ol>
          <Button asChild size="lg" className="mt-10 rounded-full px-8 font-bold">
            <Link to="/search">
              <Search aria-hidden="true" /> Start searching
            </Link>
          </Button>
        </div>
      </section>

      <section
        aria-label="Questions"
        className="container-page mt-24 grid gap-10 lg:grid-cols-[1fr_1.6fr]"
      >
        <div>
          <p className="eyebrow">Questions</p>
          <h2 className="mt-3 text-3xl font-semibold md:text-4xl">
            Everything You Need to Know Before Your Stay
          </h2>
        </div>
        <FaqList faqs={data.faqs} />
      </section>

      <Newsletter />
    </>
  );
}
