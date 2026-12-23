import { describe, expect, test } from "bun:test";

import { validateCredentials, validateEmail, validateNewPassword } from "../src/auth/validation";

describe("native account form validation", () => {
  test("normalizes whitespace around an email address", () => {
    expect(validateEmail(" guest@example.com ")).toBeNull();
  });

  test("requires a valid email and password", () => {
    expect(validateCredentials("signin", "bad-email", "secret123")).toBe(
      "Enter a valid email address.",
    );
    expect(validateCredentials("signin", "guest@example.com", "")).toBe("Enter your password.");
  });

  test("applies the minimum only to account creation", () => {
    expect(validateCredentials("signup", "guest@example.com", "short")).toBe(
      "Use at least 8 characters for your password.",
    );
    expect(validateCredentials("signin", "guest@example.com", "short")).toBeNull();
    expect(validateCredentials("signup", "guest@example.com", "staycation123")).toBeNull();
  });

  test("checks a new password before account recovery", () => {
    expect(validateNewPassword("short")).toBe("Use at least 8 characters for your password.");
    expect(validateNewPassword("staysafe123")).toBeNull();
  });
});
