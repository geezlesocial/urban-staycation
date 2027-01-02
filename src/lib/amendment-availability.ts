export type ActiveAllocation = {
  unit_id: string;
  booking_id: string | null;
  expires_at: string | null;
};

/** Preliminary quote availability; the transactional RPC remains authoritative. */
export function availableAmendmentUnitIds(
  activeUnitIds: string[],
  allocations: ActiveAllocation[],
  excludeBookingId: string,
  nowMs: number,
): string[] {
  const occupied = new Set(
    allocations
      .filter((allocation) => {
        if (allocation.booking_id === excludeBookingId) return false;
        if (!allocation.expires_at) return true;
        const expiry = Date.parse(allocation.expires_at);
        return !Number.isFinite(expiry) || expiry > nowMs;
      })
      .map((allocation) => allocation.unit_id),
  );
  return activeUnitIds.filter((id) => !occupied.has(id));
}
