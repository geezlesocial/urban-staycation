import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Check, MapPin, Search } from "lucide-react";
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
import { filterOptionsQuery } from "@/lib/queries";
import { compact, type StaySearch } from "@/lib/search-params";
import { cn } from "@/lib/utils";
import { DateRangeField, FieldShell, GuestsField, type Guests } from "./fields";

export function SearchBar({ initial, className }: { initial?: StaySearch; className?: string }) {
  const navigate = useNavigate();
  const { data: options } = useQuery(filterOptionsQuery);
  const [dest, setDest] = useState(initial?.dest);
  const [arrival, setArrival] = useState(initial?.in);
  const [departure, setDeparture] = useState(initial?.out);
  const [guests, setGuests] = useState<Guests>({
    adults: initial?.adults ?? 2,
    children: initial?.children ?? 0,
    infants: initial?.infants ?? 0,
    units: initial?.units ?? 1,
  });
  const [open, setOpen] = useState(false);
  const destinations = options?.destinations ?? [];
  const current = destinations.find((d) => d.slug === dest);

  return (
    <form
      role="search"
      aria-label="Find a stay"
      className={cn(
        "grid gap-2 rounded-2xl bg-card p-2 shadow-lift md:grid-cols-[1.2fr_1.2fr_1.2fr_auto]",
        className,
      )}
      onSubmit={(e) => {
        e.preventDefault();
        void navigate({
          to: "/search",
          search: compact<StaySearch>({
            ...initial,
            dest,
            in: arrival && departure ? arrival : undefined,
            out: arrival && departure ? departure : undefined,
            adults: guests.adults,
            children: guests.children || undefined,
            infants: guests.infants || undefined,
            units: guests.units > 1 ? guests.units : undefined,
            page: undefined,
          }),
        });
      }}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <FieldShell
            icon={<MapPin className="h-5 w-5" />}
            label="Destination"
            value={current?.name ?? null}
            placeholder="Where to?"
            role="combobox"
            aria-expanded={open}
            aria-label={`Destination: ${current?.name ?? "any"}`}
          />
        </PopoverTrigger>
        <PopoverContent className="w-80 p-0" align="start">
          <Command>
            <CommandInput placeholder="Search a city or district" />
            <CommandList>
              <CommandEmpty>No destination matches that search.</CommandEmpty>
              <CommandGroup>
                <CommandItem
                  value="anywhere"
                  onSelect={() => {
                    setDest(undefined);
                    setOpen(false);
                  }}
                >
                  <Check className={cn("h-4 w-4", dest ? "opacity-0" : "opacity-100")} /> Anywhere
                </CommandItem>
                {destinations.map((d) => (
                  <CommandItem
                    key={d.slug}
                    value={`${d.name} ${d.region ?? ""}`}
                    onSelect={() => {
                      setDest(d.slug);
                      setOpen(false);
                    }}
                  >
                    <Check
                      className={cn("h-4 w-4", dest === d.slug ? "opacity-100" : "opacity-0")}
                    />
                    <span className="font-semibold">{d.name}</span>
                    {d.region && <span className="text-muted-foreground">{d.region}</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <DateRangeField
        arrival={arrival}
        departure={departure}
        onChange={(a, b) => {
          setArrival(a);
          setDeparture(b);
        }}
      />
      <GuestsField value={guests} onChange={setGuests} />
      <Button type="submit" size="lg" className="min-h-14 rounded-xl px-8 text-base font-bold">
        <Search aria-hidden="true" /> Search
      </Button>
    </form>
  );
}
