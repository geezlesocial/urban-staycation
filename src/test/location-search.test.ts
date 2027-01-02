import { describe, expect, it } from "vitest";
import { parseStaySearch } from "@/lib/search-params";
import { resolveLocationPlace, slugifyCity, type LocationDestination } from "@/lib/location-search";

const destinations: LocationDestination[] = [
  { slug: "quezon-city", name: "Quezon City", region: "Metro Manila" },
  { slug: "san-jose", name: "San Jose", region: null },
];

describe("location-aware destination search", () => {
  it("resolves a Photon city to the canonical saved destination", () => {
    expect(
      resolveLocationPlace(
        { features: [{ properties: { city: "Quezon City", name: "Quezon City" } }] },
        destinations,
      ),
    ).toEqual({ city: "Quezon City", destination: destinations[0] });
  });

  it("matches normalized accents while preserving the returned city label", () => {
    expect(
      resolveLocationPlace({ features: [{ properties: { city: "San José City" } }] }, destinations),
    ).toEqual({ city: "San José City", destination: destinations[1] });
  });

  it("makes a usable Unicode-aware slug for a city not yet in the catalog", () => {
    const location = resolveLocationPlace(
      { features: [{ properties: { city: "Davao City" } }] },
      destinations,
    );

    expect(location).toEqual({ city: "Davao City" });
    expect(slugifyCity(location.city)).toBe("davao-city");
    expect(slugifyCity("São José dos Campos")).toBe("sao-jose-dos-campos");
  });

  it("rejects missing Photon city results instead of treating an address as a city", () => {
    expect(() => resolveLocationPlace({ features: [] }, destinations)).toThrow(
      "No city could be identified",
    );
    expect(() =>
      resolveLocationPlace(
        { features: [{ properties: { country: "Philippines" } }] },
        destinations,
      ),
    ).toThrow("No city could be identified");
  });

  it("keeps the selected city in validated search parameters", () => {
    expect(parseStaySearch({ dest: "davao-city", city: " Davao City " })).toMatchObject({
      dest: "davao-city",
      city: "Davao City",
    });
  });
});
