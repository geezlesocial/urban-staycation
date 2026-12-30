import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  confirmContentMediaUploadFn,
  listContentMediaFn,
  requestContentMediaUploadFn,
  setContentMediaArchivedFn,
  updateContentMediaMetadataFn,
} from "@/lib/content-media.functions";
import type { ContentMediaItem } from "@/lib/content-media.server";
import { signedContentMediaUploadUrl, uploadPhotoWithProgress } from "@/lib/property-upload-client";
import {
  MediaLibraryContext,
  type ContentMediaLibrary,
  useContentMediaLibrary,
} from "./content-media-context";

async function uploadCmsImage(
  file: File,
  alt: string,
  signal: AbortSignal,
  onProgress: (progress: number) => void,
) {
  const authorized = await requestContentMediaUploadFn({
    data: {
      name: file.name,
      size: file.size,
      type: file.type as "image/jpeg" | "image/png" | "image/webp",
    },
  });
  const uploadUrl = signedContentMediaUploadUrl(
    import.meta.env["VITE_SUPABASE_URL"],
    authorized.objectPath,
    authorized.token,
  );
  await uploadPhotoWithProgress(
    uploadUrl,
    import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
    file,
    onProgress,
    signal,
  );
  return confirmContentMediaUploadFn({
    data: {
      ticket: authorized.ticket,
      alt: alt.trim(),
    },
  });
}

function validCmsImage(file: File) {
  return (
    new Set(["image/jpeg", "image/png", "image/webp"]).has(file.type) &&
    file.size >= 1 &&
    file.size <= 5 * 1024 * 1024
  );
}

