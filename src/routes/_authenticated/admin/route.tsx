import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link, Outlet, redirect, useLocation } from "@tanstack/react-router";
import {
  BarChart3,
  Bell,
  Building2,
  CalendarDays,
  ChevronDown,
  CircleDollarSign,
  FileText,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Shield,
  Star,
  Tag,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import {
  canOpen,
  sectionLabels,
  sections,
  type Section,
  type StaffRole,
  visibleNavigation,
} from "@/lib/admin";
import { getStaff } from "@/lib/admin.functions";
import { GlobalSearch } from "@/components/admin/GlobalSearch";

export const Route = createFileRoute("/_authenticated/admin")({
  beforeLoad: async () => {
    const role = await getStaff();
    if (!role)
      throw redirect({
        to: "/account/profile",
        search: { showAdminAccess: true },
        replace: true,
      });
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

const groupIcons: Record<string, LucideIcon> = {
  Overview: LayoutDashboard,
  "Accommodation management": Building2,
  "Reservation management": CalendarDays,
  "Financial management": CircleDollarSign,
  "Customers and communications": Users,
  "Marketing and growth": Tag,
  "Website and content": FileText,
  "Staff and security": Shield,
  "Reports and analytics": BarChart3,
  "Platform settings": Settings,
};

const sectionIcons: Partial<Record<Section, LucideIcon>> = {
  dashboard: LayoutDashboard,
  bookings: CalendarDays,
  payments: Wallet,
  refunds: CircleDollarSign,
  messages: MessageSquare,
  reviews: Star,
  notifications: Bell,
};

function AdminLinks({
  role,
  collapsed,
  search,
}: {
  role: StaffRole;
  collapsed: boolean;
  search: string;
}) {
  const normalized = search.trim();
  const groups = useMemo(() => visibleNavigation(role, normalized), [role, normalized]);

  if (!groups.length) return <p className="px-3 py-2 text-sm">No sections match that search.</p>;

  return (
    <nav aria-label="Staff desk" className="grid gap-1 text-sm">
      {groups.map((group) => (
        <NavigationGroup
          key={group.label}
          group={group}
          collapsed={collapsed}
          search={normalized}
        />
      ))}
    </nav>
  );
}

function NavigationGroup({
  group,
  collapsed,
  search,
}: {
  group: ReturnType<typeof visibleNavigation>[number];
  collapsed: boolean;
  search: string;
}) {
  const [open, setOpen] = useState(true);
  const GroupIcon = groupIcons[group.label] ?? LayoutDashboard;
  const links = (
    <div className="grid gap-1">
      {group.sections.map((section) => {
        const Icon = sectionIcons[section] ?? GroupIcon;
        return (
          <Link
            key={section}
            to="/admin/$section"
            params={{ section }}
            title={collapsed ? sectionLabels[section] : undefined}
            aria-label={sectionLabels[section]}
            className={`flex min-h-10 items-center gap-3 rounded-lg py-2.5 font-semibold hover:bg-white/10 ${collapsed ? "justify-center px-2" : "px-3"}`}
            activeProps={{ className: "bg-primary text-primary-foreground hover:bg-primary" }}
          >
            <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span className={collapsed ? "sr-only" : ""}>{sectionLabels[section]}</span>
          </Link>
        );
      })}
    </div>
  );
  if (collapsed) return <div>{links}</div>;
  return (
    <details
      open={Boolean(search) || open}
      onToggle={(event) => {
        if (!search) setOpen(event.currentTarget.open);
      }}
      className="group/nav"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-md px-3 py-2 text-[0.68rem] font-bold uppercase tracking-[0.12em] text-champagne/90 hover:bg-white/10 [&::-webkit-details-marker]:hidden">
        <span>{group.label}</span>
        <ChevronDown className="h-3.5 w-3.5 transition-transform group-open/nav:rotate-180" />
      </summary>
      {links}
    </details>
  );
}

function Desk() {
  const { role, userId } = Route.useRouteContext();
  const { user, signOut } = useAuth();
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState("");
  const [environment, setEnvironment] = useState("Checking host");

  useEffect(() => {
    const host = window.location.hostname;
    const local = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
    setEnvironment(local ? `Local development · ${host}` : `Hosted · ${host}`);
  }, []);

  if (user?.id !== userId) return null;

  const activeSection = sections.find((section) => pathname.endsWith(`/admin/${section}`));
  const currentTitle = activeSection ? sectionLabels[activeSection] : "Dashboard";
  const candidates: Array<{ section: Section; label: string }> = [
    { section: "properties", label: "Manage properties" },
    { section: "content", label: "Website content" },
    { section: "messages", label: "Open inbox" },
  ];
  const quickLinks = candidates.filter((item) => canOpen(role, item.section));

  return (
    <div
      className={`container-page grid min-h-[80vh] items-start gap-4 py-4 ${collapsed ? "lg:grid-cols-[4.5rem_minmax(0,1fr)]" : "lg:grid-cols-[16rem_minmax(0,1fr)]"}`}
    >
      <aside className="rounded-2xl bg-navy p-3 text-navy-foreground lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:overflow-auto">
        <div className="hidden lg:block">
          <div
            className={`flex items-center ${collapsed ? "justify-center" : "justify-between px-2"}`}
          >
            {!collapsed && (
              <p className="py-3 text-xs font-bold uppercase tracking-widest text-champagne">
                Staff desk · {role}
              </p>
            )}
            <button
              type="button"
              aria-label={collapsed ? "Expand admin sidebar" : "Collapse admin sidebar"}
              aria-expanded={!collapsed}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="grid h-9 w-9 place-items-center rounded-md hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-champagne"
              onClick={() => setCollapsed((value) => !value)}
            >
              {collapsed ? (
                <PanelLeftOpen aria-hidden="true" className="h-4 w-4" />
              ) : (
                <PanelLeftClose aria-hidden="true" className="h-4 w-4" />
              )}
            </button>
          </div>
          {!collapsed && (
            <label className="relative my-2 block">
              <span className="sr-only">Find an admin section</span>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Find a section"
                className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder:text-white/65 focus-visible:outline focus-visible:outline-2 focus-visible:outline-champagne"
              />
            </label>
          )}
          <AdminLinks role={role} collapsed={collapsed} search={search} />
        </div>

        <details key={pathname} className="lg:hidden">
          <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 px-2 py-2 font-bold [&::-webkit-details-marker]:hidden">
            <span>Staff menu · {role}</span>
            <ChevronDown aria-hidden="true" className="h-4 w-4" />
          </summary>
          <label className="relative my-2 block">
            <span className="sr-only">Find an admin section</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Find a section"
              className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder:text-white/65 focus-visible:outline focus-visible:outline-2 focus-visible:outline-champagne"
            />
          </label>
          <AdminLinks role={role} collapsed={false} search={search} />
        </details>
      </aside>

      <div className="min-w-0 pb-20">
        <header className="mb-5 grid gap-3 rounded-2xl border bg-card p-3 shadow-sm sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <nav aria-label="Breadcrumb" className="min-w-0 text-sm">
              <ol className="flex flex-wrap items-center gap-2">
                <li>
                  <Link
                    to="/admin/$section"
                    params={{ section: "dashboard" }}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    Admin
                  </Link>
                </li>
                <li aria-hidden="true" className="text-muted-foreground">
                  /
                </li>
                <li aria-current="page" className="font-semibold">
                  {currentTitle}
                </li>
              </ol>
            </nav>
            <p
              className="max-w-full truncate rounded-full border px-3 py-1 text-xs text-muted-foreground"
              title={environment}
            >
              {environment}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
            <nav aria-label="Quick admin links" className="flex flex-wrap gap-2">
              {quickLinks.map((item) => (
                <Link
                  key={item.section}
                  to="/admin/$section"
                  params={{ section: item.section }}
                  className="rounded-full border px-3 py-2 text-sm font-semibold hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                  {item.label}
                </Link>
              ))}
              {canOpen(role, "notifications") && (
                <Link
                  to="/admin/$section"
                  params={{ section: "notifications" }}
                  className="rounded-full border px-3 py-2 text-sm font-semibold hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                  Booking queue
                </Link>
              )}
            </nav>

            {(role === "owner" || role === "admin") && <GlobalSearch role={role} />}

            <details className="relative">
              <summary className="flex min-h-10 max-w-[min(18rem,80vw)] cursor-pointer list-none items-center gap-2 rounded-full border px-3 py-2 text-sm font-semibold hover:bg-muted [&::-webkit-details-marker]:hidden">
                <span className="max-w-48 truncate">{user.email ?? "Staff account"}</span>
                <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
              </summary>
              <div className="absolute right-0 z-20 mt-2 grid min-w-48 gap-2 rounded-xl border bg-card p-3 shadow-lg">
                <p className="text-xs text-muted-foreground">Signed in as {role}</p>
                <button
                  type="button"
                  onClick={() => void signOut()}
                  className="flex min-h-10 items-center gap-2 rounded-lg px-2 text-left text-sm font-semibold hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <LogOut aria-hidden="true" className="h-4 w-4" />
                  Sign out
                </button>
              </div>
            </details>
          </div>
        </header>
        <Outlet />
      </div>
    </div>
  );
}
