import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ContentMediaProvider, MediaLibraryManager } from "@/components/admin/ContentMediaPicker";
import {
  getCanonicalMediaSummaryFn,
  listCanonicalMediaLibraryFn,
  requestCanonicalCmsMediaCleanupFn,
} from "@/lib/content-media.functions";
import type { CanonicalMediaLibraryItem } from "@/lib/content-media.server";
import { getAdmin } from "@/lib/admin.functions";
import type { Tables } from "@/integrations/supabase/types";
import { isImageMedia } from "@/lib/property-media";
import { VideoUploadPanel } from "@/components/admin/VideoUploadPanel";
import {
  cancelRemoteMediaImportFn,
  getRemoteMediaImportControlStateFn,
  listRemoteMediaImportsFn,
  requestRemoteMediaImportFn,
  retryRemoteMediaImportFn,
} from "@/lib/remote-media-import.functions";

type PropertyCatalogRow = Tables<"properties"> & {
  property_images: Tables<"property_images">[];
  units: Pick<Tables<"units">, "id" | "name" | "is_active">[];
};
type PropertyCatalog = {
  section: "properties";
  rows: PropertyCatalogRow[];
  previews: Record<string, string>;
};

const catalogCategories = [
  "general",
  "property",
  "interior",
  "amenity",
  "brand",
  "destination",
  "offer",
  "editorial",
] as const;

