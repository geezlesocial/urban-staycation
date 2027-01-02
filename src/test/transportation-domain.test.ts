import {
  SERVICE_CATEGORY_CONTRACTS,
  VEHICLE_CATEGORIES,
  applyBookingEvent,
  assessCancellation,
  assessCustomerNoShow,
  assessDriverNoShow,
  assessReschedule,
  authorizeTransportationCapability,
  calculateTransportationQuote,
  canStartWaiting,
  evaluateEligibility,
  evaluateFleetAssignment,
  findAllocationConflicts,
  intervalsOverlap,
  reservationHoldState,
  resolveLocalDateTime,
  serviceCategoryContract,
  validateItinerary,
  validatePickupInstant,
  validatePrebookingPolicy,
  type BookingAction,
  type BookingEvent,
  type PrebookingPolicy,
  type TransportationBooking,
} from "../lib/transportation";

const minute = 60_000;
const hour = 60 * minute;
const now = Date.UTC(2027, 0, 1, 0, 0);

function policy(overrides: Partial<PrebookingPolicy> = {}): PrebookingPolicy {
  return {
    minimumLeadMinutes: 30,
    maximumHorizonDays: 365,
    driverAcceptanceWindowMinutes: 5,
    reservationHoldMinutes: 10,
    paymentDeadlineMinutes: 8,
    cancellationCutoffMinutes: 60,
    rescheduleCutoffMinutes: 120,
    preparationLeadMinutes: 10,
    dispatchLeadMinutes: 5,
    reminderOffsetsMinutes: [1440, 60],
    ...overrides,
  };
}

function booking(overrides: Partial<TransportationBooking> = {}): TransportationBooking {
  return {
    id: "transport-booking-1",
    customerUserId: "customer-user-1",
    mode: "prebook",
    fulfillment: "driver_and_vehicle",
    state: "draft",
    paymentState: "not_ready",
    disputeState: "none",
    offeredDriverId: "driver-1",
    assignedDriverId: null,
    acceptedByUserId: null,
    acceptedAmountMinor: null,
    acceptedCurrency: null,
    holdExpiresAtMs: null,
    pickupWindowStartMs: now + 24 * hour,
    pickupWindowEndMs: now + 24 * hour + 30 * minute,
    verifiedDriverArrivalAtMs: null,
    verifiedDriverPresenceAtMs: null,
    version: 1,
    ...overrides,
  };
}

function event(
  current: TransportationBooking,
  action: BookingAction,
  actor: BookingEvent["actor"],
  eventId = `${action}-${current.version}`,
): BookingEvent {
  return { eventId, expectedVersion: current.version, action, actor };
}

const customer = { kind: "customer", userId: "customer-user-1" } as const;
const driver = { kind: "driver", driverId: "driver-1", userId: "driver-user-1" } as const;
const system = { kind: "system", userId: "worker-1" } as const;
const verifier = { kind: "payment_verifier", userId: "payment-worker-1" } as const;

function acceptedBooking(mode: "on_demand" | "prebook" = "prebook"): TransportationBooking {
  let current = booking({ mode });
  const request = applyBookingEvent(current, event(current, "submit_request", customer), { nowMs: now });
  if (request.kind !== "applied") throw new Error("Fixture request transition failed.");
  current = request.booking;
  const offered = applyBookingEvent(current, event(current, "offer_to_provider", system), { nowMs: now });
  if (offered.kind !== "applied") throw new Error("Fixture offer transition failed.");
  current = offered.booking;
  const accepted = applyBookingEvent(
    current,
    event(current, "provider_accept", driver),
    { nowMs: now + 1, holdResourcesAtomicallyReserved: true, holdExpiresAtMs: now + 20 * minute,
      acceptedQuoteAmountMinor: 2_500, acceptedQuoteCurrency: "PHP" },
  );
  if (accepted.kind !== "applied") throw new Error("Fixture acceptance transition failed.");
  return accepted.booking;
}

describe("transportation catalog contracts", () => {
  it("declares every requested service category as unconfigured", () => {
    expect(SERVICE_CATEGORY_CONTRACTS.map((item) => item.id)).toEqual([
      "private_driver", "chauffeur", "self_drive", "airport_pickup", "airport_dropoff",
      "accommodation_transfer", "point_to_point", "hourly_hire", "half_day_hire", "full_day_hire",
      "multi_day_hire", "intercity", "corporate", "event", "family", "tourist", "group",
    ]);
    expect(SERVICE_CATEGORY_CONTRACTS.every((item) => item.commercialStatus === "unconfigured")).toBe(true);
  });

  it("distinguishes self-drive acceptance from a driver requirement", () => {
    expect(serviceCategoryContract("self_drive").fulfillmentModels).toEqual(["self_drive"]);
    expect(serviceCategoryContract("airport_pickup").fulfillmentModels).toEqual(["driver_and_vehicle", "fleet_dispatch"]);
  });

  it("declares the requested configurable vehicle classes", () => {
    expect(VEHICLE_CATEGORIES).toContain("wheelchair_accessible");
    expect(VEHICLE_CATEGORIES).toContain("minibus");
    expect(VEHICLE_CATEGORIES).toContain("electric");
  });
});

