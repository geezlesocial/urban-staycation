import { createFileRoute, notFound } from "@tanstack/react-router";
import { getPublishedContent } from "@/lib/content.functions";
import { PropertyMedia } from "@/components/stays/PropertyMedia";
import { ContentBlocks } from "@/components/content/ContentBlocks";
import { ContentLoadError } from "@/components/content/ContentLoadError";

export const Route = createFileRoute("/pages/$slug")({
  loader: async ({ params }) => {
    const result = await getPublishedContent({ data: { kind: "page", slug: params.slug } });
    if (!result.available) return { available: false as const };
    const page = result.content;
    if (!page) throw notFound();
    return { available: true as const, page };
  },
  head: ({ loaderData }) => ({
    meta: [
      {
        title: `${loaderData?.available ? loaderData.page.seoTitle || loaderData.page.title : "Page"} · My Urban Staycation`,
      },
      {
        name: "description",
        content: loaderData?.available
          ? loaderData.page.seoDescription || loaderData.page.excerpt || "My Urban Staycation."
          : "My Urban Staycation.",
      },
    ],
  }),
  component: ContentPage,
  errorComponent: ContentLoadError,
  notFoundComponent: () => <div className="container-page py-32 text-center">Page not found.</div>,
});

function ContentPage() {
  const data = Route.useLoaderData();
  if (!data.available) return <ContentLoadError unavailable />;
  const page = data.page;
  return (
    <main className="container-page max-w-4xl py-14">
      <h1 className="font-display text-4xl font-semibold md:text-6xl">{page.title}</h1>
      {page.excerpt && <p className="mt-5 text-lg text-muted-foreground">{page.excerpt}</p>}
      {page.imageUrl && (
        <img
          src={page.imageUrl}
          alt={page.imageAlt || page.title}
          className="mt-8 max-h-[36rem] w-full rounded-2xl object-cover"
        />
      )}
      <article className="prose prose-slate mt-8 max-w-none whitespace-pre-wrap text-foreground">
        {page.body}
      </article>
      <ContentBlocks blocks={page.blocks} />
      {page.gallery.length > 0 && (
        <section aria-label="Page gallery" className="mt-10 grid gap-4 sm:grid-cols-2">
          {page.gallery.map((media, index) => (
            <PropertyMedia
              key={`${media.url}:${index}`}
              src={media.url}
              alt={media.alt}
              className="aspect-[4/3] w-full rounded-xl object-cover"
            />
          ))}
        </section>
      )}
    </main>
  );
}
