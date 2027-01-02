import { useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { QuoteLines } from "@/components/stays/BookingPanel";
import { useAuth } from "@/hooks/use-auth";
import { startHold } from "@/lib/booking.functions";
import { getQuote } from "@/lib/catalog.functions";
import { formatDate, ISO_DATE } from "@/lib/format";
import { stayQuery } from "@/lib/queries";
import { csv } from "@/lib/search-params";

type CheckoutSearch = {
  slug?: string;
  in?: string;
  out?: string;
  adults?: number;
  children?: number;
  infants?: number;
  units?: string;
  addons?: string;
  promo?: string;
};
const s = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 400) : undefined);
const n = (v: unknown) => {
  const x = Number(v);
  return Number.isInteger(x) && x >= 0 && x <= 16 ? x : undefined;
};

export const Route = createFileRoute("/checkout")({
  validateSearch: (q: Record<string, unknown>): CheckoutSearch => {
    const out: CheckoutSearch = {};
    const slug = s(q["slug"]);
    if (slug) out.slug = slug;
    const a = s(q["in"]);
    if (a && ISO_DATE.test(a)) out.in = a;
    const d = s(q["out"]);
    if (d && ISO_DATE.test(d)) out.out = d;
    const adults = n(q["adults"]);
    if (adults) out.adults = adults;
    const children = n(q["children"]);
    if (children) out.children = children;
    const infants = n(q["infants"]);
    if (infants) out.infants = infants;
    const units = s(q["units"]);
    if (units) out.units = units;
    const addons = s(q["addons"]);
    if (addons) out.addons = addons;
    const promo = s(q["promo"]);
    if (promo) out.promo = promo;
    return out;
  },
  head: () => ({
    meta: [
      { title: "Checkout — My Urban Staycation" },
      { name: "description", content: "Review your stay and hold your dates." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Checkout,
});

function Checkout() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const { user } = useAuth();
  const quoteFn = useServerFn(getQuote);
  const holdFn = useServerFn(startHold);
  const complete = Boolean(search.slug && search.in && search.out && search.units);
  const req = {
    slug: search.slug ?? "",
    unitIds: csv(search.units),
    arrival: search.in ?? "",
    departure: search.out ?? "",
    adults: search.adults ?? 1,
    children: search.children ?? 0,
    infants: search.infants ?? 0,
    addonIds: csv(search.addons),
    ...(search.promo ? { promoCode: search.promo } : {}),
  };
  const stay = useQuery({ ...stayQuery(search.slug ?? ""), enabled: complete });
  const quote = useQuery({
    queryKey: ["quote", "checkout", req],
    queryFn: () => quoteFn({ data: req }),
    enabled: complete,
  });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [requests, setRequests] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const hold = useMutation({
    mutationFn: () =>
      holdFn({
        data: {
          ...req,
          guestName: name.trim(),
          guestEmail: (email || user?.email || "").trim(),
          ...(phone.trim() ? { guestPhone: phone.trim() } : {}),
          ...(requests.trim() ? { specialRequests: requests.trim() } : {}),
        },
      }),
    onSuccess: (r) => {
      if (r.ok)
        void navigate({
          to: "/booking/$reference",
          params: { reference: r.reference },
          search: r.token ? { t: r.token } : {},
        });
    },
  });

  if (!complete) {
    return (
      <div className="container-page py-32 text-center">
        <h1 className="text-3xl">Nothing to check out yet</h1>
        <p className="mt-3 text-muted-foreground">Choose a stay, dates and a unit first.</p>
        <Button asChild className="mt-6 rounded-full">
          <Link to="/search">Browse stays</Link>
        </Button>
      </div>
    );
  }
  const emailValue = email || user?.email || "";
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (name.trim().length < 2) errs["name"] = "Enter the lead guest's full name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue))
      errs["email"] = "Enter a valid email address.";
    setErrors(errs);
    if (Object.keys(errs).length === 0) hold.mutate();
  };
  const failure =
    hold.data && !hold.data.ok
      ? hold.data.message
      : hold.isError
        ? "We could not hold those dates. Please try again."
        : null;

  return (
    <div className="container-page grid gap-10 py-10 pb-28 lg:grid-cols-[1fr_24rem]">
      <div>
        <p className="eyebrow">Checkout</p>
        <h1 className="mt-2 text-4xl font-semibold">Hold your dates</h1>
        <p className="mt-3 max-w-xl text-muted-foreground">
          Continuing holds these dates for you for a short time. Nothing is charged at this step.
        </p>
        {!user && (
          <p className="mt-4 rounded-xl bg-secondary p-4 text-sm">
            Checking out as a guest.{" "}
            <Link to="/auth" className="font-semibold text-primary underline underline-offset-4">
              Sign in
            </Link>{" "}
            first to keep this booking in your account.
          </p>
        )}
        <form noValidate onSubmit={submit} className="mt-8 grid max-w-xl gap-5">
          <div>
            <Label htmlFor="g-name">Lead guest full name</Label>
            <Input
              id="g-name"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={errors["name"] ? true : undefined}
              aria-describedby={errors["name"] ? "g-name-e" : undefined}
              className="mt-1.5 h-12 bg-card"
            />
            {errors["name"] && (
              <p id="g-name-e" role="alert" className="mt-1 text-sm font-semibold text-destructive">
                {errors["name"]}
              </p>
            )}
          </div>
          <div>
            <Label htmlFor="g-email">Email</Label>
            <Input
              id="g-email"
              type="email"
              autoComplete="email"
              value={emailValue}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={errors["email"] ? true : undefined}
              aria-describedby={errors["email"] ? "g-email-e" : undefined}
              className="mt-1.5 h-12 bg-card"
            />
            {errors["email"] && (
              <p
                id="g-email-e"
                role="alert"
                className="mt-1 text-sm font-semibold text-destructive"
              >
                {errors["email"]}
              </p>
            )}
          </div>
          <div>
            <Label htmlFor="g-phone">Phone (optional)</Label>
            <Input
              id="g-phone"
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="mt-1.5 h-12 bg-card"
            />
          </div>
          <div>
            <Label htmlFor="g-req">Special requests (optional)</Label>
            <Textarea
              id="g-req"
              value={requests}
              onChange={(e) => setRequests(e.target.value)}
              maxLength={1000}
              rows={4}
              className="mt-1.5 bg-card"
            />
          </div>
          {failure && (
            <p
              role="alert"
              className="rounded-xl bg-destructive/10 p-4 text-sm font-semibold text-destructive"
            >
              {failure}
            </p>
          )}
          <Button
            type="submit"
            size="lg"
            className="h-12 rounded-xl text-base font-bold"
            disabled={hold.isPending || !quote.data?.ok}
          >
            {hold.isPending ? "Holding your dates…" : "Hold my dates"}
          </Button>
        </form>
      </div>
      <aside
        aria-label="Your stay"
        className="h-fit rounded-2xl border border-border bg-card p-6 shadow-soft lg:sticky lg:top-24"
      >
        {stay.data ? (
          <>
            {stay.data.coverImage && (
              <img
                src={stay.data.coverImage}
                alt=""
                className="aspect-[16/9] w-full rounded-xl object-cover"
              />
            )}
            <h2 className="mt-4 text-2xl font-semibold">{stay.data.name}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {formatDate(req.arrival)} to {formatDate(req.departure)} · {req.adults + req.children}{" "}
              guest{req.adults + req.children === 1 ? "" : "s"}
            </p>
          </>
        ) : (
          <Skeleton className="h-40 w-full" />
        )}
        <div className="mt-5 border-t border-border pt-5">
          {quote.isPending ? (
            <div className="space-y-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          ) : quote.data?.ok ? (
            <QuoteLines quote={quote.data.quote} />
          ) : (
            <p role="alert" className="text-sm font-semibold text-destructive">
              {quote.data?.message ?? "The price could not be calculated."}{" "}
              <Link to="/stays/$slug" params={{ slug: req.slug }} className="underline">
                Go back to the stay
              </Link>
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}
