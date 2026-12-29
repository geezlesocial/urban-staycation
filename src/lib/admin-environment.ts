export function describeAdminEnvironment(supabaseUrl?: string | null): string {
  if (!supabaseUrl?.trim()) return "Backend unverified";

  let endpoint: URL;
  try {
    endpoint = new URL(supabaseUrl.trim());
  } catch {
    return "Backend unverified";
  }

  if (!["http:", "https:"].includes(endpoint.protocol) || !endpoint.hostname)
    return "Backend unverified";

  const hostname = endpoint.hostname.toLowerCase();
  const local =
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]";

  return local ? "Local development (" + hostname + ")" : "Hosted (" + hostname + ")";
}
