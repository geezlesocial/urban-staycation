// PayMongo hosted checkout adapter (cards, GCash, Maya). Active only when both server secrets are set.
const API = "https://api.paymongo.com/v1";

export function paymongoConfigured(): boolean {
  return Boolean(process.env["PAYMONGO_SECRET_KEY"] && process.env["PAYMONGO_WEBHOOK_SECRET"]);
}

export async function createPaymongoCheckout(input: {
  amountMinor: number;
  currency: string;
  reference: string;
  description: string;
  successUrl: string;
  cancelUrl: string;
}): Promise<{ id: string; url: string }> {
  const res = await fetch(`${API}/checkout_sessions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${btoa(`${process.env["PAYMONGO_SECRET_KEY"]}:`)}`,
    },
    body: JSON.stringify({
      data: {
        attributes: {
          line_items: [
            {
              name: input.description,
              amount: input.amountMinor,
              currency: input.currency,
              quantity: 1,
            },
          ],
          payment_method_types: ["card", "gcash", "paymaya"],
          reference_number: input.reference,
          description: input.description,
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
          send_email_receipt: false,
        },
      },
    }),
  });
  if (!res.ok) {
    console.error("PayMongo checkout failed", res.status, await res.text());
    throw new Error("PAYMENT_PROVIDER_ERROR");
  }
  const body = (await res.json()) as {
    data?: { id?: string; attributes?: { checkout_url?: string } };
  };
  const id = body.data?.id;
  const url = body.data?.attributes?.checkout_url;
  if (!id || !url) throw new Error("PAYMENT_PROVIDER_ERROR");
  return { id, url };
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Verifies `Paymongo-Signature: t=<unix>,te=<test sig>,li=<live sig>` over `${t}.${rawBody}` and rejects stale timestamps. */
export async function verifyPaymongoSignature(
  header: string | null,
  rawBody: string,
  secret: string,
  nowMs: number,
  toleranceSec = 300,
): Promise<boolean> {
  if (!header) return false;
  const parts = Object.fromEntries(
    header.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const t = parts["t"];
  const given = parts["li"] || parts["te"];
  if (!t || !given || !/^\d+$/.test(t)) return false;
  if (Math.abs(nowMs / 1000 - Number(t)) > toleranceSec) return false;
  return safeEqual(await hmacHex(secret, `${t}.${rawBody}`), given);
}
export const signPaymongoPayload = hmacHex;
