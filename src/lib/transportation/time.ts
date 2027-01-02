import type { ItineraryLeg, TimeInterval } from "./types";

export type LocalTimeDisambiguation = "reject" | "earlier" | "later";

export type LocalTimeResult =
  | Readonly<{ ok: true; epochMs: number; isoUtc: string }>
  | Readonly<{
      ok: false;
      reason:
        | "invalid_local_time"
        | "invalid_timezone"
        | "nonexistent_local_time"
        | "ambiguous_local_time";
    }>;

export type PrebookingPolicy = Readonly<{
  minimumLeadMinutes: number;
  maximumHorizonDays: number;
  driverAcceptanceWindowMinutes: number;
  reservationHoldMinutes: number;
  paymentDeadlineMinutes: number;
  cancellationCutoffMinutes: number;
  rescheduleCutoffMinutes: number;
  preparationLeadMinutes: number;
  dispatchLeadMinutes: number;
  reminderOffsetsMinutes: readonly number[];
}>;

export type PolicyIssue = Readonly<{
  field: keyof PrebookingPolicy;
  reason: "invalid_range" | "inconsistent_deadline" | "duplicate_or_unsorted";
}>;

type LocalParts = Readonly<{
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}>;

const formatterCache = new Map<string, Intl.DateTimeFormat>();
const LOCAL_MINUTE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

function getFormatter(timezone: string): Intl.DateTimeFormat | undefined {
  const cached = formatterCache.get(timezone);
  if (cached) return cached;
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      calendar: "iso8601",
      numberingSystem: "latn",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatterCache.set(timezone, formatter);
    return formatter;
  } catch {
    return undefined;
  }
}

function partsAt(epochMs: number, formatter: Intl.DateTimeFormat): LocalParts | undefined {
  const values = new Map<string, string>(
    formatter.formatToParts(new Date(epochMs)).map((part) => [part.type, part.value]),
  );
  const number = (name: string) => Number(values.get(name));
  const parts = {
    year: number("year"),
    month: number("month"),
    day: number("day"),
    hour: number("hour"),
    minute: number("minute"),
    second: number("second"),
  };
  if (Object.values(parts).some((value) => !Number.isInteger(value))) return undefined;
  return parts;
}

function wallClockEpoch(parts: LocalParts): number {
  const value = new Date(0);
  value.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  value.setUTCHours(parts.hour, parts.minute, parts.second, 0);
  return value.getTime();
}

function sameMinute(left: LocalParts, right: LocalParts): boolean {
  return (
    left.year === right.year &&
    left.month === right.month &&
    left.day === right.day &&
    left.hour === right.hour &&
    left.minute === right.minute &&
    left.second === right.second
  );
}

/** Resolve an IANA-zone wall time and explicitly detect DST gaps and repeated minutes. */
export function resolveLocalDateTime(
  localDateTime: string,
  timezone: string,
  disambiguation: LocalTimeDisambiguation = "reject",
): LocalTimeResult {
  const formatter = getFormatter(timezone);
  if (!formatter) return { ok: false, reason: "invalid_timezone" };
  const match = LOCAL_MINUTE_PATTERN.exec(localDateTime);
  if (!match) return { ok: false, reason: "invalid_local_time" };
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined ||
    year < 1000 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59
  )
    return { ok: false, reason: "invalid_local_time" };

  const desired: LocalParts = { year, month, day, hour, minute, second: 0 };
  const wallEpoch = wallClockEpoch(desired);
  const roundTrip = partsAt(
    wallEpoch,
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "UTC",
      calendar: "iso8601",
      numberingSystem: "latn",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }),
  );
  if (!roundTrip || !sameMinute(roundTrip, desired))
    return { ok: false, reason: "invalid_local_time" };

  const offsets = new Set<number>();
  const halfDay = 36 * 60 * 60 * 1000;
  const sampleStep = 3 * 60 * 60 * 1000;
  for (let sample = wallEpoch - halfDay; sample <= wallEpoch + halfDay; sample += sampleStep) {
    const sampleParts = partsAt(sample, formatter);
    if (sampleParts) offsets.add(wallClockEpoch(sampleParts) - sample);
  }

  const candidates = [...offsets]
    .map((offset) => wallEpoch - offset)
    .filter((candidate) => {
      const rendered = partsAt(candidate, formatter);
      return rendered !== undefined && sameMinute(rendered, desired);
    })
    .sort((left, right) => left - right);
  const unique = [...new Set(candidates)];
  if (unique.length === 0) return { ok: false, reason: "nonexistent_local_time" };
  if (unique.length > 1 && disambiguation === "reject") {
    return { ok: false, reason: "ambiguous_local_time" };
  }
  const epochMs = disambiguation === "later" ? unique[unique.length - 1] : unique[0];
  if (epochMs === undefined) return { ok: false, reason: "nonexistent_local_time" };
  return { ok: true, epochMs, isoUtc: new Date(epochMs).toISOString() };
}

