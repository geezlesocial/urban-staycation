import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, ImagePlus, Maximize2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PropertyMedia } from "@/components/stays/PropertyMedia";
import { isImageMedia } from "@/lib/property-media";
import { VideoUploadPanel } from "./VideoUploadPanel";
import {
  PROPERTY_IMAGE_ACCEPT,
  PROPERTY_IMAGE_MAX_BATCH,
  propertyImageMetadataError,
} from "@/lib/property-upload-policy";
import { signedPhotoUploadUrl, uploadPhotoWithProgress } from "@/lib/property-upload-client";
import {
  cleanupPropertyGalleryMedia,
  confirmPhoto,
  mutatePropertyGallery,
  requestPhotoUpload,
} from "@/lib/admin.functions";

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
type GalleryPhoto = {
  id: string;
  url: string;
  alt: string;
  title: string;
  caption: string;
  category: string;
  media_kind: string;
  media_asset_id: string | null;
  sort_order: number;
};
type GalleryProperty = {
  id: string;
  slug: string;
  updated_at: string;
  cover_image: string | null;
  property_images: GalleryPhoto[];
};
type QueueItem = {
  id: string;
  file: File;
  alt: string;
  title: string;
  caption: string;
  category: Category;
  replaceImageId?: string;
  position?: number;
  status: "ready" | "uploading" | "failed" | "saved";
  progress: number | null;
  error?: string | undefined;
};

function categoryValue(value: string): Category {
  return categories.includes(value as Category) ? (value as Category) : "general";
}

