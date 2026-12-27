import { useEffect, useState } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Menu, UserRound } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useAuth } from "@/hooks/use-auth";
import { announcementQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { CurrencySelector } from "@/components/currency/CurrencySelector";

const NAV = [
  { to: "/search", label: "Stays" },
  { to: "/offers", label: "Offers" },
  { to: "/blog", label: "Stories" },
  { to: "/help", label: "Help" },
] as const;
const ACCOUNT = [
  { to: "/account", label: "Account overview" },
  { to: "/account/bookings", label: "Bookings" },
  { to: "/account/updates", label: "Stay activity" },
  { to: "/account/messages", label: "Messages" },
  { to: "/account/wishlist", label: "Wishlist" },
  { to: "/account/payments", label: "Payment activity" },
  { to: "/account/profile", label: "Profile" },
] as const;

export function SiteHeader() {
  const { pathname } = useLocation();
  const { user, signOut, isStaff } = useAuth();
  const account = isStaff ? [...ACCOUNT, { to: "/admin", label: "Staff desk" } as const] : ACCOUNT;
  const { data: announcement } = useQuery(announcementQuery);
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  const overHero = pathname === "/" && !scrolled;

  return (
    <header className={cn("top-0 z-40 w-full", pathname === "/" ? "fixed" : "sticky")}>
      {announcement && (
        <div
          className="bg-navy px-4 py-2 text-center text-xs font-medium text-navy-foreground"
          role="status"
        >
          {announcement.message}
          {announcement.linkUrl && (
            <a className="ml-2 underline underline-offset-2" href={announcement.linkUrl}>
              {announcement.linkLabel ?? "Learn more"}
            </a>
          )}
        </div>
      )}
      <div
        className={cn(
          "transition-colors duration-300",
          overHero
            ? "bg-linear-to-b from-navy/70 to-transparent text-navy-foreground"
            : "border-b border-border bg-background/95 text-foreground backdrop-blur-md",
        )}
      >
        <div className="container-page flex h-16 items-center justify-between gap-4">
          <Link to="/" aria-label="My Urban Staycation home" className="rounded-md">
            <Logo />
          </Link>
          <nav aria-label="Main" className="hidden items-center gap-8 md:flex">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                className="text-sm font-semibold opacity-90 transition-opacity hover:opacity-100"
                activeProps={{
                  className: "underline decoration-champagne decoration-2 underline-offset-8",
                }}
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-2">
            <div className="hidden md:block">
              <CurrencySelector overHero={overHero} />
            </div>
            {user ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className={cn(
                      "hidden gap-2 rounded-full md:inline-flex",
                      overHero &&
                        "border-navy-foreground/50 bg-transparent text-navy-foreground hover:bg-navy-foreground/15 hover:text-navy-foreground",
                    )}
                  >
                    <UserRound className="h-4 w-4" aria-hidden="true" /> Account
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">
                    {user.email}
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {account.map((a) => (
                    <DropdownMenuItem key={a.to} asChild>
                      <Link to={a.to}>{a.label}</Link>
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => void signOut()}>Sign out</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button asChild size="sm" className="hidden rounded-full px-5 md:inline-flex">
                <Link to="/auth">Sign in</Link>
              </Button>
            )}
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn(
                    "md:hidden",
                    overHero &&
                      "text-navy-foreground hover:bg-navy-foreground/15 hover:text-navy-foreground",
                  )}
                  aria-label="Open menu"
                >
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="w-80 bg-background">
                <SheetHeader>
                  <SheetTitle className="text-left">
                    <Logo />
                  </SheetTitle>
                </SheetHeader>
                <nav aria-label="Menu" className="mt-4 flex flex-col px-4">
                  <div className="border-b border-border py-3">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Display currency
                    </p>
                    <CurrencySelector compact />
                  </div>
                  {NAV.map((n) => (
                    <Link
                      key={n.to}
                      to={n.to}
                      onClick={() => setOpen(false)}
                      className="border-b border-border py-4 font-display text-xl"
                    >
                      {n.label}
                    </Link>
                  ))}
                  {user ? (
                    <>
                      {account.map((a) => (
                        <Link
                          key={a.to}
                          to={a.to}
                          onClick={() => setOpen(false)}
                          className="border-b border-border py-3 text-sm font-semibold"
                        >
                          {a.label}
                        </Link>
                      ))}
                      <Button
                        variant="outline"
                        className="mt-6"
                        onClick={() => {
                          setOpen(false);
                          void signOut();
                        }}
                      >
                        Sign out
                      </Button>
                    </>
                  ) : (
                    <Button asChild className="mt-6">
                      <Link to="/auth" onClick={() => setOpen(false)}>
                        Sign in or create account
                      </Link>
                    </Button>
                  )}
                </nav>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </div>
    </header>
  );
}
