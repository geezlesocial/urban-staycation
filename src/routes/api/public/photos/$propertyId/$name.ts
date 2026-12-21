import { createFileRoute } from "@tanstack/react-router";
import { publicPhoto } from "@/lib/media.server";

export const Route = createFileRoute("/api/public/photos/$propertyId/$name")({
  server: { handlers: { GET: ({ params }) => publicPhoto(params) } },
});
