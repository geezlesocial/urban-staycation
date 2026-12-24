import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { ContentRecord } from "@/lib/content.server";
import type { Edit } from "@/lib/admin";
import { card, Field, Form, type DeskData, type Save } from "./forms";
import { text } from "./values";

type ContentData = Extract<DeskData, { section: "content" }>;
type Kind = "page" | "post" | "category";

function parseGallery(value: string) {
  try {
    const parsed: unknown = JSON.parse(value || "[]");
    if (!Array.isArray(parsed) || parsed.length > 30) throw new Error();
    return parsed as { url: string; alt: string }[];
  } catch {
    toast.error("Gallery must be a JSON list of image objects, with at most 30 items.");
    return null;
  }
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
        gallery,
        categorySlug: kind === "post" ? text(fields, "categorySlug") : "",
        seoTitle: text(fields, "seoTitle"),
        seoDescription: text(fields, "seoDescription"),
        status: text(fields, "status") === "published" ? "published" : "draft",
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
            name="gallery"
            label='Image gallery (JSON: [{"url":"https://…","alt":"…"}])'
            type="textarea"
            value={JSON.stringify(record?.gallery ?? [], null, 2)}
            optional
          />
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
          <Field
            name="gallery"
            label='Image gallery (JSON: [{"url":"https://…","alt":"…"}])'
            type="textarea"
            value={JSON.stringify(record?.gallery ?? [], null, 2)}
            optional
          />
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
        value={record?.status === "published" ? "published" : "draft"}
      >
        <option value="draft">Draft</option>
        <option value="published">Published now</option>
      </Field>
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
        <h2 className="text-lg font-semibold">Content storage is not connected</h2>
        <p>
          The CMS uses the existing Supabase settings store through a server-only service
          credential. Add that credential to the trusted server environment, restart the server,
          then refresh this page. Do not put the credential in browser variables or send it in chat.
        </p>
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
                onClick={() =>
                  save({
                    kind: "content_archive",
                    contentKind: record.kind,
                    slug: record.slug,
                    expectedVersion: record.updatedAt,
                  })
                }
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
