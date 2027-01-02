import { useState } from "react";
import { propertyMedia } from "@/lib/property-media";

export function PropertyMedia({
  src,
  alt,
  className,
  loading = "lazy",
}: {
  src: string;
  alt: string;
  className?: string;
  loading?: "eager" | "lazy";
}) {
  const media = propertyMedia(src);
  const [loadedSource, setLoadedSource] = useState<string | null>(null);
  const loaded = media.kind === "embed" && loadedSource === media.src;
  if (media.kind === "video")
    return (
      <video
        className={className}
        src={media.src}
        aria-label={alt}
        controls
        playsInline
        preload="metadata"
      />
    );

  if (media.kind === "embed") {
    return (
      <div className={`relative aspect-video min-h-[200px] min-w-[200px] ${className ?? ""}`}>
        {loaded ? (
          <iframe
            className="absolute inset-0 h-full w-full"
            src={media.src}
            title={alt}
            loading={loading}
            allow="encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : (
          <button
            type="button"
            className="absolute inset-0 grid place-items-center rounded-md bg-primary/90 p-4 text-center font-medium text-primary-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            aria-label={`Load ${media.provider === "youtube" ? "YouTube" : "Vimeo"} player: ${alt}`}
            onClick={() => setLoadedSource(media.src)}
          >
            <span>
              Load {media.provider === "youtube" ? "YouTube" : "Vimeo"} video
              <span className="block text-sm font-normal">
                Loads the third-party player only after selection; provider privacy rules apply
              </span>
            </span>
          </button>
        )}
      </div>
    );
  }

  if (media.kind === "unavailable")
    return (
      <div
        className={`grid place-items-center bg-muted text-sm text-muted-foreground ${className ?? ""}`}
        role="img"
        aria-label={`${alt} (media unavailable)`}
      >
        Image unavailable
      </div>
    );

  return <img className={className} src={media.src} alt={alt} loading={loading} />;
}
