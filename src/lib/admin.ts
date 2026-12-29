import { z } from "zod";
import { contentMediaUrl } from "./content-media-policy";
import { emailNotificationEvents, validateEmailTemplate } from "./email-templates";
import type { Tables } from "@/integrations/supabase/types";

export const sections = [
  "dashboard",
  "properties",
  "units",
  "bookings",
  "calendar",
  "customers",
  "payments",
  "refunds",
  "pricing",
  "promotions",
  "messages",
  "reviews",
  "notifications",
  "staff",
  "reports",
  "settings",
  "content",
  "security",
  "audit-logs",
] as const;
export type Section = (typeof sections)[number];

export const sectionLabels: Record<Section, string> = {
  dashboard: "Dashboard",
  properties: "Properties",
  units: "Units",
  bookings: "Bookings",
  calendar: "Availability calendar",
  customers: "Customers",
  payments: "Payments",
  refunds: "Refunds",
  pricing: "Pricing",
  promotions: "Promotions",
  messages: "Messages",
  reviews: "Reviews",
  notifications: "Notifications",
  staff: "Staff",
  reports: "Reports",
  settings: "Settings",
  content: "Website content",
  security: "Security",
  "audit-logs": "Audit logs",
};

export const navigationGroups: ReadonlyArray<{
  label: string;
  sections: readonly Section[];
}> = [
  { label: "Overview", sections: ["dashboard"] },
  {
    label: "Accommodation management",
    sections: ["properties", "units", "calendar", "pricing"],
  },
  { label: "Reservation management", sections: ["bookings", "notifications"] },
  { label: "Financial management", sections: ["payments", "refunds"] },
  { label: "Customers and communications", sections: ["customers", "messages", "reviews"] },
  { label: "Marketing and growth", sections: ["promotions"] },
  { label: "Website and content", sections: ["content"] },
  { label: "Staff and security", sections: ["staff", "security", "audit-logs"] },
  { label: "Reports and analytics", sections: ["reports"] },
  { label: "Platform settings", sections: ["settings"] },
];

const roles = ["owner", "admin", "staff", "support"] as const;
export type StaffRole = (typeof roles)[number];
export function globalRole(rows: Pick<Tables<"user_roles">, "role" | "property_id">[]) {
  return roles.find((role) => rows.some((row) => row.role === role && row.property_id === null));
}
export function canOpen(role: StaffRole, section: Section) {
  if (role === "owner" || role === "admin") return true;
  if (section === "dashboard" || section === "messages") return true;
  return role === "staff" && ["bookings", "calendar", "notifications"].includes(section);
}

export function visibleNavigation(role: StaffRole, search = "") {
  const query = search.trim().toLocaleLowerCase();
  return navigationGroups
    .map((group) => {
      const groupMatches = group.label.toLocaleLowerCase().includes(query);
      return {
        ...group,
        sections: group.sections.filter(
          (section) =>
            canOpen(role, section) &&
            (!query ||
              groupMatches ||
              `${sectionLabels[section]} ${section}`.toLocaleLowerCase().includes(query)),
        ),
      };
    })
    .filter((group) => group.sections.length > 0);
}

