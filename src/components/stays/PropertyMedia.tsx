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

  if (media.kind === "embed")
    return (
      <iframe
        className={className}
        src={media.src}
        title={alt}
        loading={loading}
        allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
    );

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
