import type { FulfillmentModel, ServiceCategory, ServiceCategoryContract } from "./types";

const SERVICE_CATEGORIES: readonly ServiceCategory[] = [
  "private_driver",
  "chauffeur",
  "self_drive",
  "airport_pickup",
  "airport_dropoff",
  "accommodation_transfer",
  "point_to_point",
  "hourly_hire",
  "half_day_hire",
  "full_day_hire",
  "multi_day_hire",
  "intercity",
  "corporate",
  "event",
  "family",
  "tourist",
  "group",
];

export const VEHICLE_CATEGORIES = [
  "economy",
  "sedan",
  "hatchback",
  "compact",
  "suv",
  "mpv",
  "crossover",
  "luxury",
  "executive",
  "passenger_van",
  "minivan",
  "pickup",
  "minibus",
  "electric",
  "hybrid",
  "wheelchair_accessible",
  "other_approved",
] as const;

const selfDriveCategories = new Set<ServiceCategory>(["self_drive"]);

/** Catalog-only contract list. Enablement and legal approval are external runtime decisions. */
export const SERVICE_CATEGORY_CONTRACTS: readonly ServiceCategoryContract[] =
  SERVICE_CATEGORIES.map((id) => {
    const fulfillmentModels: readonly FulfillmentModel[] = selfDriveCategories.has(id)
      ? ["self_drive"]
      : ["driver_and_vehicle", "fleet_dispatch"];
    return Object.freeze({
      id,
      fulfillmentModels: Object.freeze(fulfillmentModels),
      bookingModes: Object.freeze(["on_demand", "prebook"] as const),
      commercialStatus: "unconfigured",
    });
  });

export function serviceCategoryContract(id: ServiceCategory): ServiceCategoryContract {
  const contract = SERVICE_CATEGORY_CONTRACTS.find((entry) => entry.id === id);
  if (!contract) throw new Error(`Unsupported transportation service category: ${id}`);
  return contract;
}
