import * as Linking from "expo-linking";

import { supabase } from "./supabase";

const exchangeByCode = new Map<string, Promise<void>>();

export const authRedirectUrl = () => Linking.createURL("auth/callback");

export async function exchangeAuthorizationCode(code: string): Promise<void> {
  if (!supabase) throw new Error("Account sign-in is not configured.");
  const existing = exchangeByCode.get(code);
  if (existing) return existing;

  const exchange = supabase.auth.exchangeCodeForSession(code).then(({ error }) => {
    if (error) throw error;
  });
  exchangeByCode.set(code, exchange);
  try {
    await exchange;
  } finally {
    exchangeByCode.delete(code);
  }
}

export function firstString(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}
