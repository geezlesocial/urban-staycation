import { createFileRoute } from "@tanstack/react-router";
import { isServiceRoleSupabaseKey } from "@/lib/supabase-key";
import { currentPolicy } from "@/lib/policy.server";
import {
  parsePostmarkEmailProviderEvent,
  verifyPostmarkWebhookBasicAuth,
} from "@/lib/email-provider-webhook.server";

const maxBodyBytes = 64_000;
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

type PostmarkEventWriter = {
  rpc(
    name: "record_postmark_notification_provider_event",
    args: {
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

export const Route = createFileRoute("/api/public/webhooks/postmark-email")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (
          !currentPolicy().allowed ||
          process.env["POSTMARK_WEBHOOKS_ENABLED"] !== "true" ||
          process.env["POSTMARK_WEBHOOK_RPC_READY"] !== "true" ||
          new URL(request.url).protocol !== "https:"
        )
          return json({ error: "webhook_not_ready" }, 503);
        if (!isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"]))
          return json({ error: "webhook_not_ready" }, 503);
        if (
          !verifyPostmarkWebhookBasicAuth({
            authorizationHeader: request.headers.get("authorization"),
            credentialPairs: [
              {
                username: process.env["POSTMARK_WEBHOOK_BASIC_USERNAME"] ?? "",
                password: process.env["POSTMARK_WEBHOOK_BASIC_PASSWORD"] ?? "",
              },
              {
                username: process.env["POSTMARK_WEBHOOK_BASIC_USERNAME_PREVIOUS"] ?? "",
                password: process.env["POSTMARK_WEBHOOK_BASIC_PASSWORD_PREVIOUS"] ?? "",
              },
            ],
          })
        )
          return json({ error: "invalid_auth" }, 401);

        const declaredLength = request.headers.get("content-length");
        if (declaredLength && /^\d+$/.test(declaredLength) && Number(declaredLength) > maxBodyBytes)
          return json({ error: "payload_too_large" }, 413);
        const rawBody = await readBoundedBody(request);
        if (!rawBody) return json({ error: "invalid_or_large_payload" }, 413);
        const event = parsePostmarkEmailProviderEvent(
          rawBody,
          request.headers.get("x-pm-webhook-trace-id"),
        );
        if (!event) return json({ error: "invalid_event" }, 400);

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const writer = supabaseAdmin as unknown as PostmarkEventWriter;
          const { data, error } = await writer.rpc("record_postmark_notification_provider_event", {
            p_provider_event_key: event.providerEventKey,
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
