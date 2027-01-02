import { useEffect, useRef, useState } from "react";
import { Film } from "lucide-react";

export type VideoCaptionTrack = {
  id: string;
  languageTag: string;
  label: string;
  isDefault: boolean;
  src: string;
};

function durationLabel(value: number) {
  if (!Number.isFinite(value) || value < 0) return "Unavailable";
  const seconds = Math.floor(value);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}

export function VideoPlayer({
  src,
  poster,
  alt,
  captions = [],
  mutedAutoplay = false,
  className,
}: {
  src: string;
  poster?: string | undefined;
  alt: string;
  captions?: VideoCaptionTrack[];
  mutedAutoplay?: boolean;
  className?: string | undefined;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [reducedMotion, setReducedMotion] = useState(true);
  const [state, setState] = useState<"loading" | "ready" | "buffering" | "error">("loading");
  const [duration, setDuration] = useState<number | null>(null);
  const [rate, setRate] = useState(1);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !mutedAutoplay || reducedMotion) return;
    video.muted = true;
    void video.play().catch(() => setAutoplayBlocked(true));
  }, [mutedAutoplay, reducedMotion, src]);

  function changeRate(value: string) {
    const next = Number(value);
    if (![0.5, 0.75, 1, 1.25, 1.5, 2].includes(next)) return;
    if (videoRef.current) videoRef.current.playbackRate = next;
    setRate(next);
  }

  return (
    <figure className={`grid min-w-0 gap-2 ${className ?? ""}`} data-testid="video-player">
      <div className="relative overflow-hidden rounded-xl bg-navy">
        <video
          ref={videoRef}
          src={src}
          poster={poster}
          aria-label={alt}
          controls
          playsInline
          preload="metadata"
          muted={mutedAutoplay}
          className="aspect-video max-h-[78vh] w-full bg-black object-contain"
          onLoadStart={() => setState("loading")}
          onCanPlay={() => setState("ready")}
          onWaiting={() => setState("buffering")}
          onPlaying={() => setState("ready")}
          onDurationChange={(event) => {
            const next = event.currentTarget.duration;
            setDuration(Number.isFinite(next) ? next : null);
          }}
          onError={() => setState("error")}
        >
          {captions.map((track) => (
            <track
              key={track.id}
              kind="captions"
              src={track.src}
              srcLang={track.languageTag}
              label={track.label}
              default={track.isDefault}
            />
          ))}
          Your browser does not support this video format.
        </video>
        {state === "loading" && (
          <span
            className="pointer-events-none absolute left-3 top-3 rounded bg-navy/85 px-2 py-1 text-xs text-white"
            role="status"
          >
            Loading video…
          </span>
        )}
        {state === "buffering" && (
          <span
            className="pointer-events-none absolute left-3 top-3 rounded bg-navy/85 px-2 py-1 text-xs text-white"
            role="status"
          >
            Buffering…
          </span>
        )}
        {state === "error" && (
          <span
            className="absolute inset-x-3 top-3 rounded bg-navy/90 px-3 py-2 text-sm text-white"
            role="alert"
          >
            This video could not be played on this device. Try a supported browser or contact us.
          </span>
        )}
      </div>
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5" aria-live="polite">
          <Film className="h-3.5 w-3.5" aria-hidden="true" />
          {duration === null ? "Video" : `Duration ${durationLabel(duration)}`}
          {mutedAutoplay && reducedMotion ? " · autoplay paused for reduced motion" : ""}
          {autoplayBlocked ? " · autoplay unavailable; use the player controls" : ""}
        </span>
        <label className="inline-flex items-center gap-2">
          Playback speed
          <select
            aria-label="Playback speed"
            className="rounded border bg-background px-2 py-1 text-foreground"
            value={rate}
            onChange={(event) => changeRate(event.currentTarget.value)}
          >
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
        </label>
      </figcaption>
    </figure>
  );
}
