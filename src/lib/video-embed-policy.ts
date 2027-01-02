import { z } from "zod";

export function validateVideoEmbedOrigins(value: unknown) {
  const input = z.array(z.string().trim().min(1).max(320)).max(50).parse(value);
  const origins = input.map((item) => {
    let url: URL;
    try {
      url = new URL(item);
    } catch {
      throw new Error("Enter an HTTPS site origin such as https://media.example.com.");
    }
    const host = url.hostname.toLowerCase();
    const dnsName =
      /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
    const ipLiteral = host.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !dnsName.test(host) ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      ipLiteral ||
      /(^|\.)(localhost|local|internal|test|invalid)$/i.test(host) ||
      host.endsWith(".") ||
      url.origin !== item.toLowerCase()
    )
      throw new Error("Enter an exact public HTTPS origin without a path, credentials, or query.");
    return url.origin;
  });
  if (new Set(origins).size !== origins.length)
    throw new Error("Each approved embedding origin must be unique.");
  return origins.sort();
}
