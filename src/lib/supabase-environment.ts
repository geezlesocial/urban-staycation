import { isPrivilegedSupabaseKey } from "./supabase-key";

export type SupabaseEnvironment = Record<string, string | undefined>;

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const publicCredentialNames =
  /^(?:VITE_|EXPO_PUBLIC_).*(?:SERVICE_ROLE|SECRET|PRIVATE|PASSWORD|DATABASE_URL|ACCESS_TOKEN|REFRESH_TOKEN|API_TOKEN|WEBHOOK_SECRET|SIGNING_KEY)/i;
const livePaymentKeys: ReadonlyArray<readonly [string, RegExp]> = [
  ["PAYMONGO_SECRET_KEY", /^sk_live_/i],
  ["STRIPE_SECRET_KEY", /^(?:sk|rk)_live_/i],
  ["PAYSTACK_SECRET_KEY", /^sk_live_/i],
  ["XENDIT_SECRET_KEY", /^xnd_production_/i],
  ["FLUTTERWAVE_SECRET_KEY", /^FLWSECK-(?!TEST-)/i],
];

function normalizedOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.pathname !== "/" && url.pathname)
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Return variable names only; never include values in errors or diagnostics. */
export function supabaseEnvironmentErrors(env: SupabaseEnvironment, mode: string): string[] {
  const errors = new Set<string>();
  const endpoint = env["SUPABASE_URL"]?.trim();
  const browserEndpoint = env["VITE_SUPABASE_URL"]?.trim();
  const configuredProject = env["SUPABASE_PROJECT_ID"]?.trim().toLowerCase();
  const expectedProject = env["URBAN_EXPECTED_DATABASE_PROJECT_ID"]?.trim().toLowerCase();
  const expectedHost = env["URBAN_EXPECTED_DATABASE_HOST"]?.trim().toLowerCase();
  const hasBinding = Boolean(
    endpoint ||
    browserEndpoint ||
    env["SUPABASE_PUBLISHABLE_KEY"] ||
    env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
    env["SUPABASE_SERVICE_ROLE_KEY"] ||
    configuredProject ||
    env["VITE_SUPABASE_PROJECT_ID"] ||
    expectedProject ||
    expectedHost,
  );

  if (hasBinding) {
    if (!endpoint) errors.add("SUPABASE_URL");
    if (!browserEndpoint) errors.add("VITE_SUPABASE_URL");

    const serverOrigin = endpoint ? normalizedOrigin(endpoint) : null;
    const clientOrigin = browserEndpoint ? normalizedOrigin(browserEndpoint) : null;
    if (endpoint && !serverOrigin) errors.add("SUPABASE_URL");
    if (browserEndpoint && !clientOrigin) errors.add("VITE_SUPABASE_URL");
    if (serverOrigin && clientOrigin && serverOrigin !== clientOrigin)
      errors.add("VITE_SUPABASE_URL");

    for (const [name, value] of [
      ["SUPABASE_URL", endpoint],
      ["VITE_SUPABASE_URL", browserEndpoint],
    ] as const) {
      if (!value) continue;
      try {
        const url = new URL(value);
        const localHttpMode = mode === "development" || mode === "test";
        const localHttp = localHttpMode && loopbackHosts.has(url.hostname);
        if (url.protocol !== "https:" && !(localHttp && url.protocol === "http:")) errors.add(name);
        if (expectedHost && url.hostname.toLowerCase() !== expectedHost)
          errors.add("URBAN_EXPECTED_DATABASE_HOST");
      } catch {
        // The parser error above is intentionally reported by variable name only.
      }
    }

    if (Boolean(configuredProject) !== Boolean(expectedProject)) {
      errors.add("URBAN_EXPECTED_DATABASE_PROJECT_ID");
    } else if (configuredProject && expectedProject && configuredProject !== expectedProject) {
      errors.add("URBAN_EXPECTED_DATABASE_PROJECT_ID");
    }
    if (expectedProject && !expectedHost) errors.add("URBAN_EXPECTED_DATABASE_HOST");

    const browserProject = env["VITE_SUPABASE_PROJECT_ID"]?.trim().toLowerCase();
    if (browserProject && configuredProject && browserProject !== configuredProject)
      errors.add("VITE_SUPABASE_PROJECT_ID");
    if (browserProject && expectedProject && browserProject !== expectedProject)
      errors.add("VITE_SUPABASE_PROJECT_ID");

    for (const value of [endpoint, browserEndpoint]) {
      if (!value) continue;
      try {
        const hostname = new URL(value).hostname.toLowerCase();
        if (hostname.endsWith(".supabase.co")) {
          const endpointProject = hostname.slice(0, -".supabase.co".length);
          if (!configuredProject) errors.add("SUPABASE_PROJECT_ID");
          if (configuredProject && endpointProject !== configuredProject)
            errors.add("SUPABASE_PROJECT_ID");
          if (expectedProject && endpointProject !== expectedProject)
            errors.add("URBAN_EXPECTED_DATABASE_PROJECT_ID");
        }
      } catch {
        // Invalid endpoints are already reported above.
      }
    }

    const serverKey = env["SUPABASE_PUBLISHABLE_KEY"];
    const browserKey = env["VITE_SUPABASE_PUBLISHABLE_KEY"];
    if (!serverKey) errors.add("SUPABASE_PUBLISHABLE_KEY");
    if (!browserKey) errors.add("VITE_SUPABASE_PUBLISHABLE_KEY");
    if (serverKey && browserKey && serverKey !== browserKey)
      errors.add("VITE_SUPABASE_PUBLISHABLE_KEY");
    if (serverKey && isPrivilegedSupabaseKey(serverKey)) errors.add("SUPABASE_PUBLISHABLE_KEY");
    if (browserKey && isPrivilegedSupabaseKey(browserKey))
      errors.add("VITE_SUPABASE_PUBLISHABLE_KEY");
  }

  for (const name of Object.keys(env)) {
    if (publicCredentialNames.test(name) && env[name]) errors.add(name);
  }

  if (
    env["SUPABASE_SERVICE_ROLE_KEY"] &&
    (!isPrivilegedSupabaseKey(env["SUPABASE_SERVICE_ROLE_KEY"]) ||
      env["SUPABASE_SERVICE_ROLE_KEY"] === env["SUPABASE_PUBLISHABLE_KEY"])
  )
    errors.add("SUPABASE_SERVICE_ROLE_KEY");

  for (const [name, pattern] of livePaymentKeys) {
    const value = env[name]?.trim();
    if (value && pattern.test(value)) errors.add(name);
  }
  if (/^(?:live|production)$/i.test(env["PAYPAL_ENVIRONMENT"]?.trim() ?? ""))
    errors.add("PAYPAL_ENVIRONMENT");

  return [...errors];
}

