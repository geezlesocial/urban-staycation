import { createFileRoute } from "@tanstack/react-router";
import { publicContentMedia } from "@/lib/content-media.server";

export const Route = createFileRoute("/api/public/cms-media/$id")({
  server: { handlers: { GET: ({ params }) => publicContentMedia(params) } },
});
