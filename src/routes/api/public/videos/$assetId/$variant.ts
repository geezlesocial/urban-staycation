import { createFileRoute } from "@tanstack/react-router";
import { publicVideoDerivative } from "@/lib/media.server";

export const Route = createFileRoute("/api/public/videos/$assetId/$variant")({
  server: { handlers: { GET: ({ params, request }) => publicVideoDerivative(params, request) } },
});
