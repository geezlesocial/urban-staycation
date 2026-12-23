export type LocationDestination = { slug: string; name: string; region: string | null };
export type ResolvedLocation = { city: string; destination?: LocationDestination };

const CITY_FIELDS = [
  "city",
  "town",
  "village",
  "municipality",
  "locality",
  "suburb",
  "district",
  "borough",
  "quarter",
  "name",
] as const;

function normalizeWords(value: string) {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function normalizePlace(value: string) {
  return normalizeWords(value)
    .replace(/(^|\s)(city|municipality|metro)(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function slugifyCity(value: string) {
  return normalizeWords(value).replace(/\s+/g, "-").slice(0, 100);
}

export function resolveLocationPlace(
  payload: unknown,
  destinations: LocationDestination[],
): ResolvedLocation {
  if (!payload || typeof payload !== "object" || !("features" in payload)) {
    throw new Error("No city could be identified for this location.");
  }

  const features = payload.features;
  if (!Array.isArray(features) || features.length === 0) {
    throw new Error("No city could be identified for this location.");
  }

  const firstFeature: unknown = features[0];
  if (!firstFeature || typeof firstFeature !== "object" || !("properties" in firstFeature)) {
    throw new Error("No city could be identified for this location.");
  }

  const properties = firstFeature.properties;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) {
    throw new Error("No city could be identified for this location.");
  }
  const placeProperties = properties as Record<string, unknown>;

  const candidates = CITY_FIELDS.flatMap((field) => {
    const value = placeProperties[field];
    return typeof value === "string" && value.trim() ? [value.trim()] : [];
  });
  const city = candidates[0];
  if (!city) throw new Error("No city could be identified for this location.");

  const candidateNames = new Set(candidates.map(normalizePlace));
  const destination = destinations.find(
    (item) =>
      candidateNames.has(normalizePlace(item.name)) ||
      candidateNames.has(normalizePlace(item.slug.replace(/-/g, " "))),
  );

  return { city, ...(destination ? { destination } : {}) };
}
