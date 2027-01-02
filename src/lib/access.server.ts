import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { canOpen, globalRole, type Section } from "./admin";
import { currentPolicy, securityEvent } from "./policy.server";

export type Caller = {
  supabase: SupabaseClient<Database>;
  userId: string;
  claims?: { aal?: string };
};
export type StaffAccessStatus =
  | "authorized"
  | "environment_not_ready"
  | "identity_not_verified"
  | "email_confirmation_required"
  | "authenticator_required"
  | "mfa_step_up_required"
  | "role_not_assigned"
  | "role_check_unavailable";

export async function staffAccessStatus({ supabase, userId, claims }: Caller) {
  const policy = currentPolicy();
  if (!policy.allowed) {
    securityEvent("denied", `staff_environment_not_ready:${policy.errors.join(",")}`);
    return { status: "environment_not_ready" as const };
  }
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || user?.id !== userId || user.is_anonymous)
    return { status: "identity_not_verified" as const };
  if (!user.email_confirmed_at) return { status: "email_confirmation_required" as const };
  const enrolled = user.factors?.some((factor) => factor.status === "verified");
  if ((policy.secure || policy.requireMfa) && !enrolled)
    return { status: "authenticator_required" as const };
  if ((enrolled || policy.requireMfa) && claims?.aal !== "aal2")
    return { status: "mfa_step_up_required" as const };
  const [access, grants] = await Promise.all([
    supabase.rpc("is_staff", { _user_id: userId }),
    supabase
      .from("user_roles")
      .select("role,property_id")
      .eq("user_id", userId)
      .is("property_id", null),
  ]);
  if (access.error || grants.error) return { status: "role_check_unavailable" as const };
  if (!access.data) return { status: "role_not_assigned" as const };
  const role = globalRole(grants.data);
  if (!role) return { status: "role_not_assigned" as const };
  const verified = await supabase.rpc("has_role", { _user_id: userId, _role: role });
  if (verified.error) return { status: "role_check_unavailable" as const };
  return verified.data === true
    ? { status: "authorized" as const, role }
    : { status: "role_not_assigned" as const };
}

export async function staffRole(caller: Caller) {
  const access = await staffAccessStatus(caller);
  return access.status === "authorized" ? access.role : null;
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
