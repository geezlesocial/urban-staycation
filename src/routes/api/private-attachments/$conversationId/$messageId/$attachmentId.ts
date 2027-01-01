import { createFileRoute } from "@tanstack/react-router";
import { privateConversationAttachmentResponse } from "@/lib/private-attachment-http.server";

export const Route = createFileRoute(
  "/api/private-attachments/$conversationId/$messageId/$attachmentId",
)({
  server: {
    handlers: {
      GET: ({ params, request }) => privateConversationAttachmentResponse(request, params),
    },
  },
});
