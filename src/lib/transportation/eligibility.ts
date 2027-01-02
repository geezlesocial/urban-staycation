import type { FulfillmentModel, ServiceCategory, TimeInterval, VehicleCategory } from "./types";
import { isValidInterval } from "./time";
import { serviceCategoryContract } from "./catalog";

export type Credential = Readonly<{
  kind:
    | "drivers_license"
    | "operating_permit"
    | "insurance"
    | "registration"
    | "ownership"
    | "other";
  status: "valid" | "expired" | "missing" | "under_review";
  expiresAtMs: number | null;
}>;

export type DriverCandidate = Readonly<{
  driverId: string;
  status: "approved" | "draft" | "under_review" | "suspended" | "revoked";
  serviceRegions: readonly string[];
  serviceCategories: readonly ServiceCategory[];
  credentials: readonly Credential[];
}>;

export type VehicleCandidate = Readonly<{
  vehicleId: string;
  ownerUserId: string | null;
  fleetId: string | null;
  status: "approved" | "draft" | "under_review" | "suspended" | "maintenance" | "archived";
  category: VehicleCategory;
  serviceRegions: readonly string[];
  passengerCapacity: number;
  luggageCapacity: number;
  accessibilityFeatures: readonly string[];
  serviceCategories: readonly ServiceCategory[];
  registration: Credential;
  insurance: Credential;
  authorizedForCommercialUse: boolean;
  authorizedForSelfDrive: boolean;
}>;

export type SelfDriveProviderContext =
  | Readonly<{ kind: "vehicle_owner"; userId: string; ownedVehicleIds: readonly string[] }>
  | Readonly<{
      kind: "fleet_operator";
      userId: string;
      fleetId: string;
      activeFleetMembership: boolean;
      assignedVehicleIds: readonly string[];
    }>;

export type EligibilityRequest = Readonly<{
  fulfillment: FulfillmentModel;
  serviceCategory: ServiceCategory;
  serviceRegionId: string;
  interval: TimeInterval;
  passengerCount: number;
  luggageCount: number;
  requiredAccessibilityFeatures?: readonly string[];
  driver?: DriverCandidate;
  vehicle: VehicleCandidate;
  selfDriveProvider?: SelfDriveProviderContext;
}>;

export type EligibilityFailure =
  | "invalid_interval"
  | "invalid_capacity_request"
  | "service_fulfillment_mismatch"
  | "vehicle_not_approved"
  | "vehicle_not_eligible_for_service"
  | "vehicle_region_ineligible"
  | "passenger_capacity_exceeded"
  | "luggage_capacity_exceeded"
  | "vehicle_accessibility_mismatch"
  | "registration_not_valid_for_interval"
  | "insurance_not_valid_for_interval"
  | "commercial_authorization_missing"
  | "self_drive_authorization_missing"
  | "self_drive_provider_not_authorized"
  | "driver_required"
  | "driver_not_approved"
  | "driver_region_ineligible"
  | "driver_service_ineligible"
  | "driver_license_missing"
  | "driver_credential_not_valid_for_interval";

function credentialCovers(credential: Credential, interval: TimeInterval): boolean {
  return (
    credential.status === "valid" &&
    credential.expiresAtMs !== null &&
    Number.isSafeInteger(credential.expiresAtMs) &&
    credential.expiresAtMs > interval.endMs
  );
}

