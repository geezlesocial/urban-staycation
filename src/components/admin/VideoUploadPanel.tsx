import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Film, LoaderCircle, RefreshCw, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { VideoPublicationControls } from "@/components/admin/VideoPublicationControls";
import {
  confirmPropertyVideoUploadFn,
  getPropertyVideoUploadStatusFn,
  getPropertyVideosFn,
  retryPropertyVideoProcessingFn,
  requestPropertyVideoUploadFn,
} from "@/lib/admin.functions";
import {
  signedPropertyVideoUploadUrl,
  signedUnitVideoUploadUrl,
  uploadVideoWithProgress,
} from "@/lib/property-upload-client";
import { isVideoUploadMimeType, videoUploadMetadataError } from "@/lib/video-media-policy";

type QueueStatus = "ready" | "uploading" | "failed" | "queued";
type VideoQueueItem = {
  id: string;
  file: File;
  title: string;
  caption: string;
  progress: number | null;
  status: QueueStatus;
  error?: string | undefined;
};

const supportedVideoTypes = "video/mp4,video/quicktime,video/webm";
const safeProcessingMessages: Record<string, string> = {
  input_size_limit: "The original is outside the approved file-size limit.",
  video_corrupt_or_unsupported: "The file could not be decoded as a supported video.",
  video_stream_layout_rejected: "The video contains unsupported streams.",
  video_codec_unsupported: "The video codec is not supported.",
  audio_codec_unsupported: "The audio codec is not supported.",
  video_resolution_limit: "The video resolution exceeds the approved limit.",
  video_duration_limit: "The video duration is outside the approved range.",
  video_frame_rate_limit: "The video frame rate exceeds the approved limit.",
  video_rotation_invalid: "The video has unsupported orientation metadata.",
  video_aspect_ratio_rejected: "The video aspect ratio is not supported.",
  video_container_unsupported: "The video container is not supported.",
  derivative_manifest_conflict: "A derivative identity conflict needs administrator review.",
  cleanup_storage_failed: "Private derivative cleanup is queued for a bounded retry.",
  storage_write_verification_failed:
    "Stored video output could not be verified. A bounded retry will be attempted.",
  object_integrity_conflict:
    "A private derivative did not match its recorded digest and needs operator review.",
  worker_processing_failed:
    "The private processing attempt failed. Review the job before retrying.",
};

