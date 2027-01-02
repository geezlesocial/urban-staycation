import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  getCurrencyConfiguration,
  getCurrencyRates,
  refreshCurrencyRates,
} from "@/lib/currency.functions";

export function CurrencyRates() {
  const configurationFn = useServerFn(getCurrencyConfiguration);
  const ratesFn = useServerFn(getCurrencyRates);
  const refreshFn = useServerFn(refreshCurrencyRates);
  const cache = useQueryClient();
  const configuration = useQuery({
    queryKey: ["currency-configuration"],
    queryFn: () => configurationFn(),
    staleTime: 300_000,
  });
  const base = configuration.data?.defaultCurrency ?? "PHP";
  const rates = useQuery({
    queryKey: ["currency-rates", base],
    queryFn: () => ratesFn({ data: { base } }),
    enabled: configuration.data?.enabled === true,
    staleTime: 6 * 60 * 60 * 1000,
  });
  const refresh = useMutation({
    mutationFn: () => refreshFn({ data: { base } }),
    onSuccess: (result) => {
      cache.setQueryData(["currency-rates", base], result);
      toast.success("Reference rates refreshed");
    },
    onError: () => toast.error("Could not refresh reference rates"),
  });

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-bold">International display currency</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {configuration.isPending
              ? "Checking server configuration…"
              : configuration.data?.enabled
                ? `Reference rates from ${rates.data?.source ?? "Frankfurter"}; base ${base}.`
                : "Currency estimates are disabled by server configuration."}
          </p>
          {rates.data && (
            <p className="mt-1 text-xs text-muted-foreground">
              {Object.keys(rates.data.rates).length} currencies · observed through{" "}
              {Object.values(rates.data.rates)
                .map((rate) => rate.asOf)
                .sort()
                .at(-1)}
              {rates.data.stale ? " · last-known cache" : ""}
            </p>
          )}
          {rates.isError && (
            <p className="mt-1 text-sm text-destructive">Rate service is unavailable.</p>
          )}
          <p className="mt-2 max-w-xl text-xs text-muted-foreground">
            Estimates never change reservation or payment currency. Refresh uses the current server
            cache; durable rate history and scheduled refresh require approved persistent storage
            and a job runner.
          </p>
        </div>
        <Button
          variant="outline"
          disabled={!configuration.data?.enabled || refresh.isPending}
          onClick={() => refresh.mutate()}
        >
          {refresh.isPending ? "Refreshing…" : "Refresh reference rates"}
        </Button>
      </div>
    </div>
  );
}
