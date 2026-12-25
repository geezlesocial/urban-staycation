import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useState } from "react";
import type { ContentRecord } from "@/lib/content.server";
import { contentBlocksSchema, type ContentBlock, type Edit } from "@/lib/admin";
import { card, Field, Form, type DeskData, type Save } from "./forms";
import { text } from "./values";

type ContentData = Extract<DeskData, { section: "content" }>;
type Kind = "page" | "post" | "category";

function parseGallery(value: string) {
  try {
    const parsed: unknown = JSON.parse(value || "[]");
    if (
      !Array.isArray(parsed) ||
      parsed.length > 30 ||
      parsed.some(
        (item) =>
          typeof item !== "object" ||
          item === null ||
          typeof item.url !== "string" ||
          typeof item.alt !== "string",
      )
    )
      throw new Error();
    const items = (parsed as { url: string; alt: string }[])
      .map((item) => ({ url: item.url.trim(), alt: item.alt.trim() }))
      .filter((item) => item.url || item.alt);
    if (
      items.length > 30 ||
      items.some((item) => {
        if (!item.url || !item.alt) return true;
        try {
          return new URL(item.url).protocol !== "https:";
        } catch {
          return true;
        }
      })
    )
      throw new Error();
    return items;
  } catch {
    toast.error("Check the gallery image details and try again.");
    return null;
  }
}

function GalleryEditor({ initial }: { initial: { url: string; alt: string }[] }) {
  const [items, setItems] = useState(initial);
  const updateItem = (index: number, field: "url" | "alt", value: string) =>
    setItems((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? { ...item, [field]: value } : item)),
    );

  return (
    <fieldset className="grid min-w-0 gap-3 rounded-xl border p-3 sm:col-span-2">
      <legend className="px-1 text-sm font-semibold">Gallery images</legend>
      <p className="text-xs text-muted-foreground">
        Add HTTPS image links and descriptive alt text. Up to 30 images; private uploads are not
        available until storage access is configured.
      </p>
      {items.map((item, index) => (
        <div key={index} className="grid min-w-0 gap-2 rounded-lg bg-muted/40 p-3 sm:grid-cols-2">
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            Image URL {index + 1}
            <Input
              aria-label={`Gallery image ${index + 1} URL`}
              type="url"
              inputMode="url"
              placeholder="https://example.com/image.jpg"
              value={item.url}
              onChange={(event) => updateItem(index, "url", event.target.value)}
            />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
            Alt text {index + 1}
            <Input
              aria-label={`Gallery image ${index + 1} alt text`}
              value={item.alt}
              maxLength={120}
              placeholder="Describe the image"
              onChange={(event) => updateItem(index, "alt", event.target.value)}
            />
          </label>
          <div className="sm:col-span-2">
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setItems((current) => current.filter((_, itemIndex) => itemIndex !== index))
              }
            >
              Remove image {index + 1}
            </Button>
          </div>
        </div>
      ))}
      <input type="hidden" name="gallery" value={JSON.stringify(items)} />
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={items.length >= 30}
          onClick={() => setItems((current) => [...current, { url: "", alt: "" }])}
        >
          Add gallery image
        </Button>
      </div>
    </fieldset>
  );
}

const emptyBlock: Record<ContentBlock["type"], ContentBlock> = {
  heading: { type: "heading", text: "" },
  paragraph: { type: "paragraph", text: "" },
  callout: { type: "callout", text: "" },
  image: { type: "image", url: "", alt: "", caption: "" },
  link: { type: "link", label: "", href: "" },
};

