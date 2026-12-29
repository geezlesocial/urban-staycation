import { describe, expect, it } from "vitest";
import { describeAdminEnvironment } from "@/lib/admin-environment";

describe("administrator environment label", () => {
  it("classifies the configured Supabase endpoint rather than the app hostname", () => {
    expect(describeAdminEnvironment("http://127.0.0.1:54321")).toBe(
      "Local development (127.0.0.1)",
    );
  });

  it("recognizes localhost aliases", () => {
    expect(describeAdminEnvironment("http://localhost:54321")).toBe(
      "Local development (localhost)",
    );
    expect(describeAdminEnvironment("http://preview.localhost:54321")).toBe(
      "Local development (preview.localhost)",
    );
    expect(describeAdminEnvironment("http://[::1]:54321")).toBe("Local development ([::1])");
  });

  it("identifies remote Supabase endpoints as hosted", () => {
    expect(describeAdminEnvironment("https://project.supabase.co")).toBe(
      "Hosted (project.supabase.co)",
    );
  });

  it("fails closed for missing or malformed backend URLs", () => {
    expect(describeAdminEnvironment()).toBe("Backend unverified");
    expect(describeAdminEnvironment("not-a-url")).toBe("Backend unverified");
    expect(describeAdminEnvironment("file:///tmp/backend")).toBe("Backend unverified");
  });
});
