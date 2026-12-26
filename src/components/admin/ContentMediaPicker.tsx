import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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

type Library = {
  enabled: boolean | null;
  available: boolean;
  loading: boolean;
  items: ContentMediaItem[];
  hasMore: boolean;
  search: string;
  setSearch: (value: string) => void;
  mimeType: "all" | "image/jpeg" | "image/png" | "image/webp";
  setMimeType: (value: "all" | "image/jpeg" | "image/png" | "image/webp") => void;
  includeArchived: boolean;
  setIncludeArchived: (value: boolean) => void;
  refresh: () => Promise<void>;
  loadMore: () => Promise<void>;
};

const MediaLibraryContext = createContext<Library | null>(null);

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
  const [mimeType, setMimeType] = useState<Library["mimeType"]>("all");
  const [includeArchived, setIncludeArchived] = useState(false);
  const requestNumber = useRef(0);
  const nextOffset = useRef(0);
  const refresh = useCallback(async () => {
    const requestId = ++requestNumber.current;
    setLoading(true);
    try {
      const result = await listContentMediaFn({
        data: { offset: 0, search, includeArchived, mimeType },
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
  }, [includeArchived, mimeType, search]);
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
        data: { offset: nextOffset.current, search, includeArchived, mimeType },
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
  }, [hasMore, includeArchived, loading, mimeType, search]);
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
    if (!new Set(["image/jpeg", "image/png", "image/webp"]).has(selected.type)) {
      setFile(null);
      setError("Choose a JPEG, PNG or WebP image.");
      return;
    }
    if (selected.size < 1 || selected.size > 5 * 1024 * 1024) {
      setFile(null);
      setError("Choose an image no larger than 5 MB.");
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
        setProgress,
        aborter.signal,
      );
      const saved = await confirmContentMediaUploadFn({
        data: {
          ticket: authorized.ticket,
          alt: alt.trim(),
        },
      });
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
              .filter((item) => !item.archivedAt)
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
                    src={item.previewUrl}
                    alt=""
                    className="aspect-video w-full rounded object-cover"
                    loading="lazy"
                  />
                  <span className="mt-1 block truncate text-xs">{item.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {item.inUse
                      ? "In use"
                      : item.usageKnown
                        ? "Available"
                        : "Usage check incomplete"}{" "}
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
}: {
  item: ContentMediaItem;
  refresh: () => Promise<void>;
}) {
  const [alt, setAlt] = useState(item.alt);
  const [caption, setCaption] = useState(item.caption);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setAlt(item.alt);
    setCaption(item.caption);
  }, [item.alt, item.caption, item.updatedAt]);

  async function saveMetadata() {
    setSaving(true);
    try {
      await updateContentMediaMetadataFn({
        data: { id: item.id, expectedUpdatedAt: item.updatedAt, alt, caption },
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
      <img
        src={item.previewUrl}
        alt=""
        className="aspect-video w-full rounded-md object-cover sm:aspect-square"
        loading="lazy"
      />
      <div className="grid min-w-0 content-start gap-2">
        <div>
          <h3 className="break-all text-sm font-semibold">{item.name}</h3>
          <p className="text-xs text-muted-foreground">
            {item.type} · {(item.size / 1024).toFixed(0)} KB · Uploaded by {item.createdBy}
          </p>
          <p className="text-xs text-muted-foreground">
            {item.archivedAt ? "Archived" : "Active"} · {item.inUse ? "In use" : "Not in use"}
            {!item.usageKnown && " · Usage check incomplete"}
          </p>
        </div>
        <label className="grid gap-1 text-sm font-medium">
          Alternative text
          <Input
            aria-label={`Library alt text for ${item.name}`}
            value={alt}
            maxLength={120}
            onChange={(event) => setAlt(event.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Caption
          <Input
            aria-label={`Library caption for ${item.name}`}
            value={caption}
            maxLength={240}
            onChange={(event) => setCaption(event.target.value)}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={saving} onClick={() => void saveMetadata()}>
            Save media details
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => void toggleArchived()}
          >
            {item.archivedAt ? "Restore asset" : "Archive asset"}
          </Button>
        </div>
      </div>
    </article>
  );
}

export function MediaLibraryManager() {
  const library = useContext(MediaLibraryContext);
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  if (!library) throw new Error("Media library management requires its provider.");
  return (
    <section aria-labelledby="media-library-heading" className="grid gap-3 rounded-xl border p-4">
      <div>
        <h2 id="media-library-heading" className="text-lg font-semibold">
          Media library management
        </h2>
        <p className="text-sm text-muted-foreground">
          Edit accessible image metadata and archive or restore assets. Archiving hides an image
          from new selections; it does not delete the file or break existing published references.
        </p>
      </div>
      {library.enabled && library.available && (
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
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
            File type
            <select
              aria-label="Filter media by type"
              className="h-10 rounded-md border bg-background px-3"
              value={library.mimeType}
              onChange={(event) => library.setMimeType(event.target.value as Library["mimeType"])}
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
