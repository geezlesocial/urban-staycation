import { createClient } from "@supabase/supabase-js";
import { getRequest } from "@tanstack/react-start/server";
import type { Database } from "@/integrations/supabase/types";

/** Publishable-key client for public reads inside a handler (RLS applies as a signed-out visitor). */
export function publicClient() {
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"]!;
  return createClient<Database>(process.env["SUPABASE_URL"]!, key, {
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`)
          h.delete("Authorization");
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

/** The signed-in caller's id when a valid session token came with the request, otherwise null. */
export async function optionalUser(): Promise<{ id: string; email: string | null } | null> {
  const header = getRequest().headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (token.split(".").length !== 3) return null;
  const { data, error } = await publicClient().auth.getClaims(token);
  const sub = data?.claims?.sub;
  if (error || !sub) return null;
  const email = data.claims["email"];
  return { id: sub, email: typeof email === "string" ? email : null };
}

/** Full server-verified identity details for privileged workflows that require confirmed email. */
export async function verifiedOptionalUser(): Promise<{
  id: string;
  email: string | null;
  emailConfirmedAt: string | null;
  isAnonymous: boolean;
} | null> {
  const header = getRequest().headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (token.split(".").length !== 3) return null;
  const { data, error } = await publicClient().auth.getUser(token);
  const user = data.user;
  if (error || !user) return null;
  return {
    id: user.id,
    email: user.email ?? null,
    emailConfirmedAt: user.email_confirmed_at ?? null,
    isAnonymous: user.is_anonymous ?? false,
  };
}
