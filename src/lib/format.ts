export function formatMoney(minor: number, currency: string): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency,
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

/** Formats a date-only ISO string (YYYY-MM-DD) without shifting it by the viewer's time zone. */
export function formatDate(
  iso: string,
  opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" },
): string {
  return new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );
}

export function toISODate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function fromISODate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const AMENITY_LABELS: Record<string, string> = {
  wifi: "Fast Wi-Fi",
  pool: "Pool",
  gym: "Gym",
  kitchen: "Full kitchen",
  parking: "Parking",
  aircon: "Air conditioning",
  workspace: "Dedicated workspace",
  washer: "Washer",
  balcony: "Balcony",
  city_view: "City view",
  pet_friendly: "Pet friendly",
  breakfast: "Breakfast available",
  self_checkin: "Self check-in",
  smart_tv: "Smart TV",
};
export const ACCESS_LABELS: Record<string, string> = {
  step_free: "Step-free entry",
  elevator: "Elevator",
  wide_doorways: "Wide doorways",
  accessible_bathroom: "Accessible bathroom",
  ground_floor: "Ground-floor living",
};
export const CANCELLATION: Record<string, { label: string; detail: string }> = {
  flexible: { label: "Flexible", detail: "Full refund up to 24 hours before check-in." },
  moderate: {
    label: "Moderate",
    detail: "Full refund up to 5 days before check-in, 50% after that.",
  },
  strict: { label: "Strict", detail: "50% refund up to 14 days before check-in, none after that." },
};
export const STATUS_LABELS: Record<string, string> = {
  hold: "Dates on hold",
  pending_request: "Awaiting host",
  awaiting_payment: "Awaiting payment",
  confirmed: "Confirmed",
  check_in_requested: "Check-in requested",
  checked_in: "Checked in",
  declined: "Declined",
  cancelled: "Cancelled",
  expired: "Hold expired",
  completed: "Completed",
};
export const label = (map: Record<string, string>, key: string) =>
  map[key] ?? key.replace(/_/g, " ");
