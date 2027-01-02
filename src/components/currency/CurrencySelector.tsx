import { useState } from "react";
import { Check, ChevronsUpDown, Coins } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { currencyName, currencySymbol } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { useCurrency } from "./useCurrency";

export function CurrencySelector({
  compact = false,
  overHero = false,
}: {
  compact?: boolean;
  overHero?: boolean;
}) {
  const { currency, setCurrency, currencies, enabled } = useCurrency();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size={compact ? "default" : "sm"}
          className={cn(
            compact ? "w-full justify-between" : "gap-1.5 rounded-full",
            overHero &&
              "border-navy-foreground/55 bg-navy/70 text-navy-foreground hover:bg-navy/90 hover:text-navy-foreground",
          )}
          aria-label="Choose display currency"
          aria-expanded={open}
          disabled={!enabled}
        >
          <Coins className="h-4 w-4" aria-hidden="true" />
          <span>{currency}</span>
          <ChevronsUpDown className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align={compact ? "start" : "end"}
        className="w-[min(22rem,calc(100vw-2rem))] p-0"
      >
        <Command>
          <CommandInput placeholder="Search currency or country" aria-label="Search currencies" />
          <CommandList>
            <CommandEmpty>No currency found.</CommandEmpty>
            <CommandGroup heading="Display currency">
              {currencies.map((code) => {
                const name = currencyName(code);
                const symbol = currencySymbol(code);
                return (
                  <CommandItem
                    key={code}
                    value={`${code} ${name} ${symbol}`}
                    onSelect={() => {
                      setCurrency(code);
                      setOpen(false);
                    }}
                  >
                    <Check
                      className={`h-4 w-4 ${currency === code ? "opacity-100" : "opacity-0"}`}
                      aria-hidden="true"
                    />
                    <span className="font-bold">{code}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{name}</span>
                    <span className="text-muted-foreground">{symbol}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
