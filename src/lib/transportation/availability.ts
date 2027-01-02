import { isValidInterval } from "./time";
import type { ReservationAllocationState, ReservationResourceKind, TimeInterval } from "./types";

export type ResourceAllocation = Readonly<{
  resourceKind: ReservationResourceKind;
  resourceId: string;
  interval: TimeInterval;
  bufferBeforeMs: number;
  bufferAfterMs: number;
  state: ReservationAllocationState;
  holdExpiresAtMs?: number;
}>;

export type RequestedResource = Readonly<{
  resourceKind: ReservationResourceKind;
  resourceId: string;
  interval: TimeInterval;
  bufferBeforeMs: number;
  bufferAfterMs: number;
}>;

export type AllocationConflict = Readonly<{
  source: "requested" | "existing";
  resourceKind: ReservationResourceKind;
  resourceId: string;
  existingInterval: TimeInterval;
  requestedInterval: TimeInterval;
  state: ReservationAllocationState | "requested";
}>;

export type AllocationConflictResult =
  | Readonly<{ ok: true; conflicts: readonly AllocationConflict[] }>
  | Readonly<{ ok: false; reason: "invalid_clock" | "invalid_allocation" }>;

function validBuffer(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/** Half-open intervals permit one allocation to begin exactly when another ends. */
export function intervalsOverlap(left: TimeInterval, right: TimeInterval): boolean {
  return (
    isValidInterval(left) &&
    isValidInterval(right) &&
    left.startMs < right.endMs &&
    right.startMs < left.endMs
  );
}

export function bufferedInterval(
  interval: TimeInterval,
  bufferBeforeMs: number,
  bufferAfterMs: number,
): TimeInterval | undefined {
  if (!isValidInterval(interval) || !validBuffer(bufferBeforeMs) || !validBuffer(bufferAfterMs))
    return undefined;
  const expanded = {
    startMs: interval.startMs - bufferBeforeMs,
    endMs: interval.endMs + bufferAfterMs,
  };
  return isValidInterval(expanded) ? expanded : undefined;
}

/** Pure conflict calculation. Database locking and exclusion constraints are still required. */
export function findAllocationConflicts(
  input: Readonly<{
    requested: readonly RequestedResource[];
    existing: readonly ResourceAllocation[];
    nowMs: number;
  }>,
): AllocationConflictResult {
  if (!Number.isSafeInteger(input.nowMs)) return { ok: false, reason: "invalid_clock" };
  const conflicts: AllocationConflict[] = [];
  const requestedIntervals: { request: RequestedResource; interval: TimeInterval }[] = [];
  for (const request of input.requested) {
    const interval = bufferedInterval(
      request.interval,
      request.bufferBeforeMs,
      request.bufferAfterMs,
    );
    if (!interval || !request.resourceId.trim()) return { ok: false, reason: "invalid_allocation" };
    requestedIntervals.push({ request, interval });
  }
  for (let index = 0; index < requestedIntervals.length; index += 1) {
    const current = requestedIntervals[index];
    if (!current) continue;
    for (let previousIndex = 0; previousIndex < index; previousIndex += 1) {
      const previous = requestedIntervals[previousIndex];
      if (
        !previous ||
        previous.request.resourceKind !== current.request.resourceKind ||
        previous.request.resourceId !== current.request.resourceId ||
        !intervalsOverlap(previous.interval, current.interval)
      )
        continue;
      conflicts.push({
        source: "requested",
        resourceKind: current.request.resourceKind,
        resourceId: current.request.resourceId,
        existingInterval: previous.interval,
        requestedInterval: current.interval,
        state: "requested",
      });
    }
  }
  for (const { request: requested, interval: requestedInterval } of requestedIntervals) {
    for (const existing of input.existing) {
      if (
        existing.resourceKind !== requested.resourceKind ||
        existing.resourceId !== requested.resourceId
      )
        continue;
      if (existing.state === "released") continue;
      if (
        existing.state === "hold" &&
        typeof existing.holdExpiresAtMs === "number" &&
        Number.isSafeInteger(existing.holdExpiresAtMs) &&
        existing.holdExpiresAtMs <= input.nowMs
      )
        continue;
      const existingInterval = bufferedInterval(
        existing.interval,
        existing.bufferBeforeMs,
        existing.bufferAfterMs,
      );
      if (!existingInterval || !existing.resourceId.trim())
        return { ok: false, reason: "invalid_allocation" };
      if (!intervalsOverlap(requestedInterval, existingInterval)) continue;
      conflicts.push({
        source: "existing",
        resourceKind: requested.resourceKind,
        resourceId: requested.resourceId,
        existingInterval,
        requestedInterval,
        state: existing.state,
      });
    }
  }
  return { ok: true, conflicts };
}

export type HoldState = "active" | "expired" | "released" | "invalid";

export function reservationHoldState(
  input: Readonly<{
    state: "hold" | "confirmed" | "released";
    expiresAtMs: number | null;
    nowMs: number;
  }>,
): HoldState {
  if (input.state === "released") return "released";
  if (input.state === "confirmed") return "active";
  if (
    !Number.isSafeInteger(input.nowMs) ||
    typeof input.expiresAtMs !== "number" ||
    !Number.isSafeInteger(input.expiresAtMs)
  )
    return "invalid";
  return input.nowMs < input.expiresAtMs ? "active" : "expired";
}
