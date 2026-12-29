import { useMemo, useState } from "react";
import { createFileRoute, Link, Outlet, redirect, useLocation } from "@tanstack/react-router";
import {
  BarChart3,
  Bell,
  Building2,
  CalendarDays,
  ChevronDown,
  CircleDollarSign,
  ExternalLink,
  FileText,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Shield,
  Star,
  Tag,
  Users,
  Wallet,
  Store,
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
import { describeAdminEnvironment } from "@/lib/admin-environment";
import { Logo, Monogram } from "@/components/brand/Logo";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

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
  onNavigate,
}: {
  role: StaffRole;
  collapsed: boolean;
  search: string;
  onNavigate?: () => void;
}) {
  const normalized = search.trim();
  const groups = useMemo(() => visibleNavigation(role, normalized), [role, normalized]);
  const showVendorApplications =
    (role === "owner" || role === "admin") &&
    (!normalized || "vendor applications".includes(normalized.toLocaleLowerCase()));

  if (!groups.length && !showVendorApplications)
    return <p className="px-3 py-2 text-sm">No sections match that search.</p>;

  return (
    <nav aria-label="Staff desk" className="grid gap-1 text-sm">
      {groups.map((group) => (
        <NavigationGroup
          key={group.label}
          group={group}
          collapsed={collapsed}
          search={normalized}
          {...(onNavigate ? { onNavigate } : {})}
        />
      ))}
      {showVendorApplications && (
        <Link
          to="/admin/vendor-applications"
          title={collapsed ? "Vendor applications" : undefined}
          aria-label="Vendor applications"
          className={`flex min-h-10 items-center gap-3 rounded-lg py-2.5 font-semibold hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-champagne ${collapsed ? "justify-center px-2" : "px-3"}`}
          activeProps={{ className: "bg-primary text-primary-foreground hover:bg-primary" }}
          onClick={onNavigate}
        >
          <Store aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span className={collapsed ? "sr-only" : ""}>Vendor applications</span>
        </Link>
      )}
    </nav>
  );
}

