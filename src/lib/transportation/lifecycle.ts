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
  offeredFleetId: string | null;
  assignedFleetId: string | null;
  offeredVehicleId: string | null;
  offeredVehicleOwnerUserId: string | null;
  allocatedVehicleId: string | null;
  allocatedVehicleOwnerUserId: string | null;
  offerExpiresAtMs: number | null;
  acceptedByUserId: string | null;
  acceptedAmountMinor: number | null;
  acceptedCurrency: string | null;
  holdExpiresAtMs: number | null;
  paymentDeadlineMs: number | null;
  paymentAttemptId: string | null;
  paymentStartedAtMs: number | null;
  pickupWindowStartMs: number;
  pickupWindowEndMs: number;
  preparationWindowOpensAtMs: number;
  dispatchWindowOpensAtMs: number;
  serviceWindowStartMs: number;
  serviceWindowEndMs: number;
  verifiedDriverArrivalAtMs: number | null;
  verifiedDriverPresenceAtMs: number | null;
  actualDriverDepartedAtMs: number | null;
  passengerVerificationReference: string | null;
  passengerVerifiedAtMs: number | null;
  actualServiceStartedAtMs: number | null;
  actualServiceCompletedAtMs: number | null;
  version: number;
}>;

type ServerActorContext = Readonly<{
  /** The server derives this context from a verified identity and current authorization records. */
  contextSource: "verified_server_context";
  contextVerifiedAtMs: number;
  contextExpiresAtMs: number;
  membershipRevision: string;
  authorizedBookingIds: readonly string[];
}>;

export type LifecycleActor =
  | (ServerActorContext & Readonly<{ kind: "customer"; userId: string }>)
  | (ServerActorContext & Readonly<{ kind: "driver"; driverId: string; userId: string }>)
  | (ServerActorContext &
      Readonly<{
        kind: "fleet_operator";
        fleetId: string;
        userId: string;
        activeFleetIds: readonly string[];
        vehicleIds: readonly string[];
      }>)
  | (ServerActorContext &
      Readonly<{ kind: "vehicle_owner"; userId: string; ownedVehicleIds: readonly string[] }>)
  | (ServerActorContext & Readonly<{ kind: "system"; userId: string }>)
  | (ServerActorContext & Readonly<{ kind: "payment_verifier"; userId: string }>)
  | (ServerActorContext & Readonly<{ kind: "support"; userId: string }>);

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
  offerExpiresAtMs?: number;
  paymentDeadlineMs?: number;
  paymentAttemptId?: string;
  allocatedDriverId?: string | null;
  allocatedFleetId?: string | null;
  allocatedVehicleId?: string;
  allocatedVehicleOwnerUserId?: string | null;
  acceptedQuoteAmountMinor?: number;
  acceptedQuoteCurrency?: string;
  paymentProviderEventVerified?: boolean;
  verifiedPaymentEventId?: string;
  verifiedPaymentBookingId?: string;
  verifiedPaymentAttemptId?: string;
  verifiedPaymentAtMs?: number;
  verifiedPaymentAmountMinor?: number;
  verifiedPaymentCurrency?: string;
  providerArrivalVerified?: boolean;
  passengerIdentityVerified?: boolean;
  verifiedPassengerUserId?: string;
  passengerVerificationReference?: string;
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
        | "invalid_booking_schedule"
        | "unauthorized_actor"
        | "invalid_state_transition"
        | "resource_hold_required"
        | "resource_hold_expired"
        | "offer_expired"
        | "offer_deadline_invalid"
        | "payment_deadline_expired"
        | "payment_attempt_required"
        | "stale_payment_event"
        | "verified_payment_required"
        | "payment_mismatch"
        | "invalid_accepted_quote"
        | "arrival_evidence_required"
        | "passenger_verification_required"
        | "service_window_not_open"
        | "preparation_window_not_open"
        | "dispatch_window_not_open"
        | "pickup_window_not_open"
        | "no_show_not_eligible"
        | "dispute_not_open"
        | "dispute_resolution_required"
        | "hold_deadline_invalid";
    }>;

