import { getRequest } from "@tanstack/react-start/server";

const SUFFIXES = [".lovable.app", ".gpt-eng.com", ".gptengineer.run"];

/** True for local development and Lovable preview hosts; false for the published site and custom domains. */
export function isPreviewHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".lovableproject.com") || host.endsWith(".lovableproject-dev.com")) return true;
  const suffix = SUFFIXES.find((s) => host.endsWith(s));
  if (!suffix) return false;
  const labels = host.slice(0, -suffix.length).split(".");
  const first = labels[0] ?? "";
  if (/^(?:id-preview|preview)(?:-[a-z0-9]+)?--.+$/.test(first)) return true;
  if (/^project--[0-9a-f-]{36}-dev$/.test(first)) return true;
  if (/^live--[0-9a-f-]{36}(?:-thr[_-][a-z0-9]+)?$/.test(first) && labels.length === 2) return true;
  return false;
}

/** Demo rows are only ever shown on development and preview hosts. */
export function includeDemoData(): boolean {
  if (process.env["URBAN_ENV"] === "production" || process.env["URBAN_ENV"] === "staging")
    return false;
  try {
    return isPreviewHost(new URL(getRequest().url).hostname);
  } catch {
    return false;
  }
}
