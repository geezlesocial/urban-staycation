import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getCurrencyRates } from "@/lib/currency.functions";
import { convertMinorAmount } from "@/lib/currency";
import { formatMoney } from "@/lib/format";
import { useCurrency } from "./useCurrency";

export function DisplayMoney({
  amountMinor,
  currency: originalCurrency,
  className,
}: {
  amountMinor: number;
  currency: string;
  className?: string;
}) {
  const { currency, enabled } = useCurrency();
  const getRates = useServerFn(getCurrencyRates);
  const needsEstimate = enabled && currency !== originalCurrency;
  const query = useQuery({
    queryKey: ["currency-rates", originalCurrency],
    queryFn: () => getRates({ data: { base: originalCurrency } }),
    enabled: needsEstimate,
    staleTime: 6 * 60 * 60 * 1000,
    gcTime: 24 * 60 * 60 * 1000,
    retry: 1,
  });
  const quote = query.data?.rates[currency];

  if (!needsEstimate)
    return <span className={className}>{formatMoney(amountMinor, originalCurrency)}</span>;
  if (!quote)
    return (
      <span className={className}>
        {formatMoney(amountMinor, originalCurrency)}
        {!query.isPending && (
          <span className="ml-1 text-xs font-normal text-muted-foreground">
            converted estimate unavailable
          </span>
        )}
      </span>
    );

  let converted: number;
  try {
    converted = convertMinorAmount(amountMinor, originalCurrency, currency, quote.rate);
  } catch {
    return <span className={className}>{formatMoney(amountMinor, originalCurrency)}</span>;
  }

  return (
    <span className={className} title={`Frankfurter reference rate observed ${quote.asOf}`}>
      <span>{formatMoney(converted, currency)}</span>
      <span className="ml-1 text-[0.65em] font-semibold uppercase tracking-wide text-muted-foreground">
        estimate
      </span>
      <span className="block text-xs font-normal text-muted-foreground">
        Original: {formatMoney(amountMinor, originalCurrency)}
        {query.data?.stale ? " · last known rate" : ` · rate ${quote.asOf}`}
      </span>
    </span>
  );
}
