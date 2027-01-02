import { createFileRoute } from "@tanstack/react-router";
import { publicVideoEmbed } from "@/lib/media.server";

export const Route = createFileRoute("/embed/videos/$assetId")({
  server: { handlers: { GET: ({ params, request }) => publicVideoEmbed(params, request) } },
});