function BlockEditor({ initial }: { initial: ContentBlock[] }) {
  const [blocks, setBlocks] = useState(initial);
  const update = (index: number, next: ContentBlock) =>
    setBlocks((current) =>
      current.map((block, blockIndex) => (blockIndex === index ? next : block)),
    );
  const move = (index: number, delta: -1 | 1) =>
    setBlocks((current) => {
      const target = index + delta;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });

  return (
    <fieldset className="grid min-w-0 gap-3 rounded-xl border p-3 sm:col-span-2">
      <legend className="px-1 text-sm font-semibold">Structured content blocks</legend>
      <p className="text-xs text-muted-foreground">
        Add plain text, headings, callouts, images or links. Content is rendered as safe page
        elements; executable HTML and scripts are not accepted.
      </p>
      {blocks.map((block, index) => (
        <fieldset
          key={`${index}-${block.type}`}
          className="grid min-w-0 gap-2 rounded-lg bg-muted/40 p-3"
        >
          <legend className="px-1 text-xs font-semibold capitalize">
            {block.type} block {index + 1}
          </legend>
          {block.type === "image" ? (
            <>
              <label className="grid gap-1 text-sm font-semibold">
                Image URL
                <Input
                  type="url"
                  inputMode="url"
                  aria-label={`Block ${index + 1} image URL`}
                  value={block.url}
                  onChange={(event) => update(index, { ...block, url: event.target.value })}
                />
              </label>
              <label className="grid gap-1 text-sm font-semibold">
                Image alt text
                <Input
                  aria-label={`Block ${index + 1} image alt text`}
                  value={block.alt}
                  maxLength={120}
                  onChange={(event) => update(index, { ...block, alt: event.target.value })}
                />
              </label>
              <label className="grid gap-1 text-sm font-semibold">
                Image caption
                <Input
                  aria-label={`Block ${index + 1} image caption`}
                  value={block.caption}
                  maxLength={240}
                  onChange={(event) => update(index, { ...block, caption: event.target.value })}
                />
              </label>
            </>
          ) : block.type === "link" ? (
            <>
              <label className="grid gap-1 text-sm font-semibold">
                Link label
                <Input
                  aria-label={`Block ${index + 1} link label`}
                  value={block.label}
                  maxLength={120}
                  onChange={(event) => update(index, { ...block, label: event.target.value })}
                />
              </label>
              <label className="grid gap-1 text-sm font-semibold">
                Link destination
                <Input
                  aria-label={`Block ${index + 1} link destination`}
                  type="text"
                  value={block.href}
                  placeholder="/search or https://example.com"
                  onChange={(event) => update(index, { ...block, href: event.target.value })}
                />
              </label>
            </>
          ) : (
            <label className="grid gap-1 text-sm font-semibold">
              {block.type === "heading" ? "Heading text" : `${block.type} text`}
              <Textarea
                aria-label={`Block ${index + 1} ${block.type} text`}
                value={block.text}
                maxLength={block.type === "heading" ? 160 : block.type === "callout" ? 2000 : 10000}
                onChange={(event) => update(index, { ...block, text: event.target.value })}
              />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={index === 0}
              onClick={() => move(index, -1)}
            >
              Move block {index + 1} up
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={index === blocks.length - 1}
              onClick={() => move(index, 1)}
            >
              Move block {index + 1} down
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setBlocks((current) => current.filter((_, i) => i !== index))}
            >
              Remove block {index + 1}
            </Button>
          </div>
        </fieldset>
      ))}
      <input type="hidden" name="blocks" value={JSON.stringify(blocks)} />
      <div className="flex flex-wrap gap-2">
        {(["heading", "paragraph", "callout", "image", "link"] as const).map((type) => (
          <Button
            key={type}
            type="button"
            variant="outline"
            disabled={blocks.length >= 50}
            onClick={() => setBlocks((current) => [...current, emptyBlock[type]])}
          >
            Add {type} block
          </Button>
        ))}
      </div>
    </fieldset>
  );
}

function parseBlocks(value: string): ContentBlock[] | null {
  try {
    const parsed = contentBlocksSchema.safeParse(JSON.parse(value || "[]"));
    if (parsed.success) return parsed.data;
  } catch {
    // A malformed hidden form value is reported below without sending it to the server.
  }
  toast.error("Check the structured content blocks and try again.");
  return null;
}

function toLocalDateTime(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function ContentForm({
  kind,
  record,
  categories,
  save,
}: {
  kind: Kind;
  record?: ContentRecord;
  categories: ContentRecord[];
  save: Save;
}) {
  const edit = (fields: FormData) => {
    const gallery = parseGallery(text(fields, "gallery"));
    if (!gallery) return;
    const blocks = parseBlocks(text(fields, "blocks"));
    if (!blocks) return;
    const requestedStatus = text(fields, "status");
    const status =
      requestedStatus === "published"
        ? "published"
        : requestedStatus === "scheduled"
          ? "scheduled"
          : "draft";
    let scheduledAt: string | null = null;
    if (status === "scheduled") {
      const schedule = new Date(text(fields, "scheduledAt"));
      if (!Number.isFinite(schedule.getTime()) || schedule.getTime() <= Date.now()) {
        toast.error("Choose a publication time in the future.");
        return;
      }
      scheduledAt = schedule.toISOString();
    }
    const command: Extract<Edit, { kind: "content_item" }> = {
      kind: "content_item",
      mode: record ? "update" : "create",
      contentKind: kind,
      ...(record ? { originalSlug: record.slug, expectedVersion: record.updatedAt } : {}),
      fields: {
        title: text(fields, "title"),
        slug: text(fields, "slug"),
        excerpt: text(fields, "excerpt"),
        body: text(fields, "body"),
        imageUrl: text(fields, "imageUrl"),
        imageAlt: text(fields, "imageAlt"),
        gallery,
        blocks,
        categorySlug: kind === "post" ? text(fields, "categorySlug") : "",
        seoTitle: text(fields, "seoTitle"),
        seoDescription: text(fields, "seoDescription"),
        status,
        scheduledAt,
      },
    };
    save(command);
  };

  return (
    <Form action={record ? "Save content" : `Create ${kind}`} submit={edit}>
      <Field name="title" label="Title" value={record?.title} />
      <Field name="slug" label="URL slug" value={record?.slug} locked={Boolean(record)} />
      {kind === "category" && (
        <>
          <Field
            name="excerpt"
            label="Category description"
            type="textarea"
            value={record?.excerpt}
            optional
          />
          <Field
            name="imageUrl"
            label="Featured image URL (HTTPS)"
            type="url"
            value={record?.imageUrl}
            optional
          />
          <Field
            name="imageAlt"
            label="Featured image alt text"
            value={record?.imageAlt}
            optional
          />
          <GalleryEditor initial={record?.gallery ?? []} />
          <BlockEditor initial={record?.blocks ?? []} />
        </>
      )}
      {kind !== "category" && (
        <>
          <Field name="excerpt" label="Summary" type="textarea" value={record?.excerpt} optional />
          <Field
            name="body"
            label="Page or article text"
            type="textarea"
            value={record?.body}
            optional
          />
          <Field
            name="imageUrl"
            label="Featured image URL (HTTPS)"
            type="url"
            value={record?.imageUrl}
            optional
          />
          <Field
            name="imageAlt"
            label="Featured image alt text"
            value={record?.imageAlt}
            optional
          />
          {kind === "post" && (
            <Field name="categorySlug" label="Blog category" value={record?.categorySlug} optional>
              <option value="">No category</option>
              {categories
                .filter((category) => category.status === "published")
                .map((category) => (
                  <option key={category.slug} value={category.slug}>
                    {category.title}
                  </option>
                ))}
            </Field>
          )}
          <GalleryEditor initial={record?.gallery ?? []} />
          <BlockEditor initial={record?.blocks ?? []} />
        </>
      )}
      <Field name="seoTitle" label="Search title" value={record?.seoTitle} optional />
      <Field
        name="seoDescription"
        label="Search description"
        type="textarea"
        value={record?.seoDescription}
        optional
      />
      <Field
        name="status"
        label="Visibility"
        value={
          record?.status === "published"
            ? "published"
            : record?.status === "scheduled"
              ? "scheduled"
              : "draft"
        }
      >
        <option value="draft">Draft</option>
        <option value="published">Published now</option>
        {kind !== "category" && <option value="scheduled">Schedule publication</option>}
      </Field>
      <Field
        name="scheduledAt"
        label="Publish date and time (your local time)"
        type="datetime-local"
        value={toLocalDateTime(record?.scheduledAt)}
        optional
      />
      {record?.status === "archived" && (
        <p className="text-muted-foreground sm:col-span-2">
          Saving this item restores it as a draft or republishes it.
        </p>
      )}
    </Form>
  );
}

export function ContentManager({ data, save }: { data: ContentData; save: Save }) {
  if (!data.available)
    return (
      <div role="status" className={card}>
        <h2 className="text-lg font-semibold">
          {data.unavailableReason === "configuration"
            ? "Content storage is not configured"
            : "Content could not be loaded"}
        </h2>
        {data.unavailableReason === "configuration" ? (
          <p>
            The CMS uses the existing Supabase settings store through a server-only service
            credential. Add that credential to the trusted server environment, restart the server,
            then refresh this page. Do not put the credential in browser variables or send it in
            chat.
          </p>
        ) : (
          <p>
            The content query failed. No content was changed. Check the server connection and
            authorization logs, then refresh this page.
          </p>
        )}
        <p>
          Hosted image uploads also need a private content-media bucket and its access policies.
        </p>
      </div>
    );

  const categories = data.rows.filter((row) => row.kind === "category");
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Pages and blog records save with version checks and keep the last 30 prior revisions.
        Published content appears on the public Pages and Blog routes. Slugs are stable after
        creation.
      </p>
      {(["page", "category", "post"] as const).map((kind) => (
        <details key={kind} className={card}>
          <summary className="cursor-pointer font-semibold capitalize">Create {kind}</summary>
          <ContentForm kind={kind} categories={categories} save={save} />
        </details>
      ))}
      {data.rows.map((record) => (
        <article key={`${record.kind}:${record.slug}`} className={card}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">{record.title}</h2>
              <p className="capitalize">
                {record.kind} · {record.status} · /{record.kind === "post" ? "blog/" : "pages/"}
                {record.slug}
              </p>
              <p className="text-muted-foreground">
                Updated {new Date(record.updatedAt).toLocaleString()} · {record.history.length}{" "}
                saved revisions
              </p>
            </div>
            {record.status !== "archived" && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (
                    window.confirm(`Archive “${record.title}”? It will no longer appear publicly.`)
                  )
                    save({
                      kind: "content_archive",
                      contentKind: record.kind,
                      slug: record.slug,
                      expectedVersion: record.updatedAt,
                    });
                }}
              >
                Archive
              </Button>
            )}
          </div>
          <details>
            <summary className="cursor-pointer font-semibold">Edit</summary>
            <ContentForm
              key={record.updatedAt}
              kind={record.kind}
              record={record}
              categories={categories}
              save={save}
            />
          </details>
        </article>
      ))}
    </>
  );
}
