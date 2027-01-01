import { createFileRoute } from "@tanstack/react-router";
import { publicVideoCaption } from "@/lib/media.server";

export const Route = createFileRoute("/api/public/videos/$assetId/captions/$trackId")({
  server: { handlers: { GET: ({ params, request }) => publicVideoCaption(params, request) } },
});