export const adminSearchTerm = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .regex(/^[\p{L}\p{N} .@'-]*$/u, "Use letters, numbers, spaces or simple punctuation.");

export const deskFilter = z
  .object({
    term: z
      .string()
      .trim()
      .max(60)
      .regex(/^[\p{L}\p{N} .@'-]*$/u, "Use letters, numbers, spaces or simple punctuation."),
    from: z.iso.date().optional(),
    until: z.iso.date().optional(),
    ascending: z.boolean(),
    status: z
      .enum([
        "hold",
        "pending_request",
        "awaiting_payment",
        "confirmed",
        "declined",
        "cancelled",
        "expired",
        "completed",
        "pending",
        "paid",
        "review",
        "failed",
        "refunded",
      ])
      .optional(),
  })
  .refine(
    (filter) => !filter.from || !filter.until || filter.from < filter.until,
    "Choose an end date after the start.",
  );
export type DeskFilter = z.infer<typeof deskFilter>;
const id = z.uuid();
const title = z.string().trim().min(1).max(120);
const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
const list = z.array(title).max(60);
const slug = z
  .string()
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const contentHref = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((value) => {
    if (value.startsWith("/") && !value.startsWith("//") && !value.includes("\\")) return true;
    try {
      const parsed = new URL(value);
      return parsed.protocol === "https:" && !parsed.username && !parsed.password;
    } catch {
      return false;
    }
  }, "Use a same-site path or HTTPS link");
export const contentBlockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heading"), text: z.string().trim().min(1).max(160) }),
  z.object({ type: z.literal("paragraph"), text: z.string().trim().min(1).max(10000) }),
  z.object({ type: z.literal("callout"), text: z.string().trim().min(1).max(2000) }),
  z.object({
    type: z.literal("image"),
    url: contentMediaUrl,
    alt: z.string().trim().min(1).max(120),
    caption: z.string().trim().max(240),
  }),
  z.object({ type: z.literal("link"), label: title, href: contentHref }),
]);
export type ContentBlock = z.infer<typeof contentBlockSchema>;
export const contentBlocksSchema = z.array(contentBlockSchema).max(50);
const nights = z.int().min(1).max(365);
const money = z.int().min(0).max(100000000);
const rate = z.int().min(0).max(10000);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const timezone = title.refine((value) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, "Use an IANA time zone");
export const decisionSchema = z.object({
  bookingId: id,
  next: z.enum(["confirmed", "declined", "cancelled"]),
  note: z.string().trim().max(500).optional(),
});
export function eligibleActions(
  status: string,
  checkedIn: boolean,
  arrival: string,
  departure: string,
  today: string,
  operationsReady = false,
) {
  if (status === "pending_request")
    return today <= arrival ? ["confirmed", "declined"] : ["declined"];
  if (status === "confirmed") {
    if (!operationsReady) return ["cancelled"];
    if (checkedIn) return ["cancelled"];
    if (today >= departure) return ["no_show", "cancelled"];
    return today >= arrival ? ["check_in", "cancelled"] : ["cancelled"];
  }
  if (!operationsReady) return [];
  if (status === "checked_in") return today >= departure ? ["check_out"] : [];
  if (status === "checked_out") return ["complete"];
  return [];
}
export const editSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("rate_rule"),
    propertyId: id,
    id: id.optional(),
    fields: z
      .object({
        label: title,
        kind: z.enum(["season", "event"]),
        starts_on: z.iso.date(),
        ends_on: z.iso.date(),
        adjust_bps: z.int().min(-9999).max(10000),
      })
      .refine(
        (fields) => fields.ends_on >= fields.starts_on,
        "End date cannot precede the start date.",
      ),
  }),
  z.object({
    kind: z.literal("remove_future_rate"),
    propertyId: id,
    id,
    starts: z.iso.date(),
    ends: z.iso.date(),
    adjustment: z.int(),
    label: title,
    rateType: z.enum(["season", "event"]),
  }),
  z.object({
    kind: z.literal("extra"),
    propertyId: id,
    id: id.optional(),
    fields: z.object({
      name: title,
      description: z.string().trim().max(500),
      price_minor: money,
      charge_per: z.enum(["guest", "night", "stay"]),
      is_active: z.boolean(),
    }),
  }),
  z.object({
    kind: z.literal("destination"),
    fields: z.object({ name: title, slug, country: title, timezone }),
  }),
  z.object({
    kind: z.literal("property"),
    id: id.optional(),
    fields: z
      .object({
        name: title,
        slug,
        property_type: title,
        destination_id: id,
        currency: z.string().regex(/^[A-Z]{3}$/),
        tagline: z.string().trim().max(200),
        neighbourhood: z.string().trim().max(120),
        description: z.string().trim().max(8000),
        cancellation_policy: z.enum(["flexible", "moderate", "strict"]),
        instant_book: z.boolean(),
        is_featured: z.boolean(),
        min_nights: nights,
        max_nights: nights,
        lead_days: z.int().min(0).max(365),
        check_in_time: time,
        check_out_time: time,
        amenities: list,
        accessibility: list,
        house_rules: z.array(z.string().trim().min(1).max(500)).max(50),
      })
      .refine(
        (fields) => fields.min_nights <= fields.max_nights,
        "Minimum nights must not exceed maximum",
      ),
  }),
  z.object({ kind: z.literal("publish"), id, publish: z.boolean() }),
  z.object({
    kind: z.literal("pricing"),
    id,
    fields: z.object({
      weekly_discount_bps: rate,
      monthly_discount_bps: rate,
      weekend_bps: rate,
      base_occupancy: z.int().min(1).max(28),
      extra_guest_fee_minor: money,
      cleaning_fee_minor: money,
      service_fee_bps: rate,
      tax_bps: rate,
      deposit_bps: rate.min(1),
    }),
  }),
  z.object({
    kind: z.literal("unit"),
    id: id.optional(),
    propertyId: id,
    fields: z.object({
      name: title,
      max_guests: z.int().min(1).max(28),
      bedrooms: z.int().min(0).max(30),
      beds: z.int().min(1).max(50),
      bathrooms: z.number().min(0.5).max(30).multipleOf(0.5),
      bed_summary: z.string().trim().max(250),
      base_price_minor: money.min(1),
      is_active: z.boolean(),
    }),
  }),
  z.object({
    kind: z.literal("image"),
    propertyId: id,
    fields: z.object({
      url: z.url({ protocol: /^https$/ }).max(2048),
      alt: title,
      sort_order: z.int().min(0).max(9999),
    }),
  }),
  z.object({ kind: z.literal("photo"), id, sort: z.int().min(0).max(9999), cover: z.boolean() }),
  z
    .object({
      kind: z.literal("block"),
      unitId: id,
      arrival: z.iso.date(),
      departure: z.iso.date(),
      note: title,
    })
    .refine((input) => input.arrival < input.departure, "End must follow start"),
  z.object({ kind: z.literal("release"), id }),
  z
    .object({
      kind: z.literal("booking_operation"),
      id,
      operation: z.enum(["check_in", "check_out", "complete", "no_show"]),
      idempotencyKey: z.uuid(),
      guestVerified: z.boolean(),
    })
    .refine((command) => command.guestVerified === (command.operation === "check_in"), {
      message: "Guest verification is required only for check-in.",
      path: ["guestVerified"],
    }),
  z
    .object({
      kind: z.literal("unit_maintenance_task"),
      unitId: id,
      startsOn: z.iso.date(),
      endsOn: z.iso.date(),
      title: title.max(120),
      idempotencyKey: z.uuid(),
    })
    .refine((command) => command.startsOn < command.endsOn, {
      message: "The maintenance end date must follow its start date.",
      path: ["endsOn"],
    }),
  z
    .object({
      kind: z.literal("unit_task"),
      taskId: id,
      action: z.enum(["assign", "start", "work_completed", "inspection_pass", "inspection_fail"]),
      assigneeId: id.optional(),
      expectedVersion: z.int().positive(),
      operationKey: z.uuid(),
      note: z.string().trim().max(500).optional(),
    })
    .refine((command) => (command.action === "assign") === Boolean(command.assigneeId), {
      message: "Only assignment operations can include an assignee.",
      path: ["assigneeId"],
    }),
  z
    .object({
      kind: z.literal("unit_work_order_create"),
      unitId: id,
      startsOn: z.iso.date(),
      endsOn: z.iso.date(),
      title: title.max(120),
      category: z.string().trim().min(2).max(40),
      priority: z.enum(["low", "normal", "high", "urgent"]),
      severity: z.enum(["low", "medium", "high", "critical"]),
      dueAtLocal: localDateTime,
      estimatedMinutes: z.int().min(1).max(10080),
      inspectionRequired: z.boolean(),
      assetId: id.optional(),
      idempotencyKey: z.uuid(),
    })
    .refine((command) => command.startsOn < command.endsOn, {
      message: "The maintenance end date must follow its start date.",
      path: ["endsOn"],
    }),
  z.object({
    kind: z.literal("unit_work_order_control"),
    taskId: id,
    action: z.enum(["cancel", "reopen"]),
    expectedVersion: z.int().positive(),
    operationKey: z.uuid(),
    reason: z.string().trim().min(1).max(500),
  }),
  z
    .object({
      kind: z.literal("unit_work_order_schedule"),
      taskId: id,
      scheduledLocal: localDateTime,
      dueLocal: localDateTime,
      priority: z.enum(["low", "normal", "high", "urgent"]),
      severity: z.enum(["low", "medium", "high", "critical"]),
      estimatedMinutes: z.int().min(1).max(10080),
      expectedVersion: z.int().positive(),
      operationKey: z.uuid(),
      reason: z.string().trim().min(1).max(500),
    })
    .refine((command) => command.scheduledLocal < command.dueLocal, {
      message: "The due time must follow the scheduled start.",
      path: ["dueLocal"],
    }),
  z
    .object({
      kind: z.literal("unit_asset"),
      action: z.enum(["create", "update", "inspect", "service_schedule", "retire"]),
      propertyId: id,
      assetId: id.optional(),
      unitId: id.optional(),
      name: z.string().trim().max(120).optional(),
      category: z.string().trim().max(50).optional(),
      location: z.string().trim().max(160).optional(),
      condition: z.enum(["unknown", "good", "fair", "poor", "unsafe"]).optional(),
      status: z.enum(["active", "needs_service", "out_of_service"]).optional(),
      warrantyReference: z.string().trim().max(160).optional(),
      serviceReference: z.string().trim().max(160).optional(),
      nextServiceAt: z.iso.datetime({ offset: true }).optional(),
      intervalDays: z.int().min(1).max(3650).optional(),
      expectedVersion: z.int().positive().optional(),
      operationKey: z.uuid(),
      reason: z.string().trim().min(1).max(500),
    })
    .refine((command) => command.action !== "create" || (command.name && command.category), {
      message: "A name and category are required to register equipment.",
      path: ["name"],
    }),
  z.object({
    kind: z.literal("unit_state_override"),
    unitId: id,
    state: z.enum(["clean", "dirty", "inspection_pending", "ready", "out_of_service"]),
    expectedVersion: z.int().positive(),
    operationKey: z.uuid(),
    reason: z.string().trim().min(1).max(500),
  }),
  z.object({
    kind: z.literal("unit_service_request"),
    requestId: id,
    action: z.enum(["acknowledge", "start", "resolve", "close", "reopen"]),
    expectedVersion: z.int().positive(),
    operationKey: z.uuid(),
    note: z.string().trim().max(500).optional(),
  }),
  z
    .object({
      kind: z.literal("customer"),
      id,
      name: z.string().trim().max(120),
      phone: z.string().trim().max(40),
      version: z.iso.datetime({ offset: true }),
    })
    .strict(),
  z.object({
    kind: z.literal("reservation"),
    id,
    phone: z.string().trim().max(40),
    requests: z.string().trim().max(1000),
    version: z.iso.datetime({ offset: true }),
  }),
  z
    .object({
      kind: z.literal("offer"),
      propertyId: id,
      code: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z0-9][A-Z0-9-]{2,39}$/),
      label: title,
      discount: z.enum(["percent", "fixed"]),
      value: money.min(1),
      minimum: nights,
      limit: z.int().min(1).max(1000000),
      starts: z.iso.date(),
      ends: z.iso.date(),
      visible: z.boolean(),
    })
    .refine((input) => input.starts <= input.ends, "End date must be on or after start.")
    .refine(
      (input) => input.discount !== "percent" || input.value <= 10000,
      "Maximum discount is 10000 basis points.",
    ),
  z.object({ kind: z.literal("promotion"), id, active: z.boolean() }),
  z.object({ kind: z.literal("review"), id, status: z.enum(["published", "rejected"]) }),
  z.object({
    kind: z.literal("announcement"),
    message: z.string().trim().min(1).max(240),
    ends: z.iso.date(),
  }),
  z.object({ kind: z.literal("withdraw"), id }),
  z.object({
    kind: z.literal("settings"),
    minutes: z.int().min(5).max(60),
    expectedUpdatedAt: z.iso.datetime({ offset: true }),
  }),
  z.object({
    kind: z.literal("email_settings"),
    provider: z.enum(["smtp", "resend", "postmark"]),
    enabled: z.boolean(),
    senderName: z.string().trim().min(1).max(120),
    senderEmail: z.email().max(254),
    replyToEmail: z.union([z.literal(""), z.email().max(254)]),
    expectedVersion: z.int().positive(),
  }),
  z
    .object({
      kind: z.literal("email_template"),
      eventType: z.enum(emailNotificationEvents),
      subject: z.string().min(1).max(180),
      text: z.string().min(1).max(10_000),
      expectedVersion: z.int().positive(),
    })
    .superRefine((command, context) => {
      for (const message of validateEmailTemplate(command.eventType, command.subject, command.text))
        context.addIssue({ code: "custom", path: ["text"], message });
    }),
  z.object({
    kind: z.literal("email_manual_retry"),
    eventKey: z.string().trim().min(1).max(240),
    expectedAttempts: z.int().min(1).max(32),
    expectedManualRetryCount: z.int().min(0).max(2),
  }),
  z
    .object({
      kind: z.literal("content_item"),
      mode: z.enum(["create", "update"]),
      contentKind: z.enum(["page", "post", "category"]),
      originalSlug: slug.optional(),
      expectedVersion: z.iso.datetime({ offset: true }).optional(),
      fields: z.object({
        title,
        slug,
        excerpt: z.string().trim().max(1000),
        body: z.string().trim().max(100000),
        imageUrl: z.union([z.literal(""), contentMediaUrl]),
        imageAlt: z.string().trim().max(120),
        gallery: z
          .array(
            z.object({
              url: contentMediaUrl,
              alt: title,
            }),
          )
          .max(30),
        blocks: contentBlocksSchema,
        categorySlug: z.union([z.literal(""), slug]),
        seoTitle: z.string().trim().max(120),
        seoDescription: z.string().trim().max(320),
        status: z.enum(["draft", "published", "scheduled"]),
        scheduledAt: z.iso.datetime({ offset: true }).nullable(),
      }),
    })
    .superRefine((command, context) => {
      if (command.mode === "update" && !command.expectedVersion)
        context.addIssue({
          code: "custom",
          path: ["expectedVersion"],
          message: "Refresh before updating this content.",
        });
      if (
        command.mode === "update" &&
        (!command.originalSlug || command.fields.slug !== command.originalSlug)
      )
        context.addIssue({
          code: "custom",
          path: ["fields", "slug"],
          message: "Content slugs cannot be changed after creation.",
        });
      if (command.mode === "create" && command.originalSlug)
        context.addIssue({
          code: "custom",
          path: ["originalSlug"],
          message: "New content cannot supply an existing slug.",
        });
      if (command.contentKind === "category" && command.fields.categorySlug)
        context.addIssue({
          code: "custom",
          path: ["fields", "categorySlug"],
          message: "Categories cannot belong to another category.",
        });
      if (command.fields.imageUrl && !command.fields.imageAlt)
        context.addIssue({
          code: "custom",
          path: ["fields", "imageAlt"],
          message: "Add descriptive alt text for the featured image.",
        });
      if (
        command.fields.status === "scheduled" &&
        (!command.fields.scheduledAt || Date.parse(command.fields.scheduledAt) <= Date.now())
      )
        context.addIssue({
          code: "custom",
          path: ["fields", "scheduledAt"],
          message: "Choose a publication time in the future.",
        });
      if (command.contentKind === "category" && command.fields.status === "scheduled")
        context.addIssue({
          code: "custom",
          path: ["fields", "status"],
          message: "Blog categories cannot be scheduled.",
        });
      if (command.fields.status !== "scheduled" && command.fields.scheduledAt)
        context.addIssue({
          code: "custom",
          path: ["fields", "scheduledAt"],
          message: "A publication time is only valid for scheduled content.",
        });
    }),
  z.object({
    kind: z.literal("content_archive"),
    contentKind: z.enum(["page", "post", "category"]),
    slug,
    expectedVersion: z.iso.datetime({ offset: true }),
  }),
]);
export type Edit = z.infer<typeof editSchema>;
export const permission: Record<Edit["kind"], Section> = {
  property: "properties",
  destination: "properties",
  image: "properties",
  photo: "properties",
  publish: "properties",
  pricing: "pricing",
  rate_rule: "pricing",
  remove_future_rate: "pricing",
  extra: "pricing",
  unit: "units",
  block: "calendar",
  release: "calendar",
  booking_operation: "bookings",
  unit_maintenance_task: "bookings",
  unit_task: "bookings",
  unit_work_order_create: "bookings",
  unit_work_order_control: "bookings",
  unit_work_order_schedule: "bookings",
  unit_asset: "units",
  unit_state_override: "bookings",
  unit_service_request: "bookings",
  reservation: "bookings",
  customer: "customers",
  offer: "promotions",
  promotion: "promotions",
  review: "reviews",
  announcement: "settings",
  withdraw: "settings",
  settings: "settings",
  email_settings: "settings",
  email_template: "settings",
  email_manual_retry: "settings",
  content_item: "content",
  content_archive: "content",
};
