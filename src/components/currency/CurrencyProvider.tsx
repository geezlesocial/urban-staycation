import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getCurrencyConfiguration } from "@/lib/currency.functions";
import { INITIAL_CURRENCIES, type CurrencyCode } from "@/lib/currency";
import { CurrencyContext, type CurrencyContextValue } from "./currency-context";
const STORAGE_KEY = "urban.display-currency.v1";

const regionCurrency: Record<string, string> = {
  PH: "PHP",
  US: "USD",
  GB: "GBP",
  NG: "NGN",
  AE: "AED",
  SG: "SGD",
  AU: "AUD",
  CA: "CAD",
  GH: "GHS",
  KE: "KES",
  ZA: "ZAR",
  SA: "SAR",
  MY: "MYR",
  JP: "JPY",
  IN: "INR",
  CN: "CNY",
  HK: "HKD",
  KR: "KRW",
  TH: "THB",
  ID: "IDR",
  VN: "VND",
  NZ: "NZD",
  CH: "CHF",
  QA: "QAR",
  KW: "KWD",
  BH: "BHD",
  OM: "OMR",
  EG: "EGP",
  MA: "MAD",
};
const euroRegions = new Set([
  "AT",
  "BE",
  "CY",
  "DE",
  "EE",
  "ES",
  "FI",
  "FR",
  "GR",
  "HR",
  "IE",
  "IT",
  "LT",
  "LU",
  "LV",
  "MT",
  "NL",
  "PT",
  "SI",
  "SK",
]);

function localeCurrency() {
  try {
    const region = new Intl.Locale(navigator.language).maximize().region;
    if (region && euroRegions.has(region)) return "EUR";
    return region ? regionCurrency[region] : undefined;
  } catch {
    return undefined;
  }
}

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const getConfig = useServerFn(getCurrencyConfiguration);
  const config = useQuery({
    queryKey: ["currency-configuration"],
    queryFn: () => getConfig(),
    staleTime: 300_000,
    retry: 1,
  });
  const [preference, setPreference] = useState<string>();
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY)?.toUpperCase();
      setPreference(saved || localeCurrency());
    } catch {
      setPreference(localeCurrency());
    }
  }, []);

  const currencies: readonly CurrencyCode[] = config.data?.currencies ?? INITIAL_CURRENCIES;
  const defaultCurrency = config.data?.defaultCurrency ?? "PHP";
  const currency = preference && currencies.includes(preference) ? preference : defaultCurrency;
  const value = useMemo<CurrencyContextValue>(
    () => ({
      currency,
      currencies,
      defaultCurrency,
      enabled: config.data?.enabled === true,
      setCurrency: (next) => {
        if (!currencies.includes(next)) return;
        setPreference(next);
        try {
          window.localStorage.setItem(STORAGE_KEY, next);
        } catch {
          // Preference remains active for this page when browser persistence is unavailable.
        }
      },
    }),
    [config.data?.enabled, currencies, currency, defaultCurrency],
  );
  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}
