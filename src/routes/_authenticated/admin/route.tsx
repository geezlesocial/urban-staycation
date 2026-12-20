import { createFileRoute, Link, Outlet, redirect, useLocation } from "@tanstack/react-router";
import { canOpen, sections } from "@/lib/admin";
import { getStaff } from "@/lib/admin.functions";
import { useAuth } from "@/hooks/use-auth";

export const Route = createFileRoute("/_authenticated/admin")({
  beforeLoad: async () => {
    const role = await getStaff();
    if (!role) throw redirect({ to: "/account/bookings", replace: true });
    return { role };
  },
  head: () => ({
    meta: [
      { title: "Staff desk — My Urban Staycation" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: Desk,
});

function Desk() {
  const { role, userId } = Route.useRouteContext();
  const { user } = useAuth();
  const { pathname } = useLocation();
  if (user?.id !== userId) return null;
  const nav = (
    <nav aria-label="Staff desk" className="grid gap-1 text-sm">
      {sections
        .filter((section) => canOpen(role, section))
        .map((section) => (
          <Link
            key={section}
            to="/admin/$section"
            params={{ section }}
            className="rounded-lg px-4 py-2.5 font-semibold capitalize hover:bg-white/10"
            activeProps={{ className: "bg-primary text-primary-foreground" }}
          >
            {section.replace("-", " ")}
          </Link>
        ))}
    </nav>
  );
  return (
    <div className="container-page grid min-h-[80vh] items-start gap-6 py-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <aside className="rounded-2xl bg-navy p-3 text-navy-foreground lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:overflow-auto">
        <div className="hidden lg:block">
          <p className="px-4 py-3 text-xs font-bold uppercase tracking-widest text-champagne">
            Staff desk · {role}
          </p>
          {nav}
        </div>
        <details key={pathname} className="lg:hidden">
          <summary className="cursor-pointer px-3 py-2 font-bold">Staff menu · {role}</summary>
          {nav}
        </details>
      </aside>
      <div className="min-w-0 pb-20">
        <Outlet />
      </div>
    </div>
  );
}
