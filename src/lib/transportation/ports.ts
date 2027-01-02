import type { CancellationPolicySnapshot, RescheduleAssessment } from "./policies";
import type { TransportationQuote } from "./pricing";
import type { BookingMode, ItineraryLeg, TimeInterval } from "./types";

/** Future adapter contracts only. This milestone supplies no implementations. */
export type TransportationActorReference = Readonly<{
  userId: string;
  sourceModule: "transportation_marketplace";
  identitySource: "verified_server_context";
  authorizationContextRevision: string;
  verifiedAtMs: number;
  resourceScope: Readonly<{ bookingId?: string; fleetId?: string }>;
}>;

export type TransportationClockPort = Readonly<{ nowEpochMs(): number }>;

export type AvailabilityQuery = Readonly<{
  serviceCategory: string;
  bookingMode: BookingMode;
  regionId: string;
  interval: TimeInterval;
  passengerCount: number;
  luggageCount: number;
}>;

export type AvailabilityResult = Readonly<{
  checkedAtMs: number;
  candidates: readonly Readonly<{
    vehicleId: string;
    driverId: string | null;
    fulfillment: "driver_and_vehicle" | "fleet_dispatch" | "self_drive";
    quote: TransportationQuote;
    availableInterval: TimeInterval;
  }>[];
}>;

export type AcceptedProviderHold = Readonly<{
  bookingId: string;
  bookingVersion: number;
  fulfillment: "driver_and_vehicle" | "fleet_dispatch" | "self_drive";
  acceptedByUserId: string;
  driverId: string | null;
  fleetId: string | null;
  vehicleId: string;
  vehicleOwnerUserId: string | null;
  acceptedQuote: TransportationQuote;
  acceptedCancellationPolicy: CancellationPolicySnapshot;
  offerExpiresAtMs: number;
  acceptanceDeadlineMs: number;
  paymentDeadlineMs: number;
  holdExpiresAtMs: number;
}>;

export type VerifiedPaymentEvidence = Readonly<{
  bookingId: string;
  paymentAttemptId: string;
  providerId: string;
  providerEventId: string;
  providerReference: string;
  verifiedAtMs: number;
  amountMinor: number;
  currency: string;
}>;

export type ScheduleChangeProposal = Readonly<{
  bookingId: string;
  expectedBookingVersion: number;
  proposedLegs: readonly ItineraryLeg[];
  proposedQuote: TransportationQuote;
  proposedPolicyVersion: string;
  holdExpiresAtMs: number;
}>;

export type TransportationAvailabilityPort = Readonly<{
  findAvailableResources(query: AvailabilityQuery): Promise<AvailabilityResult>;
}>;

/** Implement with one database transaction and database-enforced overlap constraints. */
export type TransportationReservationPort = Readonly<{
  acceptAndReserveResources(
    input: Readonly<{
      bookingId: string;
      expectedVersion: number;
      fulfillment: "driver_and_vehicle" | "fleet_dispatch" | "self_drive";
      providerUserId: string;
      offeredFleetId: string | null;
      offeredVehicleOwnerUserId: string | null;
      driverId: string | null;
      fleetId: string | null;
      vehicleId: string;
      vehicleOwnerUserId: string | null;
      offerExpiresAtMs: number;
      acceptanceDeadlineMs: number;
      paymentDeadlineMs: number;
      holdExpiresAtMs: number;
      idempotencyKey: string;
    }>,
  ): Promise<AcceptedProviderHold>;
  confirmAfterVerifiedPayment(
    input: Readonly<{
      hold: AcceptedProviderHold;
      evidence: VerifiedPaymentEvidence;
      idempotencyKey: string;
    }>,
  ): Promise<Readonly<{ bookingId: string; version: number; confirmedAtMs: number }>>;
  proposeReschedule(input: ScheduleChangeProposal): Promise<RescheduleAssessment>;
  atomicallyCommitReschedule(
    input: Readonly<{
      proposal: ScheduleChangeProposal;
      providerAccepted: boolean;
      customerAccepted: boolean;
      financialAdjustmentReference: string | null;
      idempotencyKey: string;
    }>,
  ): Promise<Readonly<{ bookingId: string; version: number; committed: boolean }>>;
}>;

export type TransportationPaymentPort = Readonly<{
  /** Only accepted, actively held work is an eligible input to a future provider adapter. */
  createCheckout(
    input: Readonly<{
      acceptedHold: AcceptedProviderHold;
      customerUserId: string;
      idempotencyKey: string;
      returnReference: string;
    }>,
  ): Promise<
    Readonly<{
      providerId: string;
      checkoutReference: string;
      paymentAttemptId: string;
      expiresAtMs: number;
    }>
  >;
  verifyWebhook(
    input: Readonly<{
      rawBody: Uint8Array;
      signature: string;
    }>,
  ): Promise<VerifiedPaymentEvidence | null>;
}>;

export type TransportationLocationPort = Readonly<{
  geocode(
    query: string,
    regionId: string,
  ): Promise<Readonly<{ latitude: number; longitude: number }> | null>;
  route(
    input: Readonly<{
      from: Readonly<{ latitude: number; longitude: number }>;
      to: Readonly<{ latitude: number; longitude: number }>;
      departureAtMs: number;
    }>,
  ): Promise<Readonly<{ distanceMeters: number; durationSeconds: number }> | null>;
}>;

export type TransportationJobPort = Readonly<{
  enqueue(
    input: Readonly<{
      jobType:
        | "dispatch"
        | "payment_expiry"
        | "reservation_expiry"
        | "pickup_reminder"
        | "readiness_check";
      bookingId: string;
      expectedBookingVersion: number;
      scheduledAtMs: number;
      idempotencyKey: string;
    }>,
  ): Promise<void>;
}>;

export type TransportationNotificationPort = Readonly<{
  enqueue(
    input: Readonly<{
      bookingId: string;
      bookingVersion: number;
      recipientUserId: string;
      templateId: string;
      idempotencyKey: string;
    }>,
  ): Promise<"queued" | "suppressed" | "unavailable">;
}>;

export type TransportationAuditPort = Readonly<{
  append(
    input: Readonly<{
      actor: TransportationActorReference;
      action: string;
      resourceId: string;
      idempotencyKey: string;
      sanitizedDetails: Readonly<Record<string, string | number | boolean | null>>;
    }>,
  ): Promise<void>;
}>;
