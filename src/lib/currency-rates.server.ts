import { INITIAL_CURRENCIES } from "./currency";

export type CurrencyRate = { rate: number; asOf: string };
export type CurrencyRatesResult = {
  base: string;
  rates: Record<string, CurrencyRate>;
  retrievedAt: string;
  source: string;
  stale: boolean;
  staleAgeSeconds: number;
  historicalDate: string | null;
};

type Environment = Record<string, string | undefined>;
type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
type CacheEntry = Omit<CurrencyRatesResult, "stale" | "staleAgeSeconds">;

export function currencyConfiguration(env: Environment = process.env) {
  const configured = (env["CURRENCY_SUPPORTED_CODES"] ?? "")
    .split(",")
    .map((value) => value.trim().toUpperCase())
    .filter((value) => /^[A-Z]{3}$/.test(value));
  const currencies = [...new Set<string>([...INITIAL_CURRENCIES, ...configured])];
  const defaultCandidate = (env["CURRENCY_DEFAULT"] ?? "PHP").trim().toUpperCase();
  const defaultCurrency = currencies.includes(defaultCandidate) ? defaultCandidate : "PHP";
  const rawBase = env["FRANKFURTER_API_BASE_URL"]?.trim() || "https://api.frankfurter.dev";
  let apiBaseUrl: string;
  try {
    const url = new URL(rawBase);
    const localHttp =
      env["URBAN_ENV"] !== "production" &&
      env["URBAN_ENV"] !== "staging" &&
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      (url.protocol !== "https:" && !localHttp) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error("invalid");
    apiBaseUrl = url.toString().replace(/\/$/, "");
  } catch {
    throw new Error("FRANKFURTER_CONFIGURATION_INVALID");
  }
  const ttlSeconds = Number(env["CURRENCY_RATE_CACHE_SECONDS"] ?? 21600);
  const cacheSeconds =
    Number.isSafeInteger(ttlSeconds) && ttlSeconds >= 60 && ttlSeconds <= 86400
      ? ttlSeconds
      : 21600;
  return {
    enabled: env["CURRENCY_CONVERSION_ENABLED"] === "true",
    currencies,
    defaultCurrency,
    apiBaseUrl,
    cacheMs: cacheSeconds * 1000,
  };
}

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function rowsFromJson(
  value: unknown,
): Array<{ date: string; base: string; quote: string; rate: number }> {
  if (!Array.isArray(value)) throw new Error("EXCHANGE_RATES_INVALID");
  return value.map((row) => {
    if (!row || typeof row !== "object") throw new Error("EXCHANGE_RATES_INVALID");
    const record = row as Record<string, unknown>;
    if (
      typeof record["date"] !== "string" ||
      !isDate(record["date"]) ||
      typeof record["base"] !== "string" ||
      typeof record["quote"] !== "string" ||
      typeof record["rate"] !== "number" ||
      !Number.isFinite(record["rate"]) ||
      record["rate"] <= 0
    )
      throw new Error("EXCHANGE_RATES_INVALID");
    return {
      date: record["date"],
      base: record["base"].toUpperCase(),
      quote: record["quote"].toUpperCase(),
      rate: record["rate"],
    };
  });
}

export class FrankfurterRateProvider {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly options: {
      apiBaseUrl: string;
      currencies: readonly string[];
      cacheMs: number;
      fetcher?: Fetcher;
      now?: () => number;
    },
  ) {}

  private get fetcher(): Fetcher {
    return this.options.fetcher ?? fetch;
  }

  private get now(): () => number {
    return this.options.now ?? Date.now;
  }

  async getRates(
    baseInput: string,
    options: { historicalDate?: string; force?: boolean } = {},
  ): Promise<CurrencyRatesResult> {
    const base = baseInput.trim().toUpperCase();
    if (!this.options.currencies.includes(base)) throw new Error("CURRENCY_UNSUPPORTED");
    const historicalDate = options.historicalDate ?? null;
    if (historicalDate && !isDate(historicalDate)) throw new Error("CURRENCY_DATE_INVALID");
    const cacheKey = `${base}:${historicalDate ?? "latest"}`;
    const cached = this.cache.get(cacheKey);
    const now = this.now();
    const ttl = historicalDate ? 365 * 24 * 60 * 60 * 1000 : this.options.cacheMs;
    if (!options.force && cached && now - Date.parse(cached.retrievedAt) < ttl)
      return { ...cached, stale: false, staleAgeSeconds: 0 };

    const quotes = this.options.currencies.filter((currency) => currency !== base);
    const endpoint = new URL(`${this.options.apiBaseUrl}/v2/rates`);
    endpoint.searchParams.set("base", base);
    endpoint.searchParams.set("quotes", quotes.join(","));
    if (historicalDate) endpoint.searchParams.set("date", historicalDate);

    try {
      let response: Response | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          response = await this.fetcher(endpoint, {
            headers: { accept: "application/json" },
            redirect: "error",
            signal: AbortSignal.timeout(8000),
          });
        } catch (error) {
          if (attempt === 1) throw error;
          await new Promise((resolve) => setTimeout(resolve, 150));
          continue;
        }
        if (response.ok) break;
        if ((response.status === 429 || response.status >= 500) && attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 150));
          continue;
        }
        throw new Error("EXCHANGE_RATES_UNAVAILABLE");
      }
      if (!response?.ok) throw new Error("EXCHANGE_RATES_UNAVAILABLE");
      const rows = rowsFromJson(await response.json());
      const rates: Record<string, CurrencyRate> = {};
      for (const row of rows) {
        if (row.base !== base || !quotes.includes(row.quote)) continue;
        rates[row.quote] = { rate: row.rate, asOf: row.date };
      }
      if (Object.keys(rates).length === 0) throw new Error("EXCHANGE_RATES_INVALID");
      const retrievedAt = new Date(this.now()).toISOString();
      const result: CacheEntry = {
        base,
        rates,
        retrievedAt,
        source: "Frankfurter v2 blended reference rates",
        historicalDate,
      };
      this.cache.set(cacheKey, result);
      return { ...result, stale: false, staleAgeSeconds: 0 };
    } catch {
      if (cached) {
        return {
          ...cached,
          stale: true,
          staleAgeSeconds: Math.max(0, Math.floor((now - Date.parse(cached.retrievedAt)) / 1000)),
        };
      }
      throw new Error("EXCHANGE_RATES_UNAVAILABLE");
    }
  }
}

function createRuntimeProvider() {
  const config = currencyConfiguration();
  return new FrankfurterRateProvider({
    apiBaseUrl: config.apiBaseUrl,
    currencies: config.currencies,
    cacheMs: config.cacheMs,
  });
}

let runtimeProvider: FrankfurterRateProvider | undefined;
export function runtimeRateProvider() {
  runtimeProvider ??= createRuntimeProvider();
  return runtimeProvider;
}
