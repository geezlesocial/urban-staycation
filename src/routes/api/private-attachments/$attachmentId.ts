import { createFileRoute } from "@tanstack/react-router";
import { privateAttachmentResponse } from "@/lib/private-attachment-http.server";

export const Route = createFileRoute("/api/private-attachments/$attachmentId")({
  server: {
    handlers: {
      GET: ({ params, request }) => privateAttachmentResponse(request, params.attachmentId),
    },
  },
});
