import type { BookingMode, BookingState, DisputeState, PaymentState } from "./types";

export type TransportationBooking = Readonly<{
  id: string;
  customerUserId: string;
  mode: BookingMode;
  fulfillment: "driver_and_vehicle" | "fleet_dispatch" | "self_drive";
  state: BookingState;
  paymentState: PaymentState;
  disputeState: DisputeState;
  offeredDriverId: string | null;
  assignedDriverId: string | null;
  acceptedByUserId: string | null;
  acceptedAmountMinor: number | null;
  acceptedCurrency: string | null;
  holdExpiresAtMs: number | null;
  pickupWindowStartMs: number;
  pickupWindowEndMs: number;
  verifiedDriverArrivalAtMs: number | null;
  verifiedDriverPresenceAtMs: number | null;
  version: number;
}>;

export type LifecycleActor =
  | Readonly<{ kind: "customer"; userId: string }>
  | Readonly<{ kind: "driver"; driverId: string; userId: string }>
  | Readonly<{ kind: "fleet_operator"; fleetId: string; userId: string }>
  | Readonly<{ kind: "vehicle_owner"; userId: string }>
  | Readonly<{ kind: "system"; userId: string }>
  | Readonly<{ kind: "payment_verifier"; userId: string }>
  | Readonly<{ kind: "support"; userId: string }>;

export type BookingAction =
  | "submit_request"
  | "offer_to_provider"
  | "provider_accept"
  | "provider_decline"
  | "expire_request"
  | "payment_started"
  | "payment_failed"
  | "payment_verified"
  | "begin_preparation"
  | "driver_departed"
  | "driver_arrived"
  | "begin_waiting"
  | "verify_passenger"
  | "start_trip"
  | "progress_trip"
  | "complete_trip"
  | "cancel_by_customer"
  | "cancel_by_provider"
  | "customer_no_show"
  | "driver_no_show"
  | "provider_no_show"
  | "open_dispute"
  | "resolve_dispute"
  | "close_booking";

export type BookingEvent = Readonly<{
  eventId: string;
  expectedVersion: number;
  action: BookingAction;
  actor: LifecycleActor;
}>;

export type TransitionEvidence = Readonly<{
  nowMs: number;
  holdResourcesAtomicallyReserved?: boolean;
  holdExpiresAtMs?: number;
  acceptedQuoteAmountMinor?: number;
  acceptedQuoteCurrency?: string;
  paymentProviderEventVerified?: boolean;
  verifiedPaymentEventId?: string;
  verifiedPaymentAmountMinor?: number;
  verifiedPaymentCurrency?: string;
  providerArrivalVerified?: boolean;
  gracePeriodMinutes?: number;
  disputeResolution?: "resolved_customer" | "resolved_provider" | "withdrawn";
}>;

export type TransitionResult =
  | Readonly<{ kind: "applied"; booking: TransportationBooking }>
  | Readonly<{ kind: "duplicate"; booking: TransportationBooking }>
  | Readonly<{
      kind: "rejected";
      reason:
        | "empty_event_id"
        | "stale_booking_version"
        | "invalid_clock"
        | "unauthorized_actor"
        | "invalid_state_transition"
        | "resource_hold_required"
        | "resource_hold_expired"
        | "verified_payment_required"
        | "payment_mismatch"
        | "invalid_accepted_quote"
        | "arrival_evidence_required"
        | "pickup_window_not_open"
        | "no_show_not_eligible"
        | "dispute_not_open"
        | "dispute_resolution_required"
        | "hold_deadline_invalid";
    }>;

function reject(reason: Extract<TransitionResult, { kind: "rejected" }>['reason']): TransitionResult {
  return { kind: "rejected", reason };
}

function ownsBooking(booking: TransportationBooking, actor: LifecycleActor): boolean {
  return actor.kind === "customer" && actor.userId === booking.customerUserId;
}

function isProviderActor(booking: TransportationBooking, actor: LifecycleActor): boolean {
  if (booking.fulfillment === "self_drive") return actor.kind === "fleet_operator" || actor.kind === "vehicle_owner";
  return actor.kind === "driver" && actor.driverId === booking.offeredDriverId;
}

function activeHold(booking: TransportationBooking, nowMs: number): boolean {
  return Number.isSafeInteger(booking.holdExpiresAtMs) && booking.holdExpiresAtMs !== null &&
    nowMs < booking.holdExpiresAtMs;
}

function copy(booking: TransportationBooking, patch: Partial<TransportationBooking>): TransportationBooking {
  return { ...booking, ...patch, version: booking.version + 1 };
}

