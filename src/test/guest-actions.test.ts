import { describe, expect, it } from "vitest";
import { guestCommand, guestOptions, outstanding } from "@/lib/guest-actions";
import { guestAction } from "@/lib/booking.server";
import type { Caller } from "@/lib/access.server";

const stay = {
  user_id: "account",
  status: "confirmed",
  arrival: "2030-05-10",
  departure: "2030-05-12",
};
const reference = "MUS-12345678";
describe("Account stay actions", () => {
  it("requires a verified non-anonymous session even for a valid reference", async () => {
    const caller = {
      userId: "account",
      supabase: {
        auth: { getUser: async () => ({ data: { user: { id: "account", is_anonymous: true } } }) },
      },
    } as unknown as Caller;
    await expect(guestAction(caller, { kind: "arrival", reference })).rejects.toThrow("Verify");
    for (const user of [undefined, "another"]) {
      expect(guestOptions(stay, user, stay.arrival, [], false).arrival).toBe(false);
      expect(
        guestOptions({ ...stay, status: "completed" }, user, stay.arrival, [], false).review,
      ).toBe(false);
    }
  });
  it("fails closed before privileged booking reads when secure arrival RPC is not verified", async () => {
    const values: Record<string, string | undefined> = {
      URBAN_ENV: "staging",
      SUPABASE_URL: "https://project.example",
      VITE_SUPABASE_URL: "https://project.example",
      SUPABASE_PROJECT_ID: "project",
      VITE_SUPABASE_PROJECT_ID: "project",
      URBAN_EXPECTED_DATABASE_HOST: "project.example",
      URBAN_EXPECTED_DATABASE_PROJECT_ID: "project",
      SUPABASE_PUBLISHABLE_KEY: "public-test-key",
      VITE_SUPABASE_PUBLISHABLE_KEY: "public-test-key",
      SUPABASE_SERVICE_ROLE_KEY: "sb_secret_synthetic-fixture",
      STRIPE_SECRET_KEY: "",
      STAFF_POLICY_VERIFIED: "true",
      MANAGED_GUEST_ARRIVAL_RPC_READY: undefined,
    };
    const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
    Object.entries(values).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
    try {
      const caller = {
        userId: "account",
        supabase: {
          auth: {
            getUser: async () => ({
              data: {
                user: { id: "account", email_confirmed_at: "2026-01-01", is_anonymous: false },
              },
              error: null,
            }),
          },
        },
      } as unknown as Caller;
      await expect(guestAction(caller, { kind: "arrival", reference })).rejects.toThrow(
        "managed transaction is verified",
      );
    } finally {
      Object.entries(previous).forEach(([key, value]) => {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      });
    }
  });
  it("accepts check-in requests once during the confirmed stay, not checkouts", () => {
    expect(guestOptions(stay, "account", stay.arrival, [], false).arrival).toBe(true);
    expect(guestOptions(stay, "account", stay.departure, [], false).arrival).toBe(false);
    for (const state of ["check_in_requested", "checked_in"])
      expect(guestOptions(stay, "account", stay.arrival, [state], false).arrival).toBe(false);
    expect(
      guestOptions({ ...stay, status: "cancelled" }, "account", stay.arrival, [], false).arrival,
    ).toBe(false);
  });
  it("accepts only one review per completed stay and never trusts submitted author fields", () => {
    const completed = { ...stay, status: "completed" };
    expect(guestOptions(stay, "account", stay.arrival, [], false).review).toBe(false);
    expect(guestOptions(completed, "account", stay.departure, [], false).review).toBe(true);
    expect(guestOptions(completed, "account", stay.departure, [], true).review).toBe(false);
    const review = { kind: "review", reference, rating: 5, body: "A helpful host." };
    expect(guestCommand.parse({ ...review, author_name: "wrong", status: "published" })).toEqual(
      review,
    );
    expect(guestCommand.safeParse({ ...review, rating: 6 }).success).toBe(false);
  });
  it("counts settled amounts only and defers disputed or ambiguous balances", () => {
    const paid = { kind: "deposit", status: "paid", amountMinor: 500, currency: "PHP" };
    expect(outstanding(1500, "PHP", [paid, { ...paid, status: "pending" }])).toBe(1000);
    for (const change of [
      { currency: "USD" },
      { status: "review" },
      { kind: "refund" },
      { amountMinor: 2000 },
    ])
      expect(outstanding(1500, "PHP", [{ ...paid, ...change }])).toBeNull();
  });
});
