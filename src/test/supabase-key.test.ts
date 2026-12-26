import { describe, expect, it } from "vitest";
import { isPrivilegedSupabaseKey, isServiceRoleSupabaseKey } from "@/lib/supabase-key";

describe("Supabase server credential classification", () => {
  it("keeps privileged browser detection broad and service readiness strict", () => {
    const malformedSecret = "sb_secret_short";
    const validSecret = `sb_secret_${"S".repeat(40)}`;

    expect(isPrivilegedSupabaseKey(malformedSecret)).toBe(true);
    expect(isServiceRoleSupabaseKey(malformedSecret)).toBe(false);
    expect(isServiceRoleSupabaseKey(validSecret)).toBe(true);
    expect(isServiceRoleSupabaseKey("sb_publishable_synthetic")).toBe(false);
    expect(isServiceRoleSupabaseKey(undefined)).toBe(false);
  });

  it("accepts a legacy service-role JWT and rejects other JWT roles", () => {
    const encode = (value: unknown) =>
      btoa(JSON.stringify(value)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
    const header = encode({ alg: "HS256", typ: "JWT" });
    const service = `${header}.${encode({ role: "service_role" })}.synthetic`;
    const anon = `${header}.${encode({ role: "anon" })}.synthetic`;

    expect(isServiceRoleSupabaseKey(service)).toBe(true);
    expect(isServiceRoleSupabaseKey(anon)).toBe(false);
  });
});
