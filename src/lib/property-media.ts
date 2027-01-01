export type PropertyMedia =
  | { kind: "image"; src: string }
  | { kind: "video"; src: string }
  | { kind: "embed"; provider: "youtube" | "vimeo"; videoId: string; src: string }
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
  if (value.startsWith("/") && !value.startsWith("//")) return { kind: "image", src: value };
  const url = safeUrl(value);
  if (!url) return { kind: "unavailable", src: "" };

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "youtu.be" || host === "youtube.com" || host === "youtube-nocookie.com") {
    const shortPath = url.pathname.match(/^\/([\w-]{11})\/?$/)?.[1];
    const embedPath = url.pathname.match(/^\/(?:embed|shorts)\/([\w-]{11})\/?$/)?.[1];
    const queryKeys = [...url.searchParams.keys()];
    const queryValid =
      (url.pathname === "/watch" &&
        queryKeys.length === 1 &&
        queryKeys[0] === "v" &&
        url.searchParams.getAll("v").length === 1) ||
      (url.pathname !== "/watch" && queryKeys.length === 0);
    const watchId = url.pathname === "/watch" && queryValid ? url.searchParams.get("v") : null;
    const id = host === "youtu.be" ? shortPath : (embedPath ?? watchId);
    if (queryValid && id && /^[\w-]{11}$/.test(id))
      return {
        kind: "embed",
        provider: "youtube",
        videoId: id,
        src: `https://www.youtube-nocookie.com/embed/${id}`,
      };
  }

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id =
      (host === "vimeo.com" && url.pathname.match(/^\/(\d{1,20})\/?$/)?.[1]) ??
      (host === "player.vimeo.com" && url.pathname.match(/^\/video\/(\d{1,20})\/?$/)?.[1]);
    if (id && url.searchParams.size === 0)
      return {
        kind: "embed",
        provider: "vimeo",
        videoId: id,
        src: `https://player.vimeo.com/video/${id}`,
      };
  }
  if (
    host === "youtu.be" ||
    host === "youtube.com" ||
    host === "youtube-nocookie.com" ||
    host === "vimeo.com" ||
    host === "player.vimeo.com"
  )
    return { kind: "unavailable", src: "" };

  if (/\.(mp4|webm|ogv)$/i.test(url.pathname)) return { kind: "video", src: url.toString() };
  return { kind: "image", src: url.toString() };
}

export function isImageMedia(value: string) {
  return propertyMedia(value).kind === "image";
}
