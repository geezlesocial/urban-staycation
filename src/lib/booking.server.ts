import type { Json } from "@/integrations/supabase/types";
import {
  buildQuote,
  localToday,
  type AmendmentPricingContext,
  type QuoteRequest,
} from "@/lib/catalog.server";
import type { z } from "zod";
import { checked, type Caller } from "./access.server";
import { guestOptions, type guestCommand } from "./guest-actions";
import { createPaymongoCheckout, paymongoConfigured } from "@/lib/payments/paymongo.server";
import { optionalUser, verifiedOptionalUser } from "@/lib/supabase-public.server";
import type { Quote } from "@/lib/pricing";
import { currentPolicy } from "./policy.server";
import { isServiceRoleSupabaseKey } from "./supabase-key";
import { guestStayRequestsReady, readGuestStayRequests } from "./stay-requests.server";
import { guestBookingHistory } from "./booking-history";

const admin = async () => {
  if (!isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"]))
    throw new Error("Booking services are temporarily unavailable.");
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin;
};

export async function sha256Hex(value: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomToken(): string {
  const a = new Uint8Array(24);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type HoldInput = QuoteRequest & {
  guestName: string;
  guestEmail: string;
  guestPhone?: string | undefined;
  specialRequests?: string | undefined;
};
export type Snapshot = {
  quote: Quote;
  units: string[];
  cancellationPolicy: string;
  checkInTime: string;
  checkOutTime: string;
  houseRules?: string[];
  instantBook: boolean;
  pricingContext?: AmendmentPricingContext;
};

export async function createHold(input: HoldInput) {
  const built = await buildQuote(input);
  if (!built.ok) return { ok: false as const, code: built.code, message: built.message };
  const user = await optionalUser();
  const sb = await admin();
  const { data: setting } = await sb
    .from("site_settings")
    .select("value")
    .eq("key", "hold_minutes")
    .maybeSingle();
  const holdMinutes = typeof setting?.value === "number" ? setting.value : 15;
  const token = randomToken();
  const p = built.property;
  const snapshot: Snapshot = {
    quote: built.quote,
    units: built.unitNames,
    cancellationPolicy: p.cancellation_policy,
    checkInTime: p.check_in_time,
    checkOutTime: p.check_out_time,
    houseRules: p.house_rules,
    instantBook: p.instant_book,
  };
  const { data, error } = await sb.rpc("create_booking_hold", {
    p_property: p.id,
    p_unit_ids: input.unitIds,
    p_arrival: input.arrival,
    p_departure: input.departure,
    p_user: (user?.id ?? null) as string,
    p_name: input.guestName,
    p_email: input.guestEmail,
    p_phone: (input.guestPhone ?? null) as string,
    p_adults: input.adults,
    p_children: input.children,
    p_infants: input.infants,
    p_requests: (input.specialRequests ?? null) as string,
    p_currency: built.quote.currency,
    p_total: built.quote.totalMinor,
    p_deposit: built.quote.depositMinor,
    p_quote: snapshot as unknown as Json,
    p_promo: (built.promoId ?? null) as string,
    p_token_hash: await sha256Hex(token),
    p_hold_minutes: holdMinutes,
  });
  if (error) {
    if (error.message.includes("UNAVAILABLE"))
      return {
        ok: false as const,
        code: "UNAVAILABLE",
        message: "Those dates were just taken. Please choose different dates or another unit.",
      };
    if (error.message.includes("PROMO_EXHAUSTED"))
      return {
        ok: false as const,
        code: "PROMO_EXHAUSTED",
        message: "That code has just been fully redeemed.",
      };
    console.error(error);
    return {
      ok: false as const,
      code: "ERROR",
      message: "We could not hold those dates. Please try again.",
    };
  }
  const row = data?.[0];
  if (!row)
    return {
      ok: false as const,
      code: "ERROR",
      message: "We could not hold those dates. Please try again.",
    };
  return { ok: true as const, reference: row.reference, token: user?.email ? null : token };
}

async function authorise(reference: string, token: string | undefined) {
  const sb = await admin();
  const { data: b } = await sb
    .from("bookings")
    .select("*")
    .eq("reference", reference)
    .maybeSingle();
  if (!b) throw new Error("BOOKING_NOT_FOUND");
  const user = await optionalUser();
  let allowed = Boolean(token) && (await sha256Hex(token!)) === b.guest_token_hash;
  if (!allowed && user) {
    allowed = b.user_id === user.id;
  }
  if (!allowed) throw new Error("BOOKING_NOT_FOUND");
  return { sb, booking: b, user };
}

export async function guestAction(caller: Caller, command: z.infer<typeof guestCommand>) {
  const {
    data: { user },
    error,
  } = await caller.supabase.auth.getUser();
  if (error || !user?.email_confirmed_at || user.is_anonymous || user.id !== caller.userId)
    throw new Error("Verify your account before continuing.");
  const managedArrival = process.env["MANAGED_GUEST_ARRIVAL_RPC_READY"] === "true";
  if (command.kind === "arrival") {
    const policy = currentPolicy();
    if (!policy.allowed)
      throw new Error(
        "Arrival requests are unavailable until server security configuration is complete.",
      );
    if (policy.secure && !managedArrival)
      throw new Error(
        "Arrival requests are unavailable until the managed transaction is verified.",
      );
  }
  const db = await admin();
  const booking = checked(
    await db
      .from("bookings")
      .select(
        "id,user_id,status,arrival,departure,guest_name,property_id,properties(timezone,is_demo),booking_events(to_status),reviews(id)",
      )
      .eq("reference", command.reference)
      .eq("user_id", user.id)
      .single(),
  );
  const options = guestOptions(
    booking,
    user.id,
    localToday(booking.properties.timezone),
    booking.booking_events.map((event) => event.to_status),
    !!booking.reviews,
  );
  if (!options[command.kind]) throw new Error("That action is not available for this stay.");
  if (command.kind === "review") {
    checked(
      await db
        .from("reviews")
        .insert({
          booking_id: booking.id,
          user_id: user.id,
          property_id: booking.property_id,
          is_demo: booking.properties.is_demo,
          author_name: booking.guest_name.trim().split(/\s+/)[0] || "Guest",
          stayed_on: booking.arrival,
          status: "pending",
          body: command.body,
          rating: command.rating,
        })
        .select("id")
        .single(),
    );
  } else {
    if (managedArrival) {
      const { error: requestError } = await (
        caller.supabase as unknown as {
          rpc(
            name: "request_guest_arrival",
            args: { p_booking: string },
          ): Promise<{ error: { code?: string } | null }>;
        }
      ).rpc("request_guest_arrival", { p_booking: booking.id });
      if (requestError)
        throw new Error("Arrival request could not be saved. Refresh and try again.");
      return true;
    }
    checked(
      await db
        .from("booking_events")
        .insert({
          booking_id: booking.id,
          actor_id: user.id,
          from_status: "confirmed",
          to_status: "check_in_requested",
          note: "Arrival reported by guest. Awaiting host check-in.",
        })
        .select("id")
        .single(),
    );
  }
  return true;
}

export async function viewBooking(reference: string, token: string | undefined) {
  const { sb, booking, user } = await authorise(reference, token);
  let b = booking;
  if (
    (b.status === "hold" || b.status === "awaiting_payment") &&
    b.hold_expires_at &&
    Date.parse(b.hold_expires_at) < Date.now()
  ) {
    await sb.rpc("release_expired_holds");
    const again = await sb.from("bookings").select("*").eq("id", b.id).single();
    if (again.data) b = again.data;
  }
  const [prop, events, payments, review, bookedUnits, propertyUnits, serviceOptions] =
    await Promise.all([
      sb
        .from("properties")
        .select(
          "name,slug,cover_image,neighbourhood,timezone,instant_book,house_rules,accessibility,amenities,destination:destinations(name)",
        )
        .eq("id", b.property_id)
        .single(),
      sb
        .from("booking_events")
        .select("to_status,created_at")
        .eq("booking_id", b.id)
        .order("created_at"),
      sb
        .from("payments")
        .select("kind,status,amount_minor,currency,provider,created_at")
        .eq("booking_id", b.id)
        .order("created_at"),
      user && user.id === b.user_id && b.status === "completed"
        ? sb.from("reviews").select("id,status").eq("booking_id", b.id).maybeSingle()
        : null,
      sb.from("booking_units").select("unit_id,unit_name").eq("booking_id", b.id).order("unit_id"),
      sb
        .from("units")
        .select("id,name,max_guests,is_active")
        .eq("property_id", b.property_id)
        .eq("is_active", true)
        .order("name"),
      sb
        .from("addons")
        .select("id,name,description,price_minor,charge_per")
        .eq("property_id", b.property_id)
        .eq("is_active", true)
        .order("name"),
    ]);
  if (
    prop.error ||
    events.error ||
    payments.error ||
    review?.error ||
    bookedUnits.error ||
    propertyUnits.error ||
    serviceOptions.error
  )
    throw new Error("Booking details unavailable");
  const amendmentCandidate =
    process.env["MANAGED_BOOKING_AMENDMENT_RPC_READY"] === "true" &&
    currentPolicy().allowed &&
    user?.id === b.user_id &&
    b.status === "confirmed" &&
    payments.data.every((payment) => payment.status === "failed");
  const stayRequestCandidate = user?.id === b.user_id && guestStayRequestsReady();
  const verifiedIdentity =
    amendmentCandidate || stayRequestCandidate ? await verifiedOptionalUser() : null;
  const amendmentReady =
    amendmentCandidate &&
    verifiedIdentity?.id === user?.id &&
    Boolean(verifiedIdentity.emailConfirmedAt) &&
    !verifiedIdentity.isAnonymous;
  const stayRequestsEnabled =
    stayRequestCandidate &&
    verifiedIdentity?.id === user?.id &&
    Boolean(verifiedIdentity.emailConfirmedAt) &&
    !verifiedIdentity.isAnonymous;
  const stayRequests = stayRequestsEnabled
    ? await readGuestStayRequests({ supabase: sb, userId: user?.id ?? "" }, b.id)
    : [];
  const online = paymongoConfigured() && b.currency === "PHP" && b.deposit_minor > 0;
  const instant = (b.quote as unknown as Snapshot)?.instantBook === true;
  return {
    id: b.id,
    reference: b.reference,
    isBookingOwner: user?.id === b.user_id,
    actions: guestOptions(
      b,
      user?.id,
      localToday(prop.data.timezone),
      events.data.map((event) => event.to_status),
      !!review?.data,
    ),
    reviewStatus: review?.data?.status ?? null,
    reviewId: review?.data?.id ?? null,
    status: b.status,
    arrival: b.arrival,
    departure: b.departure,
    adults: b.adults,
    children: b.children,
    infants: b.infants,
    updatedAt: b.updated_at,
    guestName: b.guest_name,
    guestEmail: b.guest_email,
    currency: b.currency,
    totalMinor: b.total_minor,
    depositMinor: b.deposit_minor,
    snapshot: b.quote as unknown as Snapshot,
    specialRequests: b.special_requests,
    holdExpiresAt: b.hold_expires_at,
    serverNow: new Date().toISOString(),
    property: {
      houseRules: prop.data.house_rules,
      accessibility: prop.data.accessibility,
      amenities: prop.data.amenities,
      name: prop.data?.name ?? "",
      slug: prop.data?.slug ?? "",
      coverImage: prop.data?.cover_image ?? null,
      neighbourhood: prop.data?.neighbourhood ?? null,
      destination: prop.data?.destination.name ?? "",
      timezone: prop.data?.timezone ?? "UTC",
    },
    events: guestBookingHistory(events.data ?? []),
    payments: (payments.data ?? []).map((p) => ({
      kind: p.kind,
      status: p.status,
      amountMinor: p.amount_minor,
      currency: p.currency,
      provider: p.provider,
      at: p.created_at,
    })),
    /** How this hold can be completed: pay online (when a provider is configured) or send a request to the host. */
    nextStep: (instant && online ? "pay" : "request") as "pay" | "request",
    onlinePaymentAvailable: online,
    canAmend: amendmentReady,
    stayRequestsEnabled,
    stayRequests,
    unitIds: bookedUnits.data.map((unit) => unit.unit_id),
    unitOptions:
      amendmentReady || stayRequestsEnabled
        ? propertyUnits.data.map((unit) => ({
            id: unit.id,
            name: unit.name,
            maxGuests: unit.max_guests,
          }))
        : [],
    serviceOptions: stayRequestsEnabled
      ? serviceOptions.data.map((service) => ({
          id: service.id,
          name: service.name,
          priceMinor: service.price_minor,
          chargePer: service.charge_per,
        }))
      : [],
  };
}

export async function confirmHold(reference: string, token: string | undefined) {
  const { sb, booking: b } = await authorise(reference, token);
  if (b.status !== "hold")
    return { ok: false as const, message: "This booking is no longer on hold." };
  const { data: prop } = await sb
    .from("properties")
    .select("name,instant_book")
    .eq("id", b.property_id)
    .single();
  if (!b.hold_expires_at || Date.parse(b.hold_expires_at) <= Date.now())
    return { ok: false as const, message: "Your hold has expired. Please start again." };
  const payOnline =
    paymongoConfigured() &&
    b.currency === "PHP" &&
    b.deposit_minor > 0 &&
    (b.quote as unknown as Snapshot)?.instantBook === true;
  try {
    if (!payOnline) {
      const { data, error } = await sb.rpc("finalize_booking_hold", {
        p_reference: reference,
        p_next: "pending_request",
      });
      if (error) throw new Error(error.message);
      if (data !== "pending_request") throw new Error("HOLD_CHANGED");
      return { ok: true as const, redirectUrl: null };
    }
    const session = await createPaymongoCheckout({
      amountMinor: b.deposit_minor,
      currency: b.currency,
      reference,
      description: `${prop?.name ?? "Stay"} ${b.arrival} to ${b.departure}`,
    });
    const { error: payErr } = await sb.from("payments").insert({
      booking_id: b.id,
      provider: "paymongo",
      provider_ref: session.id,
      kind: b.deposit_minor < b.total_minor ? "deposit" : "full",
      amount_minor: b.deposit_minor,
      currency: b.currency,
      idempotency_key: `${b.id}:initial`,
    });
    if (payErr) throw new Error(payErr.message);
    const { data, error } = await sb.rpc("finalize_booking_hold", {
      p_reference: reference,
      p_next: "awaiting_payment",
      p_extend_minutes: 30,
    });
    if (error) throw new Error(error.message);
    if (data !== "awaiting_payment") throw new Error("HOLD_CHANGED");
    return { ok: true as const, redirectUrl: session.url };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg.includes("HOLD_EXPIRED"))
      return { ok: false as const, message: "Your hold has expired. Please start again." };
    return { ok: false as const, message: "We could not complete that step. Please try again." };
  }
}

export async function cancelByGuest(reference: string, token: string | undefined) {
  const { sb, user } = await authorise(reference, token);
  const { error } = await sb.rpc("guest_cancel_booking", {
    p_reference: reference,
    p_actor: (user?.id ?? null) as string,
  });
  if (error) {
    if (error.message.includes("NEEDS_STAFF"))
      return {
        ok: false as const,
        message: "Confirmed bookings are cancelled by our team. Please message us.",
      };
    console.error(error);
    return { ok: false as const, message: "We could not cancel this booking." };
  }
  return { ok: true as const };
}
