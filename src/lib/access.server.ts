import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { canOpen, globalRole, type Section } from "./admin";
import { currentPolicy, securityEvent } from "./policy.server";

export type Caller = {
  supabase: SupabaseClient<Database>;
  userId: string;
  claims?: { aal?: string };
};
export async function staffRole({ supabase, userId, claims }: Caller) {
  const policy = currentPolicy();
  if (!policy.allowed) return null;
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || user?.id !== userId || !user.email_confirmed_at || user.is_anonymous) return null;
  const enrolled = user.factors?.some((factor) => factor.status === "verified");
  if (policy.secure && !enrolled) return null;
  if ((enrolled || policy.requireMfa) && claims?.aal !== "aal2") return null;
  const [access, grants] = await Promise.all([
    supabase.rpc("is_staff", { _user_id: userId }),
    supabase
      .from("user_roles")
      .select("role,property_id")
      .eq("user_id", userId)
      .is("property_id", null),
  ]);
  if (access.error || !access.data || grants.error) return null;
  const role = globalRole(grants.data);
  if (!role) return null;
  const verified = await supabase.rpc("has_role", { _user_id: userId, _role: role });
  return !verified.error && verified.data === true ? role : null;
}
export async function requireStaff(caller: Caller, section: Section) {
  const role = await staffRole(caller);
  if (!role || !canOpen(role, section)) {
    securityEvent("denied", section);
    throw new Error("Forbidden");
  }
  return role;
}

export function checked<Result extends { data: unknown; error: { code?: string } | null }>(
  result: Result,
): NonNullable<Result["data"]> {
  if (result.error || result.data === null) {
    if (result.error?.code === "23P01")
      throw new Error("Those dates overlap a reservation or another block.");
    if (result.error?.code === "23505") throw new Error("This record already exists.");
    throw new Error("The record is unavailable or changed. Refresh and try again.");
  }
  return result.data as NonNullable<Result["data"]>;
}
