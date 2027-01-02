import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { intersects, occupiedNights } from "@/lib/availability";
import {
  adminSearchTerm,
  canOpen,
  deskFilter,
  editSchema,
  eligibleActions,
  globalRole,
  navigationGroups,
  sections,
  visibleNavigation,
} from "@/lib/admin";
import { staffAccessStatus, staffRole, requireStaff, type Caller } from "@/lib/access.server";
import { routeTree } from "@/routeTree.gen";
import { createRouter } from "@tanstack/react-router";
import { QueryClient } from "@tanstack/react-query";

const id = "2cde4d9b-d324-4e39-a354-c2a03ff433c5";
function caller(role: string, verified = true, mfaEnrolled = false) {
  const rows = role ? [{ role, property_id: null }] : [];
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    is: () => ({ data: rows }),
  };
  return {
    userId: id,
    supabase: {
      auth: {
        getUser: async () => ({
          data: {
            user: {
              id,
              email_confirmed_at: verified ? "2026-01-01" : null,
              factors: mfaEnrolled ? [{ status: "verified" }] : [],
            },
          },
        }),
      },
      from: () => query,
      rpc: async () => ({ data: true }),
    },
  } as unknown as Caller;
}
describe("Staff authorisation", () => {
  beforeEach(() => {
    for (const [key, value] of Object.entries({
      URBAN_ENV: "development",
      SUPABASE_URL: "https://dev-project.supabase.co",
      VITE_SUPABASE_URL: "https://dev-project.supabase.co",
      SUPABASE_PROJECT_ID: "dev-project",
      VITE_SUPABASE_PROJECT_ID: "dev-project",
      URBAN_EXPECTED_DATABASE_PROJECT_ID: "dev-project",
      URBAN_EXPECTED_DATABASE_HOST: "dev-project.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_admin-fixture",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_admin-fixture",
      STRIPE_SECRET_KEY: "",
    }))
      vi.stubEnv(key, value);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("groups every supported route once and filters navigation by role and search", () => {
    const grouped = navigationGroups.flatMap((group) => group.sections);
    expect(grouped).toHaveLength(sections.length);
    expect(new Set(grouped).size).toBe(sections.length);
    expect(new Set(grouped)).toEqual(new Set(sections));
    expect(visibleNavigation("support").flatMap((group) => group.sections)).toEqual([
      "dashboard",
      "messages",
    ]);
    expect(visibleNavigation("staff").flatMap((group) => group.sections)).toEqual([
      "dashboard",
      "calendar",
      "bookings",
      "notifications",
      "messages",
    ]);
    expect(
      visibleNavigation("owner", "website and content").flatMap((group) => group.sections),
    ).toEqual(["content", "media"]);
    expect(visibleNavigation("owner", "vendor")).toEqual([]);
  });

  it("accepts bounded, plain admin search terms and rejects filter syntax", () => {
    expect(adminSearchTerm.parse(" Harbor suite ")).toBe("Harbor suite");
    for (const term of ["a", "booking,status.eq.paid", "%", "*", "x".repeat(61)])
      expect(adminSearchTerm.safeParse(term).success).toBe(false);
  });

  it("keeps the centralized media library limited to global administrators", () => {
    expect(canOpen("owner", "media")).toBe(true);
    expect(canOpen("admin", "media")).toBe(true);
    expect(canOpen("staff", "media")).toBe(false);
    expect(canOpen("support", "media")).toBe(false);
  });

  it("validates rate ranges and limits extras to supported billing modes", () => {
    const rate = {
      kind: "rate_rule",
      propertyId: id,
      fields: {
        label: "Summer",
        kind: "season",
        starts_on: "2027-03-15",
        ends_on: "2027-03-19",
        adjust_bps: -500,
      },
    };
    expect(editSchema.safeParse(rate).success).toBe(true);
    for (const change of [{ ends_on: "2027-03-14" }, { adjust_bps: -10000 }, { kind: "typo" }])
      expect(editSchema.safeParse({ ...rate, fields: { ...rate.fields, ...change } }).success).toBe(
        false,
      );
    const extra = {
      kind: "extra",
      propertyId: id,
      fields: {
        name: "Parking",
        description: "",
        price_minor: 10000,
        charge_per: "night",
        is_active: false,
      },
    };
    expect(editSchema.safeParse(extra).success).toBe(true);
    expect(
      editSchema.safeParse({ ...extra, fields: { ...extra.fields, charge_per: "unit" } }).success,
    ).toBe(false);
  });
  it("bounds desk queries and new discounts", () => {
    expect(deskFilter.safeParse({ term: "a,status.eq.paid", ascending: false }).success).toBe(
      false,
    );
    expect(
      deskFilter.safeParse({ term: "A", ascending: false, from: "2027-02-02", until: "2027-01-01" })
        .success,
    ).toBe(false);
    const offer = {
      kind: "offer",
      code: "weekend",
      propertyId: id,
      label: "Weekend",
      discount: "percent",
      value: 1000,
      minimum: 1,
      limit: 20,
      starts: "2027-01-01",
      ends: "2027-03-01",
      visible: true,
    };
    expect(editSchema.parse(offer)).toMatchObject({ code: "WEEKEND" });
    expect(editSchema.safeParse({ ...offer, value: 10001 }).success).toBe(false);
    expect(editSchema.safeParse({ ...offer, ends: "2026-12-31" }).success).toBe(false);
  });
  it("validates CMS publication, gallery URLs and immutable slugs", () => {
    const page = {
      kind: "content_item",
      mode: "create",
      contentKind: "page",
      fields: {
        title: "Guest guide",
        slug: "guest-guide",
        excerpt: "A helpful page",
        body: "Plain text only",
        imageUrl: "https://media.example/cover.webp",
        imageAlt: "City apartment at dusk",
        gallery: [{ url: "https://media.example/room.webp", alt: "Living room" }],
        blocks: [
          { type: "heading", text: "Guest guide" },
          {
            type: "image",
            url: "https://media.example/welcome.webp",
            alt: "Welcome area",
            caption: "",
          },
          { type: "link", label: "Browse stays", href: "/search" },
        ],
        categorySlug: "",
        seoTitle: "Guest guide",
        seoDescription: "How to prepare for a stay.",
        status: "draft",
        scheduledAt: null,
      },
    };
    expect(editSchema.safeParse(page).success).toBe(true);
    expect(
      editSchema.safeParse({
        ...page,
        fields: {
          ...page.fields,
          blocks: [{ type: "link", label: "unsafe", href: "javascript:alert(1)" }],
        },
      }).success,
    ).toBe(false);
    expect(
      editSchema.safeParse({
        ...page,
        fields: { ...page.fields, imageAlt: "" },
      }).success,
    ).toBe(false);
    expect(
      editSchema.safeParse({
        ...page,
        fields: {
          ...page.fields,
          status: "scheduled",
          scheduledAt: "2030-01-02T09:00:00.000Z",
        },
      }).success,
    ).toBe(true);
    expect(
      editSchema.safeParse({
        ...page,
        fields: { ...page.fields, status: "scheduled" },
      }).success,
    ).toBe(false);
    expect(
      editSchema.safeParse({
        ...page,
        contentKind: "category",
        fields: {
          ...page.fields,
          status: "scheduled",
          scheduledAt: "2030-01-02T09:00:00.000Z",
        },
      }).success,
    ).toBe(false);
    expect(
      editSchema.safeParse({
        ...page,
        fields: {
          ...page.fields,
          blocks: [],
          gallery: [{ url: "http://media.example/photo.jpg", alt: "Room" }],
        },
      }).success,
    ).toBe(false);
    expect(
      editSchema.safeParse({
        ...page,
        mode: "update",
        originalSlug: "guest-guide",
        expectedVersion: "2026-01-01T00:00:00.000Z",
        fields: { ...page.fields, slug: "renamed-guide" },
      }).success,
    ).toBe(false);
  });
  it("rejects single-factor staff when MFA enforcement is enabled", async () => {
    vi.stubEnv("STAFF_REQUIRE_MFA", "true");
    try {
      expect(await staffAccessStatus(caller("admin"))).toMatchObject({
        status: "authenticator_required",
      });
      expect(
        await staffAccessStatus({ ...caller("admin", true, true), claims: { aal: "aal1" } }),
      ).toMatchObject({ status: "mfa_step_up_required" });
      expect(await staffRole(caller("admin"))).toBeNull();
      expect(await staffRole({ ...caller("admin", true, true), claims: { aal: "aal2" } })).toBe(
        "admin",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("marks occupied nights without blocking adjacent checkouts", () => {
    const nights = occupiedNights("[2030-01-03,2030-01-05)");
    expect(intersects(nights, "2030-01-01", "2030-01-03")).toBe(false);
    expect(intersects(nights, "2030-01-03")).toBe(true);
    expect(intersects(nights, "2030-01-01", "2030-01-07")).toBe(true);
    expect(intersects(nights, "2030-01-05", "2030-01-06")).toBe(false);
  });
  it("does not promote customers, scoped grants, housekeeping or unverified users", async () => {
    expect(
      globalRole([
        { role: "admin", property_id: id },
        { role: "housekeeping", property_id: null },
      ]),
    ).toBeUndefined();
    expect(await staffRole(caller(""))).toBeNull();
    expect(await staffAccessStatus(caller(""))).toEqual({ status: "role_not_assigned" });
    expect(await staffRole(caller("owner", false))).toBeNull();
    expect(await staffAccessStatus(caller("owner", false))).toEqual({
      status: "email_confirmation_required",
    });
    await expect(requireStaff(caller("support"), "bookings")).rejects.toThrow("Forbidden");
    await expect(requireStaff(caller("staff"), "properties")).rejects.toThrow("Forbidden");
    expect(await requireStaff(caller("admin"), "properties")).toBe("admin");
  });
  it("keeps core staff authorization available without optional service or payment credentials", async () => {
    for (const [key, value] of Object.entries({
      URBAN_ENV: "staging",
      SUPABASE_URL: "https://staging-project.supabase.co",
      VITE_SUPABASE_URL: "https://staging-project.supabase.co",
      SUPABASE_PROJECT_ID: "staging-project",
      VITE_SUPABASE_PROJECT_ID: "staging-project",
      URBAN_EXPECTED_DATABASE_PROJECT_ID: "staging-project",
      URBAN_EXPECTED_DATABASE_HOST: "staging-project.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_admin-fixture",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_admin-fixture",
      SUPABASE_SERVICE_ROLE_KEY: "",
      STAFF_POLICY_VERIFIED: "true",
      PAYMENT_LIVE_PROCESSING_ENABLED: "true",
      STRIPE_SECRET_KEY: "sk_live_synthetic-fixture",
      STRIPE_SANDBOX_ENABLED: "true",
    }))
      vi.stubEnv(key, value);
    const owner = { ...caller("owner", true, true), claims: { aal: "aal2" } } as Caller;
    expect(await staffAccessStatus(owner)).toMatchObject({ status: "authorized", role: "owner" });
  });
  it("continues to deny staff access until managed authorization verification is attested", async () => {
    for (const [key, value] of Object.entries({
      URBAN_ENV: "staging",
      SUPABASE_URL: "https://staging-project.supabase.co",
      VITE_SUPABASE_URL: "https://staging-project.supabase.co",
      SUPABASE_PROJECT_ID: "staging-project",
      VITE_SUPABASE_PROJECT_ID: "staging-project",
      URBAN_EXPECTED_DATABASE_PROJECT_ID: "staging-project",
      URBAN_EXPECTED_DATABASE_HOST: "staging-project.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_admin-fixture",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_admin-fixture",
      SUPABASE_SERVICE_ROLE_KEY: "",
      STAFF_POLICY_VERIFIED: "false",
    }))
      vi.stubEnv(key, value);
    const owner = { ...caller("owner", true, true), claims: { aal: "aal2" } } as Caller;
    expect(await staffAccessStatus(owner)).toEqual({ status: "environment_not_ready" });
  });
  it("limits support and verifies every desk path", () => {
    expect(sections.filter((section) => canOpen("support", section))).toEqual([
      "dashboard",
      "messages",
    ]);
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    for (const section of sections)
      expect(router.matchRoutes(`/admin/${section}`).at(-1)?.routeId).toBe(
        "/_authenticated/admin/$section",
      );
    expect(router.matchRoutes("/admin").at(-1)?.routeId).toBe("/_authenticated/admin/");
  });
  it("never treats a hold, payment or terminal state as a request", () => {
    const actions = (state: string, checked = false, today = "2026-12-01", ready = false) =>
      eligibleActions(state, checked, "2026-12-01", "2026-12-03", today, ready);
    for (const state of [
      "hold",
      "awaiting_payment",
      "declined",
      "completed",
      "expired",
      "cancelled",
    ])
      expect(actions(state)).toEqual([]);
    expect(actions("pending_request")).toEqual(["confirmed", "declined"]);
    expect(actions("confirmed")).toEqual(["cancelled"]);
    expect(actions("confirmed", false, "2026-12-01", true)).toEqual(["check_in", "cancelled"]);
    expect(actions("confirmed", false, "2026-12-03", true)).toEqual(["no_show", "cancelled"]);
    expect(actions("confirmed", true, "2026-12-01", true)).toEqual(["cancelled"]);
    expect(actions("checked_in", false, "2026-12-02", true)).toEqual([]);
    expect(actions("checked_in", false, "2026-12-03", true)).toEqual(["check_out"]);
    expect(actions("checked_out", false, "2026-12-03", true)).toEqual(["complete"]);
    expect(actions("no_show", false, "2026-12-03", true)).toEqual([]);
  });
  it("rejects invalid dates, unsafe links and unbounded rates", () => {
    const contact = {
      kind: "customer",
      id,
      name: "Guest",
      phone: "",
      version: "2026-12-01T01:00:00Z",
    };
    expect(editSchema.safeParse(contact).success).toBe(true);
    expect(editSchema.safeParse({ ...contact, role: "owner" }).success).toBe(false);
    expect(editSchema.safeParse({ ...contact, marketing_consent: true }).success).toBe(false);
    expect(
      editSchema.safeParse({
        kind: "block",
        unitId: id,
        arrival: "2026-01-01",
        departure: "2026-01-01",
        note: "repair",
      }).success,
    ).toBe(false);
    expect(
      editSchema.safeParse({
        kind: "image",
        propertyId: id,
        fields: { url: "javascript:test()", alt: "Apartment", sort_order: 0 },
      }).success,
    ).toBe(false);
    const setting = {
      kind: "settings",
      minutes: 20,
      expectedUpdatedAt: "2026-12-25T09:00:00Z",
    };
    expect(editSchema.safeParse(setting).success).toBe(true);
    expect(editSchema.safeParse({ ...setting, minutes: 61 }).success).toBe(false);
    expect(editSchema.safeParse({ ...setting, expectedUpdatedAt: "not-a-version" }).success).toBe(
      false,
    );
    expect(editSchema.safeParse({ kind: "settings", minutes: 20 }).success).toBe(false);
  });
  it("preserves the legacy review-rejection command shape and validates supplied reason codes", () => {
    expect(editSchema.safeParse({ kind: "review", id, status: "rejected" }).success).toBe(true);
    expect(
      editSchema.safeParse({
        kind: "review",
        id,
        status: "rejected",
        reasonCode: "policy",
      }).success,
    ).toBe(true);
    expect(
      editSchema.safeParse({ kind: "review", id, status: "rejected", reasonCode: "unknown" })
        .success,
    ).toBe(false);
  });
  it("validates property maintenance and versioned task operations", () => {
    const maintenance = {
      kind: "unit_maintenance_task",
      unitId: id,
      startsOn: "2027-01-01",
      endsOn: "2027-01-03",
      title: "Inspect water heater",
      idempotencyKey: id,
    };
    expect(editSchema.safeParse(maintenance).success).toBe(true);
    expect(editSchema.safeParse({ ...maintenance, endsOn: maintenance.startsOn }).success).toBe(
      false,
    );
    const assignment = {
      kind: "unit_task",
      taskId: id,
      action: "assign",
      assigneeId: id,
      expectedVersion: 1,
      operationKey: id,
    };
    expect(editSchema.safeParse(assignment).success).toBe(true);
    expect(editSchema.safeParse({ ...assignment, assigneeId: undefined }).success).toBe(false);
    expect(
      editSchema.safeParse({ ...assignment, action: "inspection_fail", note: "Needs rework" })
        .success,
    ).toBe(false);
    expect(
      editSchema.safeParse({
        ...assignment,
        action: "inspection_fail",
        assigneeId: undefined,
        note: "Needs rework",
      }).success,
    ).toBe(true);
  });
});
