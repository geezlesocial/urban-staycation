import type { ContentBlock } from "@/lib/admin";

export function ContentBlocks({ blocks }: { blocks: ContentBlock[] }) {
  if (!blocks.length) return null;

  return (
    <section aria-label="Page content sections" className="mt-8 grid gap-5">
      {blocks.map((block, index) => {
        if (block.type === "heading")
          return (
            <h2 key={`heading-${index}`} className="font-display text-2xl font-semibold">
              {block.text}
            </h2>
          );
        if (block.type === "paragraph")
          return (
            <p key={`paragraph-${index}`} className="whitespace-pre-wrap leading-7">
              {block.text}
            </p>
          );
        if (block.type === "callout")
          return (
            <aside
              key={`callout-${index}`}
              className="rounded-xl border border-primary/20 bg-primary/5 p-4 leading-7"
            >
              {block.text}
            </aside>
          );
        if (block.type === "image")
          return (
            <figure key={`image-${index}`} className="grid gap-2">
              <img
                src={block.url}
                alt={block.alt}
                loading="lazy"
                decoding="async"
                className="max-h-[36rem] w-full rounded-xl object-cover"
              />
              {block.caption && (
                <figcaption className="text-sm text-muted-foreground">{block.caption}</figcaption>
              )}
            </figure>
          );
        return (
          <p key={`link-${index}`}>
            <a
              className="font-semibold text-primary underline underline-offset-4"
              href={block.href}
            >
              {block.label}
            </a>
          </p>
        );
      })}
    </section>
  );
}