function formatBytes(value: number) {
  if (!Number.isFinite(value) || value < 0) return "Size unavailable";
  if (value < 1024) return `${value} bytes`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function formatReferences(item: {
  referencesKnown: boolean;
  referenceCount: number;
  referenceCounts: { cms: number; property: number; unit: number };
}) {
  if (!item.referencesKnown) return `At least ${item.referenceCount} references · scan incomplete`;
  const kinds = [
    `${item.referenceCounts.cms} CMS`,
    `${item.referenceCounts.property} property`,
    `${item.referenceCounts.unit} unit`,
  ].join(", ");
  const referenceLabel = item.referenceCount === 1 ? "reference" : "references";
  return `${item.referenceCount} authorized ${referenceLabel} (${kinds})`;
}

function formatAssetSummary(item: { context: "cms" | "property"; category: string; size: number }) {
  const context = item.context === "cms" ? "Website content" : "Property scoped";
  return `${context} · ${item.category} · ${formatBytes(item.size)}`;
}

function CanonicalMediaInventory({ userId }: { userId: string }) {
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [mimeType, setMimeType] = useState("all");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [cleanupId, setCleanupId] = useState<string | null>(null);
  const query = useQuery({
    queryKey: [
      "canonical-media-library",
      userId,
      offset,
      search,
      category,
      mimeType,
      includeArchived,
    ],
    queryFn: () =>
      listCanonicalMediaLibraryFn({
        data: {
          offset,
          search,
          category: category as "all" | (typeof catalogCategories)[number],
          mimeType: mimeType as "all" | "image/jpeg" | "image/png" | "image/webp",
          includeArchived,
        },
      }),
    retry: false,
    gcTime: 0,
  });
  const result = query.data;
  const summaryQuery = useQuery({
    queryKey: ["canonical-media-summary", userId],
    queryFn: () => getCanonicalMediaSummaryFn(),
    retry: false,
    refetchOnWindowFocus: true,
  });
  const catalogUnavailableMessage =
    "Canonical image inventory is unavailable because its authorized catalog or " +
    "private storage prerequisites are not ready.";

  async function cleanAsset(item: CanonicalMediaLibraryItem) {
    if (cleanupId) return;
    const pending = item.storageState === "deletion_pending";
    if (
      !window.confirm(
        pending
          ? `Resume permanent cleanup for ${item.name}? Remaining verified objects may be deleted.`
          : `Permanently delete ${item.name} and any tracked image derivatives? This cannot be undone.`,
      )
    )
      return;
    setCleanupId(item.id);
    try {
      const outcome = await requestCanonicalCmsMediaCleanupFn({
        data: { id: item.id, expectedVersion: item.catalogVersion },
      });
      if (outcome.status === "complete") {
        toast.success("Image objects were removed; the catalog and audit tombstone were retained.");
      } else if (outcome.status === "retryable") {
        toast.error("Some objects remain protected in a retryable cleanup job.");
      } else {
        toast.message("Cleanup is already running; refresh the inventory shortly.");
      }
      await Promise.all([query.refetch(), summaryQuery.refetch()]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Media cleanup could not be completed.");
    } finally {
      setCleanupId(null);
    }
  }

  return (
    <section
      aria-labelledby="canonical-media-inventory-heading"
      className="grid min-w-0 gap-4 rounded-xl border p-4"
    >
      <header className="grid gap-1">
        <h3 id="canonical-media-inventory-heading" className="text-lg font-semibold">
          Canonical cross-context image inventory
        </h3>
        <p className="text-sm text-muted-foreground">
          CMS and property image records are listed from the shared asset catalog. Operational
          attachments are excluded. Edit or attach an image through its authorized context.
        </p>
      </header>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="grid gap-1 text-sm font-medium sm:col-span-2">
          Search image files
          <Input
            aria-label="Search canonical media inventory"
            value={search}
            onChange={(event) => {
              setOffset(0);
              setSearch(event.target.value);
            }}
            placeholder="Filename"
            maxLength={100}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Category
          <select
            aria-label="Filter canonical media by category"
            className="h-10 rounded-md border bg-background px-3"
            value={category}
            onChange={(event) => {
              setOffset(0);
              setCategory(event.target.value);
            }}
          >
            <option value="all">All categories</option>
            {catalogCategories.map((value) => (
              <option value={value} key={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          File type
          <select
            aria-label="Filter canonical media by file type"
            className="h-10 rounded-md border bg-background px-3"
            value={mimeType}
            onChange={(event) => {
              setOffset(0);
              setMimeType(event.target.value);
            }}
          >
            <option value="all">All supported images</option>
            <option value="image/jpeg">JPEG</option>
            <option value="image/png">PNG</option>
            <option value="image/webp">WebP</option>
          </select>
        </label>
      </div>

      <section
        aria-labelledby="canonical-media-summary-heading"
        className="grid gap-3 rounded-lg border p-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h4 id="canonical-media-summary-heading" className="font-semibold">
              Catalog-known image storage
            </h4>
            <p className="text-xs text-muted-foreground">
              Unique asset metadata, not a provider-reported bucket total. Concurrent changes can
              occur while the bounded catalog scan runs.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={summaryQuery.isFetching}
            onClick={() => void summaryQuery.refetch()}
          >
            {summaryQuery.isFetching ? "Refreshing…" : "Refresh inventory"}
          </Button>
        </div>
        {summaryQuery.isPending ? (
          <p role="status" className="text-sm">
            Loading catalog totals…
          </p>
        ) : summaryQuery.isError || !summaryQuery.data ? (
          <p role="alert" className="text-sm">
            Catalog totals could not be verified. No empty result is assumed.
          </p>
        ) : !summaryQuery.data.enabled ? (
          <p role="status" className="text-sm text-muted-foreground">
            Media inventory is disabled by the existing server gate.
          </p>
        ) : !summaryQuery.data.available || !summaryQuery.data.summary ? (
          <p role="status" className="text-sm text-muted-foreground">
            {summaryQuery.data.reason === "managed_schema_pending"
              ? "Inventory totals are unavailable until the managed catalog proposal is accepted."
              : "The authorized catalog or private storage prerequisite is unavailable."}
          </p>
        ) : (
          <>
            {!summaryQuery.data.summary.complete && (
              <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
                Inventory is incomplete. Asset and byte figures below are lower bounds; reference
                and unreferenced totals are withheld.
              </p>
            )}
            <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div>
                <dt className="text-xs text-muted-foreground">Tracked image assets</dt>
                <dd className="font-semibold">
                  {summaryQuery.data.summary.complete
                    ? summaryQuery.data.summary.trackedImageAssets
                    : `At least ${summaryQuery.data.summary.trackedImageAssets}`}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Active / archived</dt>
                <dd className="font-semibold">
                  {summaryQuery.data.summary.activeImages} /{" "}
                  {summaryQuery.data.summary.archivedImages}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  Deletion pending / deleted tombstones
                </dt>
                <dd className="font-semibold">
                  {summaryQuery.data.summary.deletionPendingAssets} /{" "}
                  {summaryQuery.data.summary.deletedAssets}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Catalog-known image bytes</dt>
                <dd className="font-semibold">
                  {summaryQuery.data.summary.complete
                    ? formatBytes(summaryQuery.data.summary.knownImageBytes)
                    : `At least ${formatBytes(summaryQuery.data.summary.knownImageBytes)}`}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Failed processing</dt>
                <dd className="font-semibold">{summaryQuery.data.summary.failedProcessing}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">CMS / property bytes</dt>
                <dd className="font-semibold">
                  {formatBytes(summaryQuery.data.summary.bytesByScope.cms)} /{" "}
                  {formatBytes(summaryQuery.data.summary.bytesByScope.property)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Catalog references</dt>
                <dd className="font-semibold">
                  {summaryQuery.data.summary.referenceCount ?? "Unavailable; scan incomplete"}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Referenced / unreferenced assets</dt>
                <dd className="font-semibold">
                  {summaryQuery.data.summary.referencedAssets === null
                    ? "Unavailable; scan incomplete"
                    : `${summaryQuery.data.summary.referencedAssets} / ${summaryQuery.data.summary.unreferencedAssets}`}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Provider-reported bytes</dt>
                <dd className="font-semibold">Not available from this catalog contract</dd>
              </div>
            </dl>
          </>
        )}
      </section>
      <label className="flex items-center gap-2 text-sm">
        <input
          aria-label="Include archived canonical media"
          type="checkbox"
          checked={includeArchived}
          onChange={(event) => {
            setOffset(0);
            setIncludeArchived(event.target.checked);
          }}
        />
        Include archived images
      </label>

      {query.isPending ? (
        <p role="status">Loading canonical media inventory…</p>
      ) : query.isError ? (
        <p role="alert" className="text-sm">
          Canonical media inventory could not be loaded. No empty result is assumed.
        </p>
      ) : !result?.enabled ? (
        <p className="rounded-lg border p-3 text-sm text-muted-foreground">
          Canonical inventory is unavailable while the existing server-side media feature gate is
          closed.
        </p>
      ) : !result.available ? (
        <p role="status" className="rounded-lg border p-3 text-sm text-muted-foreground">
          {result.reason === "managed_schema_pending"
            ? "The canonical catalog is unavailable until its managed schema proposal is accepted."
            : catalogUnavailableMessage}
        </p>
      ) : result.items.length === 0 ? (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          No canonical images match these filters.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {result.items.map((item) => (
            <article key={item.id} className="grid min-w-0 gap-3 rounded-lg border p-3">
              <div className="aspect-video overflow-hidden rounded bg-muted">
                {item.previewUrl ? (
                  <img
                    src={item.previewUrl}
                    alt={item.alt}
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <p className="grid h-full place-items-center px-4 text-center text-sm text-muted-foreground">
                    Private preview unavailable
                  </p>
                )}
              </div>
              <div className="min-w-0">
                <h4 className="break-all font-semibold">{item.title || item.name}</h4>
                <p className="break-all text-xs text-muted-foreground">{item.name}</p>
                <p className="mt-1 text-xs text-muted-foreground">{formatAssetSummary(item)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {item.width && item.height ? `${item.width} × ${item.height} · ` : ""}
                  {item.mimeType} · {item.processingStatus} · {item.publicationStatus}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">{formatReferences(item)}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Storage lifecycle: {item.storageState}
                </p>
                {item.checksum ? (
                  <p className="mt-1 break-all text-xs text-muted-foreground">
                    SHA-256 {item.checksum}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Content checksum not recorded
                  </p>
                )}
                {item.archivedAt && <p className="mt-1 text-xs font-medium">Archived</p>}
              </div>
              <Button asChild variant="outline" className="w-full">
                <Link
                  to="/admin/$section"
                  params={{ section: item.context === "cms" ? "content" : "properties" }}
                >
                  {item.context === "cms" ? "Manage in website content" : "Manage property gallery"}
                </Link>
              </Button>
              {item.cleanupEnabled &&
                item.context === "cms" &&
                item.archivedAt &&
                ((item.storageState === "active" &&
                  item.referencesKnown &&
                  item.referenceCount === 0) ||
                  item.storageState === "deletion_pending") && (
                  <Button
                    type="button"
                    variant="destructive"
                    className="w-full"
                    disabled={cleanupId !== null}
                    onClick={() => void cleanAsset(item)}
                  >
                    {cleanupId === item.id
                      ? "Verifying cleanup…"
                      : item.storageState === "deletion_pending"
                        ? "Resume safe cleanup"
                        : "Permanently remove unused image"}
                  </Button>
                )}
              {item.cleanupEnabled &&
                item.context === "cms" &&
                item.archivedAt &&
                item.storageState === "active" &&
                !item.referencesKnown && (
                  <p role="status" className="text-xs text-muted-foreground">
                    Permanent cleanup is withheld because the reference scan is incomplete.
                  </p>
                )}
            </article>
          ))}
        </div>
      )}
      {result?.available && (result.items.length > 0 || offset > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            Image page {Math.floor(offset / 50) + 1}; no global storage total is inferred.
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={offset === 0}
              onClick={() => setOffset((current) => Math.max(0, current - 50))}
            >
              Previous images
            </Button>
            <Button
              variant="outline"
              disabled={!result.hasMore}
              onClick={() => setOffset((current) => current + 50)}
            >
              Next images
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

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
    query.data?.section === "properties" ? (query.data as unknown as PropertyCatalog) : null;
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

function PropertyVideoLibrary({ userId }: { userId: string }) {
  const [offset, setOffset] = useState(0);
  const [propertyId, setPropertyId] = useState("");
  const [unitId, setUnitId] = useState("");
  const query = useQuery({
    queryKey: ["media-library-video-properties", userId, offset],
    queryFn: () => getAdmin({ data: { section: "properties", offset } }),
    retry: false,
    gcTime: 0,
  });
  const catalog: PropertyCatalog | null =
    query.data?.section === "properties" ? (query.data as unknown as PropertyCatalog) : null;
  const selectedProperty =
    catalog?.rows.find((property) => property.id === propertyId) ?? catalog?.rows[0] ?? null;
  const activeUnits = selectedProperty?.units.filter((unit) => unit.is_active) ?? [];
  const selectedUnitId = activeUnits.some((unit) => unit.id === unitId) ? unitId : "";

  return (
    <section aria-labelledby="property-video-library-heading" className="grid gap-4">
      <header className="grid gap-1">
        <h2 id="property-video-library-heading" className="text-xl font-semibold">
          Property and unit video library
        </h2>
        <p className="text-sm text-muted-foreground">
          Review and manage videos through the existing property and unit media catalog. Upload,
          processing, private preview, captions and publication remain subject to their server-side
          readiness and authorization gates.
        </p>
      </header>
      {query.isPending ? (
        <p role="status">Loading properties for video management…</p>
      ) : query.isError ? (
        <p role="alert">
          Video library properties could not be loaded. No empty result is assumed.
        </p>
      ) : !catalog?.rows.length ? (
        <p className="rounded-xl border p-5 text-sm text-muted-foreground">
          No properties are available to manage.
        </p>
      ) : selectedProperty ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-medium">
              Property
              <select
                aria-label="Choose property for video management"
                className="h-10 min-w-0 rounded-md border bg-background px-3"
                value={selectedProperty.id}
                onChange={(event) => {
                  setPropertyId(event.currentTarget.value);
                  setUnitId("");
                }}
              >
                {catalog.rows.map((property) => (
                  <option key={property.id} value={property.id}>
                    {property.name} · {property.status}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Media location
              <select
                aria-label="Choose property or unit video location"
                className="h-10 min-w-0 rounded-md border bg-background px-3"
                value={selectedUnitId}
                onChange={(event) => setUnitId(event.currentTarget.value)}
              >
                <option value="">Property gallery</option>
                {activeUnits.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <VideoUploadPanel
            key={selectedProperty.id + ":" + (selectedUnitId || "property")}
            propertyId={selectedProperty.id}
            {...(selectedUnitId ? { unitId: selectedUnitId } : {})}
          />
        </>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={query.isPending || offset === 0}
          onClick={() => {
            setPropertyId("");
            setUnitId("");
            setOffset((value) => Math.max(0, value - 50));
          }}
        >
          Previous video properties
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={query.isPending || !catalog || catalog.rows.length < 50}
          onClick={() => {
            setPropertyId("");
            setUnitId("");
            setOffset((value) => value + 50);
          }}
        >
          Next video properties
        </Button>
        <span className="text-xs text-muted-foreground">Property page {offset / 50 + 1}</span>
      </div>
    </section>
  );
}

type RemoteImportItem = {
  id: string;
  target_kind: "property" | "unit" | "cms";
  property_id: string | null;
  unit_id: string | null;
  cms_key: string | null;
  source_host: string;
  title: string;
  status: string;
  attempts: number;
  safe_error_code: string | null;
  result_asset_id: string | null;
  created_at: string;
  updated_at: string;
};

function RemoteMediaImportPanel({ userId }: { userId: string }) {
  const control = useQuery({
    queryKey: ["remote-media-import-control", userId],
    queryFn: () => getRemoteMediaImportControlStateFn(),
    retry: false,
    refetchOnWindowFocus: true,
  });
  const history = useQuery({
    queryKey: ["remote-media-import-history", userId],
    queryFn: () => listRemoteMediaImportsFn(),
    enabled: control.data?.enabled === true,
    retry: false,
    refetchInterval: (query) => {
      const items = (query.state.data?.items ?? []) as RemoteImportItem[];
      return items.some((item) =>
        ["queued", "downloading", "validating", "processing"].includes(item.status),
      )
        ? 4_000
        : false;
    },
  });
  const propertyQuery = useQuery({
    queryKey: ["remote-media-import-properties", userId],
    queryFn: () => getAdmin({ data: { section: "properties", offset: 0 } }),
    enabled: control.data?.enabled === true,
    retry: false,
    gcTime: 0,
  });
  const catalog: PropertyCatalog | null =
    propertyQuery.data?.section === "properties"
      ? (propertyQuery.data as unknown as PropertyCatalog)
      : null;
  const [target, setTarget] = useState<"property" | "unit" | "cms">("property");
  const [propertyId, setPropertyId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [title, setTitle] = useState("");
  const [altText, setAltText] = useState("");
  const [caption, setCaption] = useState("");
  const [category, setCategory] = useState<(typeof catalogCategories)[number]>("property");
  const [permissionConfirmed, setPermissionConfirmed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const selectedProperty = catalog?.rows.find((property) => property.id === propertyId) ?? null;
  const units = selectedProperty?.units.filter((unit) => unit.is_active) ?? [];

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!permissionConfirmed || busy) return;
    setBusy("create");
    try {
      const result = await requestRemoteMediaImportFn({
        data: {
          idempotencyKey: crypto.randomUUID(),
          targetKind: target,
          ...(target !== "cms" ? { propertyId } : { cmsKey: "media-library" }),
          ...(target === "unit" ? { unitId } : {}),
          sourceUrl,
          permissionConfirmed: true,
          title,
          altText,
          caption,
          category,
          tags: [],
        },
      });
      toast.success(`Import queued for review (${result.id.slice(0, 8)}).`);
      setSourceUrl("");
      setTitle("");
      setAltText("");
      setCaption("");
      setPermissionConfirmed(false);
      await history.refetch();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "The remote media import could not be queued.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function cancel(id: string) {
    setBusy(id);
    try {
      const result = await cancelRemoteMediaImportFn({ data: { id } });
      toast.message(
        result.status === "cancel_requested"
          ? "Cancellation requested; the active worker will stop at its next safe boundary."
          : `Import status: ${result.status}.`,
      );
      await history.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The import could not be cancelled.");
    } finally {
      setBusy(null);
    }
  }

  async function retry(id: string) {
    setBusy(id);
    try {
      const result = await retryRemoteMediaImportFn({ data: { id } });
      toast.message(
        result.accepted
          ? "The import was returned to the bounded queue."
          : "This import is not eligible for another retry.",
      );
      await history.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The import could not be retried.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section
      aria-labelledby="remote-media-import-heading"
      className="grid min-w-0 gap-4 rounded-xl border p-4"
    >
      <header className="grid gap-1">
        <h2 id="remote-media-import-heading" className="text-xl font-semibold">
          Import media from an approved URL
        </h2>
        <p className="text-sm text-muted-foreground">
          A completed import is a private draft in the existing media catalog. Images are decoded
          and re-encoded; videos are handed to the existing inspection worker. Nothing is published
          automatically.
        </p>
      </header>
      {control.isPending ? (
        <p role="status" className="text-sm">
          Checking remote-import security gates…
        </p>
      ) : control.isError ? (
        <p role="alert" className="text-sm">
          Remote import readiness could not be verified. No import is assumed available.
        </p>
      ) : !control.data?.enabled ? (
        <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm">
          URL imports are unavailable. The managed proposal, dedicated approved worker credential,
          encrypted keyring, network allowlist and worker gate are not all active. Existing device
          upload and media workflows are unchanged.
        </p>
      ) : (
        <>
          <form onSubmit={(event) => void submit(event)} className="grid gap-3">
            <label className="grid gap-1 text-sm font-medium">
              Destination
              <select
                aria-label="Remote media destination"
                className="h-10 min-w-0 rounded-md border bg-background px-3"
                value={target}
                onChange={(event) => {
                  setTarget(event.currentTarget.value as typeof target);
                  setUnitId("");
                }}
              >
                <option value="property">Property gallery</option>
                <option value="unit">Unit gallery</option>
                <option value="cms">Central Media Library</option>
              </select>
            </label>
            {target !== "cms" && (
              <label className="grid gap-1 text-sm font-medium">
                Property
                <select
                  aria-label="Remote media property"
                  required
                  className="h-10 min-w-0 rounded-md border bg-background px-3"
                  value={propertyId}
                  onChange={(event) => {
                    setPropertyId(event.currentTarget.value);
                    setUnitId("");
                  }}
                >
                  <option value="">Choose a property</option>
                  {(catalog?.rows ?? []).map((property) => (
                    <option key={property.id} value={property.id}>
                      {property.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {target === "unit" && (
              <label className="grid gap-1 text-sm font-medium">
                Active unit
                <select
                  aria-label="Remote media unit"
                  required
                  className="h-10 min-w-0 rounded-md border bg-background px-3"
                  value={unitId}
                  onChange={(event) => setUnitId(event.currentTarget.value)}
                >
                  <option value="">Choose a unit</option>
                  {units.map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="grid gap-1 text-sm font-medium">
              HTTPS media URL
              <Input
                aria-label="HTTPS media URL"
                type="url"
                inputMode="url"
                autoComplete="url"
                required
                maxLength={4096}
                value={sourceUrl}
                onChange={(event) => setSourceUrl(event.currentTarget.value)}
                placeholder="https://approved-host.example/path/image-or-video"
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm font-medium">
                Title
                <Input
                  aria-label="Imported media title"
                  required
                  maxLength={180}
                  value={title}
                  onChange={(event) => setTitle(event.currentTarget.value)}
                />
              </label>
              <label className="grid gap-1 text-sm font-medium">
                Accessible alt text
                <Input
                  aria-label="Imported media alt text"
                  required
                  maxLength={120}
                  value={altText}
                  onChange={(event) => setAltText(event.currentTarget.value)}
                />
              </label>
            </div>
            <label className="grid gap-1 text-sm font-medium">
              Caption
              <Input
                aria-label="Imported media caption"
                maxLength={2000}
                value={caption}
                onChange={(event) => setCaption(event.currentTarget.value)}
              />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Category
              <select
                aria-label="Imported media category"
                className="h-10 min-w-0 rounded-md border bg-background px-3"
                value={category}
                onChange={(event) => setCategory(event.currentTarget.value as typeof category)}
              >
                {catalogCategories.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                required
                checked={permissionConfirmed}
                onChange={(event) => setPermissionConfirmed(event.currentTarget.checked)}
              />
              <span>
                I have permission to import, store and use this media, and I am not bypassing
                provider restrictions.
              </span>
            </label>
            <p className="text-xs text-muted-foreground">
              Only approved HTTPS hostnames on the server allowlist are accepted. Redirects are
              denied. Images are limited to 5 MiB and video originals to 25 MiB.
            </p>
            <Button
              type="submit"
              disabled={
                busy !== null ||
                !permissionConfirmed ||
                (target !== "cms" && !propertyId) ||
                (target === "unit" && !unitId)
              }
            >
              {busy === "create" ? "Queueing import…" : "Import to private draft review"}
            </Button>
          </form>
          <div className="grid gap-2" aria-live="polite">
            <h3 className="font-semibold">Recent import jobs</h3>
            {history.isPending ? (
              <p role="status" className="text-sm">
                Loading import history…
              </p>
            ) : history.isError ? (
              <p role="alert" className="text-sm">
                Import history could not be verified.
              </p>
            ) : !(history.data?.items as RemoteImportItem[] | undefined)?.length ? (
              <p className="text-sm text-muted-foreground">No URL imports have been submitted.</p>
            ) : (
              <ul className="grid gap-2">
                {(history.data.items as RemoteImportItem[]).map((item) => (
                  <li
                    key={item.id}
                    className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">{item.title}</p>
                      <p className="break-all text-xs text-muted-foreground">
                        {item.source_host} · {item.target_kind} · {item.status} · attempt{" "}
                        {item.attempts}/5
                      </p>
                      {item.safe_error_code && (
                        <p className="text-xs text-destructive">
                          {item.safe_error_code.replaceAll("_", " ")}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {["queued", "downloading", "validating"].includes(item.status) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy !== null}
                          onClick={() => void cancel(item.id)}
                        >
                          {busy === item.id ? "Updating…" : "Cancel"}
                        </Button>
                      )}
                      {item.status === "failed" && item.attempts < 5 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy !== null}
                          onClick={() => void retry(item.id)}
                        >
                          {busy === item.id ? "Retrying…" : "Retry"}
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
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
        <CanonicalMediaInventory userId={userId} />
        <MediaLibraryManager />
        <RemoteMediaImportPanel userId={userId} />
        <PropertyVideoLibrary userId={userId} />
        <PropertyGalleryLibrary userId={userId} />
      </div>
    </ContentMediaProvider>
  );
}
