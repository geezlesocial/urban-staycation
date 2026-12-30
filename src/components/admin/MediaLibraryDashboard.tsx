import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ContentMediaProvider, MediaLibraryManager } from "@/components/admin/ContentMediaPicker";
import { getAdmin } from "@/lib/admin.functions";
import type { Tables } from "@/integrations/supabase/types";
import { isImageMedia } from "@/lib/property-media";

type PropertyCatalogRow = Tables<"properties"> & {
  property_images: Tables<"property_images">[];
};
type PropertyCatalog = {
  section: "properties";
  rows: PropertyCatalogRow[];
  previews: Record<string, string>;
};

function PropertyGalleryLibrary({ userId }: { userId: string }) {
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const query = useQuery({
    queryKey: ["media-library-property-galleries", userId, offset],
    queryFn: () => getAdmin({ data: { section: "properties", offset } }),
    retry: false,
    gcTime: 0,
  });
  const catalog: PropertyCatalog | null =
    query.data?.section === "properties"
      ? (query.data as unknown as PropertyCatalog)
      : null;
  const images = useMemo(
    () =>
      (catalog?.rows ?? []).flatMap((property) =>
        property.property_images.map((image) => ({ property, image })),
      ),
    [catalog],
  );
  const categories = useMemo(
    () => [...new Set(images.map(({ image }) => image.category).filter(Boolean))].sort(),
    [images],
  );
  const filtered = images.filter(({ property, image }) => {
    const queryText = search.trim().toLocaleLowerCase();
    return (
      (!queryText ||
        `${property.name} ${property.slug} ${image.title} ${image.alt}`
          .toLocaleLowerCase()
          .includes(queryText)) &&
      (category === "all" || image.category === category)
    );
  });

  return (
    <section aria-labelledby="property-gallery-library-heading" className="grid gap-4">
      <header className="grid gap-1">
        <h2 id="property-gallery-library-heading" className="text-xl font-semibold">
          Property gallery assets
        </h2>
        <p className="text-sm text-muted-foreground">
          Browse images already attached to properties. Open a property gallery to change its cover,
          order, metadata or references. File sizes and cross-context references are not reported
          here because this view does not have a verified complete asset inventory. Search and
          category filters apply to the currently loaded property page.
        </p>
      </header>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
        <label className="grid gap-1 text-sm font-medium">
          Search property images
          <Input
            aria-label="Search property gallery assets"
            value={search}
            maxLength={100}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Property, title or alt text"
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Category
          <select
            aria-label="Filter property media by category"
            className="h-10 rounded-md border bg-background px-3"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            <option value="all">All categories</option>
            {categories.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      </div>
      {query.isPending ? (
        <p role="status">Loading property gallery assets…</p>
      ) : query.isError ? (
        <p role="alert">Property media could not be loaded. No empty result is assumed.</p>
      ) : filtered.length === 0 ? (
        <p className="rounded-xl border p-5 text-sm text-muted-foreground">
          {images.length
            ? "No property media matches these filters."
            : "No property gallery images are available on this page."}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map(({ property, image }) => {
            const preview =
              catalog?.previews[image.url] ??
              (property.status === "published" && isImageMedia(image.url) ? image.url : null);
            const isCover = property.cover_image === image.url;
            return (
              <article
                key={`${property.id}:${image.id}`}
                className="grid min-w-0 gap-3 rounded-xl border p-3"
              >
                <div className="aspect-[4/3] overflow-hidden rounded-lg bg-muted">
                  {preview ? (
                    <img
                      src={preview}
                      alt={image.alt}
                      className="h-full w-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <p className="grid h-full place-items-center px-4 text-center text-sm text-muted-foreground">
                      Private preview unavailable while media storage is gated
                    </p>
                  )}
                </div>
                <div className="min-w-0">
                  <h3 className="truncate font-semibold">{image.title || image.alt}</h3>
                  <p className="truncate text-sm text-muted-foreground">{property.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {image.category} · {isCover ? "Cover image" : "Gallery image"} ·{" "}
                    {image.media_asset_id ? "Stored image" : "External reference"}
                  </p>
                  <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{image.alt}</p>
                </div>
                <Button asChild variant="outline" className="w-full">
                  <Link
                    to="/admin/$section"
                    params={{ section: "properties" }}
                    search={{ q: property.slug }}
                  >
                    Manage property gallery
                  </Link>
                </Button>
              </article>
            );
          })}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={query.isPending || offset === 0}
          onClick={() => setOffset((value) => Math.max(0, value - 50))}
        >
          Previous properties
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={query.isPending || !catalog || catalog.rows.length < 50}
          onClick={() => setOffset((value) => value + 50)}
        >
          Next properties
        </Button>
        <span className="text-xs text-muted-foreground">Property page {offset / 50 + 1}</span>
      </div>
    </section>
  );
}

export function MediaLibraryDashboard({ userId }: { userId: string }) {
  return (
    <ContentMediaProvider refreshKey={userId}>
      <div className="grid min-w-0 gap-6">
        <header className="grid gap-1">
          <h2 className="text-2xl font-semibold">Media library</h2>
          <p className="text-sm text-muted-foreground">
            Manage supported website images and inspect property gallery media from one protected
            administrator area. Upload, processing and private preview controls remain governed by
            their existing server and storage readiness gates.
          </p>
        </header>
        <MediaLibraryManager />
        <PropertyGalleryLibrary userId={userId} />
      </div>
    </ContentMediaProvider>
  );
}
