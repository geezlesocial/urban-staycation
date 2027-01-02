import type { BookingMode } from "./types";

export type TransportationRole =
  | "customer"
  | "driver"
  | "vehicle_owner"
  | "fleet_owner"
  | "fleet_manager"
  | "dispatcher"
  | "verification_officer"
  | "support"
  | "finance"
  | "operations_manager"
  | "platform_owner";

export type TransportationCapability =
  | "create_booking"
  | "read_booking"
  | "accept_offer"
  | "manage_provider_booking"
  | "manage_fleet_booking"
  | "review_driver_application"
  | "review_vehicle_application"
  | "read_support_case"
  | "read_financial_summary"
  | "manage_service_policy"
  | "activate_module"
  | "share_trip_location"
  | "read_trip_location";

export type TransportationVerifiedActor = Readonly<{
  /** These facts must be populated by the server from the verified session and current membership records. */
  userId: string;
  authenticated: boolean;
  contextSource: "verified_server_session";
  contextVerifiedAtMs: number;
  contextExpiresAtMs: number;
  membershipRevision: string;
  privilegedSessionVerified: boolean;
  roles: readonly TransportationRole[];
  customerBookingIds: readonly string[];
  offeredBookingIds: readonly string[];
  assignedBookingIds: readonly string[];
  operationsBookingIds: readonly string[];
  supportBookingIds: readonly string[];
  financialBookingIds: readonly string[];
  verificationCaseIds: readonly string[];
  ownedVehicleIds: readonly string[];
  fleetMemberships: readonly Readonly<{
    fleetId: string;
    role: "fleet_owner" | "fleet_manager" | "dispatcher";
    active: boolean;
    bookingIds: readonly string[];
    vehicleIds: readonly string[];
  }>[];
}>;

export type TransportationResourceScope = Readonly<{
  bookingId?: string;
  verificationCaseId?: string;
  fleetId?: string;
  bookingFleetId?: string | null;
  vehicleId?: string;
  bookingVehicleId?: string | null;
  bookingVehicleOwnerUserId?: string | null;
  bookingProviderUserId?: string | null;
  bookingMode?: BookingMode;
  serviceWindowOpen?: boolean;
  consentGiven?: boolean;
}>;

function activeContext(actor: TransportationVerifiedActor, nowMs: number): boolean {
  return (
    actor.authenticated === true &&
    actor.contextSource === "verified_server_session" &&
    typeof actor.userId === "string" &&
    actor.userId.trim().length > 0 &&
    typeof actor.membershipRevision === "string" &&
    actor.membershipRevision.trim().length > 0 &&
    Array.isArray(actor.roles) &&
    Array.isArray(actor.customerBookingIds) &&
    Array.isArray(actor.offeredBookingIds) &&
    Array.isArray(actor.assignedBookingIds) &&
    Array.isArray(actor.operationsBookingIds) &&
    Array.isArray(actor.supportBookingIds) &&
    Array.isArray(actor.financialBookingIds) &&
    Array.isArray(actor.verificationCaseIds) &&
    Array.isArray(actor.ownedVehicleIds) &&
    Array.isArray(actor.fleetMemberships) &&
    Number.isSafeInteger(nowMs) &&
    Number.isSafeInteger(actor.contextVerifiedAtMs) &&
    Number.isSafeInteger(actor.contextExpiresAtMs) &&
    actor.contextVerifiedAtMs <= nowMs &&
    nowMs < actor.contextExpiresAtMs
  );
}

function vehicleOwnerMatches(
  actor: TransportationVerifiedActor,
  scope: TransportationResourceScope,
): boolean {
  return (
    scope.bookingVehicleId !== undefined &&
    scope.bookingVehicleId !== null &&
    scope.vehicleId === scope.bookingVehicleId &&
    scope.bookingVehicleOwnerUserId === actor.userId &&
    scope.bookingProviderUserId === actor.userId &&
    actor.ownedVehicleIds.includes(scope.bookingVehicleId)
  );
}

