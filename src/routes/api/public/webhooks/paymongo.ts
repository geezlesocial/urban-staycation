import { createFileRoute } from "@tanstack/react-router";
import {
  checkoutSettings,
  paidEvent,
  verifyCheckout,
  verifyPaymongoSignature,
} from "@/lib/payments/paymongo.server";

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
        const parsed = paidEvent.safeParse(payload);
        if (!parsed.success) return json({ error: "unsupported_event" }, 422);
        const event = parsed.data.data;
        const session = event.attributes.data;
        const payment = session.attributes.payments.find(
          (attempt) => attempt.attributes.status === "paid",
        );
        if (!payment) return json({ error: "paid_attempt_missing" }, 422);
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: local, error: lookup } = await supabaseAdmin
          .from("payments")
          .select("status,bookings!inner(reference)")
          .eq("provider", "paymongo")
          .eq("provider_ref", session.id)
          .maybeSingle();
        if (lookup || !local) return json({ error: "payment_unavailable" }, 503);
        if (local.bookings.reference !== session.attributes.reference_number)
          return json({ error: "reference_mismatch" }, 409);
        if (local.status !== "pending") return json({ outcome: "already_processed" });
        try {
          if (!(await verifyCheckout(session))) return json({ error: "unverified_payment" }, 409);
        } catch {
          return json({ error: "verification_unavailable" }, 503);
        }
        const release = await supabaseAdmin.rpc("release_expired_holds");
        if (release.error) return json({ error: "hold_check_failed" }, 503);
        const { data, error } = await supabaseAdmin.rpc("record_provider_payment", {
          p_provider: "paymongo",
          p_event_id: event.id,
          p_event_type: event.attributes.type,
          p_provider_ref: session.id,
          p_amount: payment.attributes.amount,
          p_currency: payment.attributes.currency,
          p_payload: { session: session.id, payment: payment.id, livemode: false },
        });
        return error ? json({ error: "processing_failed" }, 500) : json({ outcome: data });
      },
    },
  },
});
