import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireStaff } from "./access.server";
import { currencyConfiguration, runtimeRateProvider } from "./currency-rates.server";

const baseSchema = z.object({ base: z.string().regex(/^[A-Za-z]{3}$/) });

export const getCurrencyConfiguration = createServerFn({ method: "GET" }).handler(() => {
  const config = currencyConfiguration();
  return {
    enabled: config.enabled,
    currencies: config.currencies,
    defaultCurrency: config.defaultCurrency,
  };
});

export const getCurrencyRates = createServerFn({ method: "GET" })
  .validator(baseSchema)
  .handler(async ({ data }) => {
    if (!currencyConfiguration().enabled) throw new Error("CURRENCY_CONVERSION_DISABLED");
    return runtimeRateProvider().getRates(data.base);
  });

export const refreshCurrencyRates = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(baseSchema)
  .handler(async ({ data, context }) => {
    await requireStaff(context, "settings");
    if (!currencyConfiguration().enabled) throw new Error("CURRENCY_CONVERSION_DISABLED");
    return runtimeRateProvider().getRates(data.base, { force: true });
  });
