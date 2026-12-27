import { Link } from "@tanstack/react-router";
import { Logo } from "@/components/brand/Logo";

export function SiteFooter() {
  return (
    <footer className="mt-24 bg-navy text-navy-foreground">
      <div className="container-page grid gap-10 py-14 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <Logo />
          <p className="mt-5 max-w-sm text-sm leading-relaxed opacity-80">
            Thoughtfully kept city homes, booked directly. See the full price before you confirm,
            and talk to the team that looks after your stay.
          </p>
        </div>
        <nav aria-label="Explore" className="flex flex-col gap-3 text-sm">
          <p className="eyebrow text-champagne">Explore</p>
          <Link to="/search" className="opacity-85 hover:opacity-100">
            All stays
          </Link>
          <Link to="/offers" className="opacity-85 hover:opacity-100">
            Special offers
          </Link>
          <Link to="/blog" className="opacity-85 hover:opacity-100">
            Stories and guides
          </Link>
          <Link to="/help" className="opacity-85 hover:opacity-100">
            Help and FAQ
          </Link>
        </nav>
        <nav aria-label="Your account" className="flex flex-col gap-3 text-sm">
          <p className="eyebrow text-champagne">Your account</p>
          <Link to="/account" className="opacity-85 hover:opacity-100">
            Account overview
          </Link>
          <Link to="/account/bookings" className="opacity-85 hover:opacity-100">
            Bookings
          </Link>
          <Link to="/account/messages" className="opacity-85 hover:opacity-100">
            Messages
          </Link>
          <Link to="/account/wishlist" className="opacity-85 hover:opacity-100">
            Wishlist
          </Link>
          <Link to="/account/profile" className="opacity-85 hover:opacity-100">
            Profile
          </Link>
        </nav>
      </div>
      <div className="border-t border-navy-foreground/15">
        <p className="container-page py-5 pb-24 text-xs opacity-70 md:pb-5">
          © {new Date().getFullYear()} My Urban Staycation. All rights reserved.
        </p>
      </div>
    </footer>
  );
}
