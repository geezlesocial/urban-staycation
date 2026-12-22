import { describe, expect, it } from "vitest";
import { stagingConfigurationErrors } from "@/lib/staging-config";

const valid = {
  STAGING_DEPLOYMENT_ENABLED: "true",
  STAGING_PUBLIC_ORIGIN: "https://urban-staycation-staging.example.workers.dev",
  STAGING_SUPABASE_URL: "https://stagingref.supabase.co",
  STAGING_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_synthetic",
  STAGING_SUPABASE_PROJECT_ID: "stagingref",
  STAGING_STAFF_POLICY_VERIFIED: "true",
  STAGING_CURRENCY_CONVERSION_ENABLED: "true",
  CLOUDFLARE_API_TOKEN: "synthetic-cloudflare-token",
  CLOUDFLARE_ACCOUNT_ID: "synthetic-account-id",
  STAGING_SUPABASE_SERVICE_ROLE_KEY: "synthetic-server-only-key",
};

describe("staging deployment configuration validation", () => {
  it("accepts a structurally valid isolated staging configuration", () => {
    expect(stagingConfigurationErrors(valid)).toEqual([]);
  });

  it("rejects disabled deployment, unverified staff policy, mixed projects and unsafe URLs", () => {
    expect(
      stagingConfigurationErrors({
        ...valid,
        STAGING_DEPLOYMENT_ENABLED: "false",
        STAGING_STAFF_POLICY_VERIFIED: "false",
        STAGING_SUPABASE_PROJECT_ID: "otherref",
        STAGING_PUBLIC_ORIGIN: "http://staging.example.invalid/path",
      }),
    ).toEqual(
      expect.arrayContaining([
        "STAGING_DEPLOYMENT_ENABLED",
        "STAGING_STAFF_POLICY_VERIFIED",
        "STAGING_SUPABASE_PROJECT_ID",
        "STAGING_PUBLIC_ORIGIN",
      ]),
    );
  });

  it("rejects a secret key in public configuration and reports names without values", () => {
    const secret = "sb_secret_synthetic-never-log-this-key";
    const errors = stagingConfigurationErrors({
      ...valid,
      STAGING_SUPABASE_PUBLISHABLE_KEY: secret,
      STAGING_SUPABASE_SERVICE_ROLE_KEY: "synthetic-distinct-server-only-key",
    });
    expect(errors).toContain("STAGING_SUPABASE_PUBLISHABLE_KEY");
    expect(errors.join(" ")).not.toContain(secret);
  });

  it("rejects legacy JWT service-role keys in public configuration", () => {
    const payload = btoa(JSON.stringify({ role: "service_role" }))
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
    const errors = stagingConfigurationErrors({
      ...valid,
      STAGING_SUPABASE_PUBLISHABLE_KEY: `eyJhbGciOiJIUzI1NiJ9.${payload}.synthetic-signature`,
    });
    expect(errors).toContain("STAGING_SUPABASE_PUBLISHABLE_KEY");
  });
});