export function VideoUploadPanel({ propertyId, unitId }: { propertyId: string; unitId?: string }) {
  const cache = useQueryClient();
  const scope = unitId ? `unit:${unitId}` : `property:${propertyId}`;
  const status = useQuery({
    queryKey: ["property-video-upload-status", propertyId],
    queryFn: () => getPropertyVideoUploadStatusFn({ data: { propertyId } }),
    retry: false,
  });
  const videos = useQuery({
    queryKey: ["property-videos", propertyId, unitId],
    queryFn: () => getPropertyVideosFn({ data: { propertyId, ...(unitId ? { unitId } : {}) } }),
    enabled: status.data?.enabled === true,
    refetchInterval: (query) => (query.state.data?.enabled ? 5_000 : false),
    retry: false,
  });
  const [queue, setQueue] = useState<VideoQueueItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [retryingAssetId, setRetryingAssetId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const previewUrls = useRef(new Map<string, string>());
  const enabled = status.data?.enabled === true;
  const activeItem = queue.find((item) => item.id === activeId);
  const items = useMemo(() => videos.data?.items ?? [], [videos.data?.items]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      for (const url of previewUrls.current.values()) URL.revokeObjectURL(url);
      previewUrls.current.clear();
    },
    [],
  );

  function addFiles(files: FileList | File[]) {
    const selected = Array.from(files).slice(0, Math.max(0, 5 - queue.length));
    const additions = selected.map((file): VideoQueueItem => {
      const error = videoUploadMetadataError(file);
      const id = crypto.randomUUID();
      if (!error) previewUrls.current.set(id, URL.createObjectURL(file));
      return {
        id,
        file,
        title: file.name.replace(/\.[^.]+$/, "").slice(0, 180),
        caption: "",
        progress: null,
        status: error ? "failed" : "ready",
        ...(error ? { error } : {}),
      };
    });
    if (files.length > selected.length) toast.error("Upload up to five videos at a time.");
    setQueue((current) => [...current, ...additions]);
  }

  function update(id: string, values: Partial<VideoQueueItem>) {
    setQueue((current) => current.map((item) => (item.id === id ? { ...item, ...values } : item)));
  }

  async function upload(item: VideoQueueItem) {
    if (!enabled || abortRef.current) return false;
    const metadataError = videoUploadMetadataError(item.file);
    const contentType = item.file.type.toLowerCase();
    if (metadataError || !isVideoUploadMimeType(contentType)) {
      const message = metadataError ?? "Choose an MP4, QuickTime MOV or WebM video.";
      update(item.id, { status: "failed", progress: null, error: message });
      toast.error(message);
      return false;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setActiveId(item.id);
    update(item.id, { status: "uploading", progress: 0, error: undefined });
    try {
      const target = await requestPropertyVideoUploadFn({
        data: {
          propertyId,
          ...(unitId ? { unitId } : {}),
          name: item.file.name,
          size: item.file.size,
          type: contentType,
        },
      });
      const uploadUrl = unitId
        ? signedUnitVideoUploadUrl(import.meta.env["VITE_SUPABASE_URL"], propertyId, unitId, target)
        : signedPropertyVideoUploadUrl(import.meta.env["VITE_SUPABASE_URL"], propertyId, target);
      await uploadVideoWithProgress(
        uploadUrl,
        import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
        item.file,
        (progress) => update(item.id, { progress }),
        controller.signal,
      );
      await confirmPropertyVideoUploadFn({
        data: {
          propertyId,
          ...(unitId ? { unitId } : {}),
          ticket: target.ticket,
          title: item.title.trim(),
          caption: item.caption.trim(),
        },
      });
      update(item.id, { status: "queued", progress: 100, error: undefined });
      await cache.invalidateQueries({ queryKey: ["property-videos", propertyId] });
      toast.success("Video stored privately and queued for inspection.");
      return true;
    } catch {
      // Server and storage error text may contain infrastructure details. Keep
      // the browser message generic; persisted worker failures use an explicit
      // allowlist above.
      const message = "Video upload could not be completed. Check your connection and try again.";
      update(item.id, { status: "failed", progress: null, error: message });
      toast.error(message);
      return false;
    } finally {
      abortRef.current = null;
      setActiveId(null);
    }
  }

  async function uploadQueue() {
    for (const item of queue) {
      if ((item.status === "ready" || item.status === "failed") && item.title.trim()) {
        if (!(await upload(item))) break;
      }
    }
  }

  async function retryProcessing(assetId: string) {
    if (retryingAssetId) return;
    setRetryingAssetId(assetId);
    try {
      await retryPropertyVideoProcessingFn({ data: { assetId } });
      toast.success("Video processing was queued for an authorized retry.");
      await videos.refetch();
    } catch {
      toast.error("Video retry was not accepted. Refresh the gallery and check your access.");
    } finally {
      setRetryingAssetId(null);
    }
  }

  function removeQueued(id: string) {
    const url = previewUrls.current.get(id);
    if (url) URL.revokeObjectURL(url);
    previewUrls.current.delete(id);
    setQueue((current) => current.filter((item) => item.id !== id));
  }

  return (
    <section className="grid gap-3 rounded-lg border p-3 sm:p-4" aria-label="Private video intake">
      <header className="flex items-start gap-3">
        <Film className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0">
          <h4 className="font-semibold">Videos</h4>
          <p className="text-sm text-muted-foreground">
            Originals remain private. Upload completion does not publish or enable playback.
          </p>
        </div>
      </header>

      {status.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          Checking the approved video intake contract…
        </p>
      ) : status.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Video intake status is unavailable. No upload was started.
        </p>
      ) : !enabled ? (
        <p className="rounded-md bg-muted p-3 text-sm">{status.data.message}</p>
      ) : (
        <>
          <div
            className={`grid gap-2 rounded-md border border-dashed p-3 text-center ${dragOver ? "border-primary bg-primary/5" : ""}`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragOver(false);
              addFiles(event.dataTransfer.files);
            }}
          >
            <p className="text-sm">Drop a video here or select from your device.</p>
            <div className="flex flex-wrap justify-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium">
                <Upload className="h-4 w-4" aria-hidden="true" /> Select video
                <input
                  className="sr-only"
                  type="file"
                  accept={supportedVideoTypes}
                  multiple
                  aria-label={unitId ? "Select unit video files" : "Select property video files"}
                  onChange={(event) => {
                    if (event.currentTarget.files) addFiles(event.currentTarget.files);
                    event.currentTarget.value = "";
                  }}
                />
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium">
                Record video
                <input
                  className="sr-only"
                  type="file"
                  accept={supportedVideoTypes}
                  capture="environment"
                  aria-label={
                    unitId
                      ? "Record a unit video with device camera"
                      : "Record a property video with device camera"
                  }
                  onChange={(event) => {
                    if (event.currentTarget.files) addFiles(event.currentTarget.files);
                    event.currentTarget.value = "";
                  }}
                />
              </label>
            </div>
            <p className="text-xs text-muted-foreground">MP4, MOV or WebM · up to 25 MiB each</p>
          </div>

          {queue.length > 0 && (
            <div className="grid gap-3">
              <h5 className="font-medium">Review upload queue</h5>
              {queue.map((item) => (
                <article
                  key={item.id}
                  className="grid gap-3 rounded-md bg-muted/40 p-3 md:grid-cols-[14rem_minmax(0,1fr)_auto]"
                >
                  {previewUrls.current.has(item.id) && (
                    <video
                      src={previewUrls.current.get(item.id)}
                      controls
                      muted
                      playsInline
                      preload="metadata"
                      className="aspect-video w-full rounded bg-black object-contain"
                      aria-label={`Local preview for ${item.file.name}`}
                    />
                  )}
                  <div className="grid min-w-0 gap-2">
                    <p className="truncate text-sm font-medium">{item.file.name}</p>
                    <Input
                      aria-label={`Video title for ${item.file.name}`}
                      value={item.title}
                      maxLength={180}
                      onChange={(event) => update(item.id, { title: event.target.value })}
                    />
                    <Textarea
                      aria-label={`Video description for ${item.file.name}`}
                      value={item.caption}
                      maxLength={2000}
                      placeholder="Description (optional)"
                      onChange={(event) => update(item.id, { caption: event.target.value })}
                    />
                    {item.progress !== null && (
                      <progress
                        max={100}
                        value={item.progress}
                        aria-label={`Video upload progress for ${item.file.name}`}
                      />
                    )}
                    {item.error && (
                      <p role="alert" className="text-sm text-destructive">
                        {item.error}
                      </p>
                    )}
                    {item.status === "queued" && (
                      <p role="status" className="text-sm">
                        Private · queued for inspection
                      </p>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`Remove ${item.file.name} from video queue`}
                    disabled={activeId === item.id}
                    onClick={() => removeQueued(item.id)}
                  >
                    <X className="h-4 w-4" /> Remove
                  </Button>
                </article>
              ))}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  disabled={Boolean(activeId)}
                  onClick={() => void uploadQueue()}
                >
                  {activeItem ? "Uploading video…" : "Upload reviewed videos"}
                </Button>
                {activeId && (
                  <Button type="button" variant="outline" onClick={() => abortRef.current?.abort()}>
                    Cancel current upload
                  </Button>
                )}
              </div>
            </div>
          )}

          {videos.isError ? (
            <p role="alert" className="text-sm text-destructive">
              Saved video status could not be refreshed.
            </p>
          ) : items.length > 0 ? (
            <ul className="grid gap-2" aria-label="Private uploaded videos">
              {items.map((item) => (
                <li
                  key={item.asset_id}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{item.title}</p>
                    <p className="text-xs text-muted-foreground" role="status">
                      {item.processing_status === "ready"
                        ? "Ready for publication review"
                        : item.processing_status === "quarantined"
                          ? "Rejected during secure inspection"
                          : item.processing_status === "failed"
                            ? "Processing failed"
                            : item.processing_status === "processing" ||
                                item.job_status === "running"
                              ? "Inspecting and processing privately"
                              : "Awaiting private inspection"}
                      {` · ${Math.ceil(item.file_size_bytes / (1024 * 1024))} MiB`}
                    </p>
                    {item.processing_status === "ready" &&
                      item.width &&
                      item.height &&
                      item.duration_ms !== null && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {item.width} × {item.height} · {Math.round(item.duration_ms / 1000)} sec
                        </p>
                      )}
                    {item.processing_status === "failed" && (
                      <p className="mt-1 text-xs text-muted-foreground" role="status">
                        {safeProcessingMessages[item.safe_error_code ?? ""] ??
                          "The private original remains unpublished. Processing needs review."}
                        {item.retry_available
                          ? " You can request an authorized retry."
                          : " Cleanup or retry review is still required."}
                      </p>
                    )}
                    {item.cleanup_status === "failed" && (
                      <p role="alert" className="mt-1 text-xs text-destructive">
                        Derivative cleanup exhausted its safe retries. The original is still
                        private; an operator must review cleanup before another processing attempt.
                      </p>
                    )}
                    {item.cleanup_status === "queued" || item.cleanup_status === "running" ? (
                      <p role="status" className="mt-1 text-xs text-muted-foreground">
                        Failed derivative objects are being reconciled privately. Retry remains
                        disabled until cleanup is complete.
                      </p>
                    ) : null}
                  </div>
                  {item.processing_status === "failed" && item.retry_available && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={retryingAssetId !== null}
                      onClick={() => void retryProcessing(item.asset_id)}
                      aria-label={`Retry processing ${item.title}`}
                    >
                      {retryingAssetId === item.asset_id ? (
                        <LoaderCircle className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                      )}
                      Retry
                    </Button>
                  )}
                  <VideoPublicationControls
                    propertyId={propertyId}
                    {...(unitId ? { unitId } : {})}
                    item={item}
                    siblingItems={items}
                    enabled={status.data?.publicationEnabled === true}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              No private videos have been attached to this {unitId ? "unit" : "property"}.
            </p>
          )}
        </>
      )}
      <p className="text-xs text-muted-foreground">
        Originals remain private. Publication controls require the separate publication gate and a
        fresh MFA/AAL2 session.
      </p>
      <span className="sr-only">Video scope {scope}</span>
    </section>
  );
}
