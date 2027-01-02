import {
  ArrowRight,
  CalendarDays,
  CreditCard,
  Heart,
  MessageCircle,
  BellRing,
  Search,
  ShieldCheck,
  Store,
  UserRound,
} from "lucide-react";
import { Link } from "@tanstack/react-router";

const accountLinks = [
  {
    to: "/account/bookings",
    title: "Bookings",
    description: "Review your upcoming and past stays.",
    icon: CalendarDays,
  },
  {
    to: "/account/updates",
    title: "Stay activity",
    description: "Review booking and check-in updates recorded for your stays.",
    icon: BellRing,
  },
  {
    to: "/account/messages",
    title: "Messages",
    description: "Continue conversations about your stays.",
    icon: MessageCircle,
  },
  {
    to: "/account/wishlist",
    title: "Saved stays",
    description: "Return to the homes you want to remember.",
    icon: Heart,
  },
  {
    to: "/account/payments",
    title: "Payment activity",
    description: "Review payment entries recorded against your bookings.",
    icon: CreditCard,
  },
  {
    to: "/account/profile",
    title: "Profile and security",
    description: "Update your contact details and sign-in security.",
    icon: ShieldCheck,
  },
  {
    to: "/account/vendor-application",
    title: "Become a host",
    description:
      "Apply to offer a stay; approval is reviewed separately from marketplace activation.",
    icon: Store,
  },
] as const;

export function AccountDashboard() {
  return (
    <div className="container-page py-10 pb-28">
      <p className="eyebrow">Your account</p>
      <h1 className="mt-2 text-4xl font-semibold">Account overview</h1>
      <p className="mt-3 max-w-2xl text-muted-foreground">
        Manage your stays, conversations, saved homes, and account security from one place.
      </p>

      <section aria-labelledby="account-shortcuts" className="mt-8">
        <h2 id="account-shortcuts" className="sr-only">
          Account shortcuts
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {accountLinks.map(({ to, title, description, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className="group flex min-h-36 items-start justify-between gap-4 rounded-2xl border border-border bg-card p-5 shadow-soft transition-colors hover:border-primary/40 hover:bg-card/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <span className="flex min-w-0 gap-4">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                  <Icon aria-hidden="true" className="h-5 w-5" />
                </span>
                <span>
                  <span className="block font-semibold">{title}</span>
                  <span className="mt-1 block text-sm leading-relaxed text-muted-foreground">
                    {description}
                  </span>
                </span>
              </span>
              <ArrowRight
                aria-hidden="true"
                className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-1"
              />
            </Link>
          ))}
        </div>
      </section>

      <section
        aria-labelledby="account-find-stay"
        className="mt-8 flex flex-wrap items-center justify-between gap-5 rounded-2xl bg-navy p-6 text-navy-foreground sm:p-8"
      >
        <div>
          <h2 id="account-find-stay" className="font-display text-2xl">
            Planning your next city break?
          </h2>
          <p className="mt-2 max-w-xl text-sm text-navy-foreground/75">
            Browse thoughtful city homes and compare the full price before you book.
          </p>
        </div>
        <Link
          to="/search"
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-5 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-champagne"
        >
          <Search aria-hidden="true" className="h-4 w-4" />
          Find a stay
          <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      </section>
    </div>
  );
}
