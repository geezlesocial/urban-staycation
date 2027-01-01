import { createFileRoute } from "@tanstack/react-router";
import { privateOperationalAttachmentResponse } from "@/lib/private-attachment-http.server";

export const Route = createFileRoute("/api/private-attachments/$attachmentId")({
  server: {
    handlers: {
      GET: ({ params, request }) =>
        privateOperationalAttachmentResponse(request, params.attachmentId),
    },
  },
});
