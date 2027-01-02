import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { adminSearchTerm, canOpen, sections } from "@/lib/admin";
import { Panel } from "@/components/admin/Panel";

export const Route = createFileRoute("/_authenticated/admin/$section")({
  validateSearch: (search: Record<string, unknown>): { q?: string } => {
    if (typeof search["q"] !== "string") return {};
    const parsed = adminSearchTerm.safeParse(search["q"]);
    return parsed.success ? { q: parsed.data } : {};
  },
  beforeLoad: ({ params, context }) => {
    const section = sections.find((item) => item === params.section);
    if (!section) throw notFound();
    if (!canOpen(context.role, section)) throw redirect({ to: "/admin" });
    return { section };
  },
  component: SectionPage,
});
function SectionPage() {
  const { section, role, userId } = Route.useRouteContext();
  const { q } = Route.useSearch();
  return (
    <Panel
      key={`${userId}:${section}:${q ?? ""}`}
      section={section}
      userId={userId}
      role={role}
      {...(q ? { initialTerm: q } : {})}
    />
  );
}
