import { createFileRoute } from "@tanstack/react-router";
import { Inbox } from "@/components/messages/Inbox";

export const Route = createFileRoute("/_authenticated/account/messages")({
  validateSearch: (search: Record<string, unknown>) => {
    const reference = search["reference"];
    const property = search["property"];
    return {
      ...(typeof reference === "string" && /^MUS-[A-Z0-9]{8}$/.test(reference)
        ? { reference }
        : {}),
      ...(typeof property === "string" ? { property: property.slice(0, 110) } : {}),
    };
  },
  head: () => ({
    meta: [{ title: "Messages — My Urban Staycation" }, { name: "robots", content: "noindex" }],
  }),
  component: Messages,
});
function Messages() {
  const { userId } = Route.useRouteContext();
  const { property, reference } = Route.useSearch();
  return (
    <div className="container-page max-w-5xl py-10 pb-28">
      <p className="eyebrow">Your account</p>
      <h1 className="mb-6 mt-2 text-4xl font-semibold">Messages</h1>
      <Inbox
        key={`${userId}:${property}:${reference}`}
        userId={userId}
        property={property}
        reference={reference}
      />
    </div>
  );
}
