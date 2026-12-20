import { createFileRoute } from "@tanstack/react-router";
import { paymongoConfigured, verifyPaymongoSignature } from "@/lib/payments/paymongo.server";

type Json = string | number | boolean | null | { [k: string]: Json | undefined } | Json[];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const Route = createFileRoute("/api/public/webhooks/paymongo")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!paymongoConfigured()) return json({ error: "not_configured" }, 503);
        const raw = await request.text();
        const valid = await verifyPaymongoSignature(
          request.headers.get("paymongo-signature"),
          raw,
          process.env["PAYMONGO_WEBHOOK_SECRET"]!,
          Date.now(),
        );
        if (!valid) return json({ error: "invalid_signature" }, 401);
        let event: {
          data?: {
            id?: string;
            attributes?: {
              type?: string;
              data?: {
                id?: string;
                attributes?: {
                  payments?: { attributes?: { amount?: number; currency?: string } }[];
                };
              };
            };
          };
        };
        try {
          event = JSON.parse(raw);
        } catch {
          return json({ error: "invalid_json" }, 400);
        }
        const eventId = event.data?.id;
        const type = event.data?.attributes?.type ?? "unknown";
        if (!eventId) return json({ error: "missing_event_id" }, 400);
        const session = event.data?.attributes?.data;
        const payment = session?.attributes?.payments?.[0]?.attributes;
        const paid = type === "checkout_session.payment.paid";
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data, error } = await supabaseAdmin.rpc("record_provider_payment", {
          p_provider: "paymongo",
          p_event_id: eventId,
          p_event_type: type,
          p_provider_ref: paid ? (session?.id ?? "") : "",
          p_amount: paid ? (payment?.amount ?? 0) : 0,
          p_currency: payment?.currency ?? "",
          p_payload: JSON.parse(raw) as Json,
        });
        if (error) {
          console.error(error);
          return json({ error: "processing_failed" }, 500);
        }
        return json({ outcome: data });
      },
    },
  },
});
