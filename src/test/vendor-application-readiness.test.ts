import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  policy: {
    mode: "test",
    allowed: true,
    secure: false,
    errors: [] as string[],
    requireMfa: true,
  },
}));

vi.mock("@/lib/policy.server", () => ({
  currentPolicy: () => state.policy,
  securityEvent: vi.fn(),
}));

import { vendorApplicationsReady } from "@/lib/vendor-applications.server";

const originalReadiness = process.env["MANAGED_VENDOR_APPLICATION_RPC_READY"];
const originalSyntheticOptIn = process.env["PRIVATE_ATTACHMENTS_ALLOW_SYNTHETIC_KEY_REUSE"];

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe("vendor application readiness", () => {
  beforeEach(() => {
    state.policy = {
      mode: "test",
      allowed: true,
      secure: false,
      errors: [],
      requireMfa: true,
    };
    process.env["MANAGED_VENDOR_APPLICATION_RPC_READY"] = "true";
    process.env["PRIVATE_ATTACHMENTS_ALLOW_SYNTHETIC_KEY_REUSE"] = "true";
  });

  afterEach(() => {
    restore("MANAGED_VENDOR_APPLICATION_RPC_READY", originalReadiness);
    restore("PRIVATE_ATTACHMENTS_ALLOW_SYNTHETIC_KEY_REUSE", originalSyntheticOptIn);
  });

  it("allows an explicitly opted-in, valid loopback test policy", () => {
    expect(vendorApplicationsReady()).toBe(true);
  });

  it("keeps the local test path closed when the synthetic opt-in is absent", () => {
    delete process.env["PRIVATE_ATTACHMENTS_ALLOW_SYNTHETIC_KEY_REUSE"];
    expect(vendorApplicationsReady()).toBe(false);
  });

  it("keeps the local test path closed when the runtime policy is invalid", () => {
    state.policy.allowed = false;
    expect(vendorApplicationsReady()).toBe(false);
  });

  it("still requires the managed vendor RPC readiness flag", () => {
    process.env["MANAGED_VENDOR_APPLICATION_RPC_READY"] = "false";
    expect(vendorApplicationsReady()).toBe(false);
  });

  it("does not enable an insecure development policy", () => {
    state.policy.mode = "development";
    expect(vendorApplicationsReady()).toBe(false);
  });

  it("continues to require the secure runtime policy outside local tests", () => {
    state.policy = {
      mode: "staging",
      allowed: true,
      secure: true,
      errors: [],
      requireMfa: true,
    };
    expect(vendorApplicationsReady()).toBe(true);
  });
});