/** Checks one complete service interval. It does not perform live registry verification. */
export function evaluateEligibility(request: EligibilityRequest): readonly EligibilityFailure[] {
  const failures = new Set<EligibilityFailure>();
  if (!isValidInterval(request.interval)) failures.add("invalid_interval");
  if (
    !serviceCategoryContract(request.serviceCategory).fulfillmentModels.includes(
      request.fulfillment,
    )
  ) {
    failures.add("service_fulfillment_mismatch");
  }
  if (
    !Number.isSafeInteger(request.passengerCount) ||
    request.passengerCount <= 0 ||
    !Number.isSafeInteger(request.luggageCount) ||
    request.luggageCount < 0
  )
    failures.add("invalid_capacity_request");

  const vehicle = request.vehicle;
  if (vehicle.status !== "approved") failures.add("vehicle_not_approved");
  if (!vehicle.serviceCategories.includes(request.serviceCategory))
    failures.add("vehicle_not_eligible_for_service");
  if (!vehicle.serviceRegions.includes(request.serviceRegionId))
    failures.add("vehicle_region_ineligible");
  if (
    !Number.isSafeInteger(vehicle.passengerCapacity) ||
    request.passengerCount > vehicle.passengerCapacity
  ) {
    failures.add("passenger_capacity_exceeded");
  }
  if (
    !Number.isSafeInteger(vehicle.luggageCapacity) ||
    request.luggageCount > vehicle.luggageCapacity
  ) {
    failures.add("luggage_capacity_exceeded");
  }
  for (const feature of request.requiredAccessibilityFeatures ?? []) {
    if (!vehicle.accessibilityFeatures.includes(feature))
      failures.add("vehicle_accessibility_mismatch");
  }
  if (isValidInterval(request.interval)) {
    if (!credentialCovers(vehicle.registration, request.interval))
      failures.add("registration_not_valid_for_interval");
    if (!credentialCovers(vehicle.insurance, request.interval))
      failures.add("insurance_not_valid_for_interval");
  }

  if (request.fulfillment === "self_drive") {
    if (!vehicle.authorizedForSelfDrive) failures.add("self_drive_authorization_missing");
    if (request.driver) failures.add("driver_required");
    const provider = request.selfDriveProvider;
    if (
      !provider ||
      (provider.kind === "vehicle_owner"
        ? provider.userId !== vehicle.ownerUserId ||
          !provider.ownedVehicleIds.includes(vehicle.vehicleId)
        : !provider.activeFleetMembership ||
          provider.fleetId !== vehicle.fleetId ||
          !provider.assignedVehicleIds.includes(vehicle.vehicleId))
    ) {
      failures.add("self_drive_provider_not_authorized");
    }
  } else {
    if (!vehicle.authorizedForCommercialUse) failures.add("commercial_authorization_missing");
    const driver = request.driver;
    if (!driver) failures.add("driver_required");
    else {
      if (driver.status !== "approved") failures.add("driver_not_approved");
      if (!driver.serviceRegions.includes(request.serviceRegionId))
        failures.add("driver_region_ineligible");
      if (!driver.serviceCategories.includes(request.serviceCategory))
        failures.add("driver_service_ineligible");
      if (!driver.credentials.some((credential) => credential.kind === "drivers_license"))
        failures.add("driver_license_missing");
      if (
        isValidInterval(request.interval) &&
        driver.credentials.some((credential) => !credentialCovers(credential, request.interval))
      ) {
        failures.add("driver_credential_not_valid_for_interval");
      }
    }
  }
  return [...failures];
}

export type FleetCandidate = Readonly<{
  fleetId: string;
  status: "approved" | "draft" | "under_review" | "suspended" | "revoked";
  serviceRegions: readonly string[];
  serviceCategories: readonly ServiceCategory[];
  vehicleIds: readonly string[];
  driverIds: readonly string[];
  memberships: readonly Readonly<{
    userId: string;
    role: "fleet_owner" | "fleet_manager" | "dispatcher";
    active: boolean;
  }>[];
}>;

export type FleetAssignmentRequest = Readonly<{
  fulfillment: FulfillmentModel;
  serviceCategory: ServiceCategory;
  serviceRegionId: string;
  operatorUserId: string;
  vehicleId: string;
  driverId: string | null;
  fleet: FleetCandidate;
}>;

export type FleetAssignmentFailure =
  | "service_fulfillment_mismatch"
  | "fleet_not_approved"
  | "fleet_region_ineligible"
  | "fleet_service_ineligible"
  | "fleet_operator_not_active_member"
  | "vehicle_not_in_fleet"
  | "driver_required"
  | "driver_not_in_fleet"
  | "driver_not_allowed_for_self_drive";

/** Verifies assignment membership and fleet scope; resource eligibility is checked separately. */
export function evaluateFleetAssignment(
  request: FleetAssignmentRequest,
): readonly FleetAssignmentFailure[] {
  const failures = new Set<FleetAssignmentFailure>();
  if (
    !serviceCategoryContract(request.serviceCategory).fulfillmentModels.includes(
      request.fulfillment,
    ) ||
    request.fulfillment !== "fleet_dispatch"
  )
    failures.add("service_fulfillment_mismatch");
  if (request.fleet.status !== "approved") failures.add("fleet_not_approved");
  if (!request.fleet.serviceRegions.includes(request.serviceRegionId))
    failures.add("fleet_region_ineligible");
  if (!request.fleet.serviceCategories.includes(request.serviceCategory))
    failures.add("fleet_service_ineligible");
  if (
    !request.fleet.memberships.some(
      (membership) => membership.active && membership.userId === request.operatorUserId,
    )
  ) {
    failures.add("fleet_operator_not_active_member");
  }
  if (!request.fleet.vehicleIds.includes(request.vehicleId)) failures.add("vehicle_not_in_fleet");
  if (request.serviceCategory === "self_drive") {
    if (request.driverId !== null) failures.add("driver_not_allowed_for_self_drive");
  } else if (request.driverId === null) {
    failures.add("driver_required");
  } else if (!request.fleet.driverIds.includes(request.driverId)) {
    failures.add("driver_not_in_fleet");
  }
  return [...failures];
}