function reject(
  reason: Extract<TransitionResult, { kind: "rejected" }>["reason"],
): TransitionResult {
  return { kind: "rejected", reason };
}

function currentServerContext(
  actor: LifecycleActor,
  booking: TransportationBooking,
  nowMs: number,
): boolean {
  return (
    actor.contextSource === "verified_server_context" &&
    typeof actor.userId === "string" &&
    actor.userId.trim().length > 0 &&
    Array.isArray(actor.authorizedBookingIds) &&
    actor.authorizedBookingIds.includes(booking.id) &&
    typeof actor.membershipRevision === "string" &&
    actor.membershipRevision.trim().length > 0 &&
    Number.isSafeInteger(actor.contextVerifiedAtMs) &&
    Number.isSafeInteger(actor.contextExpiresAtMs) &&
    actor.contextVerifiedAtMs <= nowMs &&
    nowMs < actor.contextExpiresAtMs
  );
}

function validBookingSchedule(booking: TransportationBooking): boolean {
  const times = [
    booking.pickupWindowStartMs,
    booking.pickupWindowEndMs,
    booking.preparationWindowOpensAtMs,
    booking.dispatchWindowOpensAtMs,
    booking.serviceWindowStartMs,
    booking.serviceWindowEndMs,
  ];
  return (
    times.every(Number.isSafeInteger) &&
    booking.pickupWindowEndMs > booking.pickupWindowStartMs &&
    booking.preparationWindowOpensAtMs <= booking.pickupWindowStartMs &&
    booking.dispatchWindowOpensAtMs <= booking.serviceWindowStartMs &&
    booking.serviceWindowStartMs >= booking.pickupWindowStartMs &&
    booking.serviceWindowStartMs <= booking.pickupWindowEndMs &&
    booking.serviceWindowEndMs > booking.serviceWindowStartMs
  );
}

function ownsBooking(
  booking: TransportationBooking,
  actor: LifecycleActor,
  nowMs: number,
): boolean {
  return (
    currentServerContext(actor, booking, nowMs) &&
    actor.kind === "customer" &&
    actor.userId === booking.customerUserId
  );
}

function isOfferProvider(
  booking: TransportationBooking,
  actor: LifecycleActor,
  nowMs: number,
): boolean {
  if (!currentServerContext(actor, booking, nowMs)) return false;
  if (booking.fulfillment === "driver_and_vehicle") {
    return actor.kind === "driver" && actor.driverId === booking.offeredDriverId;
  }
  if (booking.fulfillment === "fleet_dispatch") {
    return (
      actor.kind === "fleet_operator" &&
      actor.fleetId === booking.offeredFleetId &&
      Array.isArray(actor.activeFleetIds) &&
      actor.activeFleetIds.includes(actor.fleetId)
    );
  }
  if (actor.kind === "vehicle_owner") {
    return (
      actor.userId === booking.offeredVehicleOwnerUserId &&
      booking.offeredVehicleId !== null &&
      Array.isArray(actor.ownedVehicleIds) &&
      actor.ownedVehicleIds.includes(booking.offeredVehicleId)
    );
  }
  return (
    actor.kind === "fleet_operator" &&
    actor.fleetId === booking.offeredFleetId &&
    Array.isArray(actor.activeFleetIds) &&
    actor.activeFleetIds.includes(actor.fleetId) &&
    booking.offeredVehicleId !== null &&
    Array.isArray(actor.vehicleIds) &&
    actor.vehicleIds.includes(booking.offeredVehicleId)
  );
}

function isAssignedProvider(
  booking: TransportationBooking,
  actor: LifecycleActor,
  nowMs: number,
): boolean {
  if (!currentServerContext(actor, booking, nowMs)) return false;
  if (actor.kind === "driver") return actor.driverId === booking.assignedDriverId;
  if (actor.kind === "fleet_operator") {
    return (
      booking.assignedFleetId !== null &&
      actor.fleetId === booking.assignedFleetId &&
      Array.isArray(actor.activeFleetIds) &&
      actor.activeFleetIds.includes(actor.fleetId) &&
      booking.allocatedVehicleId !== null &&
      Array.isArray(actor.vehicleIds) &&
      actor.vehicleIds.includes(booking.allocatedVehicleId)
    );
  }
  if (actor.kind === "vehicle_owner") {
    return (
      booking.fulfillment === "self_drive" &&
      booking.allocatedVehicleId !== null &&
      actor.userId === booking.allocatedVehicleOwnerUserId &&
      Array.isArray(actor.ownedVehicleIds) &&
      actor.ownedVehicleIds.includes(booking.allocatedVehicleId)
    );
  }
  return false;
}