function NavigationGroup({
  group,
  collapsed,
  search,
  onNavigate,
}: {
  group: ReturnType<typeof visibleNavigation>[number];
  collapsed: boolean;
  search: string;
  onNavigate?: () => void;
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
            onClick={onNavigate}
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
  const environment = describeAdminEnvironment(
    import.meta.env["VITE_SUPABASE_URL"],
    import.meta.env.DEV,
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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
    <div className="min-h-[100dvh] bg-background text-foreground lg:grid lg:grid-cols-[auto_minmax(0,1fr)]">
      <aside
        className={`sticky top-0 hidden h-dvh shrink-0 flex-col overflow-hidden border-r border-white/10 bg-navy p-3 text-navy-foreground lg:flex ${collapsed ? "w-[4.75rem]" : "w-64"}`}
      >
        <div
          className={`flex min-h-14 shrink-0 items-center ${collapsed ? "justify-center" : "justify-between px-2"}`}
        >
          {!collapsed && <Logo className="text-white" />}
          {collapsed && <Monogram className="text-white" />}
          <button
            type="button"
            aria-label={collapsed ? "Expand admin sidebar" : "Collapse admin sidebar"}
            aria-expanded={!collapsed}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-md hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-champagne"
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
          <label className="relative my-3 block">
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
        <div
          aria-label="Staff desk sections"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          role="region"
          tabIndex={0}
        >
          <AdminLinks role={role} collapsed={collapsed} search={search} />
        </div>
        <Link
          to="/"
          aria-label="View public website"
          title={collapsed ? "View public website" : undefined}
          className={`mt-3 flex min-h-10 shrink-0 items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-sm font-semibold hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-champagne ${collapsed ? "justify-center px-2" : ""}`}
        >
          <Home aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span className={collapsed ? "sr-only" : ""}>Public website</span>
          {!collapsed && <ExternalLink aria-hidden="true" className="ml-auto h-3.5 w-3.5" />}
        </Link>
      </aside>

      <div className="flex min-h-[100dvh] min-w-0 flex-col">
        <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
          <header className="sticky top-0 z-40 grid gap-3 border-b bg-card/95 px-3 py-3 shadow-sm backdrop-blur sm:px-5 xl:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <SheetTrigger asChild>
                <button
                  type="button"
                  aria-label="Open admin navigation"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary lg:hidden"
                >
                  <Menu aria-hidden="true" className="h-5 w-5" />
                </button>
              </SheetTrigger>
              <Link
                to="/admin/$section"
                params={{ section: "dashboard" }}
                className="hidden shrink-0 sm:block"
              >
                <Logo />
              </Link>
              <nav aria-label="Breadcrumb" className="min-w-0 flex-1 text-sm">
                <ol className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <li className="text-muted-foreground">Staff desk · {role}</li>
                  <li aria-hidden="true" className="text-muted-foreground">
                    /
                  </li>
                  <li aria-current="page" className="truncate font-semibold">
                    {currentTitle}
                  </li>
                </ol>
              </nav>
              <p
                className="hidden max-w-56 truncate rounded-full border px-3 py-1.5 text-xs text-muted-foreground xl:block"
                title={environment}
              >
                {environment}
              </p>
              <Link
                to="/"
                aria-label="View public website"
                title="View public website"
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full border hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
              >
                <ExternalLink aria-hidden="true" className="h-4 w-4" />
              </Link>
              <details className="relative shrink-0">
                <summary className="flex min-h-10 max-w-[min(13rem,42vw)] cursor-pointer list-none items-center gap-2 rounded-full border px-3 py-2 text-sm font-semibold hover:bg-muted [&::-webkit-details-marker]:hidden">
                  <span className="max-w-36 truncate">{user.email ?? "Staff account"}</span>
                  <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
                </summary>
                <div className="absolute right-0 z-50 mt-2 grid min-w-52 gap-1 rounded-xl border bg-card p-2 shadow-xl">
                  <p className="px-2 py-1 text-xs text-muted-foreground">Signed in as {role}</p>
                  <Link
                    to="/account/profile"
                    className="flex min-h-10 items-center rounded-lg px-2 text-sm font-semibold hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    Account and security
                  </Link>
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

            <div className="flex min-w-0 flex-wrap items-center gap-2 border-t pt-3">
              {(role === "owner" || role === "admin") && (
                <div className="min-w-0 flex-[1_1_16rem]">
                  <GlobalSearch role={role} />
                </div>
              )}
              {canOpen(role, "messages") && (
                <Link
                  to="/admin/$section"
                  params={{ section: "messages" }}
                  aria-label="Open messages"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full border hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <MessageSquare aria-hidden="true" className="h-4 w-4" />
                </Link>
              )}
              {canOpen(role, "notifications") && (
                <Link
                  to="/admin/$section"
                  params={{ section: "notifications" }}
                  aria-label="Open notifications"
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full border hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <Bell aria-hidden="true" className="h-4 w-4" />
                </Link>
              )}
              <nav
                aria-label="Quick admin access"
                className="flex min-w-0 flex-1 flex-wrap justify-end gap-2"
              >
                {quickLinks.map((item) => (
                  <Link
                    key={item.section}
                    to="/admin/$section"
                    params={{ section: item.section }}
                    className="min-h-10 rounded-full border px-3 py-2 text-sm font-semibold hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    {item.label}
                  </Link>
                ))}
              </nav>
            </div>
            <p className="truncate text-xs text-muted-foreground xl:hidden" title={environment}>
              Environment: {environment}
            </p>
          </header>

          <SheetContent
            side="left"
            className="w-[min(22rem,88vw)] overflow-y-auto border-white/10 bg-navy p-4 text-navy-foreground"
          >
            <SheetHeader className="mb-4 pr-8 text-left">
              <SheetTitle className="text-white">Staff desk · {role}</SheetTitle>
              <SheetDescription className="text-white/70">
                Administrative sections available to your role.
              </SheetDescription>
            </SheetHeader>
            <label className="relative my-3 block">
              <span className="sr-only">Find an admin section</span>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Find a section"
                className="h-10 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-sm text-white placeholder:text-white/65 focus-visible:outline focus-visible:outline-2 focus-visible:outline-champagne"
              />
            </label>
            <AdminLinks
              role={role}
              collapsed={false}
              search={search}
              onNavigate={() => setMobileMenuOpen(false)}
            />
            <Link
              to="/"
              onClick={() => setMobileMenuOpen(false)}
              className="mt-4 flex min-h-10 items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-sm font-semibold hover:bg-white/10"
            >
              <Home aria-hidden="true" className="h-4 w-4" />
              View public website
            </Link>
          </SheetContent>
        </Sheet>

        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 xl:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
