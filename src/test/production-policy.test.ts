import { afterEach, describe, expect, it, vi } from "vitest";
import { runtimePolicy, createLimiter } from "@/lib/policy.server";
import { staffRole, type Caller } from "@/lib/access.server";

const hosted = {
  URBAN_ENV: "production",
  SUPABASE_URL: "https://isolated.example.invalid",
  VITE_SUPABASE_URL: "https://isolated.example.invalid",
  SUPABASE_PROJECT_ID: "staging-project",
  URBAN_EXPECTED_DATABASE_PROJECT_ID: "staging-project",
  URBAN_EXPECTED_DATABASE_HOST: "isolated.example.invalid",
  STAFF_POLICY_VERIFIED: "true",
  SUPABASE_SERVICE_ROLE_KEY: crypto.randomUUID(),
  SUPABASE_PUBLISHABLE_KEY: crypto.randomUUID(),
  VITE_SUPABASE_PUBLISHABLE_KEY: "",
};
hosted.VITE_SUPABASE_PUBLISHABLE_KEY = hosted.SUPABASE_PUBLISHABLE_KEY;
afterEach(() => vi.unstubAllEnvs());
describe("Privileged deployment boundaries", () => {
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

  it("requires an explicitly verified environment and refuses sandbox or mixed projects", () => {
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
      { PAYMONGO_SANDBOX_ENABLED: "true" },
      { VITE_SUPABASE_URL: "https://other.invalid" },
      { URBAN_EXPECTED_DATABASE_HOST: "wrong.invalid" },
      { SUPABASE_SERVICE_ROLE_KEY: "" },
      { URBAN_EXPECTED_DATABASE_PROJECT_ID: "other-project" },
      { PAYMENT_LIVE_PROCESSING_ENABLED: "true" },
    ]) {
      expect(runtimePolicy({ ...hosted, ...change }, true).allowed).toBe(false);
    }
    for (const provider of ["PAYMONGO", "PAYPAL", "XENDIT", "STRIPE", "PAYSTACK", "FLUTTERWAVE"]) {
      expect(
        runtimePolicy({ ...hosted, [`${provider}_SANDBOX_ENABLED`]: "true" }, true).allowed,
      ).toBe(false);
    }
    expect(
      runtimePolicy({ ...hosted, URBAN_ENV: "staging", PAYPAL_SANDBOX_ENABLED: "true" }, true)
        .allowed,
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
});