describe("IANA service-local date and time conversion", () => {
  it("converts a Singapore wall time to a stable UTC instant", () => {
    expect(resolveLocalDateTime("2027-01-02T02:30", "Asia/Singapore")).toEqual({
      ok: true,
      epochMs: Date.UTC(2027, 0, 1, 18, 30),
      isoUtc: "2027-01-01T18:30:00.000Z",
    });
  });

  it("rejects a wall time skipped at the spring daylight-saving transition", () => {
    expect(resolveLocalDateTime("2026-03-08T02:30", "America/New_York")).toEqual({
      ok: false,
      reason: "nonexistent_local_time",
    });
  });

  it("rejects a repeated wall time unless the caller chooses an occurrence", () => {
    expect(resolveLocalDateTime("2026-11-01T01:30", "America/New_York")).toEqual({
      ok: false,
      reason: "ambiguous_local_time",
    });
    const earlier = resolveLocalDateTime("2026-11-01T01:30", "America/New_York", "earlier");
    const later = resolveLocalDateTime("2026-11-01T01:30", "America/New_York", "later");
    expect(earlier.ok && earlier.isoUtc).toBe("2026-11-01T05:30:00.000Z");
    expect(later.ok && later.isoUtc).toBe("2026-11-01T06:30:00.000Z");
  });

  it("rejects malformed local times, invalid dates, and unknown timezones", () => {
    expect(resolveLocalDateTime("2027-02-29T12:00", "Asia/Manila").ok).toBe(false);
    expect(resolveLocalDateTime("2027-01-02T12:60", "Asia/Manila").ok).toBe(false);
    expect(resolveLocalDateTime("2027-01-02 12:00", "Asia/Manila").ok).toBe(false);
    expect(resolveLocalDateTime("2027-01-02T12:00", "Not/A_Timezone")).toEqual({
      ok: false,
      reason: "invalid_timezone",
    });
  });
});

describe("prebooking policy and itinerary validation", () => {
  it("accepts a coherent policy and rejects a payment deadline beyond its hold", () => {
    expect(validatePrebookingPolicy(policy())).toEqual([]);
    expect(validatePrebookingPolicy(policy({ paymentDeadlineMinutes: 11 })).map((issue) => issue.reason))
      .toContain("inconsistent_deadline");
  });

  it("rejects a minimum lead time that cannot fit acceptance, hold, and preparation", () => {
    expect(validatePrebookingPolicy(policy({ minimumLeadMinutes: 24 })).some(
      (issue) => issue.field === "minimumLeadMinutes" && issue.reason === "inconsistent_deadline",
    )).toBe(true);
  });

  it("rejects duplicate reminder offsets and unsafe negative policy values", () => {
    expect(validatePrebookingPolicy(policy({ reminderOffsetsMinutes: [60, 60] })).some(
      (issue) => issue.field === "reminderOffsetsMinutes",
    )).toBe(true);
    expect(validatePrebookingPolicy(policy({ dispatchLeadMinutes: -1 })).some(
      (issue) => issue.field === "dispatchLeadMinutes",
    )).toBe(true);
    expect(validatePrebookingPolicy(policy({ maximumHorizonDays: Number.MAX_SAFE_INTEGER })).some(
      (issue) => issue.field === "maximumHorizonDays" && issue.reason === "invalid_range",
    )).toBe(true);
  });

  it("accepts a valid same-day pickup and calculates server-owned deadlines", () => {
    const result = validatePickupInstant({ pickupAtMs: now + 45 * minute, nowMs: now, policy: policy() });
    expect(result).toEqual({
      ok: true,
      pickupAtMs: now + 45 * minute,
      acceptanceDeadlineMs: now + 5 * minute,
      paymentDeadlineMs: now + 13 * minute,
    });
  });

  it("rejects past, too-soon, and beyond-horizon pickup requests", () => {
    expect(validatePickupInstant({ pickupAtMs: now - 1, nowMs: now, policy: policy() })).toMatchObject({
      ok: false, reason: "past_or_too_soon",
    });
    expect(validatePickupInstant({ pickupAtMs: now + 29 * minute, nowMs: now, policy: policy() })).toMatchObject({
      ok: false, reason: "past_or_too_soon",
    });
    expect(validatePickupInstant({ pickupAtMs: now + 366 * 24 * hour, nowMs: now, policy: policy() })).toMatchObject({
      ok: false, reason: "beyond_horizon",
    });
  });

  it("validates chronological multi-leg itineraries and minimum transfer buffers", () => {
    const legs = [
      { sequence: 0, startMs: now, endMs: now + hour, timezone: "Asia/Manila", pickupLabel: "Airport", destinationLabel: "Hotel" },
      { sequence: 1, startMs: now + 2 * hour, endMs: now + 3 * hour, timezone: "Asia/Manila", pickupLabel: "Hotel", destinationLabel: "Venue" },
    ];
    expect(validateItinerary(legs, 30)).toEqual([]);
    expect(validateItinerary([{ ...legs[1]!, sequence: 0 }, { ...legs[0]!, sequence: 1 }]))
      .toContainEqual({ legIndex: 1, reason: "overlap" });
    expect(validateItinerary(legs, 61)).toContainEqual({ legIndex: 1, reason: "buffer_too_short" });
  });

  it("rejects missing locations and invalid itinerary zones", () => {
    expect(validateItinerary([{
      sequence: 0, startMs: now, endMs: now + hour, timezone: "Bad/Zone", pickupLabel: "", destinationLabel: "Hotel",
    }])).toEqual(expect.arrayContaining([
      { legIndex: 0, reason: "invalid_timezone" },
      { legIndex: 0, reason: "missing_location" },
    ]));
  });
});