function actionActorIsAuthorized(
  booking: TransportationBooking,
  action: BookingAction,
  actor: LifecycleActor,
  nowMs: number,
): boolean {
  const provider = isAssignedProvider(booking, actor, nowMs);
  const customer = ownsBooking(booking, actor, nowMs);
  const scopedSupport = actor.kind === "support" && actor.authorizedBookingIds.includes(booking.id);
  switch (action) {
    case "submit_request":
    case "payment_started":
    case "cancel_by_customer":
      return customer;
    case "offer_to_provider":
      return actor.kind === "system" || isOfferProvider(booking, actor, nowMs);
    case "provider_accept":
    case "provider_decline":
      return isOfferProvider(booking, actor, nowMs);
    case "expire_request":
      return actor.kind === "system";
    case "payment_failed":
    case "payment_verified":
      return actor.kind === "payment_verifier";
    case "begin_preparation":
    case "driver_departed":
    case "driver_arrived":
    case "begin_waiting":
    case "verify_passenger":
    case "start_trip":
    case "progress_trip":
    case "complete_trip":
    case "cancel_by_provider":
    case "customer_no_show":
      return provider || (action === "customer_no_show" && scopedSupport);
    case "driver_no_show":
      return booking.fulfillment !== "self_drive" && (customer || scopedSupport);
    case "provider_no_show":
      return booking.fulfillment === "self_drive" && (customer || scopedSupport);
    case "open_dispute":
      return customer || provider;
    case "resolve_dispute":
      return scopedSupport;
    case "close_booking":
      return actor.kind === "system" || scopedSupport;
  }
}

function activeHold(booking: TransportationBooking, nowMs: number): boolean {
  return (
    Number.isSafeInteger(booking.holdExpiresAtMs) &&
    booking.holdExpiresAtMs !== null &&
    nowMs < booking.holdExpiresAtMs
  );
}

function isCurrentPaymentEvent(
  booking: TransportationBooking,
  evidence: TransitionEvidence,
): boolean {
  return (
    Boolean(evidence.verifiedPaymentEventId?.trim()) &&
    evidence.verifiedPaymentBookingId === booking.id &&
    booking.paymentAttemptId !== null &&
    evidence.verifiedPaymentAttemptId === booking.paymentAttemptId &&
    Number.isSafeInteger(evidence.verifiedPaymentAtMs) &&
    evidence.verifiedPaymentAtMs! <= evidence.nowMs
  );
}

