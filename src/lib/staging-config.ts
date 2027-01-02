type Environment = Record<string, string | undefined>;

import { isPrivilegedSupabaseKey } from "./supabase-key";

const requiredNames = [
  "STAGING_DEPLOYMENT_ENABLED",
  "STAGING_PUBLIC_ORIGIN",
  "STAGING_SUPABASE_URL",
  "STAGING_SUPABASE_PUBLISHABLE_KEY",
  "STAGING_SUPABASE_PROJECT_ID",
  "STAGING_STAFF_POLICY_VERIFIED",
  "STAGING_CURRENCY_CONVERSION_ENABLED",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
  "STAGING_SUPABASE_SERVICE_ROLE_KEY",
] as const;

/** Returns variable names only; callers must never log environment values. */
export function stagingConfigurationErrors(env: Environment): string[] {
  const errors = requiredNames.filter((name) => !env[name]?.trim());
  if (env["STAGING_DEPLOYMENT_ENABLED"] !== "true") errors.push("STAGING_DEPLOYMENT_ENABLED");
  if (env["STAGING_STAFF_POLICY_VERIFIED"] !== "true") errors.push("STAGING_STAFF_POLICY_VERIFIED");
  if (!new Set(["true", "false"]).has(env["STAGING_CURRENCY_CONVERSION_ENABLED"] ?? ""))
    errors.push("STAGING_CURRENCY_CONVERSION_ENABLED");

  const originText = env["STAGING_PUBLIC_ORIGIN"];
  if (originText) {
    try {
      const origin = new URL(originText);
      if (origin.protocol !== "https:" || origin.origin !== originText)
        errors.push("STAGING_PUBLIC_ORIGIN");
    } catch {
      errors.push("STAGING_PUBLIC_ORIGIN");
    }
  }

  const projectId = env["STAGING_SUPABASE_PROJECT_ID"];
  const databaseText = env["STAGING_SUPABASE_URL"];
  if (projectId && databaseText) {
    try {
      const database = new URL(databaseText);
      if (database.protocol !== "https:" || database.origin !== databaseText)
        errors.push("STAGING_SUPABASE_URL");
      if (database.hostname !== `${projectId}.supabase.co`) {
        errors.push("STAGING_SUPABASE_PROJECT_ID", "STAGING_SUPABASE_URL");
      }
    } catch {
      errors.push("STAGING_SUPABASE_URL");
    }
  }

  const publicKey = env["STAGING_SUPABASE_PUBLISHABLE_KEY"];
  const serviceKey = env["STAGING_SUPABASE_SERVICE_ROLE_KEY"];
  if (isPrivilegedSupabaseKey(publicKey) || (publicKey && publicKey === serviceKey))
    errors.push("STAGING_SUPABASE_PUBLISHABLE_KEY");

  return [...new Set(errors)];
}
