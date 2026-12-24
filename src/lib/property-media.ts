export type PropertyMedia =
  { kind: "image"; src: string } | { kind: "video"; src: string } | { kind: "embed"; src: string };

function safeUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export function propertyMedia(value: string): PropertyMedia {
  const url = safeUrl(value);
  if (!url) return { kind: "image", src: value };

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "youtu.be" || host === "youtube.com" || host === "youtube-nocookie.com") {
    const id =
      host === "youtu.be"
        ? url.pathname.split("/")[1]
        : (url.searchParams.get("v") ?? url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)/)?.[1]);
    if (id && /^[\w-]{6,20}$/.test(id))
      return { kind: "embed", src: `https://www.youtube-nocookie.com/embed/${id}` };
  }

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = url.pathname.match(/\/(?:video\/)?(\d+)/)?.[1];
    if (id) return { kind: "embed", src: `https://player.vimeo.com/video/${id}` };
  }

  if (/\.(mp4|webm|ogv)$/i.test(url.pathname)) return { kind: "video", src: url.toString() };
  return { kind: "image", src: url.toString() };
}

export function isImageMedia(value: string) {
  return propertyMedia(value).kind === "image";
}
