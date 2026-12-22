import { createContext } from "react";
import type { CurrencyCode } from "@/lib/currency";

export type CurrencyContextValue = {
  currency: CurrencyCode;
  setCurrency: (currency: CurrencyCode) => void;
  currencies: readonly CurrencyCode[];
  enabled: boolean;
  defaultCurrency: CurrencyCode;
};

export const CurrencyContext = createContext<CurrencyContextValue | null>(null);
