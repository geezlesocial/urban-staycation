import { createFileRoute, notFound } from "@tanstack/react-router";
import { getPublishedContent } from "@/lib/content.functions";
import { PropertyMedia } from "@/components/stays/PropertyMedia";
import { ContentBlocks } from "@/components/content/ContentBlocks";
import { ContentLoadError } from "@/components/content/ContentLoadError";

export const Route = createFileRoute("/blog/$slug")({
  loader: async ({ params }) => {
    const post = await getPublishedContent({ data: { kind: "post", slug: params.slug } });
    if (!post) throw notFound();
    return post;
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: `${loaderData?.seoTitle || loaderData?.title || "Story"} · My Urban Staycation` },
      {
        name: "description",
        content:
          loaderData?.seoDescription || loaderData?.excerpt || "City stories and stay guides.",
      },
      ...(loaderData?.imageUrl ? [{ property: "og:image", content: loaderData.imageUrl }] : []),
    ],
  }),
  component: BlogPost,
  errorComponent: ContentLoadError,
  notFoundComponent: () => <div className="container-page py-32 text-center">Story not found.</div>,
});

function BlogPost() {
  const post = Route.useLoaderData();
  return (
    <main className="container-page max-w-4xl py-14">
      <p className="eyebrow">{post.categorySlug || "City journal"}</p>
      <h1 className="mt-3 text-4xl font-semibold md:text-6xl">{post.title}</h1>
      {post.excerpt && <p className="mt-5 text-lg text-muted-foreground">{post.excerpt}</p>}
      {post.imageUrl && (
        <img
          src={post.imageUrl}
          alt={post.imageAlt || post.title}
          className="mt-8 max-h-[36rem] w-full rounded-2xl object-cover"
        />
      )}
      <article className="prose prose-slate mt-8 max-w-none whitespace-pre-wrap text-foreground">
        {post.body}
      </article>
      <ContentBlocks blocks={post.blocks} />
      {post.gallery.length > 0 && (
        <section aria-label="Story gallery" className="mt-10 grid gap-4 sm:grid-cols-2">
          {post.gallery.map((media, index) => (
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