export function validatePrebookingPolicy(policy: PrebookingPolicy): readonly PolicyIssue[] {
  const issues: PolicyIssue[] = [];
  const positive: (keyof PrebookingPolicy)[] = [
    "maximumHorizonDays",
    "driverAcceptanceWindowMinutes",
    "reservationHoldMinutes",
    "paymentDeadlineMinutes",
  ];
  for (const field of positive) {
    const value = policy[field];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
      issues.push({ field, reason: "invalid_range" });
    }
  }
  const nonnegative: (keyof PrebookingPolicy)[] = [
    "minimumLeadMinutes",
    "cancellationCutoffMinutes",
    "rescheduleCutoffMinutes",
    "preparationLeadMinutes",
    "dispatchLeadMinutes",
  ];
  for (const field of nonnegative) {
    const value = policy[field];
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      issues.push({ field, reason: "invalid_range" });
    }
  }
  const values = policy.reminderOffsetsMinutes;
  if (!Array.isArray(values) || values.some((value) => !Number.isSafeInteger(value) || value < 0)) {
    issues.push({ field: "reminderOffsetsMinutes", reason: "invalid_range" });
  } else if (
    new Set(values).size !== values.length ||
    values.some((value, index) => index > 0 && value >= values[index - 1]!)
  ) {
    issues.push({ field: "reminderOffsetsMinutes", reason: "duplicate_or_unsorted" });
  }

  const minuteFields: (keyof PrebookingPolicy)[] = [
    "minimumLeadMinutes",
    "driverAcceptanceWindowMinutes",
    "reservationHoldMinutes",
    "paymentDeadlineMinutes",
    "cancellationCutoffMinutes",
    "rescheduleCutoffMinutes",
    "preparationLeadMinutes",
    "dispatchLeadMinutes",
  ];
  for (const field of minuteFields) {
    const value = policy[field];
    if (
      typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value > Math.floor(Number.MAX_SAFE_INTEGER / 60_000)
    ) {
      issues.push({ field, reason: "invalid_range" });
    }
  }
  if (
    Array.isArray(values) &&
    values.some(
      (value) =>
        Number.isSafeInteger(value) && value > Math.floor(Number.MAX_SAFE_INTEGER / 60_000),
    )
  ) {
    issues.push({ field: "reminderOffsetsMinutes", reason: "invalid_range" });
  }
  if (
    Number.isSafeInteger(policy.maximumHorizonDays) &&
    BigInt(policy.maximumHorizonDays) * 86_400_000n > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    issues.push({ field: "maximumHorizonDays", reason: "invalid_range" });
  }

  if (
    Number.isSafeInteger(policy.paymentDeadlineMinutes) &&
    Number.isSafeInteger(policy.reservationHoldMinutes) &&
    policy.paymentDeadlineMinutes > policy.reservationHoldMinutes
  )
    issues.push({ field: "paymentDeadlineMinutes", reason: "inconsistent_deadline" });

  const requiredLead =
    policy.driverAcceptanceWindowMinutes +
    policy.reservationHoldMinutes +
    policy.preparationLeadMinutes;
  if (
    Number.isSafeInteger(requiredLead) &&
    Number.isSafeInteger(policy.minimumLeadMinutes) &&
    policy.minimumLeadMinutes < requiredLead
  )
    issues.push({ field: "minimumLeadMinutes", reason: "inconsistent_deadline" });

  if (
    Number.isSafeInteger(policy.maximumHorizonDays) &&
    Number.isSafeInteger(policy.minimumLeadMinutes) &&
    policy.maximumHorizonDays * 24 * 60 < policy.minimumLeadMinutes
  )
    issues.push({ field: "maximumHorizonDays", reason: "inconsistent_deadline" });
  return issues;
}

