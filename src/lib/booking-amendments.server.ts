import type { Json } from "@/integrations/supabase/types";
import { buildQuote } from "@/lib/catalog.server";
import type { BookingAmendmentInput } from "@/lib/booking-amendment-input";
import type { Caller } from "@/lib/access.server";
import type { Snapshot } from "@/lib/booking.server";
import type { Quote } from "@/lib/pricing";
import { currentPolicy, limitActions } from "@/lib/policy.server";
import { isServiceRoleSupabaseKey } from "@/lib/supabase-key";

type AmendmentQuote = {
  ok: true;
  reference: string;
  expectedUpdatedAt: string;
  previousTotalMinor: number;
  currency: string;
  quote: Quote;
  unitNames: string[];
};
type AmendmentFailure = { ok: false; message: string };

const admin = async () => (await import("@/integrations/supabase/client.server")).supabaseAdmin;
const managedReady = () =>
  currentPolicy().allowed &&
  isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"]) &&
  process.env["MANAGED_BOOKING_AMENDMENT_RPC_READY"] === "true";

async function quoteAmendment(caller: Caller, input: BookingAmendmentInput) {
  if (!managedReady())
    return { ok: false as const, message: "Reservation changes are not available yet." };
  const {
    data: { user },
    error: authError,
  } = await caller.supabase.auth.getUser();
  if (
    authError ||
    !user ||
    user.id !== caller.userId ||
    !user.email_confirmed_at ||
    user.is_anonymous
  )
    return { ok: false as const, message: "Verify your account before changing a reservation." };

  const db = await admin();
  const { data: booking, error: bookingError } = await db
    .from("bookings")
    .select(
      "id,reference,user_id,status,updated_at,property_id,arrival,departure,adults,children,infants,total_minor,quote,promotion_id",
    )
    .eq("reference", input.reference)
    .maybeSingle();
  if (bookingError || !booking || booking.user_id !== user.id)
    return { ok: false as const, message: "We could not open that reservation." };
  if (booking.status !== "confirmed")
    return { ok: false as const, message: "Only confirmed reservations can be changed." };

  const { data: payments, error: paymentError } = await db
    .from("payments")
    .select("status")
    .eq("booking_id", booking.id);
  if (paymentError)
    return { ok: false as const, message: "We could not check the reservation balance." };
  if (payments.some((payment) => payment.status !== "failed"))
    return {
      ok: false as const,
      message: "Contact the reservations team to change a reservation with payment activity.",
    };

  const [{ data: property, error: propertyError }, { data: bookingUnits, error: unitsError }] =
    await Promise.all([
      db.from("properties").select("slug").eq("id", booking.property_id).maybeSingle(),
      db
        .from("booking_units")
        .select("unit_id,unit_name")
        .eq("booking_id", booking.id)
        .order("unit_id"),
    ]);
  if (propertyError || !property || unitsError || !bookingUnits.length)
    return { ok: false as const, message: "Reservation details could not be loaded." };

  const snapshot = (booking.quote ?? {}) as unknown as Partial<Snapshot>;
  if (snapshot.quote?.promoCode && !booking.promotion_id)
    return { ok: false as const, message: "The reservation promotion needs host review." };
  const addonIds = (snapshot.quote?.lines ?? [])
    .map((line) => line.key)
    .filter((key) => key.startsWith("addon:"))
    .map((key) => key.slice("addon:".length))
    .filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  let promoCode: string | undefined;
  if (booking.promotion_id) {
    const { data: promotion, error: promotionError } = await db
      .from("promotions")
      .select("code")
      .eq("id", booking.promotion_id)
      .maybeSingle();
    if (promotionError || !promotion)
      return { ok: false as const, message: "The reservation promotion needs host review." };
    promoCode = promotion.code;
  }

  limitActions("mutation", caller.userId, 12, "booking-amendments");
  const built = await buildQuote(
    {
      slug: property.slug,
      unitIds: input.unitIds,
      arrival: input.arrival,
      departure: input.departure,
      adults: input.adults,
      children: input.children,
      infants: input.infants,
      addonIds,
      ...(promoCode ? { promoCode } : {}),
    },
    {
      excludeBookingId: booking.id,
      ...(booking.promotion_id ? { preservePromotionId: booking.promotion_id } : {}),
    },
  );
  if (!built.ok) return { ok: false as const, message: built.message };

  return {
    ok: true as const,
    booking,
    built,
    addonIds,
    quote: {
      ok: true as const,
      reference: booking.reference,
      expectedUpdatedAt: booking.updated_at,
      previousTotalMinor: booking.total_minor,
      currency: built.quote.currency,
      quote: built.quote,
      unitNames: built.property.units
        .filter((unit) => input.unitIds.includes(unit.id))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map((unit) => unit.name),
    } satisfies AmendmentQuote,
  };
}

