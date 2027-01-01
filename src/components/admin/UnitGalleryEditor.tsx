import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, ImagePlus, Maximize2, RotateCcw, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  confirmUnitPhoto,
  getUnitAttachableAssetsFn,
  getUnitGalleryFn,
  mutateUnitGallery,
  requestUnitPhotoUpload,
} from "@/lib/admin.functions";
import {
  PROPERTY_IMAGE_ACCEPT,
  PROPERTY_IMAGE_MAX_BATCH,
  propertyImageMetadataError,
} from "@/lib/property-upload-policy";
import { signedUnitPhotoUploadUrl, uploadPhotoWithProgress } from "@/lib/property-upload-client";
import { PropertyMedia } from "@/components/stays/PropertyMedia";
import { VideoUploadPanel } from "./VideoUploadPanel";

const categories = [
  "general",
  "exterior",
  "interior",
  "bedroom",
  "bathroom",
  "amenity",
  "view",
] as const;
type Category = (typeof categories)[number];
type QueueItem = {
  id: string;
  file: File;
  alt: string;
  title: string;
  caption: string;
  category: Category;
  replaceAssetId?: string;
  status: "ready" | "uploading" | "failed" | "saved";
  progress: number | null;
  error?: string | undefined;
};

function unitGalleryErrorKind(error: unknown) {
  if (!(error instanceof Error)) return "unavailable";
  if (error.message === "Forbidden" || error.message.startsWith("You no longer have permission"))
    return "authorization";
  const readFailure = /^UNIT_GALLERY_(ITEMS|VERSION)_READ_FAILED:([A-Z0-9_]+)$/.exec(error.message);
  if (readFailure) return `${readFailure[1]?.toLowerCase()}-${readFailure[2]?.toLowerCase()}`;
  if (error.name === "ZodError") return "invalid-response";
  return "unavailable";
}

