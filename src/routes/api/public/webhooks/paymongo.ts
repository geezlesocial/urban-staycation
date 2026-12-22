import { createFileRoute } from "@tanstack/react-router";
import {
  checkoutSettings,
  paidEvent,
  verifyCheckout,
  verifyPaymongoSignature,
} from "@/lib/payments/paymongo.server";
import { z } from "zod";

const json = (body: unknown, status = 200) => Response.json(body, { status });

export const Route = createFileRoute("/api/public/webhooks/paymongo")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const config = checkoutSettings();
        if (!config) return json({ error: "not_configured" }, 503);
        if (Number(request.headers.get("content-length")) > 256000)
          return json({ error: "too_large" }, 413);
        const raw = await request.text();
        if (raw.length > 256000) return json({ error: "too_large" }, 413);
        if (
          !(await verifyPaymongoSignature(
            request.headers.get("paymongo-signature"),
            raw,
            config.webhook,
            Date.now(),
          ))
        )
          return json({ error: "invalid_signature" }, 401);
        let payload: unknown;
        try {
          payload = JSON.parse(raw);
        } catch {
          return json({ error: "invalid_json" }, 400);
        }
        const envelope = z
          .object({
            data: z.object({ attributes: z.object({ type: z.string().min(1).max(150) }) }),
          })
          .safeParse(payload);
        if (!envelope.success) return json({ error: "invalid_event" }, 400);
        if (envelope.data.data.attributes.type !== "checkout_session.payment.paid")
          return json({ ignored: true });
        const parsed = paidEvent.safeParse(payload);
        if (!parsed.success) return json({ error: "unsupported_event" }, 422);
        const event = parsed.data.data;
        const session = event.attributes.data;
        const payment = session.attributes.payments.find(
          (attempt) => attempt.attributes.status === "paid",
        );
        if (!payment) return json({ error: "paid_attempt_missing" }, 422);
        let providerSessionVerified = false;
        try {
          providerSessionVerified =
            event.attributes.organization_id === config.organizationId &&
            (await verifyCheckout(session));
        } catch {
          return json({ error: "verification_unavailable" }, 503);
        }
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data, error } = await supabaseAdmin.rpc("record_provider_payment", {
          p_provider: "paymongo",
          p_event_id: event.id,
          p_event_type: event.attributes.type,
          p_provider_ref: session.id,
          p_amount: payment.attributes.amount,
          p_currency: payment.attributes.currency,
          p_payload: {
            session: session.id,
            payment: payment.id,
            reference_number: session.attributes.reference_number,
            livemode: false,
            signature_verified: true,
            provider_session_verified: providerSessionVerified,
          },
        });
        return error ? json({ error: "processing_failed" }, 500) : json({ outcome: data });
      },
    },
  },
});
