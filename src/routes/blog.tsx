import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { listPublishedContent } from "@/lib/content.functions";
import { ContentLoadError } from "@/components/content/ContentLoadError";

const emptyContentList: never[] = [];

export const Route = createFileRoute("/blog")({
  loader: async () => {
    const [posts, categories] = await Promise.all([
      listPublishedContent({ data: { kind: "post" } }),
      listPublishedContent({ data: { kind: "category" } }),
    ]);
    if (!posts.available || !categories.available) return { available: false as const };
    return { available: true as const, posts: posts.content, categories: categories.content };
  },
  head: () => ({
    meta: [
      { title: "Stories and guides · My Urban Staycation" },
      {
        name: "description",
        content: "City guides, stay ideas and practical notes from My Urban Staycation.",
      },
    ],
  }),
  component: BlogIndex,
  errorComponent: ContentLoadError,
});

function BlogIndex() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return pathname === "/blog" ? <BlogLanding /> : <Outlet />;
}

function BlogLanding() {
  const data = Route.useLoaderData();
  const posts = data.available ? data.posts : emptyContentList;
  const categories = data.available ? data.categories : emptyContentList;
  const [term, setTerm] = useState("");
  const [category, setCategory] = useState("");
  const visiblePosts = useMemo(
    () =>
      posts.filter((post) => {
        const matchesText = `${post.title} ${post.excerpt} ${post.body}`
          .toLowerCase()
          .includes(term.toLowerCase());
        return matchesText && (!category || post.categorySlug === category);
      }),
    [posts, term, category],
  );
  if (!data.available) return <ContentLoadError unavailable />;
  return (
    <main className="container-page py-14">
      <p className="eyebrow">Stories and guides</p>
      <h1 className="mt-3 text-4xl font-semibold md:text-5xl">The city, at your pace</h1>
      <div className="mt-8 grid gap-3 sm:grid-cols-[minmax(0,1fr)_16rem]">
        <input
          aria-label="Search stories"
          className="h-11 rounded-xl border bg-card px-4"
          placeholder="Search stories and guides"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
        />
        <select
          aria-label="Filter stories by category"
          className="h-11 rounded-xl border bg-card px-4"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        >
          <option value="">All categories</option>
          {categories.map((item) => (
            <option key={item.slug} value={item.slug}>
              {item.title}
            </option>
          ))}
        </select>
      </div>
      {visiblePosts.length ? (
        <ul className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {visiblePosts.map((post) => (
            <li key={post.slug} className="overflow-hidden rounded-2xl border bg-card shadow-soft">
              {post.imageUrl && (
                <img
                  src={post.imageUrl}
                  alt={post.imageAlt || post.title}
                  loading="lazy"
                  className="aspect-[4/3] w-full object-cover"
                />
              )}
              <div className="space-y-3 p-5">
                <p className="text-xs uppercase tracking-widest text-primary">
                  {post.categorySlug || "City journal"}
                </p>
                <h2 className="font-display text-2xl font-semibold">
                  <Link className="hover:underline" to="/blog/$slug" params={{ slug: post.slug }}>
                    {post.title}
                  </Link>
                </h2>
                <p className="text-sm text-muted-foreground">{post.excerpt}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-10 rounded-2xl border bg-card p-8 text-muted-foreground">
          No stories match this search.
        </p>
      )}
    </main>
  );
}