describe("half-open availability and reservation holds", () => {
  it("allows adjacent half-open reservations to touch at an endpoint", () => {
    expect(intervalsOverlap({ startMs: 0, endMs: hour }, { startMs: hour, endMs: 2 * hour })).toBe(false);
    expect(intervalsOverlap({ startMs: 0, endMs: hour + 1 }, { startMs: hour, endMs: 2 * hour })).toBe(true);
  });

  it("detects driver and vehicle conflicts after preparation buffers", () => {
    const request = [
      { resourceKind: "driver" as const, resourceId: "driver-1", interval: { startMs: hour, endMs: 2 * hour }, bufferBeforeMs: 10 * minute, bufferAfterMs: 10 * minute },
      { resourceKind: "vehicle" as const, resourceId: "vehicle-1", interval: { startMs: hour, endMs: 2 * hour }, bufferBeforeMs: 0, bufferAfterMs: 0 },
    ];
    const existing = [
      { resourceKind: "driver" as const, resourceId: "driver-1", interval: { startMs: 0, endMs: hour }, bufferBeforeMs: 0, bufferAfterMs: 5 * minute, state: "confirmed" as const },
      { resourceKind: "vehicle" as const, resourceId: "vehicle-other", interval: { startMs: hour, endMs: 2 * hour }, bufferBeforeMs: 0, bufferAfterMs: 0, state: "active" as const },
    ];
    const result = findAllocationConflicts({ requested: request, existing, nowMs: 0 });
    expect(result.ok && result.conflicts.map((item) => item.resourceKind)).toEqual(["driver"]);
  });

  it("ignores expired holds but blocks a hold with an unknown expiration", () => {
    const requested = [{ resourceKind: "vehicle" as const, resourceId: "vehicle-1", interval: { startMs: hour, endMs: 2 * hour }, bufferBeforeMs: 0, bufferAfterMs: 0 }];
    const expired = [{ resourceKind: "vehicle" as const, resourceId: "vehicle-1", interval: { startMs: hour, endMs: 2 * hour }, bufferBeforeMs: 0, bufferAfterMs: 0, state: "hold" as const, holdExpiresAtMs: now }];
    const invalid = [{ resourceKind: "vehicle" as const, resourceId: "vehicle-1", interval: { startMs: hour, endMs: 2 * hour }, bufferBeforeMs: 0, bufferAfterMs: 0, state: "hold" as const }];
    const expiredResult = findAllocationConflicts({ requested, existing: expired, nowMs: now });
    const invalidResult = findAllocationConflicts({ requested, existing: invalid, nowMs: now });
    expect(expiredResult.ok && expiredResult.conflicts).toHaveLength(0);
    expect(invalidResult.ok && invalidResult.conflicts).toHaveLength(1);
  });

  it("fails closed when the conflict-check clock is invalid", () => {
    expect(findAllocationConflicts({ requested: [], existing: [], nowMs: Number.NaN })).toEqual({
      ok: false, reason: "invalid_clock",
    });
  });

  it("fails closed for invalid requested or existing allocations", () => {
    const invalidRequest = [{ resourceKind: "vehicle" as const, resourceId: "vehicle-1",
      interval: { startMs: hour, endMs: hour }, bufferBeforeMs: 0, bufferAfterMs: 0 }];
    expect(findAllocationConflicts({ requested: invalidRequest, existing: [], nowMs: now })).toEqual({
      ok: false, reason: "invalid_allocation",
    });
    const requested = [{ resourceKind: "vehicle" as const, resourceId: "vehicle-1",
      interval: { startMs: hour, endMs: 2 * hour }, bufferBeforeMs: 0, bufferAfterMs: 0 }];
    const malformedExisting = [{ resourceKind: "vehicle" as const, resourceId: "vehicle-1",
      interval: { startMs: 3 * hour, endMs: 2 * hour }, bufferBeforeMs: 0, bufferAfterMs: 0, state: "active" as const }];
    expect(findAllocationConflicts({ requested, existing: malformedExisting, nowMs: now })).toEqual({
      ok: false, reason: "invalid_allocation",
    });
  });

  it("treats expiry as an exclusive deadline and invalid time as unknown", () => {
    expect(reservationHoldState({ state: "hold", expiresAtMs: now + 1, nowMs: now })).toBe("active");
    expect(reservationHoldState({ state: "hold", expiresAtMs: now, nowMs: now })).toBe("expired");
    expect(reservationHoldState({ state: "hold", expiresAtMs: null, nowMs: now })).toBe("invalid");
  });
});

