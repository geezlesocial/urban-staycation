// Pure quote engine. All money is integer minor units. Nights are property-local dates in [arrival, departure).
import { calculateTax, type TaxSnapshot } from "@/lib/tax-engine";
export type PricingProperty = {
  currency: string;
  baseOccupancy: number;
  extraGuestFeeMinor: number;
  cleaningFeeMinor: number;
  serviceFeeBps: number;
  taxBps: number;
  depositBps: number;
  weekendBps: number;
  weeklyDiscountBps: number;
  monthlyDiscountBps: number;
  minNights: number;
  maxNights: number;
  leadDays: number;
};
export type PricingUnit = { id: string; name: string; basePriceMinor: number; maxGuests: number };
export type RateRule = {
  label: string;
  kind: "season" | "event";
  startsOn: string;
  endsOn: string;
  adjustBps: number;
};
export type PricingAddon = {
  id: string;
  name: string;
  priceMinor: number;
  chargePer: "stay" | "night" | "guest";
};
export type PricingPromo = {
  id: string;
  code: string;
  label: string;
  kind: "percent" | "fixed";
  value: number;
  minNights: number;
};
export type QuoteInput = {
  property: PricingProperty;
  units: PricingUnit[];
  rules: RateRule[];
  addons: PricingAddon[];
  promo: PricingPromo | null;
  arrival: string;
  departure: string;
  adults: number;
  children: number;
  infants: number;
  /** Today's date at the property (YYYY-MM-DD). */
  today: string;
};
export type QuoteLine = { key: string; label: string; amountMinor: number };
export type Quote = {
  currency: string;
  nights: number;
  guests: number;
  lines: QuoteLine[];
  accommodationMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  depositMinor: number;
  balanceMinor: number;
  promoCode: string | null;
  /** Optional on the type because persisted quotes created before schema v1 remain readable. */
  taxSnapshot?: TaxSnapshot;
};
export type QuoteErrorCode =
  | "INVALID_SELECTION"
  | "PRICE_INVALID"
  | "INVALID_DATES"
  | "MIN_NIGHTS"
  | "MAX_NIGHTS"
  | "LEAD_TIME"
  | "CAPACITY"
  | "NO_UNITS"
  | "PROMO_MIN_NIGHTS";
