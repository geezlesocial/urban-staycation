import { createServerFn } from "@tanstack/react-start";
import { isServiceRoleSupabaseKey } from "./supabase-key";
import { z } from "zod";
import {
  buildQuote,
  loadAnnouncement,
  loadFilterOptions,
  loadHome,
  loadStay,
  searchCatalog,
} from "./catalog.server";
import { parseStaySearch } from "./search-params";

const isoDate = z.iso.date();
const uniqueIds = (ids: string[]) => new Set(ids).size === ids.length;
export const quoteRequestSchema = z.object({
  slug: z.string().min(1).max(120),
  unitIds: z.array(z.string().uuid()).min(1).max(6).refine(uniqueIds, "Duplicate units"),
  arrival: isoDate,
  departure: isoDate,
  adults: z.number().int().min(1).max(16),
  children: z.number().int().min(0).max(12),
  infants: z.number().int().min(0).max(6),
  addonIds: z.array(z.string().uuid()).max(12).refine(uniqueIds, "Duplicate extras"),
  promoCode: z.string().max(40).optional(),
});

export const getHome = createServerFn({ method: "GET" }).handler(async () => loadHome());
export const getAnnouncement = createServerFn({ method: "GET" }).handler(async () =>
  loadAnnouncement(),
);
export const getFilterOptions = createServerFn({ method: "GET" }).handler(async () =>
  loadFilterOptions(),
);

export const searchStays = createServerFn({ method: "GET" })
  .validator((d) => parseStaySearch(z.record(z.string(), z.unknown()).parse(d)))
  .handler(async ({ data }) => searchCatalog(data));

export const getStay = createServerFn({ method: "GET" })
  .validator((d) => z.object({ slug: z.string().min(1).max(120) }).parse(d))
  .handler(async ({ data }) => loadStay(data.slug));

export const getQuote = createServerFn({ method: "POST" })
  .validator((d) => quoteRequestSchema.parse(d))
  .handler(async ({ data }) => {
    const r = await buildQuote(data);
    return r.ok ? { ok: true as const, quote: r.quote, availableUnitIds: r.availableUnitIds } : r;
  });

export const subscribeNewsletter = createServerFn({ method: "POST" })
  .validator((d) =>
    z
      .object({ email: z.string().trim().toLowerCase().email().max(254), consent: z.literal(true) })
      .parse(d),
  )
  .handler(async ({ data }) => {
    if (!isServiceRoleSupabaseKey(process.env["SUPABASE_SERVICE_ROLE_KEY"]))
      return { ok: false as const };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("newsletter_subscribers").upsert(
      {
        email: data.email,
        consent_text:
          "I agree to receive emails about stays and offers and can unsubscribe at any time.",
        source: "home",
      },
      { onConflict: "email", ignoreDuplicates: true },
    );
    if (error) {
      console.error(error);
      return { ok: false as const };
    }
    return { ok: true as const };
  });
