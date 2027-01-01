import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { VideoPlayer } from "@/components/media/VideoPlayer";
import {
  getAdminVideoPlaybackUrlFn,
  getVideoExternalEmbedConfigFn,
  getVideoCaptionTracksFn,
  publishPropertyVideoFn,
  removeVideoCaptionFn,
  replacePropertyVideoFn,
  saveVideoCaptionFn,
  unpublishPropertyVideoFn,
  updateVideoExternalEmbedConfigFn,
} from "@/lib/admin.functions";

type VideoItem = {
  asset_id: string;
  title: string;
  description: string;
  processing_status: string;
  publication_status: string;
  updated_at: string;
  duration_ms: number | null;
  width: number | null;
  height: number | null;
  muted_autoplay: boolean;
  watermark_verified: boolean;
  usage_references: Array<{
    target_kind: "property" | "unit";
    unit_id: string | null;
    slot_key: string;
    position: number;
  }>;
};

export function VideoPublicationControls({
  propertyId,
  unitId,
  item,
  siblingItems,
  enabled,
}: {
  propertyId: string;
  unitId?: string;
  item: VideoItem;
  siblingItems: VideoItem[];
  enabled: boolean;
}) {
  const cache = useQueryClient();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [captionFile, setCaptionFile] = useState<File | null>(null);
  const [languageTag, setLanguageTag] = useState("en");
  const [label, setLabel] = useState("English");
  const [isDefault, setIsDefault] = useState(false);
  const [mutedAutoplay, setMutedAutoplay] = useState(item.muted_autoplay);
  const [replacementAssetId, setReplacementAssetId] = useState("");
  const [externalEmbedEnabled, setExternalEmbedEnabled] = useState(false);
  const [externalEmbedOrigins, setExternalEmbedOrigins] = useState("");
  const [replaceTrack, setReplaceTrack] = useState<{
    id: string;
    version: number;
    languageTag: string;
    label: string;
    isDefault: boolean;
  } | null>(null);
  const tracks = useQuery({
    queryKey: ["video-caption-tracks", item.asset_id],
    queryFn: () => getVideoCaptionTracksFn({ data: { assetId: item.asset_id } }),
    enabled: enabled && item.processing_status === "ready",
    retry: false,
  });
  const embedConfig = useQuery({
    queryKey: ["video-external-embed", item.asset_id, item.updated_at],
    queryFn: () => getVideoExternalEmbedConfigFn({ data: { assetId: item.asset_id } }),
    enabled: enabled && item.processing_status === "ready",
    retry: false,
  });

  useEffect(() => {
    if (embedConfig.data?.available) {
      setExternalEmbedEnabled(embedConfig.data.enabled);
      setExternalEmbedOrigins(embedConfig.data.origins.join("\n"));
    }
  }, [embedConfig.data]);

  async function refresh() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: ["video-caption-tracks", item.asset_id] }),
      cache.invalidateQueries({ queryKey: ["property-videos", propertyId] }),
      cache.invalidateQueries({ queryKey: ["video-external-embed", item.asset_id] }),
    ]);
  }

  async function preview() {
    try {
      const result = await getAdminVideoPlaybackUrlFn({ data: { assetId: item.asset_id } });
      setPreviewUrl(result.url);
    } catch {
      toast.error(
        "The private processed preview is unavailable or your security session needs refreshing.",
      );
    }
  }

  async function saveCaption() {
    if (!captionFile) return;
    if (captionFile.size > 128 * 1024) {
      toast.error("Caption files must be 128 KiB or smaller.");
      return;
    }
    try {
      const bytes = new Uint8Array(await captionFile.arrayBuffer());
      const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      await saveVideoCaptionFn({
        data: {
          propertyId,
          ...(unitId ? { unitId } : {}),
          assetId: item.asset_id,
          ...(replaceTrack
            ? { trackId: replaceTrack.id, expectedVersion: replaceTrack.version }
            : {}),
          languageTag,
          label,
          isDefault,
          content,
        },
      });
      setCaptionFile(null);
      setReplaceTrack(null);
      toast.success("Caption track saved and validated.");
      await refresh();
    } catch {
      toast.error("Caption track was rejected. Check UTF-8 WebVTT cues and video duration.");
    }
  }

  async function removeCaption(trackId: string, version: number) {
    try {
      await removeVideoCaptionFn({
        data: { assetId: item.asset_id, trackId, expectedVersion: version },
      });
      toast.success("Caption track removed.");
      await refresh();
    } catch {
      toast.error("Caption track changed or could not be removed. Refresh and try again.");
    }
  }

  async function publish() {
    try {
      await publishPropertyVideoFn({
        data: {
          assetId: item.asset_id,
          expectedUpdatedAt: item.updated_at,
          mutedAutoplay,
        },
      });
      toast.success("Video published.");
      setPreviewUrl(null);
      await refresh();
    } catch {
      toast.error(
        "Video was not published. Confirm the property and unit are published and active, then refresh.",
      );
    }
  }

  async function unpublish(archive = false) {
    try {
      await unpublishPropertyVideoFn({
        data: { assetId: item.asset_id, expectedUpdatedAt: item.updated_at, archive },
      });
      toast.success(archive ? "Video archived." : "Video unpublished.");
      setPreviewUrl(null);
      await refresh();
    } catch {
      toast.error("Video status changed or could not be updated. Refresh and try again.");
    }
  }

  const publishedSiblings = siblingItems.filter(
    (candidate) =>
      candidate.asset_id !== item.asset_id && candidate.publication_status === "published",
  );

  async function replacePublishedVideo() {
    const oldVideo = publishedSiblings.find(
      (candidate) => candidate.asset_id === replacementAssetId,
    );
    if (!oldVideo || item.processing_status !== "ready" || item.publication_status !== "draft")
      return;
    try {
      await replacePropertyVideoFn({
        data: {
          propertyId,
          ...(unitId ? { unitId } : {}),
          oldAssetId: oldVideo.asset_id,
          newAssetId: item.asset_id,
          expectedOldUpdatedAt: oldVideo.updated_at,
          expectedNewUpdatedAt: item.updated_at,
          mutedAutoplay,
        },
      });
      toast.success(
        "Published video replaced atomically. The previous original and derivatives remain private for review.",
      );
      setReplacementAssetId("");
      setPreviewUrl(null);
      await refresh();
    } catch {
      toast.error(
        "Video replacement failed or either version changed. Refresh before trying again.",
      );
    }
  }

  async function saveExternalEmbedSettings() {
    if (!embedConfig.data?.available) return;
    const origins = externalEmbedOrigins
      .split(/\r?\n/)
      .map((origin) => origin.trim())
      .filter(Boolean);
    try {
      await updateVideoExternalEmbedConfigFn({
        data: {
          assetId: item.asset_id,
          expectedUpdatedAt: embedConfig.data.updatedAt,
          enabled: externalEmbedEnabled,
          origins,
        },
      });
      toast.success(
        externalEmbedEnabled
          ? "External player enabled for the approved domains."
          : "External player access revoked.",
      );
      await refresh();
    } catch {
      toast.error(
        "Embedding settings were not saved. Check exact HTTPS origins, publication status, watermark verification, and the video version.",
      );
      await refresh();
    }
  }

  function embedCode() {
    if (!embedConfig.data?.available || !embedConfig.data.enabled || typeof window === "undefined")
      return "";
    const title = `${item.title} · My Urban Staycation`.replace(/[&<>"']/g, "");
    const source = `${window.location.origin}/embed/videos/${item.asset_id}`;
    return `<iframe src="${source}" title="${title}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="fullscreen; picture-in-picture" allowfullscreen width="1280" height="720" style="display:block;width:100%;aspect-ratio:16/9;height:auto;border:0"></iframe>`;
  }

  async function copyEmbedCode() {
    const code = embedCode();
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast.success("Embed code copied.");
    } catch {
      toast.error("Clipboard access is unavailable. Select and copy the displayed code.");
    }
  }

  if (!enabled)
    return (
      <p className="text-xs text-muted-foreground">
        Caption and publication controls are disabled by the environment gate.
      </p>
    );

  return (
    <section
      className="mt-3 grid gap-3 border-t pt-3"
      aria-label={`Publication and captions for ${item.title}`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>Publication: {item.publication_status}</span>
        {item.duration_ms !== null && <span>{Math.round(item.duration_ms / 1000)} sec</span>}
        {item.width !== null && item.height !== null && (
          <span>
            {item.width} × {item.height}
          </span>
        )}
        <span>
          {item.watermark_verified ? "Brand watermark verified" : "Watermark verification required"}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        Usage references:{" "}
        {item.usage_references.length
          ? item.usage_references
              .map((reference) =>
                reference.target_kind === "unit"
                  ? `unit video · unit ${reference.unit_id ?? "unknown"} · position ${reference.position + 1}`
                  : `property video · position ${reference.position + 1}`,
              )
              .join("; ")
          : "none"}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void preview()}
          disabled={item.processing_status !== "ready"}
        >
          Preview processed private video
        </Button>
        {item.processing_status === "ready" && item.publication_status === "draft" && (
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={mutedAutoplay}
                onChange={(event) => setMutedAutoplay(event.currentTarget.checked)}
              />
              Muted autoplay
            </label>
            <Button
              type="button"
              size="sm"
              onClick={() => void publish()}
              disabled={!item.watermark_verified}
            >
              Publish video
            </Button>
            {publishedSiblings.length > 0 && item.watermark_verified && (
              <>
                <label className="flex flex-wrap items-center gap-2 text-sm">
                  Replace published video
                  <select
                    aria-label={`Published video to replace with ${item.title}`}
                    className="h-9 max-w-full rounded-md border bg-background px-2"
                    value={replacementAssetId}
                    onChange={(event) => setReplacementAssetId(event.currentTarget.value)}
                  >
                    <option value="">Choose a video</option>
                    {publishedSiblings.map((candidate) => (
                      <option key={candidate.asset_id} value={candidate.asset_id}>
                        {candidate.title}
                      </option>
                    ))}
                  </select>
                </label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!replacementAssetId}
                  onClick={() => void replacePublishedVideo()}
                >
                  Replace atomically
                </Button>
              </>
            )}
          </div>
        )}
        {item.publication_status === "published" && (
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => void unpublish()}>
              Unpublish video
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={() => void unpublish(true)}
            >
              Archive media
            </Button>
          </>
        )}
      </div>
      {previewUrl && (
        <div className="rounded-md border p-3">
          <p className="mb-2 text-xs text-muted-foreground">
            Private derivative preview · temporary access expires after one minute.
          </p>
          <VideoPlayer src={previewUrl} alt={`Private processed preview of ${item.title}`} />
        </div>
      )}
      {item.processing_status === "ready" && item.publication_status === "draft" && (
        <div className="grid gap-2 rounded-md bg-muted/40 p-3">
          <h5 className="text-sm font-medium">Caption tracks</h5>
          {tracks.isError ? (
            <p role="alert" className="text-sm text-destructive">
              Caption tracks are unavailable.
            </p>
          ) : tracks.data?.length ? (
            <ul className="grid gap-2" aria-label="Saved caption tracks">
              {tracks.data.map((track) => (
                <li
                  key={track.track_id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background p-2 text-sm"
                >
                  <span>
                    {track.label} · {track.language_tag} · {track.cue_count} cues
                    {track.is_default ? " · default" : ""}
                  </span>
                  <span className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setReplaceTrack({
                          id: track.track_id,
                          version: track.version,
                          languageTag: track.language_tag,
                          label: track.label,
                          isDefault: track.is_default,
                        });
                        setLanguageTag(track.language_tag);
                        setLabel(track.label);
                        setIsDefault(track.is_default);
                      }}
                    >
                      Replace
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void removeCaption(track.track_id, track.version)}
                    >
                      Remove
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No caption tracks yet.</p>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-xs">
              Language tag
              <Input
                value={languageTag}
                maxLength={35}
                onChange={(event) => setLanguageTag(event.currentTarget.value)}
              />
            </label>
            <label className="grid gap-1 text-xs">
              Track label
              <Input
                value={label}
                maxLength={80}
                onChange={(event) => setLabel(event.currentTarget.value)}
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(event) => setIsDefault(event.currentTarget.checked)}
            />
            Default caption track
          </label>
          <Input
            type="file"
            accept=".vtt,text/vtt"
            aria-label="Upload UTF-8 WebVTT captions"
            onChange={(event) => setCaptionFile(event.currentTarget.files?.[0] ?? null)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => void saveCaption()}
              disabled={!captionFile}
            >
              {replaceTrack ? "Replace caption track" : "Add caption track"}
            </Button>
            {replaceTrack && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setReplaceTrack(null)}>
                Cancel replacement
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Plain-text UTF-8 WebVTT only; cue timing must fit the inspected video duration. Markup
            and external links are rejected.
          </p>
        </div>
      )}
      {item.publication_status === "published" && (
        <p className="text-xs text-muted-foreground">
          Muted autoplay is {item.muted_autoplay ? "enabled" : "disabled"}; playback still respects
          reduced-motion and browser policy.
        </p>
      )}
      {item.processing_status === "ready" && item.publication_status === "published" && (
        <div
          role="region"
          className="grid gap-2 rounded-md border p-3"
          aria-label="External video embed settings"
        >
          <h5 className="text-sm font-medium">My Urban Staycation external player</h5>
          {embedConfig.isError ? (
            <p role="alert" className="text-sm text-destructive">
              External embed settings could not be loaded.
            </p>
          ) : embedConfig.data?.available === false ? (
            <p className="text-sm text-muted-foreground">
              External embedding is disabled by the deployment security gate.
            </p>
          ) : embedConfig.isPending ? (
            <p className="text-sm text-muted-foreground">Loading secure embed settings…</p>
          ) : embedConfig.data?.available ? (
            <>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={externalEmbedEnabled}
                  onChange={(event) => setExternalEmbedEnabled(event.currentTarget.checked)}
                  disabled={!item.watermark_verified}
                />
                Allow the branded, watermarked player on approved domains
              </label>
              <label className="grid gap-1 text-xs">
                Approved HTTPS site origins, one per line (exact origin; no path or wildcard)
                <textarea
                  className="min-h-24 rounded-md border bg-background p-2 text-sm"
                  value={externalEmbedOrigins}
                  onChange={(event) => setExternalEmbedOrigins(event.currentTarget.value)}
                  placeholder="https://partner.example.com"
                  maxLength={16000}
                  aria-label="Approved external embed domains"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void saveExternalEmbedSettings()}
                  disabled={!item.watermark_verified || !embedConfig.data.updatedAt}
                >
                  Save embed settings
                </Button>
                {embedConfig.data.enabled && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void copyEmbedCode()}
                  >
                    Copy iframe code
                  </Button>
                )}
              </div>
              {embedConfig.data.enabled && (
                <>
                  <pre
                    className="overflow-x-auto rounded bg-muted p-2 text-xs"
                    aria-label="Embeddable iframe code"
                  >
                    <code>{embedCode()}</code>
                  </pre>
                  <iframe
                    className="aspect-video w-full rounded-md border"
                    src={`/embed/videos/${item.asset_id}`}
                    title={`Preview of ${item.title} external player`}
                    loading="lazy"
                    allow="fullscreen; picture-in-picture"
                    allowFullScreen
                    referrerPolicy="strict-origin-when-cross-origin"
                  />
                  <p className="text-xs text-muted-foreground">
                    Playback and captions use the verified watermarked derivatives. Unpublishing the
                    video or property, deactivating its unit, or disabling embedding makes this
                    player unavailable. Previously downloaded media cannot be revoked.
                  </p>
                </>
              )}
            </>
          ) : null}
        </div>
      )}
      {item.publication_status === "archived" && (
        <p className="text-xs text-muted-foreground">
          Archived videos stay private in the canonical catalog. Physical object deletion is not
          available until the reference-safe video retention worker is accepted.
        </p>
      )}
    </section>
  );
}
