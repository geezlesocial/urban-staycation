import { localDate } from "./stay-date";
import { isServiceRoleSupabaseKey } from "./supabase-key";
import { includeDemoData } from "@/lib/env.server";
import { availableAmendmentUnitIds } from "@/lib/amendment-availability";
import { occupiedNights, type Nights } from "./availability";
import { publicClient } from "@/lib/supabase-public.server";
import { publishedPropertyVideos } from "./media.server";
import { computeQuote, QuoteError, type Quote, type PricingPromo } from "@/lib/pricing";
import { csv, PAGE_SIZE, type StaySearch } from "@/lib/search-params";

export type StayCard = {
  slug: string;
  name: string;
  tagline: string | null;
  propertyType: string;
  collection: string | null;
  neighbourhood: string | null;
  destinationName: string;
  destinationSlug: string;
  coverImage: string | null;
  ratingAvg: number;
  ratingCount: number;
  instantBook: boolean;
  cancellationPolicy: string;
  currency: string;
  fromPriceMinor: number;
  maxGuests: number;
  maxBedrooms: number;
  hasDiscount: boolean;
  isDemo: boolean;
};

export function localToday(timezone: string) {
  return localDate(new Date(), timezone);
}

export async function loadHome() {
  const demo = includeDemoData();
  const sb = publicClient();
  let pq = sb
    .from("properties")
    .select(
      "slug,name,tagline,property_type,collection,neighbourhood,cover_image,rating_avg,rating_count,instant_book,cancellation_policy,currency,weekly_discount_bps,is_featured,is_demo,destination:destinations(name,slug),units(base_price_minor,max_guests,bedrooms)",
    )
    .eq("status", "published")
    .order("is_featured", { ascending: false })
    .order("rating_avg", { ascending: false })
    .order("name")
    .limit(60);
  let dq = sb.from("destinations").select("slug,name,region,blurb,image_url,is_demo").order("name");
  let oq = sb
    .from("promotions")
    .select("code,label,description,kind,value,min_nights,ends_on,is_demo")
    .eq("is_public", true)
    .eq("is_active", true)
    .order("code");
  let rq = sb
    .from("reviews")
    .select(
      "id,author_name,rating,title,body,stayed_on,is_demo,property:properties!inner(name,slug)",
    )
    .eq("status", "published")
    .order("created_at", { ascending: false })
    .limit(6);
  let fq = sb.from("faqs").select("id,question,answer,category").order("sort_order");
  if (!demo) {
    pq = pq.eq("is_demo", false);
    dq = dq.eq("is_demo", false);
    oq = oq.eq("is_demo", false);
    rq = rq.eq("is_demo", false);
    fq = fq.eq("is_demo", false);
  }
  const [properties, d, o, r, f] = await Promise.all([pq, dq, oq, rq, fq]);
  const p = properties.status === 0 || properties.status >= 500 ? await pq : properties;
  if (p.error) throw new Error("Could not load stays");
  const stays: StayCard[] = (p.data ?? [])
    .filter((x) => x.units.length > 0)
    .map((x) => ({
      slug: x.slug,
      name: x.name,
      tagline: x.tagline,
      propertyType: x.property_type,
      collection: x.collection,
      neighbourhood: x.neighbourhood,
      destinationName: x.destination.name,
      destinationSlug: x.destination.slug,
      coverImage: x.cover_image,
      ratingAvg: Number(x.rating_avg),
      ratingCount: x.rating_count,
      instantBook: x.instant_book,
      cancellationPolicy: x.cancellation_policy,
      currency: x.currency,
      fromPriceMinor: Math.min(...x.units.map((u) => u.base_price_minor)),
      maxGuests: Math.max(...x.units.map((u) => u.max_guests)),
      maxBedrooms: Math.max(...x.units.map((u) => u.bedrooms)),
      hasDiscount: x.weekly_discount_bps > 0,
      isDemo: x.is_demo,
    }));
  const featuredFlags = new Set((p.data ?? []).filter((x) => x.is_featured).map((x) => x.slug));
  const count = (slug: string) => stays.filter((s) => s.destinationSlug === slug).length;
  return {
    demo,
    featured: stays.filter((s) => featuredFlags.has(s.slug)).slice(0, 6),
    destinations: (d.data ?? [])
      .map((x) => ({
        slug: x.slug,
        name: x.name,
        region: x.region,
        blurb: x.blurb,
        imageUrl: x.image_url,
        stays: count(x.slug),
      }))
      .filter((x) => x.stays > 0),
    collections: [...new Set(stays.map((s) => s.propertyType))].sort().map((t) => {
      const list = stays.filter((s) => s.propertyType === t);
      return { type: t, count: list.length, image: list[0]?.coverImage ?? null };
    }),
    offers: (o.data ?? []).map((x) => ({
      code: x.code,
      label: x.label,
      description: x.description,
      kind: x.kind,
      value: x.value,
      minNights: x.min_nights,
      endsOn: x.ends_on,
      isDemo: x.is_demo,
    })),
    reviews: (r.data ?? []).map((x) => ({
      id: x.id,
      author: x.author_name,
      rating: x.rating,
      title: x.title,
      body: x.body,
      stayedOn: x.stayed_on,
      isDemo: x.is_demo,
      stayName: x.property.name,
      staySlug: x.property.slug,
    })),
    faqs: f.data ?? [],
  };
}

