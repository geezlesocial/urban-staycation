import { describe, expect, it } from "vitest";
import { registrationSchema } from "@/lib/auth/registration";
import { registrationErrorMessage } from "@/lib/auth/registration-error";

describe("customer registration validation", () => {
  const valid = {
    name: " Ada Lovelace ",
    email: "ada@example.invalid",
    password: "correct horse battery staple",
    confirmPassword: "correct horse battery staple",
  };

  it("trims the name and accepts matching credentials", () => {
    expect(registrationSchema.parse(valid)).toMatchObject({ name: "Ada Lovelace" });
  });

  it("rejects invalid email, short passwords, missing names and mismatched confirmation", () => {
    for (const change of [
      { email: "not-an-email" },
      { password: "short", confirmPassword: "short" },
      { name: "  " },
      { confirmPassword: "different password" },
    ])
      expect(registrationSchema.safeParse({ ...valid, ...change }).success).toBe(false);
  });

  it("guides an existing account to sign in or password reset", () => {
    expect(
      registrationErrorMessage({ code: "user_already_exists", message: "User already registered" }),
    ).toContain("Sign in or use Forgot your password");
  });

  it("explains a managed Auth profile-save failure without exposing raw server details", () => {
    expect(
      registrationErrorMessage({
        code: "unexpected_failure",
        message: "Database error saving new user",
        status: 500,
      }),
    ).toContain("AUTH_REGISTRATION_FAILED");
    expect(
      registrationErrorMessage({ code: "unexpected_failure", message: "Internal table xyz" }),
    ).not.toContain("Internal table xyz");
  });

  it("provides actionable messages for rate limits, disabled signup and weak passwords", () => {
    expect(
      registrationErrorMessage({
        code: "over_email_send_rate_limit",
        message: "Email rate limit exceeded",
      }),
    ).toContain("Wait a while");
    expect(
      registrationErrorMessage({ code: "signup_disabled", message: "Signups not allowed" }),
    ).toContain("currently unavailable");
    expect(
      registrationErrorMessage({ code: "weak_password", message: "Password should be stronger" }),
    ).toContain("security requirements");
  });

  it("explains when Supabase's built-in email service rejects a staging recipient", () => {
    expect(
      registrationErrorMessage({
        code: "email_address_not_authorized",
        message: "Email address not authorized",
      }),
    ).toContain("Supabase organization members");
  });
});