function activeFleetMembership(
  actor: TransportationVerifiedActor,
  scope: TransportationResourceScope,
): boolean {
  if (!scope.bookingId || !scope.fleetId || scope.bookingFleetId !== scope.fleetId) return false;
  if (scope.vehicleId !== undefined && scope.bookingVehicleId !== scope.vehicleId) return false;
  return actor.fleetMemberships.some(
    (membership) =>
      membership.active === true &&
      membership.fleetId === scope.fleetId &&
      Array.isArray(membership.bookingIds) &&
      membership.bookingIds.includes(scope.bookingId!) &&
      Array.isArray(membership.vehicleIds) &&
      (scope.vehicleId === undefined || membership.vehicleIds.includes(scope.vehicleId)),
  );
}

/** Scope checks only. The caller must pass a fresh actor derived from server identity and membership data. */
export function authorizeTransportationCapability(
  actor: TransportationVerifiedActor,
  capability: TransportationCapability,
  nowMs: number,
  scope: TransportationResourceScope = {},
): boolean {
  if (!activeContext(actor, nowMs)) return false;
  const has = (role: TransportationRole) => actor.roles.includes(role);
  const ownsBooking =
    scope.bookingId !== undefined && actor.customerBookingIds.includes(scope.bookingId);
  const assignedBooking =
    scope.bookingId !== undefined && actor.assignedBookingIds.includes(scope.bookingId);
  const offeredBooking =
    scope.bookingId !== undefined && actor.offeredBookingIds.includes(scope.bookingId);
  const operationsBooking =
    scope.bookingId !== undefined && actor.operationsBookingIds.includes(scope.bookingId);
  const supportBooking =
    scope.bookingId !== undefined && actor.supportBookingIds.includes(scope.bookingId);
  const financialBooking =
    scope.bookingId !== undefined && actor.financialBookingIds.includes(scope.bookingId);
  const fleetMember = activeFleetMembership(actor, scope);
  const ownerOfBookingVehicle = vehicleOwnerMatches(actor, scope);

  switch (capability) {
    case "create_booking":
      return has("customer");
    case "read_booking":
      return (
        ownsBooking ||
        (assignedBooking && has("driver")) ||
        fleetMember ||
        ownerOfBookingVehicle ||
        (has("support") && supportBooking) ||
        (has("operations_manager") && operationsBooking)
      );
    case "accept_offer":
      return (
        offeredBooking &&
        (has("driver") ||
          (has("vehicle_owner") && ownerOfBookingVehicle) ||
          ((has("fleet_owner") || has("fleet_manager") || has("dispatcher")) && fleetMember))
      );
    case "manage_provider_booking":
      return (
        (assignedBooking && has("driver")) ||
        (has("vehicle_owner") && ownerOfBookingVehicle && assignedBooking) ||
        ((has("fleet_owner") || has("fleet_manager") || has("dispatcher")) &&
          fleetMember &&
          assignedBooking)
      );
    case "share_trip_location":
      return (
        assignedBooking &&
        has("driver") &&
        scope.serviceWindowOpen === true &&
        scope.consentGiven === true
      );
    case "manage_fleet_booking":
      return fleetMember && (has("fleet_owner") || has("fleet_manager") || has("dispatcher"));
    case "review_driver_application":
    case "review_vehicle_application":
      return (
        has("verification_officer") &&
        scope.verificationCaseId !== undefined &&
        actor.verificationCaseIds.includes(scope.verificationCaseId)
      );
    case "read_support_case":
      return has("support") && supportBooking;
    case "read_financial_summary":
      return has("finance") && financialBooking;
    case "manage_service_policy":
      return (
        actor.privilegedSessionVerified && (has("operations_manager") || has("platform_owner"))
      );
    case "activate_module":
      return actor.privilegedSessionVerified && has("platform_owner");
    case "read_trip_location":
      return (
        scope.serviceWindowOpen === true &&
        scope.consentGiven === true &&
        (ownsBooking || (assignedBooking && has("driver")) || fleetMember || ownerOfBookingVehicle)
      );
  }
}