export function PropertyGalleryEditor({
  property,
  uploads,
  previews,
}: {
  property: GalleryProperty;
  uploads: boolean;
  previews: Record<string, string>;
}) {
  const cache = useQueryClient();
  const versionRef = useRef(property.updated_at);
  const [version, setVersion] = useState(property.updated_at);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const activeUpload = useRef(false);
  const activeController = useRef<AbortController | null>(null);
  const previewUrls = useRef(new Map<string, string>());

  useEffect(() => {
    if (versionRef.current !== property.updated_at) {
      versionRef.current = property.updated_at;
      setVersion(property.updated_at);
    }
  }, [property.updated_at]);

  useEffect(
    () => () => {
      activeController.current?.abort();
      for (const url of previewUrls.current.values()) URL.revokeObjectURL(url);
      previewUrls.current.clear();
    },
    [],
  );

  const sortedPhotos = useMemo(
    () => [...property.property_images].sort((left, right) => left.sort_order - right.sort_order),
    [property.property_images],
  );
  const previewPhoto = previewId
    ? (sortedPhotos.find((photo) => photo.id === previewId) ?? null)
    : null;

  async function refreshGallery() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["desk"] }),
      cache.invalidateQueries({ queryKey: ["stay", property.slug] }),
    ]);
  }

  async function mutate(input: {
    action: "add_external" | "update_metadata" | "reorder" | "select_cover" | "remove";
    imageId?: string;
    imageIds?: string[];
    orderedIds?: string[];
    url?: string;
    alt?: string;
    title?: string;
    caption?: string;
    category?: Category;
  }) {
    if (saving || activeUpload.current) return false;
    setSaving(true);
    setStatus("Saving gallery changes.");
    try {
      const result = await mutatePropertyGallery({
        data: {
          propertyId: property.id,
          expectedUpdatedAt: versionRef.current,
          ...input,
        },
      });
      versionRef.current = result.updated_at;
      setVersion(result.updated_at);
      setSelected(new Set());
      await refreshGallery();
      setStatus("Gallery changes saved.");
      if (result.purgePending) {
        toast.message(
          "The image was removed. Storage cleanup will retry during the next gallery cleanup.",
        );
      } else {
        toast.success("Property gallery updated.");
      }
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "The gallery could not be updated.";
      setStatus(message);
      toast.error(message);
      return false;
    } finally {
      setSaving(false);
    }
  }

  function chooseFiles(files: FileList | null, replacePhoto?: GalleryPhoto) {
    if (!files?.length) return;
    const slots = Math.max(
      0,
      PROPERTY_IMAGE_MAX_BATCH - queue.filter((item) => item.status !== "saved").length,
    );
    const remaining = replacePhoto ? Math.min(1, slots) : slots;
    if (remaining === 0) {
      toast.error(
        `Upload or remove the current queue before adding more than ${PROPERTY_IMAGE_MAX_BATCH} images.`,
      );
      return;
    }
    const candidates = Array.from(files).slice(0, remaining);
    const additions = candidates.map((file) => {
      const id = crypto.randomUUID();
      const validationError = propertyImageMetadataError(file);
      if (!validationError) previewUrls.current.set(id, URL.createObjectURL(file));
      return {
        id,
        file,
        alt: replacePhoto?.alt ?? "",
        title: replacePhoto?.title ?? file.name.replace(/\.[^.]+$/, ""),
        caption: replacePhoto?.caption ?? "",
        category: replacePhoto ? categoryValue(replacePhoto.category) : ("general" as const),
        ...(replacePhoto
          ? { replaceImageId: replacePhoto.id, position: replacePhoto.sort_order }
          : {}),
        status: validationError ? ("failed" as const) : ("ready" as const),
        progress: null,
        ...(validationError ? { error: validationError } : {}),
      } satisfies QueueItem;
    });
    if (files.length > candidates.length)
      toast.error(
        `Choose no more than ${replacePhoto ? 1 : PROPERTY_IMAGE_MAX_BATCH} image${replacePhoto ? "" : "s"} in this selection.`,
      );
    setQueue((current) => [...current, ...additions]);
    setStatus(
      `${additions.length} image ${additions.length === 1 ? "file is" : "files are"} ready for review.`,
    );
  }

  function updateItem(id: string, update: Partial<QueueItem>) {
    setQueue((current) => current.map((item) => (item.id === id ? { ...item, ...update } : item)));
  }

  function removeQueuedItem(id: string) {
    const url = previewUrls.current.get(id);
    if (url) URL.revokeObjectURL(url);
    previewUrls.current.delete(id);
    setQueue((current) => current.filter((item) => item.id !== id));
  }

  function cancelActiveUpload() {
    activeController.current?.abort();
  }

  async function uploadItem(item: QueueItem, position: number) {
    if (activeUpload.current) return false;
    activeUpload.current = true;
    const controller = new AbortController();
    activeController.current = controller;
    setActiveId(item.id);
    updateItem(item.id, { status: "uploading", progress: null, error: undefined });
    try {
      const target = await requestPhotoUpload({
        data: {
          propertyId: property.id,
          name: item.file.name,
          size: item.file.size,
          type: item.file.type,
        },
      });
      const url = signedPhotoUploadUrl(import.meta.env["VITE_SUPABASE_URL"], property.id, target);
      await uploadPhotoWithProgress(
        url,
        import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
        item.file,
        (progress) => updateItem(item.id, { progress }),
        controller.signal,
      );
      const result = await confirmPhoto({
        data: {
          ticket: target.ticket,
          alt: item.alt.trim(),
          title: item.title.trim(),
          caption: item.caption.trim(),
          category: item.category,
          position,
          expectedUpdatedAt: versionRef.current,
          ...(item.replaceImageId ? { replaceImageId: item.replaceImageId } : {}),
        },
      });
      versionRef.current = result.updatedAt;
      setVersion(result.updatedAt);
      updateItem(item.id, { status: "saved", progress: 100, error: undefined });
      if (result.purgePending)
        toast.message(
          "Replacement saved. The old unreferenced image is queued for storage cleanup.",
        );
      return true;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Upload failed. Check storage availability and your access, then retry.";
      updateItem(item.id, { status: "failed", progress: null, error: message });
      setStatus(message);
      return false;
    } finally {
      activeController.current = null;
      activeUpload.current = false;
      setActiveId(null);
    }
  }

  async function uploadReadyItems() {
    let position = property.property_images.length;
    let saved = 0;
    for (const item of queue) {
      if (item.status !== "ready" || !item.alt.trim() || propertyImageMetadataError(item.file))
        continue;
      const targetPosition = item.position ?? position;
      if (!(await uploadItem(item, targetPosition))) break;
      if (!item.replaceImageId) position += 1;
      saved += 1;
    }
    if (saved) {
      await refreshGallery();
      setStatus(
        `${saved} ${saved === 1 ? "image was" : "images were"} saved to the property gallery.`,
      );
      toast.success(`${saved} ${saved === 1 ? "image" : "images"} saved to the gallery.`);
    }
  }

  async function movePhoto(photoId: string, direction: -1 | 1) {
    const index = sortedPhotos.findIndex((photo) => photo.id === photoId);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= sortedPhotos.length) return;
    const ordered = [...sortedPhotos];
    const current = ordered[index];
    const adjacent = ordered[nextIndex];
    if (!current || !adjacent) return;
    ordered[index] = adjacent;
    ordered[nextIndex] = current;
    await mutate({ action: "reorder", orderedIds: ordered.map((photo) => photo.id) });
  }

  async function handleDrop(targetId: string, dragged: string | null) {
    if (!dragged || dragged === targetId) return;
    const ordered = [...sortedPhotos];
    const from = ordered.findIndex((photo) => photo.id === dragged);
    const to = ordered.findIndex((photo) => photo.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = ordered.splice(from, 1);
    if (!moved) return;
    ordered.splice(to, 0, moved);
    await mutate({ action: "reorder", orderedIds: ordered.map((photo) => photo.id) });
  }

  async function saveMetadata(event: FormEvent<HTMLFormElement>, photo: GalleryPhoto) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    await mutate({
      action: "update_metadata",
      imageId: photo.id,
      alt: String(values.get("alt") ?? "").trim(),
      title: String(values.get("title") ?? "").trim(),
      caption: String(values.get("caption") ?? "").trim(),
      category: categoryValue(String(values.get("category") ?? "general")),
    });
  }

  async function addExternal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const saved = await mutate({
      action: "add_external",
      url: String(values.get("url") ?? "").trim(),
      alt: String(values.get("alt") ?? "").trim(),
      title: String(values.get("title") ?? "").trim(),
      caption: String(values.get("caption") ?? "").trim(),
      category: categoryValue(String(values.get("category") ?? "general")),
    });
    if (saved) form.reset();
  }

  async function removeImages(ids: string[]) {
    const cover = property.property_images.find((photo) => photo.url === property.cover_image);
    if (cover && ids.includes(cover.id)) {
      toast.error("Choose a different cover image before removing the current cover.");
      return;
    }
    const legacy = property.property_images.some(
      (photo) =>
        ids.includes(photo.id) &&
        !photo.media_asset_id &&
        photo.url.startsWith("/api/public/photos/"),
    );
    if (legacy) {
      toast.error(
        "This older private image must be registered in the secure media catalog before it can be replaced or removed.",
      );
      return;
    }
    if (
      !window.confirm(
        `Remove ${ids.length === 1 ? "this image" : `${ids.length} selected images`} from the property gallery?`,
      )
    )
      return;
    await mutate({ action: "remove", imageIds: ids });
  }

  async function cleanup() {
    if (saving || activeUpload.current) return;
    setSaving(true);
    try {
      const result = await cleanupPropertyGalleryMedia({ data: { propertyId: property.id } });
      setStatus(
        `Storage cleanup complete: ${result.purged} removed asset(s), ${result.expiredUploads} expired upload(s).`,
      );
      toast.success("Property media cleanup checked.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Property media cleanup is unavailable.";
      setStatus(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  const totalBytes = queue.reduce((total, item) => total + item.file.size, 0);
  const transferredBytes = queue.reduce(
    (total, item) =>
      total +
      (item.status === "saved"
        ? item.file.size
        : item.status === "uploading" && item.progress !== null
          ? (item.file.size * item.progress) / 100
          : 0),
    0,
  );
  const batchProgress = totalBytes ? Math.round((transferredBytes / totalBytes) * 100) : 0;

  return [
    <details key="property-gallery" className="min-w-0">
      <summary className="cursor-pointer py-3 font-semibold">
        Gallery · {property.property_images.length}{" "}
        {property.property_images.length === 1 ? "item" : "items"}
      </summary>
      {property.property_images.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          No gallery media yet. Create the draft first, then add accessible images here.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b py-3">
            <p className="text-sm text-muted-foreground">
              Drag images to reorder, or use the move buttons for keyboard and touch.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={!uploads || saving || activeId !== null}
                onClick={() =>
                  setSelected(
                    selected.size === sortedPhotos.length
                      ? new Set()
                      : new Set(sortedPhotos.map((photo) => photo.id)),
                  )
                }
              >
                {selected.size === sortedPhotos.length ? "Clear selection" : "Select all"}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={!uploads || saving || activeId !== null || selected.size === 0}
                onClick={() => void removeImages([...selected])}
              >
                <Trash2 className="mr-2 h-4 w-4" /> Remove selected ({selected.size})
              </Button>
            </div>
          </div>
          <div className="grid gap-3 py-3 sm:grid-cols-2 xl:grid-cols-3">
            {sortedPhotos.map((photo, index) => {
              const cover = photo.url === property.cover_image;
              const image = photo.media_kind === "image" && isImageMedia(photo.url);
              const legacyInternal =
                !photo.media_asset_id && photo.url.startsWith("/api/public/photos/");
              const source = previews[photo.url] ?? photo.url;
              return (
                <article
                  key={photo.id}
                  draggable={uploads && !saving && activeId === null}
                  onDragStart={(event) => {
                    setDraggedId(photo.id);
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", photo.id);
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (event.dataTransfer.files.length) {
                      chooseFiles(event.dataTransfer.files);
                      return;
                    }
                    const from = event.dataTransfer.getData("text/plain") || draggedId;
                    setDraggedId(null);
                    void handleDrop(photo.id, from);
                  }}
                  onDragEnd={() => setDraggedId(null)}
                  className={`min-w-0 rounded-xl border p-3 ${cover ? "border-primary ring-1 ring-primary/30" : ""}`}
                >
                  <div className="relative overflow-hidden rounded-lg bg-muted">
                    {image || photo.media_kind === "video" || photo.media_kind === "embed" ? (
                      <PropertyMedia
                        src={source}
                        alt={photo.alt}
                        loading="lazy"
                        className="aspect-[4/3] w-full object-cover"
                      />
                    ) : (
                      <div className="grid aspect-[4/3] place-items-center text-sm text-muted-foreground">
                        Media unavailable
                      </div>
                    )}
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      aria-label={`Preview ${photo.title || photo.alt}`}
                      className="absolute bottom-2 right-2"
                      onClick={() => setPreviewId(photo.id)}
                    >
                      <Maximize2 className="h-4 w-4" />
                    </Button>
                    {cover && (
                      <span className="absolute left-2 top-2 rounded-full bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground">
                        Cover
                      </span>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        aria-label={`Select ${photo.title || photo.alt}`}
                        checked={selected.has(photo.id)}
                        disabled={!uploads || saving || activeId !== null}
                        onChange={(event) =>
                          setSelected((current) => {
                            const next = new Set(current);
                            if (event.target.checked) next.add(photo.id);
                            else next.delete(photo.id);
                            return next;
                          })
                        }
                      />
                      Select
                    </label>
                    <span className="text-xs text-muted-foreground">Position {index + 1}</span>
                  </div>
                  <form
                    className="mt-3 grid gap-3"
                    onSubmit={(event) => void saveMetadata(event, photo)}
                  >
                    <label className="grid gap-1 text-sm font-medium">
                      Title
                      <Input
                        name="title"
                        maxLength={180}
                        defaultValue={photo.title}
                        disabled={!uploads || saving}
                      />
                    </label>
                    <label className="grid gap-1 text-sm font-medium">
                      Alternative text
                      <Input
                        name="alt"
                        maxLength={120}
                        required
                        defaultValue={photo.alt}
                        disabled={!uploads || saving}
                      />
                    </label>
                    <label className="grid gap-1 text-sm font-medium">
                      Caption
                      <Textarea
                        name="caption"
                        maxLength={2000}
                        rows={2}
                        defaultValue={photo.caption}
                        disabled={!uploads || saving}
                      />
                    </label>
                    <label className="grid gap-1 text-sm font-medium">
                      Category
                      <select
                        name="category"
                        defaultValue={categoryValue(photo.category)}
                        disabled={!uploads || saving}
                        className="h-10 rounded-lg border bg-background px-3"
                      >
                        {categories.map((category) => (
                          <option key={category} value={category}>
                            {category[0]?.toUpperCase()}
                            {category.slice(1)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {uploads && (
                      <Button
                        type="submit"
                        variant="outline"
                        disabled={saving || activeId !== null}
                      >
                        Save details
                      </Button>
                    )}
                  </form>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!uploads || saving || activeId !== null || index === 0}
                      onClick={() => void movePhoto(photo.id, -1)}
                    >
                      <ArrowUp className="mr-1 h-4 w-4" /> Move up
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={
                        !uploads || saving || activeId !== null || index === sortedPhotos.length - 1
                      }
                      onClick={() => void movePhoto(photo.id, 1)}
                    >
                      <ArrowDown className="mr-1 h-4 w-4" /> Move down
                    </Button>
                    {image && (
                      <Button
                        type="button"
                        variant="outline"
                        className="col-span-2"
                        disabled={!uploads || saving || activeId !== null || cover}
                        onClick={() => void mutate({ action: "select_cover", imageId: photo.id })}
                      >
                        {cover ? "Current cover" : "Set as cover"}
                      </Button>
                    )}
                    <label className="col-span-2 grid cursor-pointer gap-1 text-sm font-medium">
                      Replace image file
                      <Input
                        aria-label={`Replace ${photo.title || photo.alt}`}
                        type="file"
                        accept={PROPERTY_IMAGE_ACCEPT}
                        capture="environment"
                        disabled={
                          !uploads || saving || activeId !== null || !image || legacyInternal
                        }
                        onChange={(event) => {
                          chooseFiles(event.currentTarget.files, photo);
                          event.currentTarget.value = "";
                        }}
                      />
                    </label>
                    <Button
                      type="button"
                      variant="destructive"
                      className="col-span-2"
                      disabled={!uploads || saving || activeId !== null || legacyInternal}
                      onClick={() => void removeImages([photo.id])}
                    >
                      Remove image
                    </Button>
                    {legacyInternal && (
                      <p className="col-span-2 text-xs text-muted-foreground">
                        Legacy private media remains visible but must be registered before safe
                        replacement or removal.
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {uploads ? (
        <div className="mt-4 grid gap-5">
          <section
            aria-label="Upload property images"
            className="grid gap-3 rounded-xl border p-4"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              if (!event.dataTransfer.files.length) return;
              event.preventDefault();
              chooseFiles(event.dataTransfer.files);
            }}
          >
            <div>
              <h3 className="font-semibold">Add images from a device</h3>
              <p className="text-sm text-muted-foreground">
                Choose or drop up to {PROPERTY_IMAGE_MAX_BATCH} JPEG, PNG or WebP images (5 MB
                each). Camera capture is available on supported devices.
              </p>
            </div>
            <label className="grid cursor-pointer gap-2 rounded-lg border border-dashed p-4 text-sm">
              <span className="inline-flex items-center gap-2">
                <ImagePlus className="h-4 w-4" /> Browse or drop image files
              </span>
              <Input
                aria-label="Choose property images from device"
                type="file"
                multiple
                accept={PROPERTY_IMAGE_ACCEPT}
                disabled={activeId !== null || saving}
                onChange={(event) => {
                  chooseFiles(event.currentTarget.files);
                  event.currentTarget.value = "";
                }}
              />
            </label>
            <label className="grid cursor-pointer gap-2 rounded-lg border border-dashed p-4 text-sm">
              <span>Take a property photo with this device</span>
              <Input
                aria-label="Capture property image with device camera"
                type="file"
                accept={PROPERTY_IMAGE_ACCEPT}
                capture="environment"
                disabled={activeId !== null || saving}
                onChange={(event) => {
                  chooseFiles(event.currentTarget.files);
                  event.currentTarget.value = "";
                }}
              />
            </label>
            {queue.length > 0 && (
              <div className="grid gap-3" aria-label="Selected image uploads">
                {queue.map((item) => {
                  const preview = previewUrls.current.get(item.id);
                  return (
                    <article
                      key={item.id}
                      className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[7rem_1fr]"
                    >
                      {preview && (
                        <img
                          src={preview}
                          alt={`Local preview of ${item.file.name}; not uploaded yet`}
                          className="h-24 w-28 rounded object-cover"
                        />
                      )}
                      <div className="grid min-w-0 gap-2">
                        <p className="break-all text-sm font-medium">
                          {item.replaceImageId ? `Replacement: ${item.file.name}` : item.file.name}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {(item.file.size / 1024 / 1024).toFixed(2)} MB ·{" "}
                          {item.status === "uploading"
                            ? item.progress === 100
                              ? "Verifying stored image…"
                              : item.progress === null
                                ? "Preparing secure upload…"
                                : `Uploading… ${item.progress}%`
                            : item.status === "saved"
                              ? "Saved to property gallery"
                              : (item.error ?? "Ready to upload")}
                        </p>
                        {item.status === "uploading" && item.progress !== null && (
                          <progress
                            aria-label={`Upload progress for ${item.file.name}`}
                            max={100}
                            value={item.progress}
                            className="h-2 w-full"
                          />
                        )}
                        {item.status !== "saved" && (
                          <div className="grid gap-2 sm:grid-cols-2">
                            <label className="grid gap-1 text-sm">
                              Title
                              <Input
                                aria-label={`Image title for ${item.file.name}`}
                                maxLength={180}
                                value={item.title}
                                disabled={activeId !== null}
                                onChange={(event) =>
                                  updateItem(item.id, { title: event.target.value })
                                }
                              />
                            </label>
                            <label className="grid gap-1 text-sm">
                              Alternative text
                              <Input
                                aria-label={`Image description for ${item.file.name}`}
                                maxLength={120}
                                required
                                value={item.alt}
                                disabled={activeId !== null}
                                onChange={(event) =>
                                  updateItem(item.id, { alt: event.target.value })
                                }
                              />
                            </label>
                            <label className="grid gap-1 text-sm">
                              Caption
                              <Textarea
                                maxLength={2000}
                                rows={2}
                                value={item.caption}
                                disabled={activeId !== null}
                                onChange={(event) =>
                                  updateItem(item.id, { caption: event.target.value })
                                }
                              />
                            </label>
                            <label className="grid gap-1 text-sm">
                              Category
                              <select
                                value={item.category}
                                disabled={activeId !== null}
                                onChange={(event) =>
                                  updateItem(item.id, {
                                    category: categoryValue(event.target.value),
                                  })
                                }
                                className="h-10 rounded-lg border bg-background px-3"
                              >
                                {categories.map((category) => (
                                  <option key={category} value={category}>
                                    {category[0]?.toUpperCase()}
                                    {category.slice(1)}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                        )}
                        {item.status === "uploading" && item.progress !== 100 ? (
                          <Button type="button" variant="outline" onClick={cancelActiveUpload}>
                            Cancel upload
                          </Button>
                        ) : item.status === "uploading" ? (
                          <span className="text-sm text-muted-foreground">
                            Finishing verification…
                          </span>
                        ) : item.status === "failed" ? (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              disabled={activeId !== null || !item.alt.trim()}
                              onClick={async () => {
                                if (
                                  await uploadItem(
                                    item,
                                    item.position ?? property.property_images.length,
                                  )
                                )
                                  await refreshGallery();
                              }}
                            >
                              Retry upload
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              disabled={activeId !== null}
                              onClick={() => removeQueuedItem(item.id)}
                            >
                              Remove selected file
                            </Button>
                          </div>
                        ) : item.status !== "saved" ? (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={activeId !== null}
                            onClick={() => removeQueuedItem(item.id)}
                          >
                            Remove selected file
                          </Button>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
                <Button
                  type="button"
                  disabled={
                    activeId !== null ||
                    saving ||
                    !queue.some(
                      (item) =>
                        item.status === "ready" &&
                        item.alt.trim() &&
                        !propertyImageMetadataError(item.file),
                    )
                  }
                  onClick={() => void uploadReadyItems()}
                >
                  {activeId ? "Uploading…" : "Upload selected images"}
                </Button>
                {activeId !== null && (
                  <div className="grid gap-1 text-sm" aria-live="polite">
                    <span>Overall batch transfer: {batchProgress}%</span>
                    <progress
                      aria-label="Overall property image upload progress"
                      max={100}
                      value={batchProgress}
                      className="h-2 w-full"
                    />
                  </div>
                )}
              </div>
            )}
          </section>

          <form
            className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2"
            onSubmit={(event) => void addExternal(event)}
          >
            <div className="sm:col-span-2">
              <h3 className="font-semibold">Add an HTTPS media reference</h3>
              <p className="text-sm text-muted-foreground">
                The server stores the reference and never fetches this URL. Use a public HTTPS
                image/video or a supported YouTube/Vimeo link; avoid private or access-token URLs.
              </p>
            </div>
            <label className="grid gap-1 text-sm font-medium sm:col-span-2">
              Media URL
              <Input
                type="url"
                name="url"
                required
                placeholder="https://…"
                maxLength={2048}
                disabled={saving || activeId !== null}
              />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Title
              <Input name="title" maxLength={180} disabled={saving || activeId !== null} />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Accessible description
              <Input name="alt" required maxLength={120} disabled={saving || activeId !== null} />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Caption
              <Textarea
                name="caption"
                maxLength={2000}
                rows={2}
                disabled={saving || activeId !== null}
              />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              Category
              <select
                name="category"
                defaultValue="general"
                disabled={saving || activeId !== null}
                className="h-10 rounded-lg border bg-background px-3"
              >
                {categories.map((category) => (
                  <option key={category} value={category}>
                    {category[0]?.toUpperCase()}
                    {category.slice(1)}
                  </option>
                ))}
              </select>
            </label>
            <Button type="submit" disabled={saving || activeId !== null}>
              Add media reference
            </Button>
          </form>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              disabled={saving || activeId !== null}
              onClick={() => void cleanup()}
            >
              Check safe media cleanup
            </Button>
            <span className="text-xs text-muted-foreground">
              Unreferenced storage is removed only after the database queues it and rechecks
              references.
            </span>
          </div>
        </div>
      ) : (
        <p
          role="status"
          className="mt-4 rounded-lg border border-dashed p-4 text-sm text-muted-foreground"
        >
          Gallery edits are unavailable until the secure storage credential, private bucket and
          managed gallery contract are explicitly accepted on this server.
        </p>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {status} (version {version})
      </p>

      <Dialog
        open={Boolean(previewPhoto)}
        onOpenChange={(open) => {
          if (!open) setPreviewId(null);
        }}
      >
        <DialogContent className="max-h-[96dvh] w-[calc(100%-1rem)] max-w-6xl overflow-y-auto p-3 sm:p-6">
          {previewPhoto && (
            <>
              <DialogHeader className="pr-8 text-left">
                <DialogTitle>{previewPhoto.title || previewPhoto.alt}</DialogTitle>
                <DialogDescription>{previewPhoto.caption || previewPhoto.alt}</DialogDescription>
              </DialogHeader>
              <PropertyMedia
                className="max-h-[76dvh] min-h-48 w-full rounded-lg object-contain"
                src={previews[previewPhoto.url] ?? previewPhoto.url}
                alt={previewPhoto.alt}
                loading="eager"
              />
            </>
          )}
        </DialogContent>
      </Dialog>
    </details>,
    <VideoUploadPanel key="property-video-upload" propertyId={property.id} />,
  ];
}
