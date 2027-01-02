import { render, screen } from "@testing-library/react";
import type { AnchorHTMLAttributes } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

import { AccountDashboard } from "@/components/account/AccountDashboard";

describe("AccountDashboard", () => {
  it("offers working shortcuts to every existing renter account area", () => {
    render(<AccountDashboard />);

    expect(screen.getByRole("heading", { name: "Account overview" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Bookings/ })).toHaveAttribute(
      "href",
      "/account/bookings",
    );
    expect(screen.getByRole("link", { name: /Stay activity/ })).toHaveAttribute(
      "href",
      "/account/updates",
    );
    expect(screen.getByRole("link", { name: /Messages/ })).toHaveAttribute(
      "href",
      "/account/messages",
    );
    expect(screen.getByRole("link", { name: /Saved stays/ })).toHaveAttribute(
      "href",
      "/account/wishlist",
    );
    expect(screen.getByRole("link", { name: /Payment activity/ })).toHaveAttribute(
      "href",
      "/account/payments",
    );
    expect(screen.getByRole("link", { name: /Profile and security/ })).toHaveAttribute(
      "href",
      "/account/profile",
    );
    expect(screen.getByRole("link", { name: /Become a host/ })).toHaveAttribute(
      "href",
      "/account/vendor-application",
    );
    expect(screen.getByRole("link", { name: /Find a stay/ })).toHaveAttribute("href", "/search");
  });
});
