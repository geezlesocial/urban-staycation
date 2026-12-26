import { afterEach, describe, expect, it, vi } from "vitest";
import { runtimePolicy, createActionLimiter, createLimiter } from "@/lib/policy.server";
import { nativeSupabaseEnvironmentErrors } from "@/lib/supabase-environment";
import { staffRole, type Caller } from "@/lib/access.server";

const hosted = {
  URBAN_ENV: "production",
  SUPABASE_URL: "https://isolated.example.invalid",
  VITE_SUPABASE_URL: "https://isolated.example.invalid",
  SUPABASE_PROJECT_ID: "staging-project",
  VITE_SUPABASE_PROJECT_ID: "staging-project",
  URBAN_EXPECTED_DATABASE_PROJECT_ID: "staging-project",
  URBAN_EXPECTED_DATABASE_HOST: "isolated.example.invalid",
  STAFF_POLICY_VERIFIED: "true",
  STRIPE_SECRET_KEY: "",
  SUPABASE_SERVICE_ROLE_KEY: `sb_secret_${"P".repeat(40)}`,
  SUPABASE_PUBLISHABLE_KEY: crypto.randomUUID(),
  VITE_SUPABASE_PUBLISHABLE_KEY: "",
};
hosted.VITE_SUPABASE_PUBLISHABLE_KEY = hosted.SUPABASE_PUBLISHABLE_KEY;
const developmentBinding = {
  URBAN_ENV: "development",
  SUPABASE_URL: "https://dev-project.supabase.co",
  VITE_SUPABASE_URL: "https://dev-project.supabase.co",
  SUPABASE_PROJECT_ID: "dev-project",
  URBAN_EXPECTED_DATABASE_PROJECT_ID: "dev-project",
  URBAN_EXPECTED_DATABASE_HOST: "dev-project.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_dev_fixture",
  VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_dev_fixture",
  PAYMENT_LIVE_PROCESSING_ENABLED: "false",
};
afterEach(() => vi.unstubAllEnvs());
describe("Privileged deployment boundaries", () => {
  it("validates native Expo endpoint identity and rejects bundled privileged credentials", () => {
    const native = {
      EXPO_PUBLIC_SUPABASE_URL: "https://mobile-project.supabase.co",
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_mobile_fixture",
      EXPO_PUBLIC_SUPABASE_PROJECT_ID: "mobile-project",
      URBAN_EXPECTED_DATABASE_PROJECT_ID: "mobile-project",
      URBAN_EXPECTED_DATABASE_HOST: "mobile-project.supabase.co",
    };
    expect(nativeSupabaseEnvironmentErrors(native, "development")).toEqual([]);
    expect(
      nativeSupabaseEnvironmentErrors(
        { ...native, EXPO_PUBLIC_SUPABASE_URL: "https://other-project.supabase.co" },
        "development",
      ),
    ).toContain("URBAN_EXPECTED_DATABASE_PROJECT_ID");
    expect(
      nativeSupabaseEnvironmentErrors(
        { ...native, EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "sb_secret_synthetic_fixture" },
        "development",
      ),
    ).toContain("EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY");
    expect(
      nativeSupabaseEnvironmentErrors(
        { EXPO_PUBLIC_SUPABASE_URL: native.EXPO_PUBLIC_SUPABASE_URL },
        "development",
      ),
    ).toContain("EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
    expect(nativeSupabaseEnvironmentErrors({}, "development")).toEqual([
      "EXPO_PUBLIC_SUPABASE_URL",
      "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      "EXPO_PUBLIC_SUPABASE_PROJECT_ID",
    ]);
  });

  it("accepts a matching local binding and rejects incomplete or mismatched bindings", () => {
    expect(runtimePolicy(developmentBinding, false).allowed).toBe(true);
    for (const change of [
      { VITE_SUPABASE_URL: "https://other-project.supabase.co" },
      { SUPABASE_PROJECT_ID: "other-project" },
      { SUPABASE_PROJECT_ID: "" },
      { VITE_SUPABASE_PROJECT_ID: "other-project" },
      { URBAN_EXPECTED_DATABASE_PROJECT_ID: "" },
      { URBAN_EXPECTED_DATABASE_HOST: "" },
      { SUPABASE_URL: "not a URL" },
      { SUPABASE_URL: "http://dev-project.supabase.co" },
      { VITE_SUPABASE_PUBLISHABLE_KEY: "" },
      { SUPABASE_PUBLISHABLE_KEY: "sb_publishable_other_fixture" },
      { VITE_SUPABASE_URL: "https://dev-project.supabase.co/path" },
      { SUPABASE_PUBLISHABLE_KEY: "sb_secret_wrong_role_fixture" },
    ]) {
      const result = runtimePolicy({ ...developmentBinding, ...change }, false);
      expect(result.allowed).toBe(false);
      expect(result.errors.some((error) => error.includes("fixture"))).toBe(false);
    }
    expect(
      runtimePolicy(
        { URBAN_ENV: "development", SUPABASE_URL: developmentBinding.SUPABASE_URL },
        false,
      ).allowed,
    ).toBe(false);
  });

  it("separates optional payment readiness and blocks privileged browser or mobile values", () => {
    for (const change of [
      { VITE_SUPABASE_SERVICE_ROLE_KEY: "sb_secret_synthetic_fixture" },
      { EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "sb_secret_synthetic_fixture" },
      { EXPO_PUBLIC_PAYPAL_CLIENT_SECRET: "synthetic_fixture" },
      { VITE_STRIPE_SIGNING_KEY: "synthetic_fixture" },
    ]) {
      expect(runtimePolicy({ ...developmentBinding, ...change }, false).allowed).toBe(false);
    }
    expect(
      runtimePolicy(
        {
          ...developmentBinding,
          PAYMONGO_SECRET_KEY: "sk_live_synthetic_fixture",
          STRIPE_SECRET_KEY: "sk_live_synthetic_fixture",
          XENDIT_SECRET_KEY: "xnd_production_synthetic_fixture",
          FLUTTERWAVE_SECRET_KEY: "FLWSECK-synthetic_fixture",
          PAYPAL_ENVIRONMENT: "production",
          PAYMENT_LIVE_PROCESSING_ENABLED: "true",
        },
        false,
      ).allowed,
    ).toBe(true);
    expect(
      runtimePolicy({ ...hosted, STRIPE_SECRET_KEY: "sk_live_synthetic_fixture" }, true).allowed,
    ).toBe(true);
  });

  it("rejects a legacy service-role JWT in the browser-visible publishable-key setting", () => {
    const payload = btoa(JSON.stringify({ role: "service_role" }))
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
    const key = `eyJhbGciOiJIUzI1NiJ9.${payload}.synthetic-signature`;
    expect(
      runtimePolicy(
        {
          ...hosted,
          SUPABASE_PUBLISHABLE_KEY: key,
          VITE_SUPABASE_PUBLISHABLE_KEY: key,
        },
        true,
      ).allowed,
    ).toBe(false);
  });

  it("requires an explicitly verified environment and rejects mismatched project bindings", () => {
    expect(runtimePolicy(hosted, true)).toMatchObject({ allowed: true, requireMfa: true });
    expect(runtimePolicy({}, true).allowed).toBe(false);
    expect(
      runtimePolicy(
        {
          ...hosted,
          SUPABASE_URL: "https://other-project.supabase.co",
          VITE_SUPABASE_URL: "https://other-project.supabase.co",
          URBAN_EXPECTED_DATABASE_HOST: "other-project.supabase.co",
        },
        true,
      ).allowed,
    ).toBe(false);
    expect(
      runtimePolicy(
        {
          ...hosted,
          URBAN_EXPECTED_DATABASE_PROJECT_ID: "",
        },
        true,
      ).allowed,
    ).toBe(false);
    for (const change of [
      { URBAN_ENV: "development" },
      { URBAN_ENV: "test" },
      { STAFF_POLICY_VERIFIED: "false" },
      { VITE_SUPABASE_URL: "https://other.invalid" },
      { URBAN_EXPECTED_DATABASE_HOST: "wrong.invalid" },
      { URBAN_EXPECTED_DATABASE_PROJECT_ID: "other-project" },
    ]) {
      expect(runtimePolicy({ ...hosted, ...change }, true).allowed).toBe(false);
    }
    expect(runtimePolicy({ ...hosted, STAFF_POLICY_VERIFIED: "false" }, true).errors).toContain(
      "STAFF_POLICY_VERIFIED",
    );
    expect(
      runtimePolicy(
        {
          ...hosted,
          SUPABASE_SERVICE_ROLE_KEY: "",
          STRIPE_SECRET_KEY: "sk_live_synthetic_fixture",
          PAYPAL_ENVIRONMENT: "production",
          PAYMENT_LIVE_PROCESSING_ENABLED: "true",
          STRIPE_SANDBOX_ENABLED: "true",
        },
        true,
      ),
    ).toMatchObject({ allowed: true, requireMfa: true });
    expect(
      runtimePolicy({ ...hosted, SUPABASE_SERVICE_ROLE_KEY: "malformed-synthetic-fixture" }, true),
    ).toMatchObject({ allowed: true, requireMfa: true });
    expect(
      runtimePolicy(
        {
          ...hosted,
          CMS_MEDIA_UPLOADS_ENABLED: "false",
          PROPERTY_UPLOADS_ENABLED: "false",
          STRIPE_SANDBOX_ENABLED: "false",
          PAYMONGO_SANDBOX_ENABLED: "false",
          VIDEO_PROCESSING_ENABLED: "false",
        },
        true,
      ).allowed,
    ).toBe(true);
    for (const provider of ["PAYMONGO", "PAYPAL", "XENDIT", "STRIPE", "PAYSTACK", "FLUTTERWAVE"])
      expect(
        runtimePolicy({ ...hosted, [`${provider}_SANDBOX_ENABLED`]: "true" }, true).allowed,
      ).toBe(true);
    expect(runtimePolicy({ ...hosted, URBAN_ENV: "test" }, false).allowed).toBe(false);
    expect(runtimePolicy({ ...hosted, URBAN_ENV: "staging" }, true).requireMfa).toBe(true);
  });
  it("rechecks enrollment, assurance and revocation for each staff operation", async () => {
    for (const [key, value] of Object.entries(hosted)) vi.stubEnv(key, value);
    let verified = false,
      granted = true;
    const query = {
      select: () => query,
      eq: () => query,
      is: () => ({ data: granted ? [{ role: "owner", property_id: null }] : [] }),
    };
    const caller = {
      userId: "operator",
      claims: { aal: "aal1" },
      supabase: {
        auth: {
          getUser: async () => ({
            data: {
              user: {
                id: "operator",
                email_confirmed_at: "confirmed",
                factors: verified ? [{ status: "verified" }] : [],
              },
            },
          }),
        },
        rpc: async () => ({ data: true }),
        from: () => query,
      },
    } as unknown as Caller;
    expect(await staffRole(caller)).toBeNull();
    verified = true;
    expect(await staffRole(caller)).toBeNull();
    caller.claims = { aal: "aal2" };
    expect(await staffRole(caller)).toBe("owner");
    granted = false;
    expect(await staffRole(caller)).toBeNull();
  });
  it("bounds per-actor activity with independent windows and bounded memory", () => {
    const allow = createLimiter(2);
    expect(allow("first", 1, 0)).toBe(true);
    expect(allow("first", 1, 1)).toBe(false);
    expect(allow("second", 1, 1)).toBe(true);
    expect(allow("third", 1, 1)).toBe(false);
    expect(allow("third", 1, 60000)).toBe(true);
  });
  it("keeps named mutation rate-limit budgets independent per actor", () => {
    const allow = createActionLimiter();
    for (let attempt = 0; attempt < 30; attempt++)
      expect(allow("mutation", "owner-a", 30, "cms-content", attempt)).toBe(true);
    expect(allow("mutation", "owner-a", 30, "cms-content", 30)).toBe(false);
    expect(allow("mutation", "owner-a", 60, "admin-global", 30)).toBe(true);
    expect(allow("mutation", "owner-b", 30, "cms-content", 30)).toBe(true);
  });
});
