import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Check, LocateFixed, MapPin, Search } from "lucide-react";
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
import { type LocationDestination } from "@/lib/location-search";
import { LocationMapDialog } from "./LocationMapDialog";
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
  const [mapOpen, setMapOpen] = useState(false);
  const [cityName, setCityName] = useState(initial?.city);
  const destinations = options?.destinations ?? [];
  const current = destinations.find((d) => d.slug === dest);
  const destinationLabel = current?.name ?? cityName;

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
            city: dest ? (destinationLabel ?? undefined) : undefined,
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
            value={destinationLabel ?? null}
            placeholder="Where to?"
            role="combobox"
            aria-expanded={open}
            aria-label={`Destination: ${destinationLabel ?? "any"}`}
          />
        </PopoverTrigger>
        <PopoverContent className="w-[min(22rem,calc(100vw-1rem))] p-0" align="start">
          <div className="border-b border-border p-2">
            <Button
              type="button"
              variant="outline"
              className="w-full justify-start"
              onClick={() => {
                setOpen(false);
                setMapOpen(true);
              }}
            >
              <LocateFixed aria-hidden="true" /> Use my location or choose on map
            </Button>
          </div>
          <Command>
            <CommandInput placeholder="Search a city or district" />
            <CommandList>
              <CommandEmpty>No destination matches that search.</CommandEmpty>
              <CommandGroup>
                <CommandItem
                  value="anywhere"
                  onSelect={() => {
                    setDest(undefined);
                    setCityName(undefined);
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
                      setCityName(d.name);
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
      <LocationMapDialog
        open={mapOpen}
        onOpenChange={setMapOpen}
        destinations={destinations as LocationDestination[]}
        onChooseCity={(name, slug) => {
          setDest(slug);
          setCityName(name);
          setOpen(false);
        }}
      />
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
