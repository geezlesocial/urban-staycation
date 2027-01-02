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
  /** The server must derive this context from a verified session and accepted memberships. */
  userId: string;
  authenticated: boolean;
  privilegedSessionVerified: boolean;
  roles: readonly TransportationRole[];
  customerBookingIds: readonly string[];
  offeredBookingIds: readonly string[];
  assignedBookingIds: readonly string[];
  supportBookingIds: readonly string[];
  financialBookingIds: readonly string[];
  verificationCaseIds: readonly string[];
  fleetMemberships: readonly Readonly<{
    fleetId: string;
    role: "fleet_owner" | "fleet_manager" | "dispatcher";
    active: boolean;
  }> [];
}>;

export type TransportationResourceScope = Readonly<{
  bookingId?: string;
  verificationCaseId?: string;
  fleetId?: string;
  bookingFleetId?: string | null;
  bookingMode?: BookingMode;
  serviceWindowOpen?: boolean;
  consentGiven?: boolean;
}>;

/** Domain contract only. This does not authenticate callers or replace RLS/RPC checks. */
export function authorizeTransportationCapability(
  actor: TransportationVerifiedActor,
  capability: TransportationCapability,
  scope: TransportationResourceScope = {},
): boolean {
  if (!actor.authenticated || !actor.userId.trim()) return false;
  const has = (role: TransportationRole) => actor.roles.includes(role);
  const ownsBooking = scope.bookingId !== undefined && actor.customerBookingIds.includes(scope.bookingId);
  const assignedBooking = scope.bookingId !== undefined && actor.assignedBookingIds.includes(scope.bookingId);
  const offeredBooking = scope.bookingId !== undefined && actor.offeredBookingIds.includes(scope.bookingId);
  const supportBooking = scope.bookingId !== undefined && actor.supportBookingIds.includes(scope.bookingId);
  const financialBooking = scope.bookingId !== undefined && actor.financialBookingIds.includes(scope.bookingId);
  const activeFleetRole = scope.fleetId !== undefined && actor.fleetMemberships.some(
    (membership) => membership.active && membership.fleetId === scope.fleetId && scope.bookingFleetId === scope.fleetId,
  );
  const activeDispatcher = scope.fleetId !== undefined && actor.fleetMemberships.some(
    (membership) => membership.active && membership.fleetId === scope.fleetId &&
      scope.bookingFleetId === scope.fleetId &&
      ["fleet_owner", "fleet_manager", "dispatcher"].includes(membership.role),
  );

  switch (capability) {
    case "create_booking":
      return has("customer");
    case "read_booking":
      return ownsBooking || (assignedBooking && has("driver")) || activeFleetRole || (has("support") && supportBooking) ||
        (has("operations_manager") && scope.bookingId !== undefined) || has("platform_owner");
    case "accept_offer":
      return offeredBooking && has("driver");
    case "share_trip_location":
      return assignedBooking && has("driver") && scope.serviceWindowOpen === true && scope.consentGiven === true;
    case "manage_fleet_booking":
      return activeDispatcher;
    case "review_driver_application":
      return (has("verification_officer") && scope.verificationCaseId !== undefined &&
        actor.verificationCaseIds.includes(scope.verificationCaseId)) || has("platform_owner");
    case "review_vehicle_application":
      return (has("verification_officer") && scope.verificationCaseId !== undefined &&
        actor.verificationCaseIds.includes(scope.verificationCaseId)) || has("platform_owner");
    case "read_support_case":
      return (has("support") && supportBooking) || (has("operations_manager") && scope.bookingId !== undefined) || has("platform_owner");
    case "read_financial_summary":
      return (has("finance") && financialBooking) || (has("operations_manager") && scope.bookingId !== undefined) || has("platform_owner");
    case "manage_service_policy":
      return actor.privilegedSessionVerified && (has("operations_manager") || has("platform_owner"));
    case "activate_module":
      return actor.privilegedSessionVerified && has("platform_owner");
    case "read_trip_location":
      return scope.serviceWindowOpen === true && scope.consentGiven === true &&
        (ownsBooking || (assignedBooking && has("driver")) || activeFleetRole);
  }
}
