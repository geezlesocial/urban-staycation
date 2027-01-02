export const INITIAL_CURRENCIES = [
  "PHP",
  "USD",
  "EUR",
  "GBP",
  "NGN",
  "AED",
  "SGD",
  "AUD",
  "CAD",
  "GHS",
  "KES",
  "ZAR",
  "SAR",
  "MYR",
  "JPY",
  "INR",
  "CNY",
  "HKD",
  "KRW",
  "THB",
  "IDR",
  "VND",
  "NZD",
  "CHF",
  "QAR",
  "KWD",
  "BHD",
  "OMR",
  "EGP",
  "MAD",
] as const;

export type CurrencyCode = string;

export function currencyMinorDigits(currency: string): number {
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("CURRENCY_CODE_INVALID");
  try {
    const digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits;
    if (digits === undefined || !Number.isInteger(digits))
      throw new Error("CURRENCY_CODE_UNSUPPORTED");
    return digits;
  } catch {
    throw new Error("CURRENCY_CODE_UNSUPPORTED");
  }
}

export function formatMinorAmount(amountMinor: number, currency: string, locale = "en-PH"): string {
  if (!Number.isSafeInteger(amountMinor)) throw new Error("CURRENCY_AMOUNT_INVALID");
  const digits = currencyMinorDigits(currency);
  const scale = 10 ** digits;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: amountMinor % scale === 0 ? 0 : digits,
    maximumFractionDigits: digits,
  }).format(amountMinor / scale);
}

function decimalRatio(value: number): { numerator: bigint; denominator: bigint } {
  if (!Number.isFinite(value) || value <= 0) throw new Error("EXCHANGE_RATE_INVALID");
  const match = /^([0-9]+)(?:\.([0-9]+))?(?:e([+-]?[0-9]+))?$/i.exec(String(value));
  if (!match) throw new Error("EXCHANGE_RATE_INVALID");
  const fraction = match[2] ?? "";
  const exponent = Number(match[3] ?? 0) - fraction.length;
  const numerator = BigInt(`${match[1]}${fraction}`);
  return exponent >= 0
    ? { numerator: numerator * 10n ** BigInt(exponent), denominator: 1n }
    : { numerator, denominator: 10n ** BigInt(-exponent) };
}

/** Converts minor units with integer arithmetic and half-up rounding. */
export function convertMinorAmount(
  amountMinor: number,
  fromCurrency: string,
  toCurrency: string,
  rate: number,
): number {
  if (!Number.isSafeInteger(amountMinor)) throw new Error("CURRENCY_AMOUNT_INVALID");
  const fromDigits = currencyMinorDigits(fromCurrency);
  const toDigits = currencyMinorDigits(toCurrency);
  const ratio = decimalRatio(rate);
  const sign = amountMinor < 0 ? -1n : 1n;
  const amount = BigInt(Math.abs(amountMinor));
  const numerator = amount * ratio.numerator * 10n ** BigInt(toDigits);
  const denominator = ratio.denominator * 10n ** BigInt(fromDigits);
  const rounded = (numerator + denominator / 2n) / denominator;
  const result = sign * rounded;
  if (result > BigInt(Number.MAX_SAFE_INTEGER) || result < BigInt(Number.MIN_SAFE_INTEGER))
    throw new Error("CURRENCY_AMOUNT_OVERFLOW");
  return Number(result);
}

export function currencyName(code: string, locale = "en"): string {
  try {
    return new Intl.DisplayNames([locale], { type: "currency" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function currencySymbol(code: string, locale = "en-PH"): string {
  try {
    return (
      new Intl.NumberFormat(locale, { style: "currency", currency: code })
        .formatToParts(1)
        .find((part) => part.type === "currency")?.value ?? code
    );
  } catch {
    return code;
  }
}