export async function loadAnnouncement() {
  const demo = includeDemoData();
  let q = publicClient()
    .from("announcements")
    .select("id,message,link_url,link_label,ends_at,is_demo")
    .eq("is_active", true)
    .lte("starts_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(5);
  if (!demo) q = q.eq("is_demo", false);
  const { data } = await q;
  const now = Date.now();
  const a = (data ?? []).find((x) => !x.ends_at || Date.parse(x.ends_at) > now);
  return a ? { id: a.id, message: a.message, linkUrl: a.link_url, linkLabel: a.link_label } : null;
}

export async function searchCatalog(s: StaySearch) {
  const page = s.page ?? 1;
  const guests = (s.adults ?? 1) + (s.children ?? 0);
  const arr = (v: string | undefined) => {
    const a = csv(v);
    return a.length ? a : undefined;
  };
  const args = {
    p_guests: guests,
    p_units: s.units ?? 1,
    p_sort: s.sort ?? "recommended",
    p_limit: PAGE_SIZE,
    p_offset: (page - 1) * PAGE_SIZE,
    p_include_demo: includeDemoData(),
    ...(s.dest ? { p_destination: s.dest } : {}),
    ...(s.in && s.out ? { p_arrival: s.in, p_departure: s.out } : {}),
    ...(s.min !== undefined ? { p_min_price: s.min * 100 } : {}),
    ...(s.max !== undefined ? { p_max_price: s.max * 100 } : {}),
    ...(s.beds !== undefined ? { p_bedrooms: s.beds } : {}),
    ...(arr(s.types) ? { p_types: arr(s.types)! } : {}),
    ...(arr(s.amen) ? { p_amenities: arr(s.amen)! } : {}),
    ...(arr(s.acc) ? { p_accessibility: arr(s.acc)! } : {}),
    ...(arr(s.cancel) ? { p_cancellation: arr(s.cancel)! } : {}),
    ...(s.instant ? { p_instant: true } : {}),
    ...(s.rating !== undefined ? { p_min_rating: s.rating } : {}),
    ...(s.deals ? { p_discounted: true } : {}),
  };
  const search = () => publicClient().rpc("search_properties", args);
  const result = await search();
  const { data, error } = result.status === 0 || result.status >= 500 ? await search() : result;
  if (error) {
    console.error(error);
    throw new Error("Search is unavailable right now");
  }
  const rows = data ?? [];
  const items: StayCard[] = rows.map((x) => ({
    slug: x.slug,
    name: x.name,
    tagline: x.tagline,
    propertyType: x.property_type,
    collection: null,
    neighbourhood: x.neighbourhood,
    destinationName: x.destination_name,
    destinationSlug: x.destination_slug,
    coverImage: x.cover_image,
    ratingAvg: Number(x.rating_avg),
    ratingCount: x.rating_count,
    instantBook: x.instant_book,
    cancellationPolicy: x.cancellation_policy,
    currency: x.currency,
    fromPriceMinor: x.from_price_minor,
    maxGuests: x.max_guests,
    maxBedrooms: x.max_bedrooms,
    hasDiscount: x.weekly_discount_bps > 0,
    isDemo: x.is_demo,
  }));
  return { items, total: Number(rows[0]?.total_count ?? 0), page, pageSize: PAGE_SIZE };
}

export async function loadFilterOptions() {
  const demo = includeDemoData();
  const sb = publicClient();
  let dq = sb.from("destinations").select("slug,name,region").order("name");
  let pq = sb.from("properties").select("property_type").eq("status", "published");
  if (!demo) {
    dq = dq.eq("is_demo", false);
    pq = pq.eq("is_demo", false);
  }
  const [d, p] = await Promise.all([dq, pq]);
  return {
    destinations: d.data ?? [],
    types: [...new Set((p.data ?? []).map((x) => x.property_type))].sort(),
  };
}

async function loadPropertyFull(slug: string) {
  const query = publicClient()
    .from("properties")
    .select(
      "*, destination:destinations(name,slug,region,country), images:property_images(url,alt,sort_order), units(id,name,bedrooms,beds,bed_summary,bathrooms,max_guests,base_price_minor,is_active), addons(id,name,description,price_minor,charge_per,is_active), rate_rules(id,label,kind,starts_on,ends_on,adjust_bps)",
    )
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle();
  const response = await query;
  const { data, error } = response.status === 0 || response.status >= 500 ? await query : response;
  if (error) {
    console.error(error);
    throw new Error("Could not load this stay");
  }
  if (!data || (data.is_demo && !includeDemoData())) return null;
  return data;
}

type PublicUnitGalleryItem = {
  asset_id: string;
  title: string;
  alt_text: string;
  position: number;
  is_cover: boolean;
  public_url: string | null;
};
async function loadPublicUnitGallery(unitId: string): Promise<PublicUnitGalleryItem[]> {
  const client = publicClient() as unknown as {
    rpc: (
      name: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { message?: string } | null }>;
  };
  try {
    const result = await client.rpc("unit_gallery_items", { p_unit: unitId });
    if (result.error || !Array.isArray(result.data)) return [];
    return result.data.flatMap((entry): PublicUnitGalleryItem[] => {
      if (!entry || typeof entry !== "object") return [];
      const row = entry as Record<string, unknown>;
      if (
        typeof row["asset_id"] !== "string" ||
        typeof row["title"] !== "string" ||
        typeof row["alt_text"] !== "string" ||
        typeof row["position"] !== "number" ||
        typeof row["is_cover"] !== "boolean" ||
        typeof row["public_url"] !== "string"
      )
        return [];
      return [
        {
          asset_id: row["asset_id"],
          title: row["title"],
          alt_text: row["alt_text"],
          position: row["position"],
          is_cover: row["is_cover"],
          public_url: row["public_url"],
        },
      ];
    });
  } catch {
    return [];
  }
}

async function calendarNights(unitIds: string[], today: string) {
  if (!unitIds.length || !isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"]))
    return null;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const until = new Date(today);
  until.setUTCDate(until.getUTCDate() + 366);
  const end = until.toISOString().slice(0, 10);
  const { data, error } = await supabaseAdmin
    .from("unit_allocations")
    .select("stay,unit_id,expires_at")
    .in("unit_id", unitIds)
    .eq("status", "active")
    .overlaps("stay", `[${today},${end})`)
    .limit(1000);
  if (error || data.length === 1000) return null;
  const occupied: Record<string, Nights[]> = {};
  for (const row of data) {
    if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) continue;
    for (const range of occupiedNights(String(row.stay))) {
      (occupied[row.unit_id] ??= []).push({
        start: range.start < today ? today : range.start,
        end: range.end > end ? end : range.end,
      });
    }
  }
  return { end, occupied };
}

export async function loadStay(slug: string) {
  const p = await loadPropertyFull(slug);
  if (!p) return null;
  const sb = publicClient();
  const today = localToday(p.timezone);
  const [reviews, similar, calendar] = await Promise.all([
    sb
      .from("reviews")
      .select("id,author_name,rating,title,body,stayed_on,is_demo")
      .eq("property_id", p.id)
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .limit(20),
    searchCatalog({ dest: p.destination.slug }).catch(() => ({ items: [] })),
    calendarNights(
      p.units.filter((unit) => unit.is_active).map((unit) => unit.id),
      today,
    ),
  ]);
  const activeUnits = p.units.filter((unit) => unit.is_active);
  const [publishedVideos, unitGalleries] = await Promise.all([
    publishedPropertyVideos(p.id),
    Promise.all(
      activeUnits.map(async (unit) => [unit.id, await loadPublicUnitGallery(unit.id)] as const),
    ),
  ]);
  const galleryByUnit = new Map(unitGalleries);
  const propertyVideos = publishedVideos.filter((video) => video.unitId === null);
  const videosByUnit = new Map<string, typeof publishedVideos>();
  for (const video of publishedVideos) {
    if (!video.unitId || !activeUnits.some((unit) => unit.id === video.unitId)) continue;
    const current = videosByUnit.get(video.unitId) ?? [];
    current.push(video);
    videosByUnit.set(video.unitId, current);
  }
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    tagline: p.tagline,
    description: p.description,
    propertyType: p.property_type,
    neighbourhood: p.neighbourhood,
    destination: p.destination,
    lat: p.lat === null ? null : Number(p.lat),
    lng: p.lng === null ? null : Number(p.lng),
    timezone: p.timezone,
    currency: p.currency,
    cancellationPolicy: p.cancellation_policy,
    instantBook: p.instant_book,
    checkInTime: p.check_in_time,
    checkOutTime: p.check_out_time,
    minNights: p.min_nights,
    maxNights: p.max_nights,
    leadDays: p.lead_days,
    amenities: p.amenities,
    accessibility: p.accessibility,
    houseRules: p.house_rules,
    coverImage: p.cover_image,
    ratingAvg: Number(p.rating_avg),
    ratingCount: p.rating_count,
    isDemo: p.is_demo,
    depositBps: p.deposit_bps,
    today,
    calendar,
    images: [...p.images]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((i) => ({ url: i.url, alt: i.alt })),
    videos: propertyVideos,
    units: p.units
      .filter((u) => u.is_active)
      .sort((a, b) => a.base_price_minor - b.base_price_minor)
      .map((u) => ({
        id: u.id,
        name: u.name,
        bedrooms: u.bedrooms,
        beds: u.beds,
        bedSummary: u.bed_summary,
        bathrooms: Number(u.bathrooms),
        maxGuests: u.max_guests,
        basePriceMinor: u.base_price_minor,
        gallery: (galleryByUnit.get(u.id) ?? []).map((image) => ({
          url: image.public_url!,
          alt: image.alt_text,
          title: image.title,
        })),
        coverImage:
          (galleryByUnit.get(u.id) ?? []).find((image) => image.is_cover)?.public_url ?? null,
        videos: (videosByUnit.get(u.id) ?? []).sort(
          (left, right) => left.position - right.position,
        ),
      })),
    addons: p.addons
      .filter((a) => a.is_active)
      .map((a) => ({
        id: a.id,
        name: a.name,
        description: a.description,
        priceMinor: a.price_minor,
        chargePer: a.charge_per,
      })),
    reviews: (reviews.data ?? []).map((r) => ({
      id: r.id,
      author: r.author_name,
      rating: r.rating,
      title: r.title,
      body: r.body,
      stayedOn: r.stayed_on,
      isDemo: r.is_demo,
    })),
    similar: similar.items.filter((s) => s.slug !== p.slug).slice(0, 3),
  };
}

