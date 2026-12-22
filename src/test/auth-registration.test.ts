import { describe, expect, it } from "vitest";
import { registrationSchema } from "@/lib/auth/registration";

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
});
