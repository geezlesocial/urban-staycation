export type PropertyMedia =
  | { kind: "image"; src: string }
  | { kind: "video"; src: string }
  | { kind: "embed"; src: string }
  | { kind: "unavailable"; src: "" };

function safeUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !url.hostname.includes(".") ||
      url.hostname.endsWith(".") ||
      /(^|\.)(localhost|local|internal)$/i.test(url.hostname) ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname) ||
      (url.port !== "" && url.port !== "443")
    )
      return null;
    return url;
  } catch {
    return null;
  }
}

export function propertyMedia(value: string): PropertyMedia {
  if (value.startsWith("/") && !value.startsWith("//"))
    return { kind: "image", src: value };
  const url = safeUrl(value);
  if (!url) return { kind: "unavailable", src: "" };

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