export function nativeSupabaseEnvironmentErrors(env: SupabaseEnvironment, mode: string): string[] {
  const requiredNames = [
    "EXPO_PUBLIC_SUPABASE_URL",
    "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "EXPO_PUBLIC_SUPABASE_PROJECT_ID",
  ] as const;
  const missingNames = requiredNames.filter((name) => !env[name]?.trim());
  const publicEnvironment = Object.fromEntries(
    Object.entries(env).filter(([name]) => name.startsWith("EXPO_PUBLIC_")),
  );
  const mobileUrl = env["EXPO_PUBLIC_SUPABASE_URL"];
  const mobileKey = env["EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY"];
  const mobileProject = env["EXPO_PUBLIC_SUPABASE_PROJECT_ID"];
  const errors = supabaseEnvironmentErrors(
    {
      ...publicEnvironment,
      SUPABASE_URL: mobileUrl,
      VITE_SUPABASE_URL: mobileUrl,
      SUPABASE_PUBLISHABLE_KEY: mobileKey,
      VITE_SUPABASE_PUBLISHABLE_KEY: mobileKey,
      SUPABASE_PROJECT_ID: mobileProject,
      VITE_SUPABASE_PROJECT_ID: mobileProject,
      URBAN_EXPECTED_DATABASE_PROJECT_ID: env["URBAN_EXPECTED_DATABASE_PROJECT_ID"],
      URBAN_EXPECTED_DATABASE_HOST: env["URBAN_EXPECTED_DATABASE_HOST"],
    },
    mode,
  );
  const mobileNames: Record<string, string> = {
    SUPABASE_URL: "EXPO_PUBLIC_SUPABASE_URL",
    VITE_SUPABASE_URL: "EXPO_PUBLIC_SUPABASE_URL",
    SUPABASE_PUBLISHABLE_KEY: "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    VITE_SUPABASE_PUBLISHABLE_KEY: "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    SUPABASE_PROJECT_ID: "EXPO_PUBLIC_SUPABASE_PROJECT_ID",
    VITE_SUPABASE_PROJECT_ID: "EXPO_PUBLIC_SUPABASE_PROJECT_ID",
  };
  return [...new Set([...missingNames, ...errors.map((name) => mobileNames[name] ?? name)])];
}