describe("driver and vehicle eligibility for the complete scheduled interval", () => {
  const interval = { startMs: now, endMs: now + 4 * hour };
  const vehicle = {
    vehicleId: "vehicle-1",
    status: "approved" as const,
    category: "sedan" as const,
    serviceRegions: ["manila"],
    passengerCapacity: 4,
    luggageCapacity: 3,
    accessibilityFeatures: ["child_seat"],
    serviceCategories: ["airport_pickup" as const],
    registration: { kind: "registration" as const, status: "valid" as const, expiresAtMs: now + 30 * 24 * hour },
    insurance: { kind: "insurance" as const, status: "valid" as const, expiresAtMs: now + 30 * 24 * hour },
    authorizedForCommercialUse: true,
    authorizedForSelfDrive: false,
  };
  const driverCandidate = {
    driverId: "driver-1",
    status: "approved" as const,
    serviceRegions: ["manila"],
    serviceCategories: ["airport_pickup" as const],
    credentials: [{ kind: "drivers_license" as const, status: "valid" as const, expiresAtMs: now + 30 * 24 * hour }],
  };

  const fleet = {
    fleetId: "fleet-1",
    status: "approved" as const,
    serviceRegions: ["manila"],
    serviceCategories: ["airport_pickup" as const],
    vehicleIds: ["vehicle-1"],
    driverIds: ["driver-1"],
    memberships: [{ userId: "operator-1", role: "dispatcher" as const, active: true }],
  };

  it("accepts an eligible driver and vehicle with capacity and current credentials", () => {
    expect(evaluateEligibility({
      fulfillment: "driver_and_vehicle", serviceCategory: "airport_pickup", serviceRegionId: "manila",
      interval, passengerCount: 3, luggageCount: 2, requiredAccessibilityFeatures: ["child_seat"],
      driver: driverCandidate, vehicle,
    })).toEqual([]);
  });

  it("rejects credentials that expire before the scheduled end", () => {
    const expiringVehicle = { ...vehicle, registration: { kind: "registration" as const, status: "valid" as const, expiresAtMs: interval.endMs } };
    const expiringDriver = { ...driverCandidate, credentials: [{ kind: "drivers_license" as const, status: "valid" as const, expiresAtMs: interval.endMs - 1 }] };
    expect(evaluateEligibility({
      fulfillment: "driver_and_vehicle", serviceCategory: "airport_pickup", serviceRegionId: "manila",
      interval, passengerCount: 1, luggageCount: 0, driver: expiringDriver, vehicle: expiringVehicle,
    })).toEqual(expect.arrayContaining(["registration_not_valid_for_interval", "driver_credential_not_valid_for_interval"]));
  });

  it("rejects capacity, service, region, insurance, and authorization gaps", () => {
    const ineligibleVehicle = {
      ...vehicle,
      serviceRegions: [],
      serviceCategories: [],
      passengerCapacity: 1,
      insurance: { kind: "insurance" as const, status: "expired" as const, expiresAtMs: now - 1 },
      authorizedForCommercialUse: false,
    };
    expect(evaluateEligibility({
      fulfillment: "driver_and_vehicle", serviceCategory: "airport_pickup", serviceRegionId: "manila",
      interval, passengerCount: 2, luggageCount: 0, driver: driverCandidate, vehicle: ineligibleVehicle,
    })).toEqual(expect.arrayContaining([
      "vehicle_not_eligible_for_service", "vehicle_region_ineligible", "passenger_capacity_exceeded",
      "insurance_not_valid_for_interval", "commercial_authorization_missing",
    ]));
  });

  it("allows self-drive only with explicit rental authorization and no driver requirement", () => {
    const selfDriveVehicle = {
      ...vehicle,
      serviceCategories: ["self_drive" as const],
      authorizedForSelfDrive: true,
    };
    expect(evaluateEligibility({
      fulfillment: "self_drive", serviceCategory: "self_drive", serviceRegionId: "manila",
      interval, passengerCount: 1, luggageCount: 0, vehicle: selfDriveVehicle,
    })).toEqual([]);
  });

  it("rejects a fulfillment model outside the category contract", () => {
    expect(evaluateEligibility({
      fulfillment: "fleet_dispatch", serviceCategory: "self_drive", serviceRegionId: "manila",
      interval, passengerCount: 1, luggageCount: 0, vehicle,
    })).toContain("service_fulfillment_mismatch");
  });

  it("requires an approved fleet, active operator membership, and fleet-owned assignment resources", () => {
    const validRequest = {
      fulfillment: "fleet_dispatch" as const,
      serviceCategory: "airport_pickup" as const,
      serviceRegionId: "manila",
      operatorUserId: "operator-1",
      vehicleId: "vehicle-1",
      driverId: "driver-1",
      fleet,
    };
    expect(evaluateFleetAssignment(validRequest)).toEqual([]);
    expect(evaluateFleetAssignment({
      ...validRequest,
      operatorUserId: "removed-operator",
      vehicleId: "vehicle-other",
      driverId: "driver-other",
      fleet: { ...fleet, status: "suspended", memberships: [{ ...fleet.memberships[0]!, active: false }] },
    })).toEqual(expect.arrayContaining([
      "fleet_not_approved", "fleet_operator_not_active_member", "vehicle_not_in_fleet", "driver_not_in_fleet",
    ]));
  });

  it("does not assign a driver to a fleet self-drive booking", () => {
    const selfDriveFleet = { ...fleet, serviceCategories: ["self_drive" as const] };
    expect(evaluateFleetAssignment({
      fulfillment: "fleet_dispatch", serviceCategory: "self_drive", serviceRegionId: "manila",
      operatorUserId: "operator-1", vehicleId: "vehicle-1", driverId: "driver-1", fleet: selfDriveFleet,
    })).toEqual(expect.arrayContaining(["service_fulfillment_mismatch", "driver_not_allowed_for_self_drive"]));
  });
});

