/** Detect current secret keys and legacy JWTs that grant the service_role. */
export function isPrivilegedSupabaseKey(key: string | undefined): boolean {
  if (!key) return false;
  if (key.startsWith("sb_secret_")) return true;

  const payload = key.split(".")[1];
  if (!payload) return false;
  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const json = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    return (JSON.parse(json) as { role?: unknown }).role === "service_role";
  } catch {
    return false;
  }
}

/** True only for a recognized service-role format accepted for trusted server operations. */
export function isServiceRoleSupabaseKey(key: string | undefined): boolean {
  if (!key) return false;
  if (key.startsWith("sb_secret_")) return /^sb_secret_[A-Za-z0-9_-]{32,}$/.test(key);
  return isPrivilegedSupabaseKey(key);
}