function copy(
  booking: TransportationBooking,
  patch: Partial<TransportationBooking>,
): TransportationBooking {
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
  if (!Number.isSafeInteger(evidence.nowMs)) return reject("invalid_clock");
  if (!validBookingSchedule(booking)) return reject("invalid_booking_schedule");
  if (!currentServerContext(event.actor, booking, evidence.nowMs))
    return reject("unauthorized_actor");
  if (typeof event.eventId !== "string" || !event.eventId.trim()) return reject("empty_event_id");
  if (!actionActorIsAuthorized(booking, event.action, event.actor, evidence.nowMs))
    return reject("unauthorized_actor");
  if (previouslyAppliedEventIds.includes(event.eventId)) return { kind: "duplicate", booking };
  if (event.expectedVersion !== booking.version) return reject("stale_booking_version");
  const { actor, action } = event;

  if (action === "submit_request") {
    if (!ownsBooking(booking, actor, evidence.nowMs)) return reject("unauthorized_actor");
    if (booking.state !== "draft") return reject("invalid_state_transition");
    return {
      kind: "applied",
      booking: copy(booking, { state: "requested", paymentState: "blocked_until_acceptance" }),
    };
  }
  if (action === "offer_to_provider") {
    if (actor.kind !== "system" && !isOfferProvider(booking, actor, evidence.nowMs))
      return reject("unauthorized_actor");
    if (
      booking.state !== "requested" &&
      booking.state !== "driver_declined" &&
      booking.state !== "request_expired"
    ) {
      return reject("invalid_state_transition");
    }
    if (
      !Number.isSafeInteger(evidence.offerExpiresAtMs) ||
      evidence.offerExpiresAtMs === undefined ||
      evidence.offerExpiresAtMs <= evidence.nowMs ||
      (booking.mode === "prebook" && evidence.offerExpiresAtMs > booking.pickupWindowStartMs)
    ) {
      return reject("offer_deadline_invalid");
    }
    if (
      booking.fulfillment === "driver_and_vehicle" &&
      (!booking.offeredDriverId || !booking.offeredDriverId.trim())
    ) {
      return reject("unauthorized_actor");
    }
    if (
      (booking.fulfillment === "fleet_dispatch" || booking.fulfillment === "self_drive") &&
      !booking.offeredFleetId &&
      (!booking.offeredVehicleOwnerUserId || !booking.offeredVehicleId)
    ) {
      return reject("unauthorized_actor");
    }
    return {
      kind: "applied",
      booking: copy(booking, {
        state: "awaiting_driver_response",
        offerExpiresAtMs: evidence.offerExpiresAtMs,
      }),
    };
  }
  if (action === "provider_accept") {
    if (!isOfferProvider(booking, actor, evidence.nowMs)) return reject("unauthorized_actor");
    if (booking.state !== "awaiting_driver_response") return reject("invalid_state_transition");
    if (booking.offerExpiresAtMs === null || evidence.nowMs >= booking.offerExpiresAtMs)
      return reject("offer_expired");
    if (evidence.holdResourcesAtomicallyReserved !== true) return reject("resource_hold_required");
    if (!Number.isSafeInteger(evidence.holdExpiresAtMs) || evidence.holdExpiresAtMs === undefined) {
      return reject("hold_deadline_invalid");
    }
    if (evidence.holdExpiresAtMs <= evidence.nowMs) return reject("resource_hold_expired");
    if (
      !Number.isSafeInteger(evidence.paymentDeadlineMs) ||
      evidence.paymentDeadlineMs === undefined ||
      evidence.paymentDeadlineMs <= evidence.nowMs ||
      evidence.paymentDeadlineMs > evidence.holdExpiresAtMs
    ) {
      return reject("hold_deadline_invalid");
    }
    if (!evidence.allocatedVehicleId?.trim()) return reject("resource_hold_required");
    let assignedDriverId: string | null = null;
    let assignedFleetId: string | null = null;
    if (booking.fulfillment === "driver_and_vehicle") {
      if (actor.kind !== "driver" || evidence.allocatedDriverId !== actor.driverId)
        return reject("unauthorized_actor");
      assignedDriverId = actor.driverId;
    } else if (booking.fulfillment === "fleet_dispatch") {
      if (
        actor.kind !== "fleet_operator" ||
        evidence.allocatedFleetId !== actor.fleetId ||
        evidence.allocatedDriverId === null ||
        evidence.allocatedDriverId === undefined ||
        !evidence.allocatedDriverId.trim() ||
        !actor.vehicleIds.includes(evidence.allocatedVehicleId) ||
        (booking.offeredVehicleId !== null &&
          booking.offeredVehicleId !== evidence.allocatedVehicleId)
      ) {
        return reject("unauthorized_actor");
      }
      assignedDriverId = evidence.allocatedDriverId;
      assignedFleetId = actor.fleetId;
    } else {
      if (evidence.allocatedDriverId !== null) return reject("unauthorized_actor");
      if (actor.kind === "vehicle_owner") {
        if (
          actor.userId !== booking.offeredVehicleOwnerUserId ||
          evidence.allocatedVehicleId !== booking.offeredVehicleId ||
          !actor.ownedVehicleIds.includes(evidence.allocatedVehicleId) ||
          evidence.allocatedVehicleOwnerUserId !== actor.userId ||
          evidence.allocatedFleetId !== null
        ) {
          return reject("unauthorized_actor");
        }
      } else if (actor.kind === "fleet_operator") {
        if (
          evidence.allocatedFleetId !== actor.fleetId ||
          !actor.vehicleIds.includes(evidence.allocatedVehicleId) ||
          (booking.offeredVehicleId !== null &&
            booking.offeredVehicleId !== evidence.allocatedVehicleId)
        ) {
          return reject("unauthorized_actor");
        }
        assignedFleetId = actor.fleetId;
      } else {
        return reject("unauthorized_actor");
      }
    }
    if (
      !Number.isSafeInteger(evidence.acceptedQuoteAmountMinor) ||
      evidence.acceptedQuoteAmountMinor === undefined ||
      evidence.acceptedQuoteAmountMinor < 0 ||
      !evidence.acceptedQuoteCurrency ||
      !/^[A-Z]{3}$/.test(evidence.acceptedQuoteCurrency)
    )
      return reject("invalid_accepted_quote");
    return {
      kind: "applied",
      booking: copy(booking, {
        state: "driver_accepted",
        paymentState: "awaiting_payment",
        assignedDriverId,
        assignedFleetId,
        allocatedVehicleId: evidence.allocatedVehicleId,
        allocatedVehicleOwnerUserId: evidence.allocatedVehicleOwnerUserId ?? null,
        acceptedByUserId: actor.userId,
        acceptedAmountMinor: evidence.acceptedQuoteAmountMinor,
        acceptedCurrency: evidence.acceptedQuoteCurrency,
        holdExpiresAtMs: evidence.holdExpiresAtMs,
        paymentDeadlineMs: evidence.paymentDeadlineMs,
        offerExpiresAtMs: null,
      }),
    };
  }
  if (action === "provider_decline") {
    if (!isOfferProvider(booking, actor, evidence.nowMs)) return reject("unauthorized_actor");
    if (booking.state !== "awaiting_driver_response") return reject("invalid_state_transition");
    if (booking.offerExpiresAtMs === null || evidence.nowMs >= booking.offerExpiresAtMs)
      return reject("offer_expired");
    return { kind: "applied", booking: copy(booking, { state: "driver_declined" }) };
  }
  if (action === "expire_request") {
    if (actor.kind !== "system") return reject("unauthorized_actor");
    if (
      booking.state !== "requested" &&
      booking.state !== "awaiting_driver_response" &&
      booking.state !== "driver_accepted"
    ) {
      return reject("invalid_state_transition");
    }
    if (
      booking.state === "awaiting_driver_response" &&
      (booking.offerExpiresAtMs === null || evidence.nowMs < booking.offerExpiresAtMs)
    )
      return reject("invalid_state_transition");
    if (booking.state === "driver_accepted" && activeHold(booking, evidence.nowMs))
      return reject("invalid_state_transition");
    return {
      kind: "applied",
      booking: copy(booking, {
        state: "request_expired",
        paymentState: "failed",
        holdExpiresAtMs: null,
        offerExpiresAtMs: null,
      }),
    };
  }
  if (action === "payment_started") {
    if (actor.kind !== "customer" || !ownsBooking(booking, actor, evidence.nowMs))
      return reject("unauthorized_actor");
    if (
      booking.state !== "driver_accepted" ||
      (booking.paymentState !== "awaiting_payment" && booking.paymentState !== "failed")
    ) {
      return reject("invalid_state_transition");
    }
    if (!activeHold(booking, evidence.nowMs)) return reject("resource_hold_expired");
    if (booking.paymentDeadlineMs === null || evidence.nowMs >= booking.paymentDeadlineMs)
      return reject("payment_deadline_expired");
    if (!evidence.paymentAttemptId?.trim()) return reject("payment_attempt_required");
    return {
      kind: "applied",
      booking: copy(booking, {
        paymentState: "processing",
        paymentAttemptId: evidence.paymentAttemptId,
        paymentStartedAtMs: evidence.nowMs,
      }),
    };
  }
  if (action === "payment_failed") {
    if (actor.kind !== "payment_verifier" || evidence.paymentProviderEventVerified !== true) {
      return reject("verified_payment_required");
    }
    if (booking.state !== "driver_accepted" || booking.paymentState !== "processing")
      return reject("invalid_state_transition");
    if (!isCurrentPaymentEvent(booking, evidence)) return reject("stale_payment_event");
    return { kind: "applied", booking: copy(booking, { paymentState: "failed" }) };
  }
  if (action === "payment_verified") {
    if (
      actor.kind !== "payment_verifier" ||
      evidence.paymentProviderEventVerified !== true ||
      !evidence.verifiedPaymentEventId?.trim() ||
      !Number.isSafeInteger(evidence.verifiedPaymentAtMs)
    ) {
      return reject("verified_payment_required");
    }
    if (booking.state !== "driver_accepted" || booking.paymentState !== "processing") {
      return reject("invalid_state_transition");
    }
    if (!activeHold(booking, evidence.nowMs)) return reject("resource_hold_expired");
    if (!isCurrentPaymentEvent(booking, evidence)) return reject("stale_payment_event");
    if (
      booking.paymentStartedAtMs === null ||
      booking.paymentDeadlineMs === null ||
      evidence.verifiedPaymentAtMs! < booking.paymentStartedAtMs ||
      evidence.verifiedPaymentAtMs! > booking.paymentDeadlineMs
    ) {
      return reject("payment_deadline_expired");
    }
    if (
      booking.acceptedAmountMinor === null ||
      booking.acceptedCurrency === null ||
      evidence.verifiedPaymentAmountMinor !== booking.acceptedAmountMinor ||
      evidence.verifiedPaymentCurrency !== booking.acceptedCurrency
    )
      return reject("payment_mismatch");
    return {
      kind: "applied",
      booking: copy(booking, { state: "confirmed", paymentState: "paid" }),
    };
  }

  const assignedProvider = isAssignedProvider(booking, actor, evidence.nowMs);
  const providerActions: readonly BookingAction[] = [
    "begin_preparation",
    "driver_departed",
    "driver_arrived",
    "begin_waiting",
    "verify_passenger",
    "start_trip",
    "progress_trip",
    "complete_trip",
    "cancel_by_provider",
  ];
  if (providerActions.includes(action) && !assignedProvider) return reject("unauthorized_actor");
  if (action === "cancel_by_customer" && !ownsBooking(booking, actor, evidence.nowMs))
    return reject("unauthorized_actor");
  if (
    action === "close_booking" &&
    actor.kind !== "system" &&
    !(actor.kind === "support" && actor.authorizedBookingIds.includes(booking.id))
  )
    return reject("unauthorized_actor");
  const bookingParty = ownsBooking(booking, actor, evidence.nowMs) || assignedProvider;
  if (action === "open_dispute" && !bookingParty) return reject("unauthorized_actor");

  switch (action) {
    case "begin_preparation":
      if (booking.state !== "confirmed") return reject("invalid_state_transition");
      if (
        evidence.nowMs < booking.preparationWindowOpensAtMs ||
        evidence.nowMs > booking.pickupWindowStartMs
      ) {
        return reject("preparation_window_not_open");
      }
      return { kind: "applied", booking: copy(booking, { state: "driver_preparing" }) };
    case "driver_departed":
      if (booking.state !== "driver_preparing" && booking.state !== "confirmed")
        return reject("invalid_state_transition");
      if (
        evidence.nowMs < booking.dispatchWindowOpensAtMs ||
        evidence.nowMs > booking.serviceWindowEndMs
      ) {
        return reject("dispatch_window_not_open");
      }
      return {
        kind: "applied",
        booking: copy(booking, {
          state: "driver_en_route",
          actualDriverDepartedAtMs: evidence.nowMs,
        }),
      };
    case "driver_arrived":
      if (
        booking.state !== "driver_en_route" &&
        booking.state !== "driver_preparing" &&
        booking.state !== "confirmed"
      ) {
        return reject("invalid_state_transition");
      }
      if (evidence.providerArrivalVerified !== true) return reject("arrival_evidence_required");
      return {
        kind: "applied",
        booking: copy(booking, {
          state: "driver_arrived",
          verifiedDriverArrivalAtMs: evidence.nowMs,
        }),
      };
    case "begin_waiting":
      if (booking.state !== "driver_arrived") return reject("invalid_state_transition");
      if (
        !Number.isSafeInteger(booking.verifiedDriverArrivalAtMs) ||
        booking.verifiedDriverArrivalAtMs === null ||
        evidence.nowMs < booking.pickupWindowStartMs ||
        booking.verifiedDriverArrivalAtMs > booking.pickupWindowEndMs
      ) {
        return reject("pickup_window_not_open");
      }
      if (evidence.providerArrivalVerified !== true) return reject("arrival_evidence_required");
      return {
        kind: "applied",
        booking: copy(booking, {
          state: "waiting_for_passenger",
          verifiedDriverPresenceAtMs: evidence.nowMs,
        }),
      };
    case "verify_passenger":
      if (booking.state !== "driver_arrived" && booking.state !== "waiting_for_passenger")
        return reject("invalid_state_transition");
      if (
        evidence.passengerIdentityVerified !== true ||
        evidence.verifiedPassengerUserId !== booking.customerUserId ||
        !evidence.passengerVerificationReference?.trim()
      )
        return reject("passenger_verification_required");
      return {
        kind: "applied",
        booking: copy(booking, {
          state: "passenger_verified",
          passengerVerificationReference: evidence.passengerVerificationReference,
          passengerVerifiedAtMs: evidence.nowMs,
        }),
      };
    case "start_trip":
      if (booking.state !== "passenger_verified") return reject("invalid_state_transition");
      if (
        evidence.nowMs < booking.serviceWindowStartMs ||
        evidence.nowMs > booking.serviceWindowEndMs ||
        booking.passengerVerifiedAtMs === null ||
        evidence.nowMs < booking.passengerVerifiedAtMs
      ) {
        return reject("service_window_not_open");
      }
      return {
        kind: "applied",
        booking: copy(booking, {
          state: "trip_started",
          actualServiceStartedAtMs: evidence.nowMs,
        }),
      };
    case "progress_trip":
      if (booking.state !== "trip_started") return reject("invalid_state_transition");
      if (
        booking.actualServiceStartedAtMs === null ||
        evidence.nowMs < booking.actualServiceStartedAtMs ||
        evidence.nowMs > booking.serviceWindowEndMs
      )
        return reject("service_window_not_open");
      return { kind: "applied", booking: copy(booking, { state: "trip_in_progress" }) };
    case "complete_trip":
      if (booking.state !== "trip_started" && booking.state !== "trip_in_progress")
        return reject("invalid_state_transition");
      if (
        booking.actualServiceStartedAtMs === null ||
        evidence.nowMs < booking.actualServiceStartedAtMs ||
        evidence.nowMs > booking.serviceWindowEndMs
      )
        return reject("service_window_not_open");
      return {
        kind: "applied",
        booking: copy(booking, {
          state: "trip_completed",
          actualServiceCompletedAtMs: evidence.nowMs,
        }),
      };
    case "cancel_by_customer":
      if (
        [
          "draft",
          "requested",
          "awaiting_driver_response",
          "driver_accepted",
          "confirmed",
          "driver_preparing",
          "driver_en_route",
        ].includes(booking.state)
      ) {
        return { kind: "applied", booking: copy(booking, { state: "customer_cancelled" }) };
      }
      return reject("invalid_state_transition");
    case "cancel_by_provider":
      if (
        ["confirmed", "driver_preparing", "driver_en_route", "driver_arrived"].includes(
          booking.state,
        )
      ) {
        return { kind: "applied", booking: copy(booking, { state: "driver_cancelled" }) };
      }
      return reject("invalid_state_transition");
    case "customer_no_show": {
      if (
        !assignedProvider &&
        !(actor.kind === "support" && actor.authorizedBookingIds.includes(booking.id))
      ) {
        return reject("unauthorized_actor");
      }
      if (
        booking.state !== "waiting_for_passenger" ||
        booking.verifiedDriverPresenceAtMs === null ||
        booking.verifiedDriverPresenceAtMs < booking.pickupWindowStartMs ||
        booking.verifiedDriverPresenceAtMs > booking.pickupWindowEndMs ||
        !Number.isSafeInteger(evidence.gracePeriodMinutes) ||
        evidence.gracePeriodMinutes === undefined ||
        evidence.gracePeriodMinutes < 0 ||
        evidence.nowMs <
          Math.max(booking.pickupWindowEndMs, booking.verifiedDriverPresenceAtMs) +
            evidence.gracePeriodMinutes * 60_000
      ) {
        return reject("no_show_not_eligible");
      }
      return { kind: "applied", booking: copy(booking, { state: "customer_no_show" }) };
    }
    case "driver_no_show":
      if (
        booking.fulfillment === "self_drive" ||
        (!ownsBooking(booking, actor, evidence.nowMs) &&
          !(actor.kind === "support" && actor.authorizedBookingIds.includes(booking.id)))
      ) {
        return reject("unauthorized_actor");
      }
      if (
        booking.state !== "confirmed" &&
        booking.state !== "driver_preparing" &&
        booking.state !== "driver_en_route"
      ) {
        return reject("invalid_state_transition");
      }
      if (
        booking.verifiedDriverPresenceAtMs !== null ||
        !Number.isSafeInteger(evidence.gracePeriodMinutes) ||
        evidence.gracePeriodMinutes === undefined ||
        evidence.gracePeriodMinutes < 0 ||
        evidence.nowMs < booking.pickupWindowEndMs + evidence.gracePeriodMinutes * 60_000
      )
        return reject("no_show_not_eligible");
      return { kind: "applied", booking: copy(booking, { state: "driver_no_show" }) };
    case "provider_no_show":
      if (
        booking.fulfillment !== "self_drive" ||
        (!ownsBooking(booking, actor, evidence.nowMs) &&
          !(actor.kind === "support" && actor.authorizedBookingIds.includes(booking.id)))
      ) {
        return reject("unauthorized_actor");
      }
      if (
        booking.state !== "confirmed" &&
        booking.state !== "driver_preparing" &&
        booking.state !== "driver_en_route"
      ) {
        return reject("invalid_state_transition");
      }
      if (
        booking.verifiedDriverPresenceAtMs !== null ||
        !Number.isSafeInteger(evidence.gracePeriodMinutes) ||
        evidence.gracePeriodMinutes === undefined ||
        evidence.gracePeriodMinutes < 0 ||
        evidence.nowMs < booking.pickupWindowEndMs + evidence.gracePeriodMinutes * 60_000
      )
        return reject("no_show_not_eligible");
      return { kind: "applied", booking: copy(booking, { state: "provider_no_show" }) };
    case "open_dispute":
      if (booking.disputeState !== "none") return reject("invalid_state_transition");
      if (
        ![
          "trip_completed",
          "customer_cancelled",
          "driver_cancelled",
          "customer_no_show",
          "driver_no_show",
          "provider_no_show",
        ].includes(booking.state)
      ) {
        return reject("invalid_state_transition");
      }
      return { kind: "applied", booking: copy(booking, { disputeState: "open" }) };
    case "resolve_dispute":
      if (actor.kind !== "support" || !actor.authorizedBookingIds.includes(booking.id))
        return reject("unauthorized_actor");
      if (booking.disputeState !== "open" && booking.disputeState !== "under_review")
        return reject("dispute_not_open");
      if (!evidence.disputeResolution) return reject("dispute_resolution_required");
      return {
        kind: "applied",
        booking: copy(booking, { disputeState: evidence.disputeResolution }),
      };
    case "close_booking":
      if (
        booking.state !== "trip_completed" &&
        booking.state !== "customer_cancelled" &&
        booking.state !== "driver_cancelled" &&
        booking.state !== "customer_no_show" &&
        booking.state !== "driver_no_show" &&
        booking.state !== "provider_no_show"
      ) {
        return reject("invalid_state_transition");
      }
      if (booking.disputeState === "open" || booking.disputeState === "under_review")
        return reject("dispute_not_open");
      return { kind: "applied", booking: copy(booking, { state: "closed" }) };
    default:
      return reject("invalid_state_transition");
  }
}
