import { isPrivilegedSupabaseKey } from "./supabase-key";
import { supabaseEnvironmentErrors } from "./supabase-environment";

type Settings = Record<string, string | undefined>;
const loopback = (hostname: string) => ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
const sandboxProviders = [
  "PAYMONGO",
  "PAYPAL",
  "XENDIT",
  "STRIPE",
  "PAYSTACK",
  "FLUTTERWAVE",
] as const;

export function runtimePolicy(env: Settings, published: boolean) {
  const mode = env["URBAN_ENV"] ?? (published ? "unconfigured" : "development");
  const endpoint = env["SUPABASE_URL"];
  const browser = env["VITE_SUPABASE_URL"];
  const secure = mode === "production" || mode === "staging";
  const errors: string[] = supabaseEnvironmentErrors(env, mode);
  if (!["test", "development", "production", "staging"].includes(mode) || (published && !secure))
    errors.push("URBAN_ENV");
  if (secure || mode === "test") {
    if (!endpoint || !URL.canParse(endpoint)) errors.push("SUPABASE_URL");
    else {
      const server = new URL(endpoint);
      if (
        server.origin !== endpoint ||
        (mode === "test"
          ? !loopback(server.hostname) || server.protocol !== "http:"
          : server.protocol !== "https:" || loopback(server.hostname))
      )
        errors.push("SUPABASE_URL");
      if (mode !== "test" && env["URBAN_EXPECTED_DATABASE_HOST"] !== server.hostname)
        errors.push("URBAN_EXPECTED_DATABASE_HOST");
      if (browser !== endpoint) errors.push("VITE_SUPABASE_URL");
      if (secure) {
        const expectedProjectId = env["URBAN_EXPECTED_DATABASE_PROJECT_ID"];
        const configuredProjectId = env["SUPABASE_PROJECT_ID"];
        if (!expectedProjectId) errors.push("URBAN_EXPECTED_DATABASE_PROJECT_ID");
        if (!configuredProjectId) errors.push("SUPABASE_PROJECT_ID");
        if (expectedProjectId && configuredProjectId !== expectedProjectId)
          errors.push("URBAN_EXPECTED_DATABASE_PROJECT_ID");

        // Standard Supabase API hosts embed the project reference. Compare it
        // with both configured IDs so a consistent but wrong host cannot pass
        // merely because the expected-host setting was copied incorrectly.
        const supabaseHostSuffix = ".supabase.co";
        if (server.hostname.endsWith(supabaseHostSuffix)) {
          const endpointProjectId = server.hostname.slice(0, -supabaseHostSuffix.length);
          if (expectedProjectId && endpointProjectId !== expectedProjectId)
            errors.push("URBAN_EXPECTED_DATABASE_PROJECT_ID");
          if (configuredProjectId && endpointProjectId !== configuredProjectId)
            errors.push("SUPABASE_PROJECT_ID");
        }
      }
    }
    for (const key of ["SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SERVICE_ROLE_KEY"])
      if (!env[key]) errors.push(key);
    if (
      !env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
      env["VITE_SUPABASE_PUBLISHABLE_KEY"] !== env["SUPABASE_PUBLISHABLE_KEY"] ||
      isPrivilegedSupabaseKey(env["VITE_SUPABASE_PUBLISHABLE_KEY"]) ||
      env["SUPABASE_SERVICE_ROLE_KEY"] === env["SUPABASE_PUBLISHABLE_KEY"]
    )
      errors.push("VITE_SUPABASE_PUBLISHABLE_KEY");
  }
  if (secure && env["STAFF_POLICY_VERIFIED"] !== "true") errors.push("STAFF_POLICY_VERIFIED");
  if (mode === "production") {
    for (const provider of sandboxProviders) {
      const key = `${provider}_SANDBOX_ENABLED`;
      if (env[key] === "true") errors.push(key);
    }
  }
  if (env["PAYMENT_LIVE_PROCESSING_ENABLED"] === "true")
    errors.push("PAYMENT_LIVE_PROCESSING_ENABLED");
  if (secure && env["PAYPAL_ENVIRONMENT"] && env["PAYPAL_ENVIRONMENT"] !== "sandbox")
    errors.push("PAYPAL_ENVIRONMENT");
  return {
    mode,
    errors: [...new Set(errors)],
    allowed: !errors.length,
    requireMfa: secure || published || env["STAFF_REQUIRE_MFA"] === "true",
    secure,
  };
}

export function currentPolicy() {
  return runtimePolicy(
    process.env,
    import.meta.env.PROD || process.env["NODE_ENV"] === "production",
  );
}

export function securityEvent(
  event: "denied" | "export" | "rate_limit" | "staff_write",
  area: string,
) {
  if (import.meta.env["TEST"]) return;
  console.info(JSON.stringify({ event, area, at: new Date().toISOString() }));
}

export function createLimiter(maxKeys = 4096) {
  const windows = new Map<string, { until: number; used: number }>();
  return (key: string, limit: number, now = Date.now()) => {
    const current = windows.get(key);
    if (current && current.until > now) {
      if (current.used >= limit) return false;
      current.used++;
      return true;
    }
    if (windows.size >= maxKeys) {
      for (const [id, window] of windows) if (window.until <= now) windows.delete(id);
      if (windows.size >= maxKeys) return false;
    }
    windows.set(key, { until: now + 60000, used: 1 });
    return true;
  };
}
const allow = createLimiter();
export function limitActions(
  area: "messages" | "report" | "mutation" | "transcript",
  actor: string,
  maximum: number,
) {
  if (!allow(area + "|" + actor, maximum)) {
    securityEvent("rate_limit", area);
    throw new Error("Too many requests. Wait a minute and try again.");
  }
}