function MediaLibraryUploader() {
  const library = useContentMediaLibrary();
  const [file, setFile] = useState<File | null>(null);
  const [alt, setAlt] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  function chooseFile(selected: File | undefined) {
    if (!selected) return;
    setError(null);
    if (!validCmsImage(selected)) {
      setFile(null);
      setAlt("");
      setError("Choose a JPEG, PNG or WebP image no larger than 5 MB.");
      return;
    }
    setFile(selected);
    setAlt("");
  }

  async function upload() {
    if (!file || progress !== null) return;
    if (!alt.trim()) {
      setError("Add descriptive alt text before uploading this image.");
      return;
    }
    const aborter = new AbortController();
    controller.current = aborter;
    setError(null);
    setProgress(0);
    try {
      await uploadCmsImage(file, alt, aborter.signal, setProgress);
      setFile(null);
      setAlt("");
      setProgress(null);
      await library.refresh();
      toast.success("Image uploaded to the private CMS library.");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "The image could not be uploaded.";
      setError(message);
      setProgress(null);
      toast.error(message);
    } finally {
      if (controller.current === aborter) controller.current = null;
    }
  }

  return (
    <fieldset className="grid gap-3 rounded-lg border p-3">
      <legend className="px-1 text-sm font-semibold">Upload an image to the CMS library</legend>
      <p className="text-sm text-muted-foreground">
        Uploads are limited to private CMS JPEG, PNG and WebP assets. Property gallery files keep
        their existing property-scoped lifecycle.
      </p>
      <div
        className={`grid gap-2 rounded-lg border border-dashed p-3 ${dragging ? "border-primary bg-primary/5" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          if (progress === null) setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          if (progress === null) chooseFile(event.dataTransfer.files.item(0) ?? undefined);
        }}
      >
        <p className="text-sm font-medium">Choose an image or drop it here</p>
        <label className="grid gap-1 text-sm font-medium">
          Image file
          <Input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            disabled={progress !== null}
            onChange={(event) => {
              chooseFile(event.currentTarget.files?.[0]);
              event.currentTarget.value = "";
            }}
          />
        </label>
      </div>
      {file && (
        <div className="grid gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
          {previewUrl && (
            <img
              src={previewUrl}
              alt="Selected image preview"
              className="aspect-video w-full rounded object-cover"
            />
          )}
          <div className="grid content-start gap-2">
            <p className="break-all text-sm font-medium">{file.name}</p>
            <p className="text-xs text-muted-foreground">
              {file.type} · {(file.size / 1024).toFixed(0)} KB
            </p>
            <label className="grid gap-1 text-sm font-medium">
              Alternative text
              <Input
                aria-label="New library image alt text"
                value={alt}
                maxLength={120}
                onChange={(event) => setAlt(event.target.value)}
              />
            </label>
            {progress === null ? (
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => void upload()}>
                  Upload image
                </Button>
                <Button type="button" variant="outline" onClick={() => setFile(null)}>
                  Clear selection
                </Button>
              </div>
            ) : (
              <div className="grid gap-2">
                <progress aria-label="Media library upload progress" max={100} value={progress} />
                <span className="text-xs">
                  {progress === 100 ? "Verifying stored image…" : `Uploading: ${progress}%`}
                </span>
                {progress < 100 && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => controller.current?.abort()}
                  >
                    Cancel upload
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}

export function ContentMediaProvider({
  children,
  refreshKey,
}: {
  children: ReactNode;
  refreshKey: string;
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [available, setAvailable] = useState(true);
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<ContentMediaItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [search, setSearch] = useState("");
  const [mimeType, setMimeType] = useState<ContentMediaLibrary["mimeType"]>("all");
  const [category, setCategory] = useState<ContentMediaLibrary["category"]>("all");
  const [includeArchived, setIncludeArchived] = useState(false);
  const requestNumber = useRef(0);
  const nextOffset = useRef(0);
  const refresh = useCallback(async () => {
    const requestId = ++requestNumber.current;
    setLoading(true);
    try {
      const result = await listContentMediaFn({
        data: { offset: 0, search, includeArchived, mimeType, category },
      });
      if (requestId !== requestNumber.current) return;
      setEnabled(result.enabled);
      setAvailable(result.available);
      setItems(result.items);
      setHasMore(result.hasMore);
      nextOffset.current = result.nextOffset;
    } catch {
      if (requestId === requestNumber.current) {
        setAvailable(false);
        setHasMore(false);
      }
    } finally {
      if (requestId === requestNumber.current) setLoading(false);
    }
  }, [category, includeArchived, mimeType, search]);
  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 200);
    return () => window.clearTimeout(timer);
  }, [refresh, refreshKey]);
  const loadMore = useCallback(async () => {
    if (!hasMore || loading) return;
    const requestId = ++requestNumber.current;
    setLoading(true);
    try {
      const result = await listContentMediaFn({
        data: { offset: nextOffset.current, search, includeArchived, mimeType, category },
      });
      if (requestId !== requestNumber.current) return;
      setEnabled(result.enabled);
      setAvailable(result.available);
      setItems((current) => [...current, ...result.items]);
      setHasMore(result.hasMore);
      nextOffset.current = result.nextOffset;
    } catch {
      if (requestId === requestNumber.current) setAvailable(false);
    } finally {
      if (requestId === requestNumber.current) setLoading(false);
    }
  }, [category, hasMore, includeArchived, loading, mimeType, search]);
  const value = useMemo(
    () => ({
      enabled,
      available,
      loading,
      items,
      hasMore,
      search,
      setSearch,
      mimeType,
      setMimeType,
      category,
      setCategory,
      includeArchived,
      setIncludeArchived,
      refresh,
      loadMore,
    }),
    [
      enabled,
      available,
      loading,
      items,
      hasMore,
      search,
      mimeType,
      category,
      includeArchived,
      refresh,
      loadMore,
    ],
  );
  return <MediaLibraryContext.Provider value={value}>{children}</MediaLibraryContext.Provider>;
}

export function ContentImagePicker({
  label,
  value,
  onChange,
  alt,
  onAltChange,
  name,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  alt: string;
  onAltChange: (value: string) => void;
  name?: string;
}) {
  const library = useContext(MediaLibraryContext);
  if (!library) throw new Error("Content image picker requires its media library provider.");
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  const savedPreview = library.items.find((item) => `/api/public/cms-media/${item.id}` === value);
  const displayedImage = previewUrl ?? savedPreview?.previewUrl ?? value;
  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  const chooseFile = (selected: File | undefined) => {
    if (!selected) return;
    setError(null);
    setProgress(null);
    if (!validCmsImage(selected)) {
      setFile(null);
      setError("Choose a JPEG, PNG or WebP image no larger than 5 MB.");
      return;
    }
    setFile(selected);
  };

  const upload = async () => {
    if (!file || progress !== null) return;
    if (!alt.trim()) {
      setError("Add descriptive alt text before uploading this image.");
      return;
    }
    const aborter = new AbortController();
    controller.current = aborter;
    setError(null);
    setProgress(0);
    try {
      const saved = await uploadCmsImage(file, alt, aborter.signal, setProgress);
      onChange(saved.url);
      await library.refresh();
      setFile(null);
      setProgress(null);
      toast.success("Image uploaded to the private media library.");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "The image could not be uploaded.";
      setError(message);
      setProgress(null);
      toast.error(message);
    } finally {
      if (controller.current === aborter) controller.current = null;
    }
  };

  return (
    <fieldset className="grid min-w-0 gap-2 rounded-lg border p-3">
      <legend className="px-1 text-sm font-semibold">{label}</legend>
      <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
        Image URL
        <Input
          name={name}
          aria-label={`${label} URL`}
          inputMode="url"
          maxLength={2048}
          placeholder="HTTPS URL or select a private library image"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
        Alternative text
        <Input
          aria-label={`${label} alt text`}
          value={alt}
          maxLength={120}
          onChange={(event) => onAltChange(event.target.value)}
          placeholder="Describe the image for guests using assistive technology"
        />
      </label>
      {value && (
        <img
          key={displayedImage}
          src={displayedImage}
          alt={alt}
          className="max-h-44 w-fit max-w-full rounded-lg border object-contain"
          loading="lazy"
          onError={(event) => {
            event.currentTarget.hidden = true;
          }}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex cursor-pointer items-center rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted">
          Choose image from device
          <input
            className="sr-only"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            aria-label={`Choose image file for ${label}`}
            disabled={progress !== null}
            onChange={(event) => {
              chooseFile(event.target.files?.[0]);
              event.currentTarget.value = "";
            }}
          />
        </label>
        <label className="inline-flex cursor-pointer items-center rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted">
          Take photo
          <input
            className="sr-only"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            aria-label={`Capture image for ${label}`}
            disabled={progress !== null}
            onChange={(event) => {
              chooseFile(event.target.files?.[0]);
              event.currentTarget.value = "";
            }}
          />
        </label>
      </div>
      {file && (
        <div className="grid min-w-0 gap-2 rounded-md bg-muted/40 p-3" aria-live="polite">
          {previewUrl && (
            <img
              src={previewUrl}
              alt="Selected image preview"
              className="max-h-40 w-fit rounded object-contain"
            />
          )}
          <p className="break-all text-xs">
            {file.name} · {(file.size / 1024).toFixed(0)} KB
          </p>
          {progress !== null ? (
            <>
              <progress
                aria-label={`Upload progress for ${file.name}`}
                max={100}
                value={progress}
              />
              <span className="text-xs">
                {progress === 100 ? "Verifying stored image…" : `Uploading: ${progress}%`}
              </span>
              {progress < 100 && (
                <Button type="button" variant="outline" onClick={() => controller.current?.abort()}>
                  Cancel upload
                </Button>
              )}
            </>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => void upload()}>
                Upload selected image
              </Button>
              <Button type="button" variant="outline" onClick={() => setFile(null)}>
                Remove selected image
              </Button>
            </div>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <details
        className="rounded-md border px-3 py-2"
        onToggle={(event) => {
          if (event.currentTarget.open && library.enabled === null) void library.refresh();
          else if (event.currentTarget.open && library.enabled && library.available)
            void library.refresh();
        }}
      >
        <summary className="cursor-pointer text-sm font-medium">Select from media library</summary>
        {library.enabled && library.available && (
          <label className="mt-3 grid gap-1 text-sm">
            Search image files
            <Input
              aria-label="Search media library"
              value={library.search}
              maxLength={100}
              onChange={(event) => library.setSearch(event.target.value)}
              placeholder="Search by file name"
            />
          </label>
        )}
        {library.loading ? (
          <p role="status" className="py-3 text-sm">
            Loading media library…
          </p>
        ) : library.enabled === false ? (
          <p className="py-3 text-sm text-muted-foreground">
            Private uploads are not configured for this server. External HTTPS image links remain
            available.
          </p>
        ) : !library.available ? (
          <p role="alert" className="py-3 text-sm">
            The media library could not be loaded. Retry by reopening this list.
          </p>
        ) : library.items.length === 0 ? (
          <p className="py-3 text-sm text-muted-foreground">
            {library.search
              ? "No uploaded images match this search."
              : "No uploaded images are available yet."}
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2 py-3 sm:grid-cols-3">
            {library.items
              .filter(
                (item) =>
                  !item.archivedAt &&
                  item.storageState !== "deletion_pending" &&
                  item.storageState !== "deleted",
              )
              .map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="min-w-0 rounded-lg border p-2 text-left hover:border-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => {
                    onChange(`/api/public/cms-media/${item.id}`);
                    if (!alt.trim()) onAltChange(item.alt);
                  }}
                >
                  <img
                    src={item.previewUrl ?? undefined}
                    alt=""
                    className="aspect-video w-full rounded object-cover"
                    loading="lazy"
                  />
                  <span className="mt-1 block truncate text-xs">{item.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {item.usageKnown
                      ? item.usageCount
                        ? `${item.usageCount} CMS references`
                        : "No CMS references found"
                      : `${item.usageCount} or more CMS references · scan incomplete`}{" "}
                    · {(item.size / 1024).toFixed(0)} KB
                  </span>
                </button>
              ))}
          </div>
        )}
        {!library.loading && library.available && library.hasMore && (
          <Button
            type="button"
            variant="outline"
            className="mt-2"
            onClick={() => void library.loadMore()}
          >
            Load more images
          </Button>
        )}
      </details>
    </fieldset>
  );
}

function MediaLibraryAsset({
  item,
  refresh,
  selected,
  onSelectedChange,
}: {
  item: ContentMediaItem;
  refresh: () => Promise<void>;
  selected: boolean;
  onSelectedChange: (selected: boolean) => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [alt, setAlt] = useState(item.alt);
  const [caption, setCaption] = useState(item.caption);
  const [category, setCategory] = useState(item.category);
  const [tags, setTags] = useState(item.tags.join(", "));
  const [saving, setSaving] = useState(false);
  const editable = item.storageState === "active" || item.storageState === "legacy";
  useEffect(() => {
    setTitle(item.title);
    setAlt(item.alt);
    setCaption(item.caption);
    setCategory(item.category);
    setTags(item.tags.join(", "));
  }, [item.alt, item.caption, item.category, item.tags, item.title, item.updatedAt]);

  async function saveMetadata() {
    setSaving(true);
    try {
      await updateContentMediaMetadataFn({
        data: {
          id: item.id,
          expectedUpdatedAt: item.updatedAt,
          title,
          alt,
          caption,
          category,
          tags: [
            ...new Set(
              tags
                .split(",")
                .map((tag) => tag.trim())
                .filter(Boolean),
            ),
          ],
        },
      });
      toast.success("Media details saved.");
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Media details could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleArchived() {
    const archived = !item.archivedAt;
    if (
      archived &&
      !window.confirm(
        item.inUse
          ? `Archive “${item.name}”? Existing content references will continue to serve it; this only hides it from new selections.`
          : `Archive “${item.name}”? It will be hidden from new selections and can be restored later.`,
      )
    )
      return;
    setSaving(true);
    try {
      await setContentMediaArchivedFn({
        data: { id: item.id, expectedUpdatedAt: item.updatedAt, archived },
      });
      toast.success(archived ? "Media archived." : "Media restored.");
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Media status could not be changed.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="grid min-w-0 gap-3 rounded-lg border p-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
      {item.previewUrl ? (
        <img
          src={item.previewUrl}
          alt=""
          className="aspect-video w-full rounded-md object-cover sm:aspect-square"
          loading="lazy"
        />
      ) : (
        <div className="grid aspect-video place-items-center rounded-md bg-muted p-3 text-center text-xs text-muted-foreground sm:aspect-square">
          Stored object has been removed. Catalog and audit evidence remain.
        </div>
      )}
      <div className="grid min-w-0 content-start gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={selected}
            aria-label={"Select " + item.name}
            disabled={!editable}
            onChange={(event) => onSelectedChange(event.target.checked)}
          />
          Select asset
        </label>
        <div>
          <h3 className="break-all text-sm font-semibold">{item.title || item.name}</h3>
          <p className="break-all text-xs text-muted-foreground">{item.name}</p>
          <p className="text-xs text-muted-foreground">
            {item.type} · {(item.size / 1024).toFixed(0)} KB ·{" "}
            {new Date(item.createdAt).toLocaleDateString()}
          </p>
          <p className="text-xs text-muted-foreground">
            {item.archivedAt ? "Archived" : "Active"} · storage {item.storageState} ·{" "}
            {item.usageKnown
              ? item.usageCount
                ? `${item.usageCount} CMS references`
                : "No CMS references found"
              : `${item.usageCount} or more CMS references · scan incomplete`}
          </p>
        </div>
        <label className="grid gap-1 text-sm font-medium">
          Title
          <Input
            aria-label={"Library title for " + item.name}
            value={title}
            disabled={!editable}
            maxLength={180}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Alternative text
          <Input
            aria-label={`Library alt text for ${item.name}`}
            value={alt}
            disabled={!editable}
            maxLength={120}
            onChange={(event) => setAlt(event.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Description or caption
          <Input
            aria-label={`Library caption for ${item.name}`}
            value={caption}
            disabled={!editable}
            maxLength={240}
            onChange={(event) => setCaption(event.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Category
          <select
            aria-label={"Library category for " + item.name}
            className="h-10 rounded-md border bg-background px-3"
            value={category}
            disabled={!editable}
            onChange={(event) => setCategory(event.target.value as ContentMediaItem["category"])}
          >
            <option value="general">General</option>
            <option value="property">Property</option>
            <option value="interior">Interior</option>
            <option value="amenity">Amenity</option>
            <option value="brand">Brand</option>
            <option value="destination">Destination</option>
            <option value="offer">Offer</option>
            <option value="editorial">Editorial</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Tags (comma separated)
          <Input
            aria-label={"Library tags for " + item.name}
            value={tags}
            disabled={!editable}
            maxLength={640}
            onChange={(event) => setTags(event.target.value)}
            placeholder="city, balcony, family"
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={saving || !editable} onClick={() => void saveMetadata()}>
            Save media details
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={saving || !editable}
            onClick={() => void toggleArchived()}
          >
            {!editable
              ? "Cleanup in progress"
              : item.archivedAt
                ? "Restore asset"
                : "Archive asset"}
          </Button>
        </div>
      </div>
    </article>
  );
}

export function MediaLibraryManager() {
  const library = useContentMediaLibrary();
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkCategory, setBulkCategory] = useState<ContentMediaItem["category"]>("general");
  const [bulkTags, setBulkTags] = useState("");
  const [bulkResults, setBulkResults] = useState<Array<{ name: string; ok: boolean }>>([]);
  useEffect(() => {
    const visibleIds = new Set(library.items.map((item) => item.id));
    setSelectedIds((current) => current.filter((id) => visibleIds.has(id)));
  }, [library.items]);
  const selectedItems = library.items.filter(
    (item) =>
      selectedIds.includes(item.id) &&
      (item.storageState === "active" || item.storageState === "legacy"),
  );
  const selectableItems = library.items.filter(
    (item) => item.storageState === "active" || item.storageState === "legacy",
  );
  async function bulkArchive(archived: boolean) {
    if (!selectedItems.length || bulkSaving) return;
    if (
      archived &&
      !window.confirm(
        "Archive " +
          selectedItems.length +
          " selected image(s)? Existing content references remain available.",
      )
    )
      return;
    setBulkSaving(true);
    const results: Array<{ id: string; name: string; ok: boolean }> = [];
    for (const item of selectedItems) {
      try {
        await setContentMediaArchivedFn({
          data: { id: item.id, expectedUpdatedAt: item.updatedAt, archived },
        });
        results.push({ id: item.id, name: item.name, ok: true });
      } catch {
        results.push({ id: item.id, name: item.name, ok: false });
      }
    }
    setBulkResults(results.map(({ name, ok }) => ({ name, ok })));
    setSelectedIds(results.filter((item) => !item.ok).map((item) => item.id));
    await library.refresh();
    setBulkSaving(false);
    const succeeded = results.filter((item) => item.ok).length;
    const failed = results.length - succeeded;
    if (failed) toast.error(`${succeeded} asset(s) updated; ${failed} failed. Review each result.`);
    else toast.success(`Updated ${succeeded} asset(s).`);
  }
  async function bulkUpdateMetadata() {
    if (!selectedItems.length || bulkSaving) return;
    const tags = [
      ...new Set(
        bulkTags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
      ),
    ];
    if (tags.length > 20 || tags.some((tag) => tag.length > 32)) {
      toast.error("Use at most 20 tags, each no longer than 32 characters.");
      return;
    }
    if (
      !window.confirm(
        `Apply this category and tag set to ${selectedItems.length} selected CMS image(s)?`,
      )
    )
      return;
    setBulkSaving(true);
    const results: Array<{ id: string; name: string; ok: boolean }> = [];
    for (const item of selectedItems) {
      try {
        await updateContentMediaMetadataFn({
          data: {
            id: item.id,
            expectedUpdatedAt: item.updatedAt,
            title: item.title,
            alt: item.alt,
            caption: item.caption,
            category: bulkCategory,
            tags,
          },
        });
        results.push({ id: item.id, name: item.name, ok: true });
      } catch {
        results.push({ id: item.id, name: item.name, ok: false });
      }
    }
    setBulkResults(results.map(({ name, ok }) => ({ name, ok })));
    setSelectedIds(results.filter((item) => !item.ok).map((item) => item.id));
    await library.refresh();
    setBulkSaving(false);
    const succeeded = results.filter((item) => item.ok).length;
    const failed = results.length - succeeded;
    if (failed) toast.error(`${succeeded} asset(s) updated; ${failed} failed. Review each result.`);
    else toast.success(`Updated metadata for ${succeeded} asset(s).`);
  }
  return (
    <section
      aria-labelledby="media-library-heading"
      aria-busy={library.loading}
      className="grid gap-3 rounded-xl border p-4"
    >
      <div>
        <h2 id="media-library-heading" className="text-lg font-semibold">
          Media library management
        </h2>
        <p className="text-sm text-muted-foreground">
          Edit accessible image metadata and archive or restore assets. Archiving hides an image
          from new selections; it does not delete the file or break existing published references.
        </p>
      </div>
      {library.enabled && library.available && <MediaLibraryUploader />}
      {library.enabled && library.available && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 sm:items-end">
          <label className="grid gap-1 text-sm font-medium">
            Search media files
            <Input
              aria-label="Search managed media library"
              value={library.search}
              maxLength={100}
              onChange={(event) => library.setSearch(event.target.value)}
              placeholder="Search by file name"
            />
          </label>
          <label className="grid gap-1 text-sm font-medium">
            Category
            <select
              aria-label="Filter media by category"
              className="h-10 rounded-md border bg-background px-3"
              value={library.category}
              onChange={(event) =>
                library.setCategory(event.target.value as ContentMediaLibrary["category"])
              }
            >
              <option value="all">All categories</option>
              <option value="general">General</option>
              <option value="property">Property</option>
              <option value="interior">Interior</option>
              <option value="amenity">Amenity</option>
              <option value="brand">Brand</option>
              <option value="destination">Destination</option>
              <option value="offer">Offer</option>
              <option value="editorial">Editorial</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm font-medium">
            File type
            <select
              aria-label="Filter media by type"
              className="h-10 rounded-md border bg-background px-3"
              value={library.mimeType}
              onChange={(event) =>
                library.setMimeType(event.target.value as ContentMediaLibrary["mimeType"])
              }
            >
              <option value="all">All image types</option>
              <option value="image/jpeg">JPEG</option>
              <option value="image/png">PNG</option>
              <option value="image/webp">WebP</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={library.includeArchived}
              onChange={(event) => library.setIncludeArchived(event.target.checked)}
            />
            Show archived media
          </label>
        </div>
      )}
      {library.enabled && library.available && (
        <div role="group" aria-label="Media library layout" className="flex gap-2">
          <Button
            type="button"
            variant={layout === "grid" ? "default" : "outline"}
            aria-pressed={layout === "grid"}
            onClick={() => setLayout("grid")}
          >
            Grid view
          </Button>
          <Button
            type="button"
            variant={layout === "list" ? "default" : "outline"}
            aria-pressed={layout === "list"}
            onClick={() => setLayout("list")}
          >
            List view
          </Button>
        </div>
      )}
      {library.enabled && library.available && library.items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/40 p-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              aria-label="Select all visible media"
              checked={
                selectableItems.length > 0 &&
                selectableItems.every((item) => selectedIds.includes(item.id))
              }
              onChange={(event) =>
                setSelectedIds(event.target.checked ? selectableItems.map((item) => item.id) : [])
              }
            />
            Select visible assets
          </label>
          <span className="text-sm text-muted-foreground">{selectedIds.length} selected</span>
          <label className="grid min-w-40 gap-1 text-xs font-medium">
            Bulk category
            <select
              aria-label="Bulk media category"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={bulkCategory}
              disabled={bulkSaving || !selectedItems.length}
              onChange={(event) =>
                setBulkCategory(event.target.value as ContentMediaItem["category"])
              }
            >
              {[
                "general",
                "property",
                "interior",
                "amenity",
                "brand",
                "destination",
                "offer",
                "editorial",
              ].map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </label>
          <label className="grid min-w-48 gap-1 text-xs font-medium">
            Replace tags (comma-separated)
            <Input
              aria-label="Bulk media tags"
              value={bulkTags}
              disabled={bulkSaving || !selectedItems.length}
              maxLength={660}
              onChange={(event) => setBulkTags(event.target.value)}
              placeholder="brand, destination"
              className="h-9"
            />
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={!selectedItems.length || bulkSaving}
            aria-busy={bulkSaving}
            onClick={() => void bulkUpdateMetadata()}
          >
            Apply category and tags
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!selectedItems.length || bulkSaving}
            onClick={() => void bulkArchive(true)}
          >
            Archive selected
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!selectedItems.length || bulkSaving}
            onClick={() => void bulkArchive(false)}
          >
            Restore selected
          </Button>
        </div>
      )}
      {bulkResults.length > 0 && (
        <div role="status" aria-live="polite" className="rounded-lg border p-3 text-sm">
          <p className="font-medium">
            Last bulk operation: {bulkResults.filter((item) => item.ok).length} succeeded,{" "}
            {bulkResults.filter((item) => !item.ok).length} failed.
          </p>
          <ul className="mt-2 grid gap-1">
            {bulkResults.map((item, index) => (
              <li key={`${item.name}:${index}`}>
                {item.ok ? "Succeeded" : "Failed; refresh and retry if the asset is still eligible"}
                : {item.name}
              </li>
            ))}
          </ul>
        </div>
      )}
      {library.loading && library.items.length === 0 ? (
        <p role="status">Loading media library…</p>
      ) : library.enabled === false ? (
        <p role="status">Private media storage is not configured for this server.</p>
      ) : !library.available ? (
        <p role="alert">
          Media records or private previews could not be loaded. No empty result is assumed.
        </p>
      ) : library.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {library.search ? "No media matches this search." : "No media is available yet."}
        </p>
      ) : (
        <div className={layout === "grid" ? "grid gap-3 lg:grid-cols-2" : "grid gap-3"}>
          {library.items.map((item) => (
            <MediaLibraryAsset
              key={`${item.id}:${item.updatedAt}`}
              item={item}
              refresh={library.refresh}
              selected={selectedIds.includes(item.id)}
              onSelectedChange={(selected) =>
                setSelectedIds((current) =>
                  selected
                    ? [...new Set([...current, item.id])]
                    : current.filter((id) => id !== item.id),
                )
              }
            />
          ))}
        </div>
      )}
      {!library.loading && library.available && library.hasMore && (
        <Button type="button" variant="outline" onClick={() => void library.loadMore()}>
          Load more media
        </Button>
      )}
    </section>
  );
}
