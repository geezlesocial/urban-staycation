import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { canOpen, sections } from "@/lib/admin";
import { Panel } from "@/components/admin/Panel";

export const Route = createFileRoute("/_authenticated/admin/$section")({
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
  return <Panel key={`${userId}:${section}`} section={section} userId={userId} role={role} />;
}
