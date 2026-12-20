import { Link } from "@tanstack/react-router";
import { CalendarCheck, Compass, Heart, UserRound, MessageCircle } from "lucide-react";

const TABS = [
  { to: "/search", label: "Explore", icon: Compass },
  { to: "/account/wishlist", label: "Wishlist", icon: Heart },
  { to: "/account/bookings", label: "Bookings", icon: CalendarCheck },
  { to: "/account/messages", label: "Messages", icon: MessageCircle },
  { to: "/account/profile", label: "Profile", icon: UserRound },
] as const;

export function MobileTabs() {
  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/97 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
    >
      <ul className="grid grid-cols-5">
        {TABS.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <Link
              to={to}
              className="flex min-h-14 flex-col items-center justify-center gap-1 text-[0.68rem] font-semibold text-muted-foreground"
              activeProps={{ className: "text-primary", "aria-current": "page" }}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
