import { describe, expect, it, vi } from "vitest";
import { currencyConfiguration, FrankfurterRateProvider } from "@/lib/currency-rates.server";

const sample = [
  { date: "2026-12-22", base: "PHP", quote: "USD", rate: 0.0175 },
  { date: "2026-12-22", base: "PHP", quote: "NGN", rate: 25 },
];

function response(rows: unknown, status = 200) {
  return new Response(JSON.stringify(rows), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function provider(
  fetcher: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
  now = 0,
) {
  let time = now;
  return {
    instance: new FrankfurterRateProvider({
      apiBaseUrl: "https://api.frankfurter.dev",
      currencies: ["PHP", "USD", "NGN", "EUR"],
      cacheMs: 1000,
      fetcher,
      now: () => time,
    }),
    setTime: (value: number) => {
      time = value;
    },
  };
}

describe("Frankfurter v2 reference rates", () => {
  it("validates current rows and caches one blended batch for repeated display requests", async () => {
    const fetcher = vi.fn(async (_input: string | URL | Request) => response(sample));
    const subject = provider(fetcher);
    const first = await subject.instance.getRates("php");
    const second = await subject.instance.getRates("PHP");
    expect(fetcher).toHaveBeenCalledTimes(1);
    const url = new URL(String(fetcher.mock.calls[0]?.[0]));
    expect(url.pathname).toBe("/v2/rates");
    expect(url.searchParams.get("base")).toBe("PHP");
    expect(url.searchParams.get("quotes")).toContain("USD");
    expect(first.rates["USD"]).toEqual({ rate: 0.0175, asOf: "2026-12-22" });
    expect(first.source).toContain("blended");
    expect(first.stale).toBe(false);
    expect(second).toEqual(first);
  });

  it("supports historical rates and retains separate historical cache entries", async () => {
    const fetcher = vi.fn(async (_input: string | URL | Request) => response(sample));
    const subject = provider(fetcher);
    const result = await subject.instance.getRates("PHP", { historicalDate: "2026-12-22" });
    await subject.instance.getRates("PHP", { historicalDate: "2026-12-22" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(new URL(String(fetcher.mock.calls[0]?.[0])).searchParams.get("date")).toBe("2026-12-22");
    expect(result.historicalDate).toBe("2026-12-22");
  });

  it("retries transient responses and identifies the last-known rate after a later outage", async () => {
    const fetcher = vi
      .fn<(_: string | URL | Request, __?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(response({ message: "temporary" }, 503))
      .mockResolvedValueOnce(response(sample))
      .mockResolvedValueOnce(response({ message: "unavailable" }, 503))
      .mockResolvedValueOnce(response({ message: "unavailable" }, 503));
    const subject = provider(fetcher);
    await subject.instance.getRates("PHP");
    subject.setTime(5000);
    const stale = await subject.instance.getRates("PHP", { force: true });
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(stale.stale).toBe(true);
    expect(stale.staleAgeSeconds).toBe(5);
    expect(stale.rates["NGN"]?.rate).toBe(25);
  });

  it("fails closed for missing data, invalid dates, wrong bases, and nonpositive rates", async () => {
    for (const rows of [
      [],
      [{ date: "not-a-date", base: "PHP", quote: "USD", rate: 1 }],
      [{ date: "2026-12-22", base: "EUR", quote: "USD", rate: 1 }],
      [{ date: "2026-12-22", base: "PHP", quote: "USD", rate: 0 }],
      [{ date: "2026-12-22", base: "PHP", quote: "USD", rate: -2 }],
    ]) {
      const subject = provider(async () => response(rows));
      await expect(subject.instance.getRates("PHP")).rejects.toThrow("EXCHANGE_RATES_UNAVAILABLE");
    }
    const subject = provider(async () => response(sample));
    await expect(subject.instance.getRates("XXX")).rejects.toThrow("CURRENCY_UNSUPPORTED");
    await expect(
      subject.instance.getRates("PHP", { historicalDate: "2026-02-30" }),
    ).rejects.toThrow("CURRENCY_DATE_INVALID");
  });

  it("requires explicit server enablement and accepts safe configurable codes and endpoints", () => {
    expect(currencyConfiguration({}).enabled).toBe(false);
    const config = currencyConfiguration({
      CURRENCY_CONVERSION_ENABLED: "true",
      CURRENCY_DEFAULT: "USD",
      CURRENCY_SUPPORTED_CODES: "XTS,usd,not-a-code",
      FRANKFURTER_API_BASE_URL: "https://rates.example.test",
    });
    expect(config.enabled).toBe(true);
    expect(config.defaultCurrency).toBe("USD");
    expect(config.currencies).toContain("XTS");
    expect(config.currencies.filter((code) => code === "USD")).toHaveLength(1);
    expect(() =>
      currencyConfiguration({ FRANKFURTER_API_BASE_URL: "https://user:password@example.test" }),
    ).toThrow("FRANKFURTER_CONFIGURATION_INVALID");
    expect(() =>
      currencyConfiguration({
        URBAN_ENV: "production",
        FRANKFURTER_API_BASE_URL: "http://127.0.0.1:8080",
      }),
    ).toThrow("FRANKFURTER_CONFIGURATION_INVALID");
  });
});