describe("integer transportation quote arithmetic", () => {
  const rates = {
    currency: "PHP",
    baseFareMinor: 1_000,
    fixedServiceFeeMinor: 0,
    airportTransferFeeMinor: 400,
    perKilometerMinor: 500,
    perMinuteMinor: 20,
    perHourMinor: 750,
    perDayMinor: 6_000,
    perAdditionalStopMinor: 100,
    perWaitingMinuteMinor: 10,
    perExtraLuggageMinor: 200,
    seasonalFactorBps: 10_500,
    categoryFactorBps: 10_000,
    discountBps: 1_000,
    taxBps: 1_200,
    platformCommissionBps: 1_500,
    rounding: "half_up" as const,
  };

  it("returns itemized totals with exact integer minor-unit rounding", () => {
    const result = calculateTransportationQuote(rates, {
      routeDistanceMeters: 1_000, billableDurationMinutes: 10, durationPricing: "per_minute", airportTransfer: false, additionalStops: 1,
      waitingMinutes: 5, extraLuggageItems: 2, estimate: false,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.quote.subtotal).toEqual({ currency: "PHP", amountMinor: 2_250 });
    expect(result.quote.seasonalAdjustment).toEqual({ currency: "PHP", amountMinor: 113 });
    expect(result.quote.discount).toEqual({ currency: "PHP", amountMinor: 236 });
    expect(result.quote.tax).toEqual({ currency: "PHP", amountMinor: 255 });
    expect(result.quote.total).toEqual({ currency: "PHP", amountMinor: 2_382 });
    expect(result.quote.platformCommissionEstimate).toEqual({ currency: "PHP", amountMinor: 319 });
    expect(result.quote.pricingKind).toBe("fixed");
  });

  it("supports an estimated quote and a negative seasonal adjustment", () => {
    const result = calculateTransportationQuote({ ...rates, seasonalFactorBps: 5_000 }, {
      routeDistanceMeters: 0, billableDurationMinutes: 0, durationPricing: "per_minute", airportTransfer: false, additionalStops: 0,
      waitingMinutes: 0, extraLuggageItems: 0, estimate: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.quote.seasonalAdjustment.amountMinor).toBe(-500);
    expect(result.quote.pricingKind).toBe("estimate");
  });

  it("implements explicit ceil rounding for fractional kilometer charges", () => {
    const result = calculateTransportationQuote({ ...rates, rounding: "ceil" }, {
      routeDistanceMeters: 1, billableDurationMinutes: 0, durationPricing: "per_minute", airportTransfer: false, additionalStops: 0,
      waitingMinutes: 0, extraLuggageItems: 0, estimate: true,
    });
    expect(result.ok && result.quote.lines.find((line) => line.code === "distance")?.amount.amountMinor).toBe(1);
  });

  it("rejects floating amounts, invalid rates, and unsafe totals", () => {
    const input = { routeDistanceMeters: 1, billableDurationMinutes: 1, durationPricing: "per_minute" as const, airportTransfer: false,
      additionalStops: 0, waitingMinutes: 0, extraLuggageItems: 0, estimate: true };
    expect(calculateTransportationQuote({ ...rates, baseFareMinor: 1.5 }, input)).toEqual({ ok: false, reason: "invalid_rate" });
    expect(calculateTransportationQuote({ ...rates, discountBps: 10_001 }, input)).toEqual({ ok: false, reason: "invalid_rate" });
    expect(calculateTransportationQuote({ ...rates, perKilometerMinor: Number.MAX_SAFE_INTEGER }, {
      ...input, routeDistanceMeters: Number.MAX_SAFE_INTEGER,
    }).ok).toBe(false);
  });

  it("calculates fixed fees, airport fees, hourly and daily duration, and category factors", () => {
    const hourly = calculateTransportationQuote({
      ...rates, fixedServiceFeeMinor: 75, categoryFactorBps: 12_000, seasonalFactorBps: 10_000,
      discountBps: 0, taxBps: 0, platformCommissionBps: 0,
    }, {
      routeDistanceMeters: 0, billableDurationMinutes: 61, durationPricing: "per_hour", airportTransfer: true,
      additionalStops: 0, waitingMinutes: 0, extraLuggageItems: 0, estimate: false,
    });
    expect(hourly.ok && hourly.quote.subtotal.amountMinor).toBe(2_975);
    expect(hourly.ok && hourly.quote.lines.find((line) => line.code === "vehicle_category_adjustment")?.amount.amountMinor).toBe(595);
    expect(hourly.ok && hourly.quote.total.amountMinor).toBe(3_570);

    const daily = calculateTransportationQuote({ ...rates, seasonalFactorBps: 10_000, discountBps: 0, taxBps: 0 }, {
      routeDistanceMeters: 0, billableDurationMinutes: 1_441, durationPricing: "per_day", airportTransfer: false,
      additionalStops: 0, waitingMinutes: 0, extraLuggageItems: 0, estimate: true,
    });
    expect(daily.ok && daily.quote.lines.find((line) => line.code === "duration")?.amount.amountMinor).toBe(12_000);
    expect(daily.ok && daily.quote.total.amountMinor).toBe(13_000);
  });
});

describe("acceptance-before-payment booking lifecycle", () => {
  it("uses the same booking lifecycle for on-demand and scheduled requests", () => {
    for (const mode of ["on_demand", "prebook"] as const) {
      const result = applyBookingEvent(booking({ mode }), event(booking({ mode }), "submit_request", customer), { nowMs: now });
      expect(result.kind === "applied" && result.booking.state).toBe("requested");
    }
  });

  it("blocks payment before request, provider acceptance, and a live resource hold", () => {
    const current = booking();
    expect(applyBookingEvent(current, event(current, "payment_started", customer), { nowMs: now })).toMatchObject({
      kind: "rejected", reason: "invalid_state_transition",
    });
    const requested = applyBookingEvent(current, event(current, "submit_request", customer), { nowMs: now });
    if (requested.kind !== "applied") throw new Error("Expected request transition.");
    const offered = applyBookingEvent(requested.booking, event(requested.booking, "offer_to_provider", system), { nowMs: now });
    if (offered.kind !== "applied") throw new Error("Expected offer transition.");
    expect(applyBookingEvent(offered.booking, event(offered.booking, "provider_accept", driver), {
      nowMs: now, holdResourcesAtomicallyReserved: false, holdExpiresAtMs: now + minute,
      acceptedQuoteAmountMinor: 2_500, acceptedQuoteCurrency: "PHP",
    })).toMatchObject({ kind: "rejected", reason: "resource_hold_required" });
  });

  it("rejects an acceptance from a driver who was not offered the booking", () => {
    let current = booking();
    const request = applyBookingEvent(current, event(current, "submit_request", customer), { nowMs: now });
    if (request.kind !== "applied") throw new Error("Expected request transition.");
    current = request.booking;
    const offer = applyBookingEvent(current, event(current, "offer_to_provider", system), { nowMs: now });
    if (offer.kind !== "applied") throw new Error("Expected offer transition.");
    const result = applyBookingEvent(offer.booking, event(offer.booking, "provider_accept", {
      kind: "driver", driverId: "unrelated-driver", userId: "unrelated-user",
    }), { nowMs: now, holdResourcesAtomicallyReserved: true, holdExpiresAtMs: now + minute });
    expect(result).toMatchObject({ kind: "rejected", reason: "unauthorized_actor" });
  });

  it("requires verified payment and a still-live hold to confirm", () => {
    let current = acceptedBooking();
    const started = applyBookingEvent(current, event(current, "payment_started", customer), { nowMs: now + 2 });
    if (started.kind !== "applied") throw new Error("Expected payment start.");
    current = started.booking;
    expect(applyBookingEvent(current, event(current, "payment_verified", verifier), {
      nowMs: now + 3, paymentProviderEventVerified: false, verifiedPaymentEventId: "evt-1",
      verifiedPaymentAmountMinor: 2_500, verifiedPaymentCurrency: "PHP",
    })).toMatchObject({ kind: "rejected", reason: "verified_payment_required" });
    expect(applyBookingEvent(current, event(current, "payment_verified", verifier), {
      nowMs: now + 3, paymentProviderEventVerified: true, verifiedPaymentEventId: "evt-wrong-amount",
      verifiedPaymentAmountMinor: 2_499, verifiedPaymentCurrency: "PHP",
    })).toMatchObject({ kind: "rejected", reason: "payment_mismatch" });
    const confirmed = applyBookingEvent(current, event(current, "payment_verified", verifier), {
      nowMs: now + 3, paymentProviderEventVerified: true, verifiedPaymentEventId: "evt-1",
      verifiedPaymentAmountMinor: 2_500, verifiedPaymentCurrency: "PHP",
    });
    expect(confirmed.kind === "applied" && confirmed.booking.state).toBe("confirmed");
    expect(confirmed.kind === "applied" && confirmed.booking.paymentState).toBe("paid");
  });

  it("rejects late provider success after a hold expires", () => {
    const current = acceptedBooking();
    const started = applyBookingEvent(current, event(current, "payment_started", customer), { nowMs: now + 2 });
    if (started.kind !== "applied") throw new Error("Expected payment start.");
    expect(applyBookingEvent(started.booking, event(started.booking, "payment_verified", verifier), {
      nowMs: now + 21 * minute, paymentProviderEventVerified: true, verifiedPaymentEventId: "late-event",
      verifiedPaymentAmountMinor: 2_500, verifiedPaymentCurrency: "PHP",
    })).toMatchObject({ kind: "rejected", reason: "resource_hold_expired" });
  });

  it("rejects stale versions and ignores previously applied event IDs", () => {
    const current = booking({ state: "requested", version: 8 });
    expect(applyBookingEvent(current, { eventId: "old", expectedVersion: 7, action: "offer_to_provider", actor: system }, { nowMs: now }))
      .toMatchObject({ kind: "rejected", reason: "stale_booking_version" });
    expect(applyBookingEvent(current, { eventId: "seen", expectedVersion: 7, action: "offer_to_provider", actor: system }, { nowMs: now }, ["seen"]))
      .toMatchObject({ kind: "duplicate", booking: current });
  });

  it("supports authorized self-drive operator acceptance without assigning a driver", () => {
    let current = booking({ fulfillment: "self_drive", offeredDriverId: null });
    const request = applyBookingEvent(current, event(current, "submit_request", customer), { nowMs: now });
    if (request.kind !== "applied") throw new Error("Expected request transition.");
    const offered = applyBookingEvent(request.booking, event(request.booking, "offer_to_provider", system), { nowMs: now });
    if (offered.kind !== "applied") throw new Error("Expected offer transition.");
    const accepted = applyBookingEvent(offered.booking, event(offered.booking, "provider_accept", {
      kind: "vehicle_owner", userId: "vehicle-owner-1",
    }), { nowMs: now, holdResourcesAtomicallyReserved: true, holdExpiresAtMs: now + minute,
      acceptedQuoteAmountMinor: 2_500, acceptedQuoteCurrency: "PHP" });
    expect(accepted.kind === "applied" && accepted.booking.assignedDriverId).toBe(null);
  });

  it("keeps dispute status separate from fulfillment status", () => {
    const completed = booking({ state: "trip_completed", disputeState: "none" });
    expect(applyBookingEvent(completed, event(completed, "open_dispute", {
      kind: "customer", userId: "unrelated-customer",
    }), { nowMs: now })).toMatchObject({ kind: "rejected", reason: "unauthorized_actor" });
    const result = applyBookingEvent(completed, event(completed, "open_dispute", customer), { nowMs: now });
    expect(result.kind === "applied" && result.booking.state).toBe("trip_completed");
    expect(result.kind === "applied" && result.booking.disputeState).toBe("open");
  });
});

describe("cancellation, rescheduling, waiting, and no-show policies", () => {
  it("prices cancellation estimates only from the supplied versioned policy", () => {
    const input = {
      policyVersion: "policy-7",
      policy: { currency: "PHP", freeCancellationCutoffMinutes: 60, feeBeforeCutoffMinor: 0, feeAtOrAfterCutoffMinor: 500 },
      pickupAtMs: now + 90 * minute,
      requestedAtMs: now,
    };
    expect(assessCancellation(input)).toEqual({ ok: true, policyVersion: "policy-7", fee: { currency: "PHP", amountMinor: 0 } });
    expect(assessCancellation({ ...input, requestedAtMs: now + 31 * minute })).toMatchObject({
      ok: true, fee: { amountMinor: 500 },
    });
    expect(assessCancellation({ ...input, policyVersion: "" })).toMatchObject({ ok: false, reason: "missing_policy_version" });
  });

  it("rejects cancellation after the scheduled start instead of inventing a no-show outcome", () => {
    expect(assessCancellation({
      policyVersion: "policy-1",
      policy: { currency: "PHP", freeCancellationCutoffMinutes: 60, feeBeforeCutoffMinor: 0, feeAtOrAfterCutoffMinor: 100 },
      pickupAtMs: now,
      requestedAtMs: now,
    })).toMatchObject({ ok: false, reason: "service_already_started" });
  });

  it("requires a new quote and capacity confirmation before reschedule acceptance", () => {
    const input = {
      nowMs: now,
      currentPickupAtMs: now + 10 * hour,
      proposedInterval: { startMs: now + 11 * hour, endMs: now + 12 * hour },
      rescheduleCutoffMinutes: 60,
      quoteReference: "quote-new-1",
      materialChange: true,
      customerAccepted: false,
      providerAccepted: false,
      resourceConflicts: [],
    };
    expect(assessReschedule(input)).toMatchObject({
      ok: true, readyToCommit: false, requiresCustomerAcceptance: true, requiresProviderAcceptance: true,
    });
    expect(assessReschedule({ ...input, customerAccepted: true, providerAccepted: true })).toMatchObject({
      ok: true, readyToCommit: true, requiresCustomerAcceptance: false, requiresProviderAcceptance: false,
    });
    expect(assessReschedule({ ...input, resourceConflicts: ["vehicle-1"] })).toMatchObject({
      ok: false, reason: "resource_conflict",
    });
    expect(assessReschedule({ ...input, quoteReference: null })).toMatchObject({ ok: false, reason: "missing_quote" });
  });

  it("does not start chargeable waiting before the pickup window, including early driver arrival", () => {
    const window = { startMs: now + hour, endMs: now + 2 * hour };
    expect(canStartWaiting({ pickupWindow: window, verifiedDriverArrivalAtMs: now + 30 * minute,
      verifiedDriverPresenceAtMs: null, nowMs: now + 45 * minute })).toBe(false);
    expect(canStartWaiting({ pickupWindow: window, verifiedDriverArrivalAtMs: now + 30 * minute,
      verifiedDriverPresenceAtMs: now + hour, nowMs: now + hour })).toBe(true);
  });

  it("rejects future, unverified, and out-of-window customer no-show assessments", () => {
    const window = { startMs: now + hour, endMs: now + 2 * hour };
    expect(assessCustomerNoShow({ pickupWindow: window, verifiedDriverPresenceAtMs: now + 90 * minute,
      nowMs: now + hour, gracePeriodMinutes: 15 })).toMatchObject({ eligible: false, reason: "grace_period_not_elapsed" });
    expect(assessCustomerNoShow({ pickupWindow: window, verifiedDriverPresenceAtMs: null,
      nowMs: now + 5 * hour, gracePeriodMinutes: 15 })).toMatchObject({ eligible: false, reason: "arrival_unverified" });
    expect(assessCustomerNoShow({ pickupWindow: window, verifiedDriverPresenceAtMs: now + 2 * hour + 1,
      nowMs: now + 5 * hour, gracePeriodMinutes: 15 })).toMatchObject({ eligible: false, reason: "arrival_outside_window" });
  });

  it("permits a customer no-show only after an in-window verified arrival and grace period", () => {
    const window = { startMs: now + hour, endMs: now + 2 * hour };
    expect(assessCustomerNoShow({ pickupWindow: window, verifiedDriverPresenceAtMs: now + 90 * minute,
      nowMs: now + 2 * hour + 14 * minute, gracePeriodMinutes: 15 })).toMatchObject({
      eligible: false, reason: "grace_period_not_elapsed",
    });
    expect(assessCustomerNoShow({ pickupWindow: window, verifiedDriverPresenceAtMs: now + 90 * minute,
      nowMs: now + 2 * hour + 15 * minute, gracePeriodMinutes: 15 })).toMatchObject({ eligible: true });
  });

  it("does not assess a provider no-show before the agreed window and grace period", () => {
    const window = { startMs: now + hour, endMs: now + 2 * hour };
    expect(assessDriverNoShow({ pickupWindow: window, verifiedDriverPresenceAtMs: null,
      nowMs: now + hour, gracePeriodMinutes: 15 })).toMatchObject({ eligible: false, reason: "grace_period_not_elapsed" });
    expect(assessDriverNoShow({ pickupWindow: window, verifiedDriverPresenceAtMs: null,
      nowMs: now + 2 * hour + 15 * minute, gracePeriodMinutes: 15 })).toMatchObject({ eligible: true });
  });

  it("requires a fresh pickup-window presence check after early driver arrival", () => {
    const window = { startMs: now + hour, endMs: now + 2 * hour };
    expect(canStartWaiting({ pickupWindow: window, verifiedDriverArrivalAtMs: now + 30 * minute,
      verifiedDriverPresenceAtMs: null, nowMs: now + hour })).toBe(false);
    expect(canStartWaiting({ pickupWindow: window, verifiedDriverArrivalAtMs: now + 30 * minute,
      verifiedDriverPresenceAtMs: now + hour, nowMs: now + hour })).toBe(true);
    expect(assessCustomerNoShow({ pickupWindow: window, verifiedDriverPresenceAtMs: now + hour,
      nowMs: now + 2 * hour + 15 * minute, gracePeriodMinutes: 15 })).toMatchObject({ eligible: true });
  });
});

describe("transportation authorization contracts", () => {
  const baseActor = {
    userId: "user-1",
    authenticated: true,
    privilegedSessionVerified: false,
    roles: ["customer"] as const,
    customerBookingIds: ["booking-1"],
    offeredBookingIds: [],
    assignedBookingIds: [],
    supportBookingIds: [],
    financialBookingIds: [],
    verificationCaseIds: [],
    fleetMemberships: [],
  };

  it("limits customer read access to their scoped booking", () => {
    expect(authorizeTransportationCapability(baseActor, "read_booking", { bookingId: "booking-1" })).toBe(true);
    expect(authorizeTransportationCapability(baseActor, "read_booking", { bookingId: "booking-2" })).toBe(false);
  });

  it("does not let accommodation roles or browser-only session facts grant transport capability", () => {
    expect(authorizeTransportationCapability({ ...baseActor, authenticated: false }, "create_booking")).toBe(false);
    expect(authorizeTransportationCapability({ ...baseActor, roles: ["platform_owner"] }, "activate_module")).toBe(false);
    expect(authorizeTransportationCapability({ ...baseActor, roles: ["platform_owner"], privilegedSessionVerified: true }, "activate_module")).toBe(true);
  });

  it("requires active membership in the booking's exact fleet", () => {
    const fleetActor = {
      ...baseActor,
      roles: ["fleet_manager"] as const,
      fleetMemberships: [{ fleetId: "fleet-1", role: "fleet_manager" as const, active: true }],
    };
    expect(authorizeTransportationCapability(fleetActor, "manage_fleet_booking", {
      fleetId: "fleet-1", bookingFleetId: "fleet-1",
    })).toBe(true);
    expect(authorizeTransportationCapability(fleetActor, "manage_fleet_booking", {
      fleetId: "fleet-1", bookingFleetId: "fleet-2",
    })).toBe(false);
    expect(authorizeTransportationCapability({ ...fleetActor, fleetMemberships: [{
      fleetId: "fleet-1", role: "fleet_manager", active: false,
    }] }, "manage_fleet_booking", { fleetId: "fleet-1", bookingFleetId: "fleet-1" })).toBe(false);
  });

  it("does not permit trip location reads outside an explicitly open service window", () => {
    const driverActor = { ...baseActor, roles: ["driver"] as const, assignedBookingIds: ["booking-1"] };
    expect(authorizeTransportationCapability(driverActor, "read_trip_location", {
      bookingId: "booking-1", serviceWindowOpen: false,
    })).toBe(false);
    expect(authorizeTransportationCapability(driverActor, "read_trip_location", {
      bookingId: "booking-1", serviceWindowOpen: true, consentGiven: true,
    })).toBe(true);
  });
});
