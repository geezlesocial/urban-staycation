import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import { checked, requireStaff, type Caller } from "./access.server";
import { limitActions, securityEvent } from "./policy.server";
import { contentBlocksSchema, type DeskFilter, type Edit } from "./admin";
import { isPublicContent } from "./content.policy";
import { contentMediaPublicUrl, contentMediaUrl } from "./content-media-policy";
import { isServiceRoleSupabaseKey } from "./supabase-key";

export const contentKinds = ["page", "post", "category"] as const;
export type ContentKind = (typeof contentKinds)[number];
export type ContentStatus = "draft" | "published" | "scheduled" | "archived";
type ContentSnapshot = Omit<ContentFields, "status"> & { status: ContentStatus };

const galleryItem = z.object({
  url: contentMediaUrl,
  alt: z.string().trim().min(1).max(120),
});
const fieldsSchema = z.object({
  title: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(120),
  excerpt: z.string().trim().max(1000),
  body: z.string().trim().max(100000),
  imageUrl: z.union([z.literal(""), contentMediaUrl]),
  imageAlt: z.string().trim().max(120).default(""),
  gallery: z.array(galleryItem).max(30),
  blocks: contentBlocksSchema.default([]),
  categorySlug: z.union([
    z.literal(""),
    z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(120),
  ]),
  seoTitle: z.string().trim().max(120),
  seoDescription: z.string().trim().max(320),
  status: z.enum(["draft", "published", "scheduled"]),
  scheduledAt: z.iso.datetime({ offset: true }).nullable().default(null),
});

export type ContentFields = z.infer<typeof fieldsSchema>;
export type ContentRecord = Omit<ContentFields, "status"> & { status: ContentStatus } & {
  kind: ContentKind;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  publishedAt: string | null;
  history: { at: string; actor: string; fields: ContentSnapshot }[];
};

const snapshotSchema = fieldsSchema.omit({ status: true }).extend({
  status: z.enum(["draft", "published", "scheduled", "archived"]),
});
const recordSchema = fieldsSchema.omit({ status: true }).extend({
  status: z.enum(["draft", "published", "scheduled", "archived"]),
  kind: z.enum(contentKinds),
  createdAt: z.iso.datetime({ offset: true }),
  createdBy: z.uuid(),
  updatedAt: z.iso.datetime({ offset: true }),
  updatedBy: z.uuid(),
  publishedAt: z.iso.datetime({ offset: true }).nullable(),
  history: z
    .array(
      z.object({
        at: z.iso.datetime({ offset: true }),
        actor: z.uuid(),
        fields: snapshotSchema,
      }),
    )
    .max(30),
});

const keyFor = (kind: ContentKind, slug: string) => `cms:v1:${kind}:${slug}`;
const storageAvailable = () =>
  Boolean(
    process.env["SUPABASE_URL"] &&
    isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"]),
  );

export class PublishedContentUnavailableError extends Error {
  readonly statusCode = 503;

  constructor() {
    super("Published content is temporarily unavailable. Please try again shortly.");
    this.name = "PublishedContentUnavailableError";
  }
}

function safeBackendDetails(error: unknown) {
  if (typeof error !== "object" || error === null) return {};
  const record = error as { code?: unknown; status?: unknown; statusCode?: unknown };
  const details: { code?: string; status?: number } = {};
  if (typeof record.code === "string" && /^[A-Z0-9]+$/.test(record.code))
    details.code = record.code;
  const status = record.status ?? record.statusCode;
  if (typeof status === "number" && Number.isInteger(status)) details.status = status;
  return details;
}