export type PickupValidation =
  | Readonly<{
      ok: true;
      pickupAtMs: number;
      acceptanceDeadlineMs: number;
      paymentDeadlineMs: number;
    }>
  | Readonly<{
      ok: false;
      reason: "invalid_policy" | "invalid_now" | "past_or_too_soon" | "beyond_horizon";
      issues?: readonly PolicyIssue[];
    }>;

export function validatePickupInstant(
  input: Readonly<{
    pickupAtMs: number;
    nowMs: number;
    policy: PrebookingPolicy;
  }>,
): PickupValidation {
  const issues = validatePrebookingPolicy(input.policy);
  if (issues.length) return { ok: false, reason: "invalid_policy", issues };
  if (!Number.isSafeInteger(input.nowMs) || !Number.isSafeInteger(input.pickupAtMs)) {
    return { ok: false, reason: "invalid_now" };
  }
  const leadMs = BigInt(input.pickupAtMs) - BigInt(input.nowMs);
  const minLeadMs = BigInt(input.policy.minimumLeadMinutes) * 60_000n;
  const maxLeadMs = BigInt(input.policy.maximumHorizonDays) * 86_400_000n;
  if (leadMs < minLeadMs) return { ok: false, reason: "past_or_too_soon" };
  if (leadMs > maxLeadMs) return { ok: false, reason: "beyond_horizon" };
  const acceptanceDeadlineMs = input.nowMs + input.policy.driverAcceptanceWindowMinutes * 60_000;
  const paymentDeadlineMs = acceptanceDeadlineMs + input.policy.paymentDeadlineMinutes * 60_000;
  if (!Number.isSafeInteger(acceptanceDeadlineMs) || !Number.isSafeInteger(paymentDeadlineMs)) {
    return { ok: false, reason: "invalid_now" };
  }
  return {
    ok: true,
    pickupAtMs: input.pickupAtMs,
    acceptanceDeadlineMs,
    paymentDeadlineMs,
  };
}

export type ItineraryIssue = Readonly<{
  legIndex: number;
  reason:
    | "invalid_interval"
    | "invalid_timezone"
    | "missing_location"
    | "nonsequential"
    | "overlap"
    | "buffer_too_short";
}>;

export function validateItinerary(
  legs: readonly ItineraryLeg[],
  minimumConnectionMinutes = 0,
): readonly ItineraryIssue[] {
  const issues: ItineraryIssue[] = [];
  if (!Number.isSafeInteger(minimumConnectionMinutes) || minimumConnectionMinutes < 0) {
    return [{ legIndex: 0, reason: "buffer_too_short" }];
  }
  for (let index = 0; index < legs.length; index += 1) {
    const leg = legs[index];
    if (!leg) continue;
    if (
      !Number.isSafeInteger(leg.startMs) ||
      !Number.isSafeInteger(leg.endMs) ||
      leg.endMs <= leg.startMs
    ) {
      issues.push({ legIndex: index, reason: "invalid_interval" });
    }
    if (!getFormatter(leg.timezone)) issues.push({ legIndex: index, reason: "invalid_timezone" });
    if (!leg.pickupLabel.trim() || !leg.destinationLabel.trim())
      issues.push({ legIndex: index, reason: "missing_location" });
    if (leg.sequence !== index) issues.push({ legIndex: index, reason: "nonsequential" });
    const previous = legs[index - 1];
    if (previous && Number.isSafeInteger(previous.endMs) && Number.isSafeInteger(leg.startMs)) {
      if (leg.startMs < previous.endMs) issues.push({ legIndex: index, reason: "overlap" });
      else if (leg.startMs - previous.endMs < minimumConnectionMinutes * 60_000) {
        issues.push({ legIndex: index, reason: "buffer_too_short" });
      }
    }
  }
  return issues;
}

export function isValidInterval(interval: TimeInterval): boolean {
  return (
    Number.isSafeInteger(interval.startMs) &&
    Number.isSafeInteger(interval.endMs) &&
    interval.endMs > interval.startMs
  );
}
