import { createFileRoute } from "@tanstack/react-router";
import { publicUnitPhoto } from "@/lib/media.server";

export const Route = createFileRoute("/api/public/unit-photos/$unitId/$name")({
  server: { handlers: { GET: ({ params }) => publicUnitPhoto(params) } },
});