export class QuoteError extends Error {
  constructor(
    public code: QuoteErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const DAY = 86_400_000;
const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const bps = (amount: number, rate: number) => Math.round((amount * rate) / 10_000);

export function nightsBetween(arrival: string, departure: string): number {
  return Math.round((ms(departure) - ms(arrival)) / DAY);
}
export function stayNights(arrival: string, departure: string): string[] {
  const out: string[] = [];
  for (let t = ms(arrival); t < ms(departure); t += DAY)
    out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
/** Adjustment for one night: an event rule replaces season rules; weekend (Fri/Sat night) stacks on top. */
export function nightlyRate(
  base: number,
  date: string,
  weekendBps: number,
  rules: RateRule[],
): number {
  const active = rules.filter((r) => r.startsOn <= date && date <= r.endsOn);
  const event = active
    .filter((r) => r.kind === "event")
    .sort((a, b) => b.adjustBps - a.adjustBps)[0];
  const seasonal = event
    ? event.adjustBps
    : active.filter((r) => r.kind === "season").reduce((s, r) => s + r.adjustBps, 0);
  const dow = new Date(ms(date)).getUTCDay();
  const weekend = dow === 5 || dow === 6 ? weekendBps : 0;
  return Math.max(0, base + bps(base, seasonal) + bps(base, weekend));
}

export function computeQuote(input: QuoteInput): Quote {
  const { property: p, units, rules, addons, promo, arrival, departure } = input;
  const nights = nightsBetween(arrival, departure);
  if (
    new Set(units.map((unit) => unit.id)).size !== units.length ||
    new Set(addons.map((addon) => addon.id)).size !== addons.length
  )
    throw new QuoteError("INVALID_SELECTION", "Select each unit and extra only once.");
  if (
    !Number.isFinite(nights) ||
    nights < 1 ||
    [arrival, departure].some((date) => new Date(ms(date)).toISOString().slice(0, 10) !== date)
  )
    throw new QuoteError("INVALID_DATES", "Choose a check-out date after check-in.");
  if (nights < p.minNights)
    throw new QuoteError("MIN_NIGHTS", `This stay needs at least ${p.minNights} nights.`);
  if (nights > p.maxNights)
    throw new QuoteError("MAX_NIGHTS", `This stay allows at most ${p.maxNights} nights.`);
  if (nightsBetween(input.today, arrival) < p.leadDays) {
    throw new QuoteError(
      "LEAD_TIME",
      p.leadDays > 0
        ? `Book at least ${p.leadDays} day${p.leadDays === 1 ? "" : "s"} ahead.`
        : "Check-in cannot be in the past.",
    );
  }
  if (units.length === 0) throw new QuoteError("NO_UNITS", "Select at least one unit.");
  const guests = input.adults + input.children;
  const capacity = units.reduce((s, u) => s + u.maxGuests, 0);
  if (input.adults < 1 || guests > capacity)
    throw new QuoteError("CAPACITY", `The selected units sleep up to ${capacity} guests.`);

  const dates = stayNights(arrival, departure);
  const lines: QuoteLine[] = [];
  let accommodation = 0;
  for (const u of units) {
    const amount = dates.reduce((subtotal, date) => {
      const price = nightlyRate(u.basePriceMinor, date, p.weekendBps, rules);
      if (price <= 0)
        throw new QuoteError(
          "PRICE_INVALID",
          "The rate for one of these nights needs host review.",
        );
      return subtotal + price;
    }, 0);
    accommodation += amount;
    lines.push({
      key: `unit:${u.id}`,
      label: `${u.name} × ${nights} night${nights === 1 ? "" : "s"}`,
      amountMinor: amount,
    });
  }
  const extraGuests = Math.max(0, guests - p.baseOccupancy * units.length);
  const extra = extraGuests * p.extraGuestFeeMinor * nights;
  if (extra > 0)
    lines.push({ key: "extra_guests", label: `Extra guests (${extraGuests})`, amountMinor: extra });

  let discount = 0;
  const lengthRate =
    nights >= 28 && p.monthlyDiscountBps > 0
      ? p.monthlyDiscountBps
      : nights >= 7
        ? p.weeklyDiscountBps
        : 0;
  if (lengthRate > 0) {
    const d = bps(accommodation, lengthRate);
    discount += d;
    lines.push({
      key: "length_discount",
      label:
        nights >= 28 && p.monthlyDiscountBps > 0 ? "Monthly stay discount" : "Weekly stay discount",
      amountMinor: -d,
    });
  }
  if (promo) {
    if (nights < promo.minNights)
      throw new QuoteError(
        "PROMO_MIN_NIGHTS",
        `${promo.code} needs at least ${promo.minNights} nights.`,
      );
    const base = accommodation - discount;
    const d = Math.min(base, promo.kind === "percent" ? bps(base, promo.value) : promo.value);
    discount += d;
    lines.push({ key: "promo", label: `${promo.label} (${promo.code})`, amountMinor: -d });
  }
  let addonTotal = 0;
  for (const a of addons) {
    const amount =
      a.chargePer === "night"
        ? a.priceMinor * nights
        : a.chargePer === "guest"
          ? a.priceMinor * guests
          : a.priceMinor;
    addonTotal += amount;
    lines.push({ key: `addon:${a.id}`, label: a.name, amountMinor: amount });
  }
  const cleaning = p.cleaningFeeMinor * units.length;
  if (cleaning > 0) lines.push({ key: "cleaning", label: "Cleaning fee", amountMinor: cleaning });
  const net = accommodation + extra - discount + addonTotal;
  const service = bps(net, p.serviceFeeBps);
  if (service > 0) lines.push({ key: "service", label: "Service fee", amountMinor: service });
  if (
    !Number.isSafeInteger(net + cleaning + service) ||
    net + cleaning + service < 0 ||
    net + cleaning + service > 2147483647
  )
    throw new QuoteError("PRICE_INVALID", "Please contact the host for this quote.");
  const taxSnapshot = calculateTax({
    currency: p.currency,
    evaluatedOn: input.today,
    components: [
      {
        key: "booking_subtotal",
        amountMinor: net + cleaning + service,
        unitCount: units.length,
        nightCount: nights,
        guestCount: guests,
        adultCount: input.adults,
      },
    ],
    rules:
      p.taxBps > 0
        ? [
            {
              id: "legacy-property-tax",
              version: 1,
              name: "Legacy property rate",
              jurisdiction: "unverified",
              kind: "percentage",
              basis: "percentage",
              rateBps: p.taxBps,
              treatment: "exclusive",
              compound: false,
              priority: 100,
              effectiveFrom: "0001-01-01",
              effectiveUntil: null,
              componentKeys: ["booking_subtotal"],
              classification: "unverified",
            },
          ]
        : [],
  });
  const tax = taxSnapshot.totalMinor;
  if (tax > 0) lines.push({ key: "tax", label: "Taxes", amountMinor: tax });
  const total = net + cleaning + service + tax;
  const deposit = Math.min(total, bps(total, p.depositBps));
  if (
    [total, deposit, ...lines.map((line) => Math.abs(line.amountMinor))].some(
      (value) => !Number.isSafeInteger(value) || value < 0 || value > 2147483647,
    )
  )
    throw new QuoteError("PRICE_INVALID", "Please contact the host for this quote.");
  return {
    currency: p.currency,
    nights,
    guests,
    lines,
    accommodationMinor: accommodation,
    discountMinor: discount,
    taxMinor: tax,
    totalMinor: total,
    depositMinor: deposit,
    balanceMinor: total - deposit,
    promoCode: promo?.code ?? null,
    taxSnapshot,
  };
}