/**
 * Pure transition guard. The persistence adapter must atomically enforce version checks,
 * event-id uniqueness and inventory constraints before accepting this result.
 */
export function applyBookingEvent(
  booking: TransportationBooking,
  event: BookingEvent,
  evidence: TransitionEvidence,
  previouslyAppliedEventIds: readonly string[] = [],
): TransitionResult {
  if (!event.eventId.trim()) return reject("empty_event_id");
  if (previouslyAppliedEventIds.includes(event.eventId)) return { kind: "duplicate", booking };
  if (event.expectedVersion !== booking.version) return reject("stale_booking_version");
  if (!Number.isSafeInteger(evidence.nowMs)) return reject("invalid_clock");
  const { actor, action } = event;

  if (action === "submit_request") {
    if (!ownsBooking(booking, actor)) return reject("unauthorized_actor");
    if (booking.state !== "draft") return reject("invalid_state_transition");
    return { kind: "applied", booking: copy(booking, { state: "requested", paymentState: "blocked_until_acceptance" }) };
  }
  if (action === "offer_to_provider") {
    if (actor.kind !== "system" && actor.kind !== "fleet_operator") return reject("unauthorized_actor");
    if (booking.state !== "requested" && booking.state !== "driver_declined" && booking.state !== "request_expired") {
      return reject("invalid_state_transition");
    }
    if (booking.fulfillment !== "self_drive" && (!booking.offeredDriverId || !booking.offeredDriverId.trim())) {
      return reject("unauthorized_actor");
    }
    return { kind: "applied", booking: copy(booking, { state: "awaiting_driver_response" }) };
  }
  if (action === "provider_accept") {
    if (!isProviderActor(booking, actor)) return reject("unauthorized_actor");
    if (booking.state !== "awaiting_driver_response") return reject("invalid_state_transition");
    if (evidence.holdResourcesAtomicallyReserved !== true) return reject("resource_hold_required");
    if (!Number.isSafeInteger(evidence.holdExpiresAtMs) || evidence.holdExpiresAtMs === undefined) {
      return reject("hold_deadline_invalid");
    }
    if (evidence.holdExpiresAtMs <= evidence.nowMs) return reject("resource_hold_expired");
    if (!Number.isSafeInteger(evidence.acceptedQuoteAmountMinor) || evidence.acceptedQuoteAmountMinor === undefined ||
        evidence.acceptedQuoteAmountMinor < 0 || !evidence.acceptedQuoteCurrency ||
        !/^[A-Z]{3}$/.test(evidence.acceptedQuoteCurrency)) return reject("invalid_accepted_quote");
    return {
      kind: "applied",
      booking: copy(booking, {
        state: "driver_accepted",
        paymentState: "awaiting_payment",
        assignedDriverId: actor.kind === "driver" ? actor.driverId : null,
        acceptedByUserId: actor.userId,
        acceptedAmountMinor: evidence.acceptedQuoteAmountMinor,
        acceptedCurrency: evidence.acceptedQuoteCurrency,
        holdExpiresAtMs: evidence.holdExpiresAtMs,
      }),
    };
  }
  if (action === "provider_decline") {
    if (!isProviderActor(booking, actor)) return reject("unauthorized_actor");
    if (booking.state !== "awaiting_driver_response") return reject("invalid_state_transition");
    return { kind: "applied", booking: copy(booking, { state: "driver_declined" }) };
  }
  if (action === "expire_request") {
    if (actor.kind !== "system") return reject("unauthorized_actor");
    if (booking.state !== "requested" && booking.state !== "awaiting_driver_response" && booking.state !== "driver_accepted") {
      return reject("invalid_state_transition");
    }
    if (booking.state === "driver_accepted" && activeHold(booking, evidence.nowMs)) return reject("invalid_state_transition");
    return { kind: "applied", booking: copy(booking, { state: "request_expired", paymentState: "failed", holdExpiresAtMs: null }) };
  }
  if (action === "payment_started") {
    if (actor.kind !== "customer" || !ownsBooking(booking, actor)) return reject("unauthorized_actor");
    if (booking.state !== "driver_accepted" ||
        (booking.paymentState !== "awaiting_payment" && booking.paymentState !== "failed")) {
      return reject("invalid_state_transition");
    }
    if (!activeHold(booking, evidence.nowMs)) return reject("resource_hold_expired");
    return { kind: "applied", booking: copy(booking, { paymentState: "processing" }) };
  }
  if (action === "payment_failed") {
    if (actor.kind !== "payment_verifier" || evidence.paymentProviderEventVerified !== true) {
      return reject("verified_payment_required");
    }
    if (booking.state !== "driver_accepted" || booking.paymentState !== "processing") return reject("invalid_state_transition");
    return { kind: "applied", booking: copy(booking, { paymentState: "failed" }) };
  }
  if (action === "payment_verified") {
    if (actor.kind !== "payment_verifier" || evidence.paymentProviderEventVerified !== true ||
        !evidence.verifiedPaymentEventId?.trim()) return reject("verified_payment_required");
    if (booking.state !== "driver_accepted" || booking.paymentState !== "processing") {
      return reject("invalid_state_transition");
    }
    if (!activeHold(booking, evidence.nowMs)) return reject("resource_hold_expired");
    if (booking.acceptedAmountMinor === null || booking.acceptedCurrency === null ||
        evidence.verifiedPaymentAmountMinor !== booking.acceptedAmountMinor ||
        evidence.verifiedPaymentCurrency !== booking.acceptedCurrency) return reject("payment_mismatch");
    return { kind: "applied", booking: copy(booking, { state: "confirmed", paymentState: "paid" }) };
  }

  const assignedDriver = actor.kind === "driver" && actor.driverId === booking.assignedDriverId;
  const provider = assignedDriver || (booking.fulfillment === "self_drive" &&
    (actor.kind === "fleet_operator" || actor.kind === "vehicle_owner"));
  const providerActions: readonly BookingAction[] = [
    "begin_preparation", "driver_departed", "driver_arrived", "begin_waiting", "verify_passenger",
    "start_trip", "progress_trip", "complete_trip", "cancel_by_provider",
  ];
  if (providerActions.includes(action) && !provider) return reject("unauthorized_actor");
  if (action === "cancel_by_customer" && !ownsBooking(booking, actor)) return reject("unauthorized_actor");
  if (action === "close_booking" && actor.kind !== "system" && actor.kind !== "support") return reject("unauthorized_actor");
  const bookingParty = ownsBooking(booking, actor) || assignedDriver ||
    (booking.fulfillment === "self_drive" && (actor.kind === "fleet_operator" || actor.kind === "vehicle_owner"));
  if (action === "open_dispute" && !bookingParty) return reject("unauthorized_actor");

  switch (action) {
    case "begin_preparation":
      if (booking.state !== "confirmed") return reject("invalid_state_transition");
      return { kind: "applied", booking: copy(booking, { state: "driver_preparing" }) };
    case "driver_departed":
      if (booking.state !== "driver_preparing" && booking.state !== "confirmed") return reject("invalid_state_transition");
      return { kind: "applied", booking: copy(booking, { state: "driver_en_route" }) };
    case "driver_arrived":
      if (booking.state !== "driver_en_route" && booking.state !== "driver_preparing" && booking.state !== "confirmed") {
        return reject("invalid_state_transition");
      }
      if (evidence.providerArrivalVerified !== true) return reject("arrival_evidence_required");
      return { kind: "applied", booking: copy(booking, { state: "driver_arrived", verifiedDriverArrivalAtMs: evidence.nowMs }) };
    case "begin_waiting":
      if (booking.state !== "driver_arrived") return reject("invalid_state_transition");
      if (!Number.isSafeInteger(booking.verifiedDriverArrivalAtMs) || booking.verifiedDriverArrivalAtMs === null ||
          evidence.nowMs < booking.pickupWindowStartMs || booking.verifiedDriverArrivalAtMs > booking.pickupWindowEndMs) {
        return reject("pickup_window_not_open");
      }
      if (evidence.providerArrivalVerified !== true) return reject("arrival_evidence_required");
      return { kind: "applied", booking: copy(booking, {
        state: "waiting_for_passenger",
        verifiedDriverPresenceAtMs: evidence.nowMs,
      }) };
    case "verify_passenger":
      if (booking.state !== "driver_arrived" && booking.state !== "waiting_for_passenger") return reject("invalid_state_transition");
      return { kind: "applied", booking: copy(booking, { state: "passenger_verified" }) };
    case "start_trip":
      if (booking.state !== "passenger_verified") return reject("invalid_state_transition");
      return { kind: "applied", booking: copy(booking, { state: "trip_started" }) };
    case "progress_trip":
      if (booking.state !== "trip_started") return reject("invalid_state_transition");
      return { kind: "applied", booking: copy(booking, { state: "trip_in_progress" }) };
    case "complete_trip":
      if (booking.state !== "trip_started" && booking.state !== "trip_in_progress") return reject("invalid_state_transition");
      return { kind: "applied", booking: copy(booking, { state: "trip_completed" }) };
    case "cancel_by_customer":
      if (["draft", "requested", "awaiting_driver_response", "driver_accepted", "confirmed", "driver_preparing", "driver_en_route"].includes(booking.state)) {
        return { kind: "applied", booking: copy(booking, { state: "customer_cancelled" }) };
      }
      return reject("invalid_state_transition");
    case "cancel_by_provider":
      if (["confirmed", "driver_preparing", "driver_en_route", "driver_arrived"].includes(booking.state)) {
        return { kind: "applied", booking: copy(booking, { state: "driver_cancelled" }) };
      }
      return reject("invalid_state_transition");
    case "customer_no_show": {
      if (!provider && actor.kind !== "support") return reject("unauthorized_actor");
      if (booking.state !== "waiting_for_passenger" || booking.verifiedDriverPresenceAtMs === null ||
          booking.verifiedDriverPresenceAtMs < booking.pickupWindowStartMs ||
          booking.verifiedDriverPresenceAtMs > booking.pickupWindowEndMs ||
          !Number.isSafeInteger(evidence.gracePeriodMinutes) || evidence.gracePeriodMinutes === undefined || evidence.gracePeriodMinutes < 0 ||
          evidence.nowMs < Math.max(booking.pickupWindowEndMs, booking.verifiedDriverPresenceAtMs) + evidence.gracePeriodMinutes * 60_000) {
        return reject("no_show_not_eligible");
      }
      return { kind: "applied", booking: copy(booking, { state: "customer_no_show" }) };
    }
    case "driver_no_show":
      if (booking.fulfillment === "self_drive" || (!ownsBooking(booking, actor) && actor.kind !== "support")) {
        return reject("unauthorized_actor");
      }
      if (booking.state !== "confirmed" && booking.state !== "driver_preparing" && booking.state !== "driver_en_route") {
        return reject("invalid_state_transition");
      }
      if (booking.verifiedDriverPresenceAtMs !== null || !Number.isSafeInteger(evidence.gracePeriodMinutes) ||
          evidence.gracePeriodMinutes === undefined || evidence.gracePeriodMinutes < 0 ||
          evidence.nowMs < booking.pickupWindowEndMs + evidence.gracePeriodMinutes * 60_000) return reject("no_show_not_eligible");
      return { kind: "applied", booking: copy(booking, { state: "driver_no_show" }) };
    case "provider_no_show":
      if (booking.fulfillment !== "self_drive" || (!ownsBooking(booking, actor) && actor.kind !== "support")) {
        return reject("unauthorized_actor");
      }
      if (booking.state !== "confirmed" && booking.state !== "driver_preparing" && booking.state !== "driver_en_route") {
        return reject("invalid_state_transition");
      }
      if (booking.verifiedDriverPresenceAtMs !== null || !Number.isSafeInteger(evidence.gracePeriodMinutes) ||
          evidence.gracePeriodMinutes === undefined || evidence.gracePeriodMinutes < 0 ||
          evidence.nowMs < booking.pickupWindowEndMs + evidence.gracePeriodMinutes * 60_000) return reject("no_show_not_eligible");
      return { kind: "applied", booking: copy(booking, { state: "provider_no_show" }) };
    case "open_dispute":
      if (booking.disputeState !== "none") return reject("invalid_state_transition");
      if (!["trip_completed", "customer_cancelled", "driver_cancelled", "customer_no_show", "driver_no_show", "provider_no_show"].includes(booking.state)) {
        return reject("invalid_state_transition");
      }
      return { kind: "applied", booking: copy(booking, { disputeState: "open" }) };
    case "resolve_dispute":
      if (actor.kind !== "support") return reject("unauthorized_actor");
      if (booking.disputeState !== "open" && booking.disputeState !== "under_review") return reject("dispute_not_open");
      if (!evidence.disputeResolution) return reject("dispute_resolution_required");
      return { kind: "applied", booking: copy(booking, { disputeState: evidence.disputeResolution }) };
    case "close_booking":
      if (booking.state !== "trip_completed" && booking.state !== "customer_cancelled" &&
          booking.state !== "driver_cancelled" && booking.state !== "customer_no_show" &&
          booking.state !== "driver_no_show" && booking.state !== "provider_no_show") {
        return reject("invalid_state_transition");
      }
      if (booking.disputeState === "open" || booking.disputeState === "under_review") return reject("dispute_not_open");
      return { kind: "applied", booking: copy(booking, { state: "closed" }) };
    default:
      return reject("invalid_state_transition");
  }
}
