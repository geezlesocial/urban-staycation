import { createFileRoute } from "@tanstack/react-router";
import { isServiceRoleSupabaseKey } from "@/lib/supabase-key";
import { currentPolicy } from "@/lib/policy.server";
import {
  parseResendEmailProviderEvent,
  verifyResendEmailWebhookSignature,
} from "@/lib/email-provider-webhook.server";

const maxBodyBytes = 64_000;
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

type ProviderEventWriter = {
  rpc(
    name: "record_notification_provider_event",
    args: {
      p_provider: "resend";
      p_provider_event_key: string;
      p_provider_event_type: string;
      p_provider_message_id: string;
      p_occurred_at: string;
      p_payload_sha256: string;
    },
  ): Promise<{ data: boolean | null; error: { message: string } | null }>;
};

async function readBoundedBody(request: Request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > maxBodyBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(result.value);
    }
  } catch {
    return null;
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export const Route = createFileRoute("/api/public/webhooks/resend-email")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (
          !currentPolicy().allowed ||
          process.env["EMAIL_PROVIDER_WEBHOOKS_ENABLED"] !== "true" ||
          process.env["EMAIL_PROVIDER_WEBHOOK_RPC_READY"] !== "true"
        )
          return json({ error: "webhook_not_ready" }, 503);
        if (!isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"]))
          return json({ error: "webhook_not_ready" }, 503);
        const declaredLength = request.headers.get("content-length");
        if (declaredLength && /^\d+$/.test(declaredLength) && Number(declaredLength) > maxBodyBytes)
          return json({ error: "payload_too_large" }, 413);
        const rawBody = await readBoundedBody(request);
        if (!rawBody) return json({ error: "invalid_or_large_payload" }, 413);

        if (
          !verifyResendEmailWebhookSignature({
            rawBody,
            messageId: request.headers.get("svix-id"),
            timestamp: request.headers.get("svix-timestamp"),
            signatures: request.headers.get("svix-signature"),
            secrets: [
              process.env["RESEND_WEBHOOK_SIGNING_SECRET"],
              process.env["RESEND_WEBHOOK_SIGNING_SECRET_PREVIOUS"],
            ],
          })
        )
          return json({ error: "invalid_signature" }, 401);

        const event = parseResendEmailProviderEvent(rawBody);
        const eventKey = request.headers.get("svix-id");
        if (!event || !eventKey) return json({ error: "invalid_event" }, 400);

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const writer = supabaseAdmin as unknown as ProviderEventWriter;
          const { data, error } = await writer.rpc("record_notification_provider_event", {
            p_provider: "resend",
            p_provider_event_key: eventKey,
            p_provider_event_type: event.eventType,
            p_provider_message_id: event.providerMessageId,
            p_occurred_at: event.occurredAt,
            p_payload_sha256: event.payloadSha256,
          });
          if (error || typeof data !== "boolean")
            return json({ error: "event_recording_unavailable" }, 503);
          return json({ accepted: true, duplicate: !data });
        } catch {
          return json({ error: "event_recording_unavailable" }, 503);
        }
      },
    },
  },
});