export function UnitGalleryEditor({ unitId, propertyId }: { unitId: string; propertyId: string }) {
  const cache = useQueryClient();
  const gallery = useQuery({
    queryKey: ["unit-gallery", unitId],
    queryFn: () => getUnitGalleryFn({ data: { unitId } }),
    retry: false,
    gcTime: 0,
  });
  const [version, setVersion] = useState(1);
  const versionRef = useRef(1);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const controller = useRef<AbortController | null>(null);
  const objectUrls = useRef(new Map<string, string>());
  const items = useMemo(
    () => [...(gallery.data?.items ?? [])].sort((a, b) => a.position - b.position),
    [gallery.data?.items],
  );
  const galleryVersion = gallery.data?.version;
  const attachable = useQuery({
    queryKey: ["unit-gallery-attachable", unitId, search],
    queryFn: () => getUnitAttachableAssetsFn({ data: { unitId, search } }),
    enabled: Boolean(gallery.data?.enabled),
    retry: false,
  });

  useEffect(() => {
    if (galleryVersion !== undefined) {
      versionRef.current = galleryVersion;
      setVersion(galleryVersion);
    }
  }, [galleryVersion]);
  useEffect(
    () => () => {
      controller.current?.abort();
      for (const url of objectUrls.current.values()) URL.revokeObjectURL(url);
      objectUrls.current.clear();
    },
    [],
  );

  function updateQueue(id: string, update: Partial<QueueItem>) {
    setQueue((current) => current.map((item) => (item.id === id ? { ...item, ...update } : item)));
  }
  function chooseFiles(files: FileList | null, replaceAssetId?: string) {
    if (!files?.length) return;
    const remaining = Math.max(
      0,
      PROPERTY_IMAGE_MAX_BATCH - queue.filter((item) => item.status !== "saved").length,
    );
    const selected = Array.from(files).slice(0, replaceAssetId ? 1 : remaining);
    const additions = selected.map((file): QueueItem => {
      const id = crypto.randomUUID();
      const error = propertyImageMetadataError(file);
      if (!error) objectUrls.current.set(id, URL.createObjectURL(file));
      return {
        id,
        file,
        alt: "",
        title: file.name.replace(/\.[^.]+$/, ""),
        caption: "",
        category: "general",
        ...(replaceAssetId ? { replaceAssetId } : {}),
        status: error ? "failed" : "ready",
        progress: null,
        ...(error ? { error } : {}),
      };
    });
    if (files.length > selected.length)
      toast.error(
        `Choose no more than ${replaceAssetId ? 1 : PROPERTY_IMAGE_MAX_BATCH} image files at a time.`,
      );
    setQueue((current) => [...current, ...additions]);
    setStatus(
      `${additions.length} image file${additions.length === 1 ? " is" : "s are"} ready for review.`,
    );
  }

  async function refresh() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["unit-gallery", unitId] }),
      cache.invalidateQueries({ queryKey: ["unit-gallery-attachable", unitId] }),
      cache.invalidateQueries({ queryKey: ["stay"] }),
    ]);
  }
  async function mutate(input: {
    action: "attach" | "update_metadata" | "reorder" | "select_cover" | "remove";
    assetId?: string;
    assetIds?: string[];
    orderedAssetIds?: string[];
    position?: number;
    title?: string;
    alt?: string;
    caption?: string;
    category?: Category;
  }) {
    if (saving || controller.current) return false;
    setSaving(true);
    try {
      const result = await mutateUnitGallery({
        data: { unitId, expectedVersion: versionRef.current, ...input },
      });
      versionRef.current = result.media_gallery_version;
      setVersion(result.media_gallery_version);
      setStatus("Unit gallery changes saved.");
      void refresh().catch(() => {
        const message =
          "Unit gallery changes were saved, but the preview could not be refreshed. Reload to verify.";
        setStatus(message);
        toast.error(message);
      });
      return true;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "The unit gallery could not be updated.";
      setStatus(message);
      toast.error(message);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function upload(item: QueueItem) {
    if (controller.current || !item.alt.trim()) return false;
    const abort = new AbortController();
    controller.current = abort;
    setActiveId(item.id);
    updateQueue(item.id, { status: "uploading", progress: 0, error: undefined });
    try {
      const target = await requestUnitPhotoUpload({
        data: {
          unitId,
          propertyId,
          name: item.file.name,
          size: item.file.size,
          type: item.file.type,
        },
      });
      const url = signedUnitPhotoUploadUrl(
        import.meta.env["VITE_SUPABASE_URL"],
        propertyId,
        unitId,
        target,
      );
      await uploadPhotoWithProgress(
        url,
        import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
        item.file,
        (progress) => updateQueue(item.id, { progress }),
        abort.signal,
      );
      const result = await confirmUnitPhoto({
        data: {
          ticket: target.ticket,
          alt: item.alt.trim(),
          title: item.title.trim(),
          caption: item.caption.trim(),
          category: item.category,
          expectedVersion: versionRef.current,
          ...(item.replaceAssetId ? { replaceAssetId: item.replaceAssetId } : {}),
        },
      });
      versionRef.current = result.version;
      setVersion(result.version);
      updateQueue(item.id, { status: "saved", progress: 100, error: undefined });
      return true;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Upload failed. Check access and retry.";
      updateQueue(item.id, { status: "failed", progress: null, error: message });
      setStatus(message);
      return false;
    } finally {
      controller.current = null;
      setActiveId(null);
    }
  }
  async function uploadQueue() {
    let saved = 0;
    for (const item of queue) {
      if (item.status !== "ready" && item.status !== "failed") continue;
      if (!item.alt.trim()) {
        setStatus("Add alternative text to each image before uploading.");
        continue;
      }
      if (!(await upload(item))) break;
      saved += 1;
    }
    if (saved > 0) {
      const message = `Saved ${saved} unit image${saved === 1 ? "" : "s"}.`;
      setStatus(message);
      toast.success(message);
      void refresh().catch(() => {
        const refreshMessage = `${message} The gallery preview could not be refreshed; reload to verify.`;
        setStatus(refreshMessage);
        toast.error(refreshMessage);
      });
    }
  }
  async function move(assetId: string, direction: -1 | 1) {
    const index = items.findIndex((item) => item.assetId === assetId);
    const next = index + direction;
    if (index < 0 || next < 0 || next >= items.length) return;
    const ordered = [...items];
    [ordered[index], ordered[next]] = [ordered[next]!, ordered[index]!];
    await mutate({ action: "reorder", orderedAssetIds: ordered.map((item) => item.assetId) });
  }
  async function saveMetadata(event: FormEvent<HTMLFormElement>, assetId: string) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    await mutate({
      action: "update_metadata",
      assetId,
      title: String(values.get("title") ?? ""),
      alt: String(values.get("alt") ?? ""),
      caption: String(values.get("caption") ?? ""),
      category: String(values.get("category") ?? "general") as Category,
    });
  }
  function fileInput(event: ChangeEvent<HTMLInputElement>, assetId?: string) {
    chooseFiles(event.currentTarget.files, assetId);
    event.currentTarget.value = "";
  }

  if (gallery.isPending)
    return (
      <p className="pt-3 text-sm" role="status">
        Loading unit gallery…
      </p>
    );
  if (gallery.isError)
    return (
      <section
        className="mt-4 grid gap-3 border-t pt-4"
        aria-label="Unit image gallery"
        data-unit-gallery-error-kind={unitGalleryErrorKind(gallery.error)}
      >
        <p className="text-sm text-destructive" role="alert">
          Unit media is unavailable because its managed contract or authorized storage is not ready.
        </p>
        <Button
          type="button"
          variant="outline"
          disabled={gallery.isFetching}
          onClick={() => void gallery.refetch()}
        >
          {gallery.isFetching ? "Retrying gallery…" : "Retry loading unit images"}
        </Button>
      </section>
    );
  const enabled = gallery.data.enabled;
  return (
    <section className="mt-4 grid gap-4 border-t pt-4" aria-label="Unit image gallery">
      <header className="grid gap-1">
        <h4 className="font-semibold">Unit images</h4>
        <p className="text-xs text-muted-foreground">
          Images attached here describe this unit. Same-property assets can be reused without
          copying bytes. Video uploads and URL imports are managed separately through the shared
          Media Library and remain behind their existing storage and processing gates.
        </p>
      </header>
      <VideoUploadPanel propertyId={propertyId} unitId={unitId} />
      {!enabled && (
        <p className="rounded-lg bg-muted p-3 text-sm">
          Private unit media operations are gated until the approved storage and server contract are
          ready.
        </p>
      )}
      {enabled && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium">
            <ImagePlus className="h-4 w-4" aria-hidden="true" /> Choose images
            <input
              className="sr-only"
              type="file"
              accept={PROPERTY_IMAGE_ACCEPT}
              multiple
              aria-label="Choose unit images"
              onChange={(event) => fileInput(event)}
            />
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium">
            Use camera
            <input
              className="sr-only"
              type="file"
              accept={PROPERTY_IMAGE_ACCEPT}
              capture="environment"
              aria-label="Capture unit image with camera"
              onChange={(event) => fileInput(event)}
            />
          </label>
          {controller.current && (
            <Button type="button" variant="outline" onClick={() => controller.current?.abort()}>
              <X className="mr-1 h-4 w-4" />
              Cancel upload
            </Button>
          )}
        </div>
      )}
      {queue.length > 0 && (
        <div className="grid gap-3 rounded-lg border p-3">
          <h5 className="font-semibold">Upload queue</h5>
          {queue.map((item) => (
            <div
              key={item.id}
              className="grid gap-2 rounded-md bg-muted/40 p-3 sm:grid-cols-[5rem_minmax(0,1fr)_auto]"
            >
              {objectUrls.current.get(item.id) && (
                <img
                  src={objectUrls.current.get(item.id)}
                  alt=""
                  className="h-20 w-20 rounded object-cover"
                />
              )}
              <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                <p className="truncate text-sm font-medium sm:col-span-2">
                  {item.file.name}
                  {item.replaceAssetId ? " · replacement" : ""}
                </p>
                <Input
                  aria-label={`Title for ${item.file.name}`}
                  value={item.title}
                  maxLength={180}
                  onChange={(event) => updateQueue(item.id, { title: event.target.value })}
                />
                <Input
                  aria-label={`Alternative text for ${item.file.name}`}
                  placeholder="Alternative text (required)"
                  value={item.alt}
                  maxLength={120}
                  onChange={(event) => updateQueue(item.id, { alt: event.target.value })}
                />
                <select
                  aria-label={`Category for ${item.file.name}`}
                  className="h-10 rounded-md border bg-background px-2"
                  value={item.category}
                  onChange={(event) =>
                    updateQueue(item.id, { category: event.target.value as Category })
                  }
                >
                  {categories.map((category) => (
                    <option key={category}>{category}</option>
                  ))}
                </select>
                <Input
                  aria-label={`Caption for ${item.file.name}`}
                  value={item.caption}
                  maxLength={2000}
                  placeholder="Caption (optional)"
                  onChange={(event) => updateQueue(item.id, { caption: event.target.value })}
                />
                {item.progress !== null && (
                  <progress
                    className="h-2 w-full sm:col-span-2"
                    max={100}
                    value={item.progress}
                    aria-label={`Upload progress for ${item.file.name}`}
                  />
                )}
                {item.error && (
                  <p className="text-xs text-destructive sm:col-span-2" role="alert">
                    {item.error}
                  </p>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                aria-label={`Remove ${item.file.name} from upload queue`}
                onClick={() => {
                  const objectUrl = objectUrls.current.get(item.id);
                  if (objectUrl) URL.revokeObjectURL(objectUrl);
                  objectUrls.current.delete(item.id);
                  setQueue((current) => current.filter((entry) => entry.id !== item.id));
                }}
              >
                Remove
              </Button>
            </div>
          ))}
          <Button
            type="button"
            disabled={!enabled || saving || Boolean(controller.current)}
            onClick={() => void uploadQueue()}
          >
            {activeId ? "Uploading image…" : "Upload reviewed images"}
          </Button>
        </div>
      )}
      {enabled && (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-semibold">
            Attach an existing asset from this property
          </summary>
          <Input
            className="mt-3"
            aria-label="Search compatible property media"
            placeholder="Search filenames and titles"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {attachable.isPending ? (
            <p role="status" className="pt-2 text-sm">
              Loading compatible assets…
            </p>
          ) : attachable.isError ? (
            <p role="alert" className="pt-2 text-sm text-destructive">
              Compatible assets could not be loaded.
            </p>
          ) : !attachable.data?.items.length ? (
            <p className="pt-2 text-sm text-muted-foreground">
              No unattached compatible assets are available for this property.
            </p>
          ) : (
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {attachable.data.items.map((asset) => (
                <li
                  key={asset.assetId}
                  className="flex min-w-0 items-center gap-2 rounded border p-2"
                >
                  {asset.url ? (
                    <img src={asset.url} alt="" className="h-12 w-12 rounded object-cover" />
                  ) : (
                    <span className="grid h-12 w-12 place-items-center rounded bg-muted">
                      Image
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate text-sm">{asset.title}</span>
                  <Button
                    type="button"
                    size="sm"
                    disabled={saving}
                    onClick={() =>
                      void mutate({
                        action: "attach",
                        assetId: asset.assetId,
                        position: items.length,
                        title: asset.title,
                        category: categories.includes(asset.category as Category)
                          ? (asset.category as Category)
                          : "general",
                        alt: asset.alt || asset.title,
                        caption: asset.caption,
                      })
                    }
                  >
                    Attach
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
      {items.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((item, index) => (
            <li key={item.assetId} className="min-w-0 overflow-hidden rounded-xl border">
              <div className="relative aspect-[4/3] bg-muted">
                {item.url ? (
                  <PropertyMedia
                    src={item.url}
                    alt={item.alt}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="grid h-full place-items-center text-sm">
                    Private preview unavailable
                  </div>
                )}
                <div className="absolute right-2 top-2 flex gap-1">
                  <Button
                    type="button"
                    size="icon"
                    variant="secondary"
                    aria-label={`Preview ${item.title}`}
                    onClick={() => item.url && setPreviewUrl(item.url)}
                  >
                    <Maximize2 className="h-4 w-4" />
                  </Button>
                  <label className="inline-flex h-9 cursor-pointer items-center rounded-md bg-secondary px-2 text-xs font-medium">
                    Replace
                    <input
                      className="sr-only"
                      type="file"
                      accept={PROPERTY_IMAGE_ACCEPT}
                      aria-label={`Replace ${item.title}`}
                      onChange={(event) => fileInput(event, item.assetId)}
                    />
                  </label>
                </div>
              </div>
              <form
                className="grid gap-2 p-3"
                onSubmit={(event) => void saveMetadata(event, item.assetId)}
              >
                <Input
                  name="title"
                  aria-label={`Unit image title ${index + 1}`}
                  defaultValue={item.title}
                  maxLength={180}
                />
                <Input
                  name="alt"
                  aria-label={`Unit image alternative text ${index + 1}`}
                  defaultValue={item.alt}
                  maxLength={120}
                  required
                />
                <select
                  name="category"
                  aria-label={`Unit image category ${index + 1}`}
                  className="h-10 rounded-md border bg-background px-2"
                  defaultValue={
                    categories.includes(item.category as Category) ? item.category : "general"
                  }
                >
                  {categories.map((category) => (
                    <option key={category}>{category}</option>
                  ))}
                </select>
                <Textarea
                  name="caption"
                  aria-label={`Unit image caption ${index + 1}`}
                  defaultValue={item.caption}
                  maxLength={2000}
                />
                <div className="flex flex-wrap items-center gap-1">
                  <Button type="submit" size="sm" variant="outline" disabled={saving}>
                    Save details
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={item.isCover ? "default" : "outline"}
                    disabled={saving || item.isCover}
                    onClick={() => void mutate({ action: "select_cover", assetId: item.assetId })}
                  >
                    {item.isCover ? "Unit cover" : "Set cover"}
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={`Move ${item.title} earlier`}
                    disabled={saving || index === 0}
                    onClick={() => void move(item.assetId, -1)}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={`Move ${item.title} later`}
                    disabled={saving || index === items.length - 1}
                    onClick={() => void move(item.assetId, 1)}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove ${item.title} from this unit`}
                    disabled={saving || item.isCover}
                    onClick={() => {
                      if (
                        window.confirm(
                          "Remove this image reference from the unit? The shared asset will not be deleted.",
                        )
                      )
                        void mutate({ action: "remove", assetIds: [item.assetId] });
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </form>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          No images are attached to this unit yet. Property gallery images are not shown as unit
          photos.
        </p>
      )}
      <p className="text-xs text-muted-foreground" role="status">
        {status}
      </p>
      <Dialog open={previewUrl !== null} onOpenChange={(open) => !open && setPreviewUrl(null)}>
        <DialogContent className="max-w-5xl">
          <DialogTitle>Unit image preview</DialogTitle>
          <DialogDescription>Fullscreen preview of this unit image.</DialogDescription>
          {previewUrl && (
            <img
              src={previewUrl}
              alt="Full-size unit image preview"
              className="max-h-[78vh] w-full object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
      {queue.some((item) => item.status === "failed") && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            setQueue((current) =>
              current.map((item) =>
                item.status === "failed" ? { ...item, status: "ready", error: undefined } : item,
              ),
            )
          }
        >
          <RotateCcw className="mr-1 h-4 w-4" />
          Retry failed files
        </Button>
      )}
    </section>
  );
}
