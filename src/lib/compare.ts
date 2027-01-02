import { formatMoney } from "./format";
import type { Tables } from "@/integrations/supabase/types";

type Stay = Pick<
  Tables<"properties">,
  | "currency"
  | "min_nights"
  | "max_nights"
  | "check_in_time"
  | "check_out_time"
  | "cancellation_policy"
  | "amenities"
  | "accessibility"
> & {
  units: Pick<Tables<"units">, "max_guests" | "base_price_minor" | "is_active">[];
};
export function compareStay(stay: Stay) {
  const active = stay.units.filter((unit) => unit.is_active);
  const rate = active.length ? Math.min(...active.map((unit) => unit.base_price_minor)) : null;
  return [
    [
      "Base nightly rate",
      rate === null ? "No active units" : formatMoney(rate, stay.currency) + " " + stay.currency,
    ],
    [
      "Largest unit",
      active.length
        ? Math.max(...active.map((unit) => unit.max_guests)) + " guests"
        : "Unavailable",
    ],
    ["Stay length", stay.min_nights + "–" + stay.max_nights + " nights"],
    ["Check-in / out", stay.check_in_time.slice(0, 5) + " / " + stay.check_out_time.slice(0, 5)],
    ["Cancellation", stay.cancellation_policy],
    ["Amenities", stay.amenities.join(", ") || "Ask the host"],
    ["Accessibility", stay.accessibility.join(", ") || "Ask the host"],
  ] as const;
}
