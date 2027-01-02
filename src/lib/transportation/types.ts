/** Pure transportation-domain contracts. These types do not describe live configuration. */
export const TRANSPORTATION_MODULE_ID = "transportation_marketplace" as const;

export type BookingMode = "on_demand" | "prebook";

export type ServiceCategory =
  | "private_driver"
  | "chauffeur"
  | "self_drive"
  | "airport_pickup"
  | "airport_dropoff"
  | "accommodation_transfer"
  | "point_to_point"
  | "hourly_hire"
  | "half_day_hire"
  | "full_day_hire"
  | "multi_day_hire"
  | "intercity"
  | "corporate"
  | "event"
  | "family"
  | "tourist"
  | "group";

export type VehicleCategory =
  | "economy"
  | "sedan"
  | "hatchback"
  | "compact"
  | "suv"
  | "mpv"
  | "crossover"
  | "luxury"
  | "executive"
  | "passenger_van"
  | "minivan"
  | "pickup"
  | "minibus"
  | "electric"
  | "hybrid"
  | "wheelchair_accessible"
  | "other_approved";

export type FulfillmentModel = "driver_and_vehicle" | "fleet_dispatch" | "self_drive";

/** A code-defined catalog entry is descriptive. It never enables a runtime service. */
export type ServiceCategoryContract = Readonly<{
  id: ServiceCategory;
  fulfillmentModels: readonly FulfillmentModel[];
  bookingModes: readonly BookingMode[];
  commercialStatus: "unconfigured";
}>;

export type BookingState =
  | "draft"
  | "requested"
  | "awaiting_driver_response"
  | "driver_accepted"
  | "driver_declined"
  | "request_expired"
  | "confirmed"
  | "driver_preparing"
  | "driver_en_route"
  | "driver_arrived"
  | "waiting_for_passenger"
  | "passenger_verified"
  | "trip_started"
  | "trip_in_progress"
  | "trip_completed"
  | "customer_cancelled"
  | "driver_cancelled"
  | "customer_no_show"
  | "driver_no_show"
  | "provider_no_show"
  | "closed";

/** Payment and settlement are deliberately separate from booking fulfillment. */
export type PaymentState =
  | "not_ready"
  | "blocked_until_acceptance"
  | "awaiting_payment"
  | "processing"
  | "paid"
  | "failed"
  | "refund_pending"
  | "partially_refunded"
  | "refunded";

export type DisputeState =
  | "none"
  | "open"
  | "under_review"
  | "resolved_customer"
  | "resolved_provider"
  | "withdrawn";

export type ReservationResourceKind = "driver" | "vehicle";
export type ReservationAllocationState =
  | "hold"
  | "confirmed"
  | "active"
  | "maintenance"
  | "rest"
  | "released";

export type TimeInterval = Readonly<{ startMs: number; endMs: number }>;

export type PickupWindow = TimeInterval;

export type ItineraryLeg = Readonly<{
  sequence: number;
  startMs: number;
  endMs: number;
  timezone: string;
  pickupLabel: string;
  destinationLabel: string;
}>;

export type CurrencyCode = string;

export type Money = Readonly<{ currency: CurrencyCode; amountMinor: number }>;