export async function previewBookingAmendment(
  caller: Caller,
  input: BookingAmendmentInput,
): Promise<AmendmentQuote | AmendmentFailure> {
  const result = await quoteAmendment(caller, input);
  return result.ok ? result.quote : result;
}

export async function applyBookingAmendment(
  caller: Caller,
  input: BookingAmendmentInput & {
    expectedUpdatedAt: string;
    acceptedTotalMinor: number;
    acceptedCurrency: string;
  },
): Promise<{ ok: true } | AmendmentFailure> {
  const result = await quoteAmendment(caller, input);
  if (!result.ok) return result;
  const { booking, built, addonIds, quote } = result;
  if (booking.updated_at !== input.expectedUpdatedAt)
    return { ok: false, message: "This reservation changed. Review the updated details." };
  if (
    quote.quote.totalMinor !== input.acceptedTotalMinor ||
    quote.currency !== input.acceptedCurrency
  )
    return { ok: false, message: "The price changed. Review the new total before accepting." };

  const names = quote.unitNames;
  const amendmentSnapshot = {
    quote: built.quote,
    units: names,
    cancellationPolicy: built.property.cancellation_policy,
    checkInTime: built.property.check_in_time,
    checkOutTime: built.property.check_out_time,
    houseRules: built.property.house_rules,
    instantBook: built.property.instant_book,
    pricingContext: built.pricingContext,
  } satisfies Snapshot & { pricingContext: typeof built.pricingContext };
  const rpc = (await admin()) as unknown as {
    rpc(
      name: string,
      args: Record<string, unknown>,
    ): Promise<{ data: unknown; error: { message: string } | null }>;
  };
  const { data, error } = await rpc.rpc("amend_confirmed_booking", {
    p_booking: booking.id,
    p_actor: caller.userId,
    p_expected_updated_at: input.expectedUpdatedAt,
    p_arrival: input.arrival,
    p_departure: input.departure,
    p_adults: input.adults,
    p_children: input.children,
    p_infants: input.infants,
    p_unit_ids: [...input.unitIds].sort(),
    p_addon_ids: [...addonIds].sort(),
    p_promotion: booking.promotion_id,
    p_total_minor: built.quote.totalMinor,
    p_deposit_minor: built.quote.depositMinor,
    p_quote: amendmentSnapshot as unknown as Json,
    p_pricing_context: built.pricingContext as unknown as Json,
    p_reason: "Customer accepted the revised reservation price.",
  });
  if (error || data !== "amended") {
    const message = error?.message ?? "Reservation change was not completed.";
    if (message.includes("BOOKING_CHANGED_RELOAD"))
      return { ok: false, message: "This reservation changed. Review the updated details." };
    if (message.includes("PRICING_CHANGED_REQUOTE_REQUIRED"))
      return { ok: false, message: "Pricing changed while you reviewed. Check the new total." };
    if (
      message.includes("BOOKING_HAS_PAYMENT") ||
      message.includes("PAYMENT_OBLIGATION_REQUIRES_REVIEW")
    )
      return {
        ok: false,
        message: "Contact the reservations team to change a reservation with payment activity.",
      };
    if (message.includes("UNAVAILABLE") || message.includes("23P01"))
      return { ok: false, message: "Those dates or units are no longer available." };
    console.error("Booking amendment RPC failed", message);
    return { ok: false, message: "We could not save this change. Refresh and try again." };
  }
  return { ok: true };
}