function parseRecord(value: Json): ContentRecord | null {
  const parsed = recordSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function snapshot(record: ContentRecord): ContentSnapshot {
  return snapshotSchema.parse(record);
}

function contentKindFromKey(key: string): ContentKind | null {
  const match = /^cms:v1:(page|post|category):[a-z0-9]+(?:-[a-z0-9]+)*$/.exec(key);
  return match?.[1] === "page" || match?.[1] === "post" || match?.[1] === "category"
    ? match[1]
    : null;
}

function readableError() {
  throw new Error(
    "Content storage is unavailable. Configure the server-only Supabase service credential and refresh.",
  );
}

function publicReadError(): never {
  throw new PublishedContentUnavailableError();
}

export async function loadContentAdmin(caller: Caller, offset: number, filter?: DeskFilter) {
  await requireStaff(caller, "content");
  if (!storageAvailable())
    return {
      section: "content" as const,
      available: false,
      unavailableReason: "configuration" as const,
      rows: [] as ContentRecord[],
    };

  try {
    let query = supabaseAdmin
      .from("site_settings")
      .select("key,value,updated_at", { count: "exact" })
      .like("key", "cms:v1:%")
      .order("updated_at", { ascending: false })
      .range(offset, offset + 49);
    if (filter?.term) query = query.filter("value->>title", "ilike", `%${filter.term}%`);
    const result = await query;
    if (result.error) throw result.error;
    const rows = (result.data ?? []).flatMap((row) => {
      const kind = contentKindFromKey(row.key);
      const record = parseRecord(row.value);
      if (!kind || record?.kind !== kind) return [];
      if (record.status === "scheduled" && isPublicContent(record.status, record.scheduledAt))
        return [{ ...record, status: "published" as const, publishedAt: record.scheduledAt }];
      return [record];
    });
    return {
      section: "content" as const,
      available: true,
      rows,
      total: result.count ?? rows.length,
    };
  } catch (error) {
    console.error("[CMS] Admin content read failed.", safeBackendDetails(error));
    return {
      section: "content" as const,
      available: false,
      unavailableReason: "read" as const,
      rows: [] as ContentRecord[],
    };
  }
}

function toFields(command: Extract<Edit, { kind: "content_item" }>) {
  return fieldsSchema.parse(command.fields);
}

export async function saveContent(
  caller: Caller,
  command: Extract<Edit, { kind: "content_item" }>,
) {
  await requireStaff(caller, "content");
  limitActions("mutation", caller.userId, 30, "cms-content");
  if (!storageAvailable()) readableError();

  const fields = toFields(command);
  if (fields.imageUrl && !fields.imageAlt)
    throw new Error("Add descriptive alt text for the featured image.");
  if (
    fields.status === "scheduled" &&
    (!fields.scheduledAt || Date.parse(fields.scheduledAt) <= Date.now())
  )
    throw new Error("Choose a publication time in the future.");
  if (command.contentKind === "category" && fields.status === "scheduled")
    throw new Error("Blog categories cannot be scheduled.");
  if (fields.status !== "scheduled" && fields.scheduledAt)
    throw new Error("Clear the publication time unless this content is scheduled.");
  if (command.contentKind === "category" && fields.categorySlug)
    throw new Error("A category cannot be nested inside another category.");
  if (command.contentKind === "post" && fields.categorySlug) {
    const categoryResult = await supabaseAdmin
      .from("site_settings")
      .select("value")
      .eq("key", keyFor("category", fields.categorySlug))
      .maybeSingle();
    if (
      categoryResult.error ||
      !categoryResult.data ||
      parseRecord(categoryResult.data.value)?.status !== "published"
    )
      throw new Error("Choose a published category or clear the category field.");
  }

  const key = keyFor(
    command.contentKind,
    command.mode === "update" ? command.originalSlug! : fields.slug,
  );
  const now = new Date().toISOString();
  if (command.mode === "create") {
    const record: ContentRecord = {
      ...fields,
      kind: command.contentKind,
      createdAt: now,
      createdBy: caller.userId,
      updatedAt: now,
      updatedBy: caller.userId,
      publishedAt: fields.status === "published" ? now : null,
      history: [],
    };
    const created = await supabaseAdmin.from("site_settings").insert({
      key,
      value: record as unknown as NonNullable<Json>,
      updated_at: now,
    });
    if (created.error?.code === "23505")
      throw new Error("That slug already exists. Choose a different slug.");
    if (created.error)
      throw new Error("Content could not be created. Check server storage access.");
  } else {
    const currentResult = await supabaseAdmin
      .from("site_settings")
      .select("value,updated_at")
      .eq("key", key)
      .maybeSingle();
    if (currentResult.error || !currentResult.data)
      throw new Error("Content is missing. Refresh the list.");
    if (Date.parse(currentResult.data.updated_at) !== Date.parse(command.expectedVersion!))
      throw new Error("This content changed in another session. Refresh before saving.");
    const current = parseRecord(currentResult.data.value);
    if (!current || current.kind !== command.contentKind)
      throw new Error("Content format is invalid. It was left unchanged.");
    const history = [
      ...current.history,
      { at: current.updatedAt, actor: current.updatedBy, fields: snapshot(current) },
    ].slice(-30);
    const record: ContentRecord = {
      ...fields,
      kind: command.contentKind,
      createdAt: current.createdAt,
      createdBy: current.createdBy,
      updatedAt: now,
      updatedBy: caller.userId,
      publishedAt: fields.status === "published" ? (current.publishedAt ?? now) : null,
      history,
    };
    const updated = await supabaseAdmin
      .from("site_settings")
      .update({ value: record as unknown as NonNullable<Json>, updated_at: now })
      .eq("key", key)
      .eq("updated_at", command.expectedVersion!)
      .select("key")
      .maybeSingle();
    if (updated.error || !updated.data)
      throw new Error("Content changed before the update committed. Refresh and try again.");
  }
  securityEvent("staff_write", `cms_${command.mode}_${command.contentKind}`);
}

export async function archiveContent(
  caller: Caller,
  command: Extract<Edit, { kind: "content_archive" }>,
) {
  await requireStaff(caller, "content");
  limitActions("mutation", caller.userId, 30, "cms-content");
  if (!storageAvailable()) readableError();
  const key = keyFor(command.contentKind, command.slug);
  const found = await supabaseAdmin
    .from("site_settings")
    .select("value,updated_at")
    .eq("key", key)
    .maybeSingle();
  if (found.error || !found.data) throw new Error("Content is missing. Refresh the list.");
  if (Date.parse(found.data.updated_at) !== Date.parse(command.expectedVersion))
    throw new Error("Content changed in another session. Refresh before archiving.");
  const current = parseRecord(found.data.value);
  if (!current || current.kind !== command.contentKind)
    throw new Error("Content format is invalid. It was left unchanged.");
  const now = new Date().toISOString();
  const archived: ContentRecord = {
    ...current,
    status: "archived",
    updatedAt: now,
    updatedBy: caller.userId,
    history: [
      ...current.history,
      { at: current.updatedAt, actor: current.updatedBy, fields: snapshot(current) },
    ].slice(-30),
  };
  const updated = await supabaseAdmin
    .from("site_settings")
    .update({ value: archived as unknown as NonNullable<Json>, updated_at: now })
    .eq("key", key)
    .eq("updated_at", command.expectedVersion)
    .select("key")
    .maybeSingle();
  if (updated.error || !updated.data)
    throw new Error("Content changed before archiving. Refresh and try again.");
  securityEvent("staff_write", `cms_archive_${command.contentKind}`);
}

export function publishedContent(kind: ContentKind): Promise<ContentRecord[]>;
export function publishedContent(kind: ContentKind, slug: string): Promise<ContentRecord | null>;
export async function publishedContent(
  kind: ContentKind,
  slug?: string,
): Promise<ContentRecord[] | ContentRecord | null> {
  if (!storageAvailable()) {
    console.error(
      "[CMS] Published content is unavailable: server-only credential is not configured.",
    );
    publicReadError();
  }
  try {
    let query = supabaseAdmin
      .from("site_settings")
      .select("key,value")
      .like("key", `cms:v1:${kind}:%`)
      .order("updated_at", { ascending: false });
    if (slug) query = query.eq("key", keyFor(kind, slug));
    const result = await query;
    if (result.error) {
      console.error("[CMS] Published content query failed.", safeBackendDetails(result.error));
      publicReadError();
    }
    const records = (result.data ?? []).flatMap((row) => {
      const record = parseRecord(row.value);
      const visible = record ? isPublicContent(record.status, record.scheduledAt) : false;
      return record?.kind === kind && visible ? [record] : [];
    });
    return slug ? (records.find((record) => record.slug === slug) ?? null) : records;
  } catch (error) {
    if (error instanceof PublishedContentUnavailableError) throw error;
    console.error("[CMS] Published content request failed.", safeBackendDetails(error));
    publicReadError();
  }
}

export async function publishedContentUsesMedia(id: string) {
  const url = contentMediaPublicUrl(id);
  const collections = await Promise.all(contentKinds.map((kind) => publishedContent(kind)));
  const records = collections.flat();
  return records.some(
    (record) =>
      record.imageUrl === url ||
      record.gallery.some((item) => item.url === url) ||
      record.blocks.some((block) => block.type === "image" && block.url === url),
  );
}