export type QuoteRequest = {
  slug: string;
  unitIds: string[];
  arrival: string;
  departure: string;
  adults: number;
  children: number;
  infants: number;
  addonIds: string[];
  promoCode?: string | undefined;
};
export type QuoteFailure = { ok: false; code: string; message: string; availableUnitIds: string[] };
export type QuoteSuccess = { ok: true; quote: Quote; availableUnitIds: string[] };
export type AmendmentPricingContext = {
  version: 1;
  property: {
    currency: string;
    timezone: string;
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
  units: Array<{
    id: string;
    name: string;
    basePriceMinor: number;
    maxGuests: number;
    isActive: boolean;
  }>;
  rateRules: Array<{
    id: string;
    label: string;
    kind: string;
    startsOn: string;
    endsOn: string;
    adjustBps: number;
  }>;
  addons: Array<{
    id: string;
    name: string;
    priceMinor: number;
    chargePer: string;
    isActive: boolean;
  }>;
  promotion: {
    id: string;
    code: string;
    label: string;
    kind: string;
    value: number;
    minNights: number;
    maxRedemptions: number | null;
    startsOn: string | null;
    endsOn: string | null;
    propertyId: string | null;
    isDemo: boolean;
    isActive: boolean;
  } | null;
};
type Built =
  | QuoteFailure
  | (QuoteSuccess & {
      property: NonNullable<Awaited<ReturnType<typeof loadPropertyFull>>>;
      promoId: string | null;
      unitNames: string[];
      pricingContext: AmendmentPricingContext;
    });

export async function buildQuote(
  req: QuoteRequest,
  options?: { excludeBookingId?: string; preservePromotionId?: string },
): Promise<Built> {
  const p = await loadPropertyFull(req.slug);
  if (!p)
    return {
      ok: false,
      code: "NOT_FOUND",
      message: "This stay is no longer available.",
      availableUnitIds: [],
    };
  const fail = (code: string, message: string, availableUnitIds: string[] = []): QuoteFailure => ({
    ok: false,
    code,
    message,
    availableUnitIds,
  });
  if (!(req.departure > req.arrival))
    return fail("INVALID_DATES", "Choose a check-out date after check-in.");
  let availableUnitIds: string[];
  if (options?.excludeBookingId) {
    if (!isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"]))
      return fail("ERROR", "Reservation availability cannot be verified right now.");
    const activeUnitIds = p.units.filter((unit) => unit.is_active).map((unit) => unit.id);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: allocations, error } = await supabaseAdmin
      .from("unit_allocations")
      .select("unit_id,booking_id,expires_at")
      .in("unit_id", activeUnitIds)
      .eq("status", "active")
      .overlaps("stay", `[${req.arrival},${req.departure})`)
      .limit(1000);
    if (error || allocations.length === 1000) {
      if (error) console.error(error);
      return fail("ERROR", "Availability could not be checked. Please try again.");
    }
    availableUnitIds = availableAmendmentUnitIds(
      activeUnitIds,
      allocations,
      options.excludeBookingId,
      Date.now(),
    );
  } else {
    const { data: avail, error } = await publicClient().rpc("available_unit_ids", {
      p_property: p.id,
      p_arrival: req.arrival,
      p_departure: req.departure,
    });
    if (error) {
      console.error(error);
      return fail("ERROR", "Availability could not be checked. Please try again.");
    }
    availableUnitIds = (avail ?? []) as string[];
  }
  const units = p.units.filter((u) => u.is_active && req.unitIds.includes(u.id));
  if (units.length !== req.unitIds.length || units.length === 0)
    return fail("NO_UNITS", "Select at least one unit.", availableUnitIds);
  const taken = units.filter((u) => !availableUnitIds.includes(u.id));
  if (taken.length > 0)
    return fail(
      "UNAVAILABLE",
      `${taken.map((u) => u.name).join(", ")} ${taken.length === 1 ? "is" : "are"} not available for those dates.`,
      availableUnitIds,
    );

  if (
    req.addonIds.length !==
    p.addons.filter((addon) => addon.is_active && req.addonIds.includes(addon.id)).length
  )
    return fail(
      "UNAVAILABLE",
      "An extra is no longer available. Refresh your selection.",
      availableUnitIds,
    );
  const today = localToday(p.timezone);
  let promo: PricingPromo | null = null;
  let promotionContext: AmendmentPricingContext["promotion"] = null;
  const code = req.promoCode?.trim().toUpperCase();
  if (code) {
    if (!isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"]))
      return fail("ERROR", "Promotion codes are temporarily unavailable.", availableUnitIds);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: pr } = await supabaseAdmin
      .from("promotions")
      .select("*")
      .eq("code", code)
      .maybeSingle();
    const invalid =
      !pr ||
      !pr.is_active ||
      pr.is_demo !== p.is_demo ||
      (pr.kind === "percent" && pr.value > 10000) ||
      (pr.property_id !== null && pr.property_id !== p.id) ||
      (pr.starts_on !== null && today < pr.starts_on) ||
      (pr.ends_on !== null && today > pr.ends_on);
    if (invalid || !pr)
      return fail("PROMO_INVALID", "That code is not valid for this stay.", availableUnitIds);
    if (
      pr.max_redemptions !== null &&
      pr.redeemed_count >= pr.max_redemptions &&
      pr.id !== options?.preservePromotionId
    )
      return fail("PROMO_EXHAUSTED", "That code has been fully redeemed.", availableUnitIds);
    promo = {
      id: pr.id,
      code: pr.code,
      label: pr.label,
      kind: pr.kind === "fixed" ? "fixed" : "percent",
      value: pr.value,
      minNights: pr.min_nights,
    };
    promotionContext = {
      id: pr.id,
      code: pr.code,
      label: pr.label,
      kind: pr.kind,
      value: pr.value,
      minNights: pr.min_nights,
      maxRedemptions: pr.max_redemptions,
      startsOn: pr.starts_on,
      endsOn: pr.ends_on,
      propertyId: pr.property_id,
      isDemo: pr.is_demo,
      isActive: pr.is_active,
    };
  }
  const pricingContext: AmendmentPricingContext = {
    version: 1,
    property: {
      currency: p.currency,
      timezone: p.timezone,
      baseOccupancy: p.base_occupancy,
      extraGuestFeeMinor: p.extra_guest_fee_minor,
      cleaningFeeMinor: p.cleaning_fee_minor,
      serviceFeeBps: p.service_fee_bps,
      taxBps: p.tax_bps,
      depositBps: p.deposit_bps,
      weekendBps: p.weekend_bps,
      weeklyDiscountBps: p.weekly_discount_bps,
      monthlyDiscountBps: p.monthly_discount_bps,
      minNights: p.min_nights,
      maxNights: p.max_nights,
      leadDays: p.lead_days,
    },
    units: units
      .map((unit) => ({
        id: unit.id,
        name: unit.name,
        basePriceMinor: unit.base_price_minor,
        maxGuests: unit.max_guests,
        isActive: unit.is_active,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    rateRules: p.rate_rules
      .map((rule) => ({
        id: rule.id,
        label: rule.label,
        kind: rule.kind,
        startsOn: rule.starts_on,
        endsOn: rule.ends_on,
        adjustBps: rule.adjust_bps,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    addons: p.addons
      .filter((addon) => addon.is_active && req.addonIds.includes(addon.id))
      .map((addon) => ({
        id: addon.id,
        name: addon.name,
        priceMinor: addon.price_minor,
        chargePer: addon.charge_per,
        isActive: addon.is_active,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    promotion: promotionContext,
  };
  try {
    const quote = computeQuote({
      property: {
        currency: p.currency,
        baseOccupancy: p.base_occupancy,
        extraGuestFeeMinor: p.extra_guest_fee_minor,
        cleaningFeeMinor: p.cleaning_fee_minor,
        serviceFeeBps: p.service_fee_bps,
        taxBps: p.tax_bps,
        depositBps: p.deposit_bps,
        weekendBps: p.weekend_bps,
        weeklyDiscountBps: p.weekly_discount_bps,
        monthlyDiscountBps: p.monthly_discount_bps,
        minNights: p.min_nights,
        maxNights: p.max_nights,
        leadDays: p.lead_days,
      },
      units: units.map((u) => ({
        id: u.id,
        name: u.name,
        basePriceMinor: u.base_price_minor,
        maxGuests: u.max_guests,
      })),
      rules: p.rate_rules.map((r) => ({
        label: r.label,
        kind: r.kind === "event" ? ("event" as const) : ("season" as const),
        startsOn: r.starts_on,
        endsOn: r.ends_on,
        adjustBps: r.adjust_bps,
      })),
      addons: p.addons
        .filter((a) => a.is_active && req.addonIds.includes(a.id))
        .map((a) => ({
          id: a.id,
          name: a.name,
          priceMinor: a.price_minor,
          chargePer:
            a.charge_per === "night"
              ? ("night" as const)
              : a.charge_per === "guest"
                ? ("guest" as const)
                : ("stay" as const),
        })),
      promo,
      arrival: req.arrival,
      departure: req.departure,
      adults: req.adults,
      children: req.children,
      infants: req.infants,
      today,
    });
    return {
      ok: true,
      quote,
      availableUnitIds,
      property: p,
      promoId: promo?.id ?? null,
      unitNames: units.map((u) => u.name),
      pricingContext,
    };
  } catch (e) {
    if (e instanceof QuoteError) return fail(e.code, e.message, availableUnitIds);
    throw e;
  }
}
